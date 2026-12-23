// SPDX-License-Identifier: GPL-3.0-or-later
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createChatTransport, encodeUnicode} = require('../.test-build/unicode-chat.js');
const {requestWorkflow} = require('../.test-build/workflow-request.js');
const {vertexRetryRegions} = require('../.test-build/vertex-retry-regions.js');
const {createRouteSession} = require('../.test-build/retry-routing-engine.js');
const {noticeEvent,noticeFailure} = require('../.test-build/reply-notice-data.js');
const {projectReplyNoticeState} = require('../.test-build/reply-notice-state.js');
const path = '/api/backends/chat-completions/generate';
const answer = content => Response.json({choices:[{message:{content},finish_reason:'stop'}]});
const temporary = status => Response.json({error:{code:status}}, {status,headers:{'retry-after-ms':'1'}});
const frames = packets => new Response(packets.map(p => 'data: '+JSON.stringify(p)+'\n\n').join('')+'data: [DONE]\n\n',
  {headers:{'content-type':'text/event-stream'}});
const stop = new AbortController().signal;
function route(name, fields = {}) {
  const values = {name,id:name,source:'custom',identity:name,model:name,native:true,keys:[],...fields};
  return {...values,build(body,key,region) { return {...body,chat_completion_source:values.source,model:values.model,
    custom_url:values.source==='custom' ? 'https://'+name+'.example/v1' : undefined, secret_id:key, vertexai_region:region}; }};
}
function main(routes, send) {
  const calls = [], reports = [];
  let resolutions = 0;
  const host = {location:{href:'https://tavern.invalid/'},fetch:async (input,init)=>{
    assert.equal(input,path);
    const body=JSON.parse(init.body);
    calls.push(body);
    return send(body,calls.length,init.signal);
  }};
  const transport = createChatTransport(host);
  const run = (extra={}, signal, onReport, options={}) => {
    const body = {type:'normal',chat_completion_source:'custom',custom_url:'https://A.example/v1',model:'A',
      stream:false,messages:[{role:'user',content:'public fixture'}],...extra};
    transport.mark(body,{valid:()=>true, retryRateLimit:true,recovery:true,waitForCompletion:true,progress:true,
      resolveRoutes: async () => {++resolutions;return routes;}, onReport: r=>{reports.push(r);onReport?.(r);},...options});
    return host.fetch(path,{method:'POST',body:JSON.stringify(body),signal});
  };
  return {run,calls,reports,resolutions:()=>resolutions};
}

test('ordinary success does not resolve routes or probe a custom gateway', async () => {
  const h=main([route('A')],()=>answer('ok'));
  assert.equal((await (await h.run()).json()).choices[0].message.content,'ok');
  assert.equal(h.resolutions(),0);
  assert.equal(h.calls.length,1);
});

test('direct Vertex uses every known distinct region in order, per operation, for JSON and SSE', async () => {
  for (const stream of [false,true]) {
    const first=route('A',{source:'vertexai',model:'gemini-2.5-flash',region:'us-central1',regions:['one','two']});
    const h=main([first],(body,n)=>n<3?temporary(503):stream?
      frames([{candidates:[{content:{parts:[{text:'complete'}]},finishReason:'STOP'}]}]):answer('complete'));
    const body={model:first.model,chat_completion_source:'vertexai',vertexai_region:'us-central1',custom_url:undefined,stream};
    const output=await (await h.run(body)).text();
    assert.match(output,/complete/);
    assert.deepEqual(h.calls.map(c=>c.vertexai_region),['us-central1','one','two']);
    await h.run(body);
    assert.equal(h.calls[3].vertexai_region,'us-central1');
  }
  const list=vertexRetryRegions('gemini-2.5-flash','standard');
  assert.ok(list.includes('southamerica-east1') && list.includes('asia-northeast3') && list.length>20);
  assert.deepEqual(vertexRetryRegions('gemini-2.5-flash','express-global'),['global']);
  assert.deepEqual(vertexRetryRegions('custom-alias','standard'),[]);
});

test('explicitly invalid keys stop on all regions and equivalent selected routes are visited once',async()=>{
  const routes=[route('A',{initialKey:'one',keys:['two']}),route('Alias',{initialKey:'two',identity:'A',model:'A'}),
    route('B',{initialKey:'three'}),route('C',{initialKey:'four'})];
  const h=main(routes,(_,n)=>n<3?Response.json({error:{message:'Invalid API key'}},{status:401}):n===3?temporary(500):answer('ok'));
  assert.match(await (await h.run({secret_id:'one'})).text(),/ok/);
  assert.deepEqual(h.calls.map(c=>[c.model,c.secret_id]),[['A','one'],['A','two'],['B','three'],['C','four']]);
  assert.equal(h.resolutions(),1);
});

test('temporary paths are fair across rounds until success; a confirmed unsupported region is skipped',async()=>{
  const first=route('A',{source:'vertexai',region:'us-central1',regions:['other']});
  const h=main([first,route('B')],(_,n)=> n===1?
    Response.json({error:{code:404,message:'Model is not available in this region'}},{status:500}):
    n<5?temporary(503):answer('ok'));
  await h.run({chat_completion_source:'vertexai',vertexai_region:'us-central1'});
  assert.deepEqual(h.calls.map(c=>[c.model,c.vertexai_region]),[['A','us-central1'],['A','other'],['B',undefined],['A','other'],['B',undefined]]);
});

test('cross-provider streaming fallback keeps text readable by the active Gemini parser',async()=>{
  const h=main([route('A',{source:'vertexai'}),route('B')],(_,n)=>n===1?temporary(503):
    frames([{choices:[{delta:{content:'first '}}]},{choices:[{delta:{content:'second'},finish_reason:'stop'}]}]));
  const response=await h.run({chat_completion_source:'vertexai',stream:true});
  const packets=(await response.text()).split('\n\n').filter(s=>s.startsWith('data: {')).map(s=>JSON.parse(s.slice(6)));
  assert.equal(packets.map(p=>p.candidates?.[0].content.parts[0].text).join(''),'first second');
  assert.equal(h.calls.length,2);
});

test('first usable reply ends the chain, cancellation from progress stops before another generation',async()=>{
  const h=main([route('A'),route('B')],()=>temporary(503));
  await assert.rejects(h.run({},undefined,r=>{if(r.phase==='retrying')r.cancelWait();}),{name:'AbortError'});
  assert.equal(h.calls.length,1);
  const uses=main([route('A'),route('B')],()=>frames([{choices:[{index:0,delta:{tool_calls:[{
    index:0,type:'function',function:{name:'foreign',arguments:'{}'}}]},finish_reason:'tool_calls'}]}]));
  await (await uses.run({stream:true})).text();
  assert.equal(uses.calls.length,1);
  assert.equal(uses.resolutions(),0);
});

test('director and polisher use only native profiles, including failover after a network error',async()=>{
  for (const kind of ['director','polisher']) {
    const calls=[],stages=[];
    const host={setTimeout,clearTimeout,location:{href:'https://tavern.invalid/'},fetch:async(url,init)=>{
      calls.push({url,body:JSON.parse(init.body),auth:new Headers(init.headers).has('authorization')});
      if(calls.length===1) throw TypeError('Network error');
      return answer(kind==='director'?'<story_scene>done</story_scene>':'{"translations":[]}');
    }};
    const store={connection:()=>({profileId:'local'}),secret:()=>({key:'fixture'})};
    const value=await requestWorkflow(host,store,kind,[{role:'user',content:'fixture'}],{autoRetry:true,maxTokens:200,
      requestHeaders:()=>({'Content-Type':'application/json','X-CSRF-Token':'fixture'}),
      resolveRoutes:async(scope)=>{assert.equal(scope,kind);return [route('local'),route(kind)];}},
      stop,(...args)=>stages.push(args),()=>{});
    assert.ok(value);
    assert.deepEqual(calls.map(c=>[c.url,c.auth,c.body.model]),[[path,false,'local'],[path,false,kind]]);
    assert.ok(stages.some(args=>args[0]==='retrying' && args[5].to===kind));
  }
});

test('different regional endpoints keep one invalid credential out of all future attempts',async()=>{
  const first=route('A',{source:'vertexai',region:'one',regions:['two','three'],initialKey:'active'});
  const session=createRouteSession(async()=>[first,route('B')],{});
  await session.failed({disposition:'credential',outcome:'error',reason:'connection-failure',delay:0},stop);
  assert.equal(session.current.connection.name,'B');
});

test('an explicit admission rejection can move native external tools; their reply is delivered once',async()=>{
  const ext={type:'function',function:{name:'external',parameters:{type:'object',properties:{}}}};
  for (const stream of [false,true]) {
    const h=main([route('A'),route('B')],(_,n)=>n===1 ? Response.json({error:{message:'Unauthorized'}},{status:401}) :
      stream ? frames([{choices:[{index:0,delta:{tool_calls:[{index:0,id:'once',type:'function',
        function:{name:'external',arguments:'{}'}}]},finish_reason:'tool_calls'}]}]) : answer('ok'));
    const r=await h.run({stream,tools:[ext],tool_choice:'auto'});
    assert.match(await r.text(),stream?/once/:/ok/);
    assert.equal(h.calls.length,2);
    assert.deepEqual(h.calls[1].tools,[ext]);
  }
});

test('an unknown delivery or an error after output never replays an external tool turn',async()=>{
  const ext=[{type:'function',function:{name:'external'}}];
  const h=main([route('A'),route('B')],()=>{throw TypeError('network after sending');});
  await assert.rejects(h.run({tools:ext}),TypeError);
  assert.equal(h.calls.length,1);
  const interrupted=main([route('A'),route('B')],()=>frames([{choices:[{index:0,delta:{tool_calls:[{
    index:0,id:'already-run',function:{name:'external',arguments:'{}'}}]}}]}, {error:{code:429}}]));
  assert.match(await (await interrupted.run({stream:true,tools:ext})).text(),/already-run/);
  assert.equal(interrupted.calls.length,1);
});

test('a Cohere streaming backup delivers its native content-delta to an OpenAI-format original',async()=>{
  const h=main([route('A'),route('B',{source:'cohere'})],(_,n)=>n===1 ? temporary(503) :
    frames([{type:'content-delta',delta:{message:{content:{text:'recovered'}}}},{type:'message-end',delta:{finish_reason:'COMPLETE'}}]));
  const response=await h.run({stream:true});
  const packets=(await response.text()).split('\n\n').filter(s=>s.startsWith('data: {')).map(s=>JSON.parse(s.slice(6)));
  assert.equal(packets.map(p=>p.choices?.[0].delta.content).join(''),'recovered');
  assert.equal(h.calls.length,2);
});

test('cancel during an in-flight backup discards its late reply and never starts the next connection',async()=>{
  let release, notifySent;
  const sent=new Promise(resolve=>{notifySent=resolve;});
  const slow=new Promise(resolve=>{release=resolve;});
  const h=main([route('A'),route('B'),route('C')],async(_,n,signal)=>{
    if(n===1)return temporary(429);
    assert.equal(n,2);
    notifySent(signal);
    await slow;
    return answer('late');
  });
  let cancel;
  const pending=h.run({},undefined,r=>{if(r.cancelWait)cancel=r.cancelWait;});
  const signal=await sent;
  cancel();
  assert.equal(signal.aborted,true);
  release();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(h.calls.length,2);
});

test('a multi-candidate admission failure skips a source that drops n and preserves both candidates on the next route',async()=>{
  const h=main([route('A'),route('B',{source:'vertexai'}),route('C')],(_,n)=>n===1?
    Response.json({error:{code:401}},{status:401}):Response.json({choices:[
      {index:0,message:{content:'one'}},{index:1,message:{content:'two'}}]}));
  const result=await (await h.run({n:2})).json();
  assert.deepEqual(h.calls.map(c=>[c.model,c.n]),[['A',2],['C',2]]);
  assert.deepEqual(result.choices.map(c=>c.message.content),['one','two']);
});

test('a first SSE authentication/limit frame can move externally declared tools only after gateway completion',async()=>{
  for(const status of [401,429]) {
    let finish;
    const busy=new ReadableStream({start(out){
      out.enqueue(new TextEncoder().encode('data: '+JSON.stringify({error:{code:status}})+'\r\n\r\n'));
      finish=()=>{out.enqueue(new TextEncoder().encode('data: [DONE]\r\n\r\n'));out.close();};
    }});
    const h=main([route('A'),route('B')],(_,n)=>n===1?new Response(busy,{headers:{'content-type':'text/event-stream'}}):
      frames([{choices:[{index:0,delta:{tool_calls:[{index:0,id:'delivered-once',function:{name:'external',arguments:'{}'}}]},finish_reason:'tool_calls'}]}]));
    const ret=await h.run({stream:true,tools:[{type:'function',function:{name:'external'}}]});
    assert.equal(h.calls.length,1);
    const data=ret.text();
    await new Promise(resolve=>setTimeout(resolve,3));
    assert.equal(h.calls.length,1);
    finish();
    const wire=await data;
    assert.equal((wire.match(/delivered-once/g)||[]).length,1);
    assert.doesNotMatch(wire,/"error"/);
    assert.equal(h.calls.length,2);
  }
});

test('a first error frame followed by tool data is handed back to the native parser without replay',async()=>{
  const h=main([route('A'),route('B')],()=>frames([{error:{code:429}},{choices:[{index:0,delta:{
    tool_calls:[{index:0,id:'late-tool',function:{name:'external',arguments:'{}'}}]}}]}]));
  const ret=await h.run({stream:true,tools:[{type:'function',function:{name:'external'}}]});
  assert.match(await ret.text(),/late-tool/);
  assert.equal(h.calls.length,1);
});

test('successful first tool stream data is visible before EOF and leaves routes unopened',async()=>{
  let finish;
  const early=new ReadableStream({start(out){
    out.enqueue(new TextEncoder().encode('data: {"choices":[{"index":0,"delta":{"content":"visible now"}}]}\n\n'));
    finish=()=>{out.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));out.close();};
  }});
  const h=main([route('A'),route('B')],()=>new Response(early,{headers:{'content-type':'text/event-stream'}}));
  const ret=await h.run({stream:true,tools:[{type:'function',function:{name:'external'}}]});
  const reader=ret.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value),/visible now/);
  assert.equal(h.resolutions(),0);
  finish();
  while(!(await reader.read()).done) {}
});

test('ordinary streaming reaches ST before EOF, exactly once, with exact native frames',async()=>{
  let end;
  const A=': keepalive\r\n\r\ndata: {"choices":[{"index":0,"delta":{"content":"开门。"}}],"extra":"原始"}\r\n\r\n';
  const B='data: {"choices":[{"index":0,"delta":{"content":"然后。"},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\r\n\r\n';
  const h=main([route('A'),route('B')],()=>new Response(new ReadableStream({start(out){
    out.enqueue(new TextEncoder().encode(A)); end=()=>{out.enqueue(new TextEncoder().encode(B));out.close();};
  }}),{headers:{'content-type':'text/event-stream'}}));
  const reader=(await h.run({stream:true})).body.getReader();
  let wire=new TextDecoder().decode((await reader.read()).value);
  assert.equal(wire,A);
  assert.equal(h.resolutions(),0);
  end();
  for (;;) {const row=await reader.read();if(row.done)break;wire+=new TextDecoder().decode(row.value);}
  assert.equal(wire,A+B);
  assert.equal(h.calls.length,1);
});

test('published text can only be extended by a continuation, and a failed continuation keeps the original floor',async()=>{
  const chunk=(text,end)=>({choices:[{index:0,delta:{content:text},finish_reason:end}]});
  for(const valid of [true,false]){
    const h=main([route('A'),route('B')],(_,n)=>n===1?frames([chunk('已经显示。','length')]):frames([chunk(valid?'接着显示。':'已经显示。','stop')]));
    const wire=await(await h.run({stream:true})).text();
    assert.equal((wire.match(/已经显示。/g)||[]).length,1);
    assert.equal(wire.includes('接着显示。'),valid);
    assert.deepEqual(h.calls.map(c=>c.model),['A','A']);
    assert.equal(h.calls[1].messages.at(-2).content,'已经显示。');
  }
});

test('only a matching standalone apology prefix is held; normal output following that prefix is handed off before EOF',async()=>{
  let finish, suffix;
  const f=piece=>'data: '+JSON.stringify({choices:[{index:0,delta:{content:piece}}]})+'\n\n';
  const h=main([route('A')],()=>new Response(new ReadableStream({start(out){
    out.enqueue(new TextEncoder().encode(f('抱歉')));
    suffix=()=>out.enqueue(new TextEncoder().encode(f('，我们关门了。')));
    finish=()=>{out.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));out.close();};
  }}),{headers:{'content-type':'text/event-stream'}}));
  let received=false;
  const response=h.run({stream:true}).then(result=>{received=true;return result;});
  await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(received,false);
  suffix();
  const reader=(await response).body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value),/我们关门了/);
  finish();
  while(!(await reader.read()).done) {}
});

test('multimodal fallback skips text-only routes and retains all source media parts on a capable target',async()=>{
  const model='gemini-2.5-flash';
  const msg={role:'user',content:['image','audio','video'].map(kind=>({type:kind+'_url',[kind+'_url']:{url:'data:'+kind+'/test;base64,AAAA'}}))};
  const h=main([route('A',{source:'vertexai',model}),route('Claude',{source:'claude',model:'claude-sonnet-4'}),
    route('Gemini',{source:'makersuite',model})],(_,n)=>n===1?temporary(401):answer('all parts'));
  await(await h.run({model,chat_completion_source:'vertexai',custom_url:undefined,messages:[msg]})).text();
  assert.deepEqual(h.calls.map(x=>x.chat_completion_source),['vertexai','makersuite']);
  assert.deepEqual(h.calls[1].messages,[msg]);
});

test('image output and historical thought signatures skip incompatible models while retaining same-model native requests',async()=>{
  const {verifyTransfer}=require('../.test-build/retry-routing-engine.js');
  const base={chat_completion_source:'vertexai',model:'gemini-3.1-flash-image-preview',request_images:true,
    request_image_resolution:'4K',messages:[{role:'user',content:'photo'}]};
  assert.throws(()=>verifyTransfer(base,{...base,model:'gemini-2.5-pro'}),/图像/);
  assert.throws(()=>verifyTransfer(base,{...base,model:'gemini-2.5-flash-image'}),/图像/);
  assert.doesNotThrow(()=>verifyTransfer(base,{...base,vertexai_region:'global'}));
  const signed={...base,request_images:false,messages:[{role:'assistant',signature:'example',content:'prior'}]};
  assert.throws(()=>verifyTransfer(signed,{...signed,model:'gemini-2.5-flash'}),/签名/);
  assert.doesNotThrow(()=>verifyTransfer(signed,{...signed,vertexai_region:'global'}));
});

test('plain, owned tool and escaped replies all stream under three state engines; the merged tail stays behind the stable narrative',{timeout:3000},async()=>{
  const enc=new TextEncoder(), d=new TextDecoder();
  for(const mode of ['plain','tool','encoded']){
    let release;
    const frame=delta=>'data: '+JSON.stringify({choices:[{index:0,delta}]})+'\n\n';
    const prefix='<story_scene>她打开门。';
    const tail='街上亮了。</story_scene><status>私有增量</status>';
    const stub=[0,0,0].map((_,i)=>messages=>({messages,finish(text){seen[i]++;return text.replace('私有增量', '状态已合并');}}));
    const seen=[0,0,0];
    const h=main([route('A')],()=>new Response(new ReadableStream({start(out){
      const intro=mode==='plain'?{content:prefix}:mode==='encoded'?{content:encodeUnicode(prefix).slice(0,-1)}:
        {tool_calls:[{index:0,function:{name:'MieMie_reply',arguments:'{"text":"'+prefix}}]};
      out.enqueue(enc.encode(frame(intro)));
      release=()=>{
        const end=mode==='plain'?{content:tail}:mode==='encoded'?{content:encodeUnicode(tail).slice(1)}:
          {tool_calls:[{index:0,function:{arguments:tail+'"}'}}]};
        out.enqueue(enc.encode(frame(end)+'data: '+JSON.stringify({choices:[{index:0,delta:{},finish_reason:mode==='tool'?'tool_calls':'stop'}],usage:{total_tokens:6}})+'\n\ndata: [DONE]\n\n'));out.close();
      };
    }})));
    const ret=await h.run({stream:true},undefined,undefined,{affinity:stub[0],status:stub[1],worldReport:stub[2],
      toolReply:mode==='tool',reply:mode==='encoded'?'encoded':undefined});
    const reader=ret.body.getReader();
    let out=d.decode((await reader.read()).value);
    assert.match(out,/她打开门/);
    assert.deepEqual(seen,[0,0,0]);
    release();
    for(;;){const row=await reader.read();if(row.done)break;out+=d.decode(row.value);}
    assert.doesNotMatch(out,/私有增量|tool_calls/);
    assert.equal((out.match(/她打开门/g)||[]).length,1);
    assert.match(out,/状态已合并/);
    assert.match(out,/total_tokens/);
    assert.deepEqual(seen,[1,1,1]);
  }
});

test('switching chats after the first native event aborts the original reader before a late chunk can be returned',async()=>{
  let next, valid=true, stopped=false;
  const frame=text=>'data: '+JSON.stringify({choices:[{index:0,delta:{content:text}}]})+'\n\n';
  const h=main([route('A')],()=>new Response(new ReadableStream({
    start(out){out.enqueue(new TextEncoder().encode(frame('当前聊天')));next=()=>out.enqueue(new TextEncoder().encode(frame('迟到的数据')));},
    cancel(){stopped=true;}
  })));
  const reader=(await h.run({stream:true},undefined,undefined,{valid:()=>valid})).body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value),/当前聊天/);
  valid=false;next();
  await assert.rejects(reader.read(),{name:'AbortError'});
  assert.equal(stopped,true);
  assert.equal(h.calls.length,1);
});

test('a late explicit error keeps earlier text once with enabled state engines and hides private provider detail',async()=>{
  const once='后续错误前的正文。';
  const h=main([route('A'),route('B')],()=>frames([{choices:[{index:0,delta:{content:once}}]},{error:{code:400,message:'PRIVATE-DETAIL'}}]));
  const state=messages=>({messages,finish:v=>v});
  const wire=await(await h.run({stream:true},undefined,undefined,{affinity:state,status:state,worldReport:state})).text();
  assert.equal(wire.split(once).length,2);
  assert.match(wire,/"error"/);
  assert.doesNotMatch(wire,/PRIVATE-DETAIL/);
  const packet=wire.split('\n\n').filter(s=>s.startsWith('data: {')).map(s=>JSON.parse(s.slice(6))).find(p=>p.error);
  const final={...h.reports.at(-1),noticeFinal:true,notificationId:1};
  assert.equal(final.mainTextDelivered,true);
  assert.equal(packet.error.message,noticeEvent(final).detail);
  assert.equal(packet.error.message,projectReplyNoticeState(final).channels[0].problem.detail);
  assert.match(packet.error.message,/HTTP 400.*已显示的正文保留在当前回复中.*核对这条连接的请求参数.*续写/);
  assert.equal(h.calls.length,1);
});

test('a rejected request with no displayed text suggests correcting the request and regenerating',async()=>{
  const h=main([route('A')],()=>Response.json({error:{code:400,message:'PRIVATE-DETAIL'}},{status:400}));
  const response=await h.run({stream:true});
  const detail=(await response.json()).error.message;
  assert.equal(h.reports.at(-1).mainTextDelivered,false);
  assert.match(detail,/HTTP 400.*本轮没有显示正文.*核对这条连接的请求参数.*重新生成/);
  assert.doesNotMatch(detail,/已显示的正文保留|续写|PRIVATE-DETAIL/);
  const draft=noticeFailure({...h.reports.at(-1),partialText:'保存在本地的草稿'}).detail;
  assert.match(draft,/暂存在通知中心.*尚未显示正文/);
  assert.doesNotMatch(draft,/已显示的正文保留|保存在本地的草稿/);
});

test('a held prefix returned in the same native SSE response counts only if it precedes its error',async()=>{
  const text={choices:[{delta:{content:'抱歉'}}]},error={error:{code:400,message:'PRIVATE-DETAIL'}};
  for(const first of [true,false]){
    const h=main([route('A')],()=>frames(first?[text,error]:[error,text]));
    const wire=await(await h.run({stream:true})).text();
    assert.equal(h.reports.at(-1).mainTextDelivered,first);
    assert.match(wire,first?/已显示的正文保留在当前回复中/:/尚未显示正文|没有显示正文/);
    assert.doesNotMatch(wire,/PRIVATE-DETAIL/);
  }
});

test('an ongoing continuation reports whether its original text was already displayed',async()=>{
  for (const stream of [true,false]) {
    let unblock,ready;
    const started=new Promise(resolve=>{ready=resolve;});
    const h=main([route('A')],(_,i)=>{
      if(i===1) return stream ? frames([{choices:[{delta:{content:'已收到前段。'},finish_reason:'length'}]}]) :
        Response.json({choices:[{message:{content:'已收到前段。'},finish_reason:'length'}]});
      ready();
      return new Promise(resolve=>{unblock=()=>resolve(stream ? frames([{choices:[{delta:{content:'这是尾段。'},finish_reason:'stop'}]}]) : answer('这是尾段。'));});
    });
    const response=h.run({stream});
    await started;
    try {
      const state=projectReplyNoticeState(h.reports.at(-1),{features:{autoRetry:{}}});
      const channel=state.channels[0];
      assert.equal(channel.phase,'continuing');
      assert.equal(channel.state,'running');
      assert.match(channel.problem.detail,/正在从断点自动接写/);
      assert.match(channel.problem.detail,stream?/已显示的正文保留在当前回复中/:/本轮回复尚未显示正文/);
      assert.doesNotMatch(channel.problem.detail,/重新生成|选择「续写」/);
    } finally { unblock(); await (await response).text(); }
  }
});

test('a fallback records only the actual reply/selected swipe and its returned signature; native tool records match by array identity',async()=>{
  const {bindRetryOrigin,captureRetryOrigin}=require('../.test-build/retry-reply-origin.js');
  const origin={source:'vertexai',model:'gemini-test',tools:new Map(),valid:()=>true};
  captureRetryOrigin(origin,{candidates:[{content:{parts:[{text:'done',thoughtSignature:'fake-signature'},
    {functionCall:{id:'call_1',name:'weather'},thoughtSignature:'fake-tool' }]}}]});
  const old={mes:'previous',extra:{api:'custom',model:'old'}},user={is_user:true,mes:'q'};
  const chat=[old,user],bind=bindRetryOrigin(chat,'normal');bind.select(origin);
  bind.received(0,'normal');
  const next={mes:'done',extra:{api:'custom',model:'active'},swipe_id:0,swipe_info:[{extra:{}}]};
  chat.push(next);bind.received(2,'normal');
  assert.deepEqual(old.extra,{api:'custom',model:'old'});
  assert.deepEqual(next.extra,{api:'vertexai',model:'gemini-test',reasoning_signature:'fake-signature'});
  assert.deepEqual(next.swipe_info[0].extra,next.extra);
  const tools=[{id:'call_1'}],system={is_system:true,extra:{tool_invocations:tools}};
  chat.push(system);
  bind.performed([...tools]);assert.equal(system.extra.api,undefined);
  bind.performed(tools);assert.equal(system.extra.model,'gemini-test');assert.equal(tools[0].signature,'fake-tool');
  const re=[old,user,next],sw=bindRetryOrigin(re,'swipe');sw.select(origin);
  next.swipe_info.push({extra:{}});next.swipe_id=1;next.mes='new visible reroll';
  const oldVariant={...next.swipe_info[0].extra};sw.received(2,'swipe');
  assert.deepEqual(next.swipe_info[0].extra,oldVariant);assert.equal(next.swipe_info[1].extra.api,'vertexai');
  const cont=bindRetryOrigin(re,'continue');cont.select({...origin,valid:()=>false,model:'wrong'});
  next.mes+=' later';cont.received(2,'continue');assert.equal(next.extra.model,'gemini-test');
});

test('the main generate entry captures a Gemini backup signature even when an OpenAI parser displays the reply',async()=>{
  const origins=[];
  const h=main([route('A'),route('B',{source:'vertexai',model:'gemini-test'})],(_,n)=>n===1?temporary(401):
    frames([{candidates:[{content:{parts:[{text:'backup text',thoughtSignature:'fixture-sig'}]},finishReason:'STOP'}]}]));
  const r=await h.run({stream:true},undefined,undefined,{onRetryOrigin:o=>o&&origins.push(o)});
  const wire=await r.text();assert.match(wire,/backup text/);
  assert.ok(origins.some(o=>o.source==='vertexai'&&o.model==='gemini-test'&&o.signature==='fixture-sig'));
});

test('the original Gemini parser reads the published prefix once after OpenAI streaming fallback with state engines',async()=>{
  const h=main([route('A',{source:'vertexai'}),route('B')],(_,n)=>n===1?temporary(401):frames([
    {choices:[{index:0,delta:{content:'早已显示。'}}]},{choices:[{index:0,delta:{content:'末尾。'},finish_reason:'stop'}]}]));
  const state=messages=>({messages,finish:v=>v});
  const wire=await(await h.run({stream:true,chat_completion_source:'vertexai'},undefined,undefined,{affinity:state})).text();
  const content=wire.split('\n\n').filter(f=>f.startsWith('data: {')).map(f=>JSON.parse(f.slice(6))).map(p=>(p.candidates?.[0]?.content?.parts??[]).filter(x=>!x.thought).map(x=>x.text||'').join('')).join('');
  assert.equal(content,'早已显示。末尾。');
});
