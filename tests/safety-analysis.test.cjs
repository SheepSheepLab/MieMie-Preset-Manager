// SPDX-License-Identifier: GPL-3.0-or-later
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {observeSafety,modelLabel} = require('../.test-build/safety-analysis.js');
const {describeSend,figures,fields} = require('../.test-build/safety-summary.js');
const {createContextLog,requestSelection} = require('../.test-build/context-log.js');
const {createChatTransport} = require('../.test-build/unicode-chat.js');
const {liveSlots,replySlot} = require('../.test-build/safety-floor.js');
const category = 'HARM_CATEGORY_HARASSMENT';
const rating = {category,probability:'LOW',probabilityScore:0.23,severity:'HARM_SEVERITY_NEGLIGIBLE',severityScore:0,blocked:false};
const prompt = {promptFeedback:{safetyRatings:[{category,probability:'MEDIUM'}]}};
const usage = {promptTokenCount:300,cachedContentTokenCount:0,candidatesTokenCount:14,
  thoughtsTokenCount:7,toolUsePromptTokenCount:5,totalTokenCount:326};
const send = {kind:'发送',at:100,model:'original-model'};
const output = (text,extras={})=>({candidates:[{index:0,content:{parts:[{text}]},...extras}]});
const show = (safety,index)=>describeSend({...send,safety},new Set(),index);
function replay(packets,options={},ending='complete',http=200) {
  let t=200,saved, writes=0;
  const api=observeSafety({source:'vertexai',started:t,stream:true,...options},record=>{saved=record;++writes},()=>t);
  api.header(http);
  for(const p of packets){t+=100;api.frame(p)}
  api.received();
  t+=800;
  api.end(ending);
  api.end('connection');
  assert.equal(writes,1);
  assert.equal(saved.elapsed,100*packets.length);
  return saved;
}
test('input, unindexed and non-contiguous output reports do not bleed; score only frames, zero, false, omitted, cumulative snapshots',()=>{
  const result=replay([
    {modelVersion:'gemini-x',...prompt},output('正文'),
    {candidates:[{index:7,safetyRatings:[{category,blocked:true}],finishReason:'SAFETY'}]},
    {candidates:[{index:0,safetyRatings:[rating]}]},
    {candidates:[{index:0,finishReason:'STOP'}],usageMetadata:{promptTokenCount:100}},
    {usageMetadata:usage},{usageMetadata:{cachedContentTokenCount:0}},
  ]);
  const a=show(result), b=show(result,7);
  assert.equal(a.status,'正常结束');assert.equal(b.status,'输出被拦截');
  assert.equal(a.version,'gemini-x');assert.equal(a.multi,true);
  assert.deepEqual(a.input[1],['MEDIUM',undefined,undefined,undefined,undefined,false]);
  assert.deepEqual(a.rating[1],['LOW',.23,'NEGLIGIBLE',0,false,false]);
  assert.equal(b.rating[1][4],true);assert.equal(b.rating[1][1],undefined);
  assert.deepEqual(figures(a),{input:300,output:14,thought:7,total:326,tool:5,cached:0});
  assert.deepEqual(figures(b),figures(a));
  assert.equal(a.first,200);assert.equal(a.speed,undefined);
  assert.equal(a.end,'STOP');assert.equal(a.rating[0],null);
  assert.equal(a.data.candidates[0].changes[0].frame,4);
  assert.equal(show(replay([{safetyRatings:[rating]}])).rating,undefined);
});
test('only real structured metadata, no leakage from thought, credentials, inline images, tools, refusal wording, errors or unrelated fields',()=>{
  const sensitive='PRIVATE-MUST-NOT-LEAK';
  const sequence=[{promptFeedback:{blockReasonMessage:sensitive,safetyRatings:[{...rating,debug:sensitive}]}},
    {modelVersion:'https://example.test/api?key='+sensitive,candidates:[{index:0,content:{parts:[
      {text:sensitive,thought:true},{functionCall:{args:{q:sensitive}}},{inlineData:{data:sensitive}}]}}]},
    {...output(sensitive),usageMetadata:{...usage,details:sensitive}}, {choices:[{index:1,message:{refusal:sensitive}}]},
    {error:{message:sensitive,code:429,trace:sensitive}}];
  const saved=replay(sequence);
  assert.doesNotMatch(JSON.stringify(saved),/PRIVATE/);
  assert.doesNotMatch(JSON.stringify(fields(show(saved))),/PRIVATE/);
  assert.equal(show(saved).first,300);
  for(const k of ['sk-abcd','Bearer sk-test','gemini?api_key=abc','https://x.test','AIzaExample','user:pass@host'])assert.equal(modelLabel(k),undefined);
  assert.equal(modelLabel('google/gemini-x:free'),'google/gemini-x:free');
});
test('changes are chronological, false never erases evidence of blocking; invalid and absent scores are not zero',()=>{
  const r={category,probabilityScore:1.1,blocked:true,severityScore:'0',probability:'HIGH'};
  const next={category,blocked:false,probabilityScore:.333333};
  const result=replay([r,r,next,next].map(a=>({candidates:[{safetyRatings:[a]}]})));
  const data=show(result);assert.equal(data.status,'输出被拦截');
  assert.deepEqual(data.rating[1],['HIGH',.333333,undefined,undefined,false,true]);
  assert.deepEqual(result.candidates[0].changes.map(x=>x.frame),[1,3]);
  assert.equal(result.candidates[0].changes[0].values.probabilityScore,undefined);
  assert.equal(data.input,undefined);
});
test('first visible streamed code points and throughput exclude thoughts, tools, whitespace and inline data; non-streaming has no TTFT',()=>{
  const seq=[{candidates:[{content:{parts:[{text:'思考',thought:true},{inlineData:{data:'ign'}}]}}]},output(' '),output('最初一段'),output('A🐑'),output('遊'),{usageMetadata:usage}];
  let result=show(replay(seq));assert.equal(result.first,300);assert.equal(result.speed,15);assert.equal(result.ms,600);
  result=show(replay(seq,{stream:false}));assert.equal(result.first,undefined);assert.equal(result.speed,undefined);
  const cumulative=['a','aa','aaa'].map(content=>({choices:[{message:{content}}]}));
  assert.equal(show(replay(cumulative)).speed,undefined);
});
test('classification never interprets prose or token differences; filters, errors, stop signals, and host projections have distinct origins',()=>{
  const cases=[
    [output('我无法回答。',{finishReason:'STOP'}),'正常结束'],
    [{promptFeedback:{blockReason:'PROHIBITED_CONTENT'}},'输入被拦截'],
    [output('已有部分',{finishReason:'SAFETY'}),'输出被拦截'],
    [output('正文',{finishReason:'MAX_TOKENS'}),'达到输出上限'],
    [output('正文',{finishReason:'RECITATION'}),'引用限制'],
    [output('正文',{finishReason:'SOMETHING_NEW'}),'结束原因不明'],
    [{choices:[{message:{refusal:'private'},finish_reason:'stop'}]},'模型拒绝作答'],
    [{choices:[{finish_reason:'content_filter',native_finish_reason:'SAFETY'}]},'接口报告过滤'],
    [{choices:[{finish_reason:'length'}]},'达到长度限制'],
    [{error:{code:429}},'上游 API 报错'],
    [output('你好'),'已收到正文'],
    [{},'结束原因不明'],
  ];
  for(const [p,status] of cases)assert.equal(show(replay([p])).status,status);
  const host=show(replay([{error:{message:'Google Vertex AI API returned no candidate\nPrompt was blocked due to : SAFETY'}}],{stream:false}));
  assert.equal(host.source,'酒馆转换');assert.equal(host.reason,undefined);assert.equal(host.status,'输入被拦截');
  assert.equal(show(replay([{error:true}],{},'complete',500)).status,'酒馆请求失败');
  for(const [k,label] of [['aborted','请求已中止'],['stopped','玩家已停止'],['connection','连接异常'],['incomplete','未收到完整回报']])
    assert.equal(show(replay([output('abc',{finishReason:'STOP'})],{},k)).status,label);
  const oa=show(replay([{usage:{prompt_tokens:13,completion_tokens:12,total_tokens:25,completion_tokens_details:{reasoning_tokens:2}}}],{source:'custom'}));
  assert.equal(oa.source,'中转回报');assert.equal(figures(oa).total,25);assert.equal(figures(oa).cached,undefined);
  assert.equal(show().status,'未记录安全分析');
});
test('same slot, different runs, native timestamps, inactive swipe, duplicate, delete, branch scope and request selection',()=>{
  const times={gen_started:new Date(800),gen_finished:new Date(1160),send_date:1030};
  const chat=[{is_user:true},{...times,mes:'ABC',swipe_id:0,swipes:['ABC'],swipe_info:[times]}];
  const slot=replySlot(chat,1);
  const check=c=>liveSlots(c,[{sends:[{slot}]}]).has(slot.stamp);
  assert.equal(check(JSON.parse(JSON.stringify(chat))),true);
  chat[1].swipe_id=1;chat[1].swipes.push('C');chat[1].gen_started=5555;
  assert.equal(check(chat),true);
  assert.equal(check([...chat,{...times}]),false);
  assert.equal(check([{is_system:true},...chat]),false);
  assert.equal(check([]),false);
  const sel=requestSelection();sel.sync('room-1');sel.choose('R',3);sel.candidate=8;
  sel.sync('room-1');assert.equal(sel.candidate,8);
  sel.sync('room-2');assert.equal(sel.attempt,-1);assert.equal(sel.row,'');assert.equal(sel.candidate,0);
});


const url='/api/backends/chat-completions/generate';
function setup(fetch) {
  const c={chatId:'test',chatMetadata:{integrity:'A'},characterId:0,characters:[{avatar:'a.png'}],
    chat:[{is_user:true,mes:'测试',send_date:5}]};
  const requests=[];
  const host={location:{href:'https://host.invalid/'},fetch:async (_,init)=>{
    requests.push(JSON.parse(init.body));return fetch(requests.length,init);
  },setTimeout,clearTimeout};
  const log=createContextLog(host,()=>c);
  const transport=createChatTransport(host);
  const fire=(body={},flags={},signal)=>{
    const req={type:'normal',model:'test',chat_completion_source:'vertexai',vertexai_auth_mode:'express',stream:true,
      messages:[{role:'user',content:'QA👋'}],custom_include_headers:'PRIVATE',...body};
    log.begin();
    transport.mark(req,{valid:()=>true,diagnose:true,onDispatch:log.observe(c,req.type),onReport:()=>{},...flags});
    return host.fetch(url,{method:'POST',body:JSON.stringify(req),signal});
  };
  return {c,log,fire,requests,dispose(){log.dispose();transport.dispose()}};
}
const sse=packets=>packets.map(x=>'data: '+JSON.stringify(x)+'\r\n\r\n').join('');
function bytes(text) {
  const raw=Buffer.from(text);
  return new Response(new ReadableStream({start(controller){
    for(let i=0;i<raw.length;i+=7)controller.enqueue(raw.subarray(i,i+7));
    controller.close();
  }}),{headers:{'Content-Type':'text/event-stream'}});
}
for (const stream of [true,false]) for(const auto of [false,true]) test('real wire observer, JSON/SSE, no clone added, retry '+auto+' streaming '+stream,async()=>{
  const packets=[prompt,output('测试内容·🐑'),{candidates:[{index:0,safetyRatings:[rating]}]},
    {candidates:[{index:0,finishReason:'STOP'}]},{usageMetadata:usage}];
  const raw=stream?sse(packets):JSON.stringify({...prompt,...output('测试内容·🐑',{safetyRatings:[rating],finishReason:'STOP'}),usageMetadata:usage});
  let clones=0;
  const h=setup(()=>{
    const r=stream?bytes(raw):new Response(raw,{headers:{'Content-Type':'application/json'}});
    const orig=r.clone.bind(r);r.clone=()=>{++clones;return orig()};return r;
  });
  try {
    const res=await h.fire({stream},{progress:true,recovery:auto,retryRateLimit:auto,waitForCompletion:auto});
    assert.equal(await res.text(),raw);
    assert.equal(clones,stream||auto?0:1);
    const row=(await h.log.list()).rows[0];
    assert.equal(row.sends.length,1);assert.equal(h.requests.length,1);
    const send=row.sends[0],m=describeSend(send,new Set());
    assert.equal(m.status,'正常结束');assert.equal(m.via,'Vertex AI Express');
    assert.equal(m.rating[1][3],0);assert.equal(m.rating[1][4],false);assert.equal(m.input[1][0],'MEDIUM');
    assert.equal(send.usage.inputTokens,300);assert.equal(m.data.usageMetadata.totalTokenCount,326);
    assert.equal(m.first!=null,stream);assert.doesNotMatch(JSON.stringify(row),/PRIVATE|测试内容/);
  } finally {h.dispose()}
});
test('passive failure, abort and player stop, chat changes, late arrival and retention follow the dispatch',async()=>{
  const h=setup(async n=>{
    if (n===1) throw new TypeError('private transport error');
    return bytes(sse([output('ABC',{finishReason:'STOP'})]));
  });
  try {
    await assert.rejects(h.fire(),TypeError);
    assert.equal((await h.log.list()).rows[0].sends[0].safety.ending,'connection');
    const ctl=new AbortController();
    await h.fire({}, {},ctl.signal);
    ctl.abort();h.log.stop();
    assert.equal((await h.log.list()).rows[0].sends[0].safety.ending,'stopped');
    const response=await h.fire();
    h.c.chatId='other';
    await response.text();
    h.log.received(0,'normal');
    assert.equal((await h.log.list()).rows.length,0);
    h.c.chatId='test';
    const first=(await h.log.list()).rows[0].sends[0];assert.equal(first.safety.ending,'complete');assert(!first.slot);
    const late=await h.fire();
    for(let i=0;i<5;i++)await (await h.fire()).text();
    const snapshot=await h.log.list();assert.equal(snapshot.rows.length,5);
    await late.text();
    assert.deepEqual(await h.log.list(),snapshot);
  }finally{h.dispose()}
});
test('a buffered retry, length and continuation each keep the actual reason and usage before host projection',async()=>{
  const h=setup(n=>Response.json({choices:[{message:{content:['','向前，','继续。'][n-1]},
    finish_reason:n===2?'length':'stop',native_finish_reason:n===2?'MAX_TOKENS':'STOP'}],usage:{prompt_tokens:n*100}},
    {headers:{'Retry-After-Ms':'1'}}));
  try {
    const res=await h.fire({stream:false,chat_completion_source:'openrouter'},
      {recovery:true,retryEmpty:true,waitForCompletion:true});
    assert.equal((await res.json()).choices[0].message.content,'向前，继续。');
    const records=await h.log.list();assert.equal(records.rows.length,1);
    const sends=records.rows[0].sends;assert.equal(sends.length,3);
    assert.deepEqual(sends.map(s=>s.kind),['发送','重试','接写']);
    assert.deepEqual(sends.map(s=>s.usage.inputTokens),[100,200,300]);
    assert.deepEqual(sends.map(s=>show(s.safety).status),['未观测到正文','达到输出上限','正常结束']);
  }finally{h.dispose()}
});

test('native non-streaming aliases appendFinal / normal bind to their actual generation; other kinds cannot claim the floor',async()=>{
  for(const [type,event] of [['continue','appendFinal'],['regenerate','normal'],['swipe','swipe']]) {
    const h=setup(()=>Response.json(output('回复',{finishReason:'STOP'})));
    try{
      await (await h.fire({type,stream:false})).text();
      h.c.chat.push({mes:'回复',gen_started:new Date(2200),gen_finished:new Date(5000),send_date:5000});
      h.log.received(1,'first_message');
      assert.equal((await h.log.list()).rows[0].sends[0].slot,undefined);
      h.log.ended();
      h.log.received(1,event);
      const snap=await h.log.list();assert.equal(snap.rows[0].sends[0].slot.floor,1);
      assert.equal(h.log.positions(snap.scope,snap.rows).size,1);
      h.c.chatId='branch';
      assert.equal(h.log.positions(snap.scope,snap.rows).size,0);
    }finally{h.dispose()}
  }
});
test('manual continue on an older swipe follows its real slot, not the newest round sharing the same user input',()=>{
  const {updateRounds}=require('../.test-build/context-log-store.js');
  const slot=i=>({floor:2,swipe:i,stamp:'time'+i});
  const previous=[1,0].map(i=>({id:'row'+i,title:'Hi',input:'same',at:i,sends:[{kind:'滑动生成',packet:0,slot:slot(i)}]}));
  const r=updateRounds(previous,{round:'new',input:'same',first:true,send:{kind:'接写',at:3},continueFrom:slot(0),blocks:[]});
  assert.equal(r.row.id,'row0');assert.deepEqual(r.keep.map(v=>v.sends.length),[1,2]);
  const selection=requestSelection();
  assert.equal(selection.current(r.keep).id,'row0');
  selection.choose('row1');
  assert.equal(selection.current(r.keep).id,'row1');
});

test('dual envelope preserves both finish fields without adding the same output twice; full Unicode scalar count',()=>{
  const text='abc'.repeat(5000)+'🌿a🌿🌿测';
  const twin=value=>({...output(value),choices:[{index:0,delta:{content:value}}]});
  const out=show(replay([twin('start'),twin(text),{...output('',{finishReason:'STOP'}),choices:[{index:0,finish_reason:'stop'}]}]));
  assert.equal(out.speed,Array.from(text).length*10);
  assert.equal(out.end,'STOP');assert.equal(out.compat,'stop');
});
