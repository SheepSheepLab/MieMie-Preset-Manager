// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chatLogKey, createContextLog } = require('../.test-build/context-log.js');
const { logSources, projectDispatch, logTotal } = require('../.test-build/context-log-content.js');
const { compact } = require('../.test-build/prompt-usage-chart.js');
const { volatileLog } = require('../.test-build/context-log-store.js');
const { createChatTransport } = require('../.test-build/unicode-chat.js');

const chat = (id = 'A') => ({
  chatId: id, characterId: 0, characters:[{avatar:'actor.png'}], chatMetadata:{ integrity:'keep-me' },
  chat:[{is_user:true,mes:'玩家 沿河走',send_date:2205}],
});
const system = (content,identifier) => ({role:'system',content,identifier,tokens:16});
const packet = (messages,more={}) => ({messages,continuation:false,unicode:false,model:'mock',...more});

test('log totals sum the final blocks, distinguish estimates and format large counts like the usage ring',()=>{
  assert.deepEqual(logTotal([]),{value:0});
  assert.deepEqual(logTotal([{text:'',tokens:7},{text:'正文',tokens:24}]),{value:31});
  assert.deepEqual(logTotal([{text:'',tokens:7},{text:'正文'},{text:''}]),{value:9,estimate:true});
  assert.deepEqual([0,999,34789,999949,999950,1000000,1234567].map(compact),
    ['0','999','34.8k','999.9k','1.0M','1.0M','1.2M']);
});

test('each send keeps its own summary, retries reuse it, and a continuation counts only its new packet',async()=>{
  const ctx=chat(), log=createContextLog({},()=>ctx);
  const record=log.observe(ctx,'normal',{raw:'行路',before:0});
  const messages=[{role:'user',content:'海风'}];
  record(packet(messages));
  record(packet(messages,{model:'second'}));
  record(packet([...messages,{role:'assistant',content:'穿过码头。'}],{continuation:true}));
  const {scope,rows}=await log.list();
  assert.equal(rows.length,1);
  const {sends,id}=rows[0];
  assert.deepEqual(sends.map(send=>[send.packet,send.total]),[[0,{value:2,estimate:true}],[0,{value:2,estimate:true}],[2,{value:7,estimate:true}]]);
  for (const send of sends) assert.deepEqual(send.total,logTotal(await log.read(scope,id,send.packet)));
  log.dispose();
});

test('log keys isolate avatars, recreated files, groups and branches while ignoring preset and actor order',()=>{
  const c=chat();
  const key=chatLogKey(c);
  assert.equal(chatLogKey({...c,characterId:1,characters:[{},...c.characters],preset:'new'}),key);
  assert.equal(new Set([c,{...c,characters:[{avatar:'second.png'}]},chat('branch'),{...c,groupId:'G'},
    {...c,chatMetadata:{integrity:'recreated'}}].map(chatLogKey)).size,5);
  assert.equal(chatLogKey({...c,groupId:'G'}),chatLogKey({...c,groupId:'G',characterId:10}));
  assert.equal(chatLogKey({...c,characters:[]}), '');
});
test('rolling five evicts every attached body and keeps roll/swipe independent; late replies do not resurrect a round',async()=>{
  const db=volatileLog();
  const append=(chat,id,kind,first=true,blocks=[{text:kind}])=>db.append(chat,{
    round:String(id),first,title:first&&kind==='发送'?'{{user}} 原输入 '+id:'',input:kind==='发送'?String(id):'4',
    send:{at:id,kind},blocks,
  });
  for (let id=1;id<=4;id++)await append('a',id,'发送');
  await append('b',1,'发送');
  await append('a',5,'重新生成');
  await append('a',5,'重试',false);
  await append('a',5,'接写',false);
  assert.equal((await db.list('a'))[0].sends.length,3);
  assert.equal((await db.list('a'))[0].title,'{{user}} 原输入 4');
  await append('a',6,'滑动生成');
  await append('a',7,'接写');
  assert.deepEqual((await db.list('a')).map(r=>r.id),['6','5','4','3','2']);
  assert.equal((await db.list('a'))[0].sends.length,2);
  assert.equal((await db.list('a'))[0].title,'{{user}} 原输入 4');
  assert.equal(await db.read('a','1',0),undefined);
  await append('a',1,'重试',false);
  assert.equal(await db.read('a','1',1),undefined);
  for(let id=8;id<=11;id++)await append('a',id,'发送');
  for(let i=0;i<3;i++)assert.equal(await db.read('a','5',i),undefined);
  assert.deepEqual(await db.read('b','1',0),[{text:'发送'}]);
});

test('original composer and actual dispatched text stay separate; a draft or a preview never creates a row',async()=>{
  let ctx=chat();
  const log=createContextLog({},()=>ctx);
  const first=log.observe(ctx,'normal',{raw:'  {{user}} 沿河走\n',before:0});
  assert.deepEqual((await log.list()).rows,[]);
  const messages=[{role:'user',content:ctx.chat[0].mes}];
  first(packet(messages));first(packet(messages,{model:'backup'}));
  const second=log.observe(ctx,'regenerate',{raw:'UNSENT DRAFT',before:1});
  second(packet(messages));
  const list=await log.list();
  assert.deepEqual(list.rows.map(r=>r.title),['  {{user}} 沿河走\n','  {{user}} 沿河走\n']);
  assert.deepEqual(list.rows[1].sends.map(s=>[s.packet,s.model]),[[0,'mock'],[0,'backup']]);
  const entry=list.rows[0];
  assert.equal((await log.read(list.scope,entry.id,0))[0].text,'玩家 沿河走');
  ctx=chat('B');
  assert.deepEqual((await log.list()).rows,[]);
  assert.equal(await log.read(list.scope,entry.id,0),undefined);
  log.dispose();
});

test('continuing a regenerated opening groups every send even before the first user message',async()=>{
  const ctx={...chat(),chat:[{is_user:false,mes:'港口的钟响了。'}]};
  const log=createContextLog({},()=>ctx);
  const send=type=>log.observe(ctx,type,undefined)(packet([{role:'assistant',content:'港口的钟响了。'}]));
  send('swipe');send('continue');send('continue');
  send('regenerate');send('continue');
  const list=await log.list();
  assert.deepEqual(list.rows.map(r=>[r.title,r.sends.length]),[['重新生成',2],['滑动生成',3]]);
  log.dispose();
});

test('native role and content identify a source without labeling added, merged or overridden messages as preset',()=>{
  const native=[system('开场','main'),system('世界','worldInfoBefore'),system('角色','charDescription'),
    {role:'user',content:'正文',identifier:'chatHistory-2'},system('重写','override'),system('海边','chatHistory-1')];
  const manager={messages:{getCollection:()=>native},serviceSettings:{prompts:[{identifier:'main',name:'主提示词'},
    {identifier:'override'}]},overriddenPrompts:['override']};
  const blocks=projectDispatch(packet([system('导演'),...native,system('正文')]),
    logSources(manager,[{world:'雾港',content:'海边',comment:'沙滩'}]));
  assert.deepEqual(blocks.map(r=>r.section),[4,0,2,3,1,4,2,4]);
  assert.equal(blocks[1].label,'主提示词');assert.equal(blocks[1].tokens,16);
  assert.equal(blocks[0].tokens,undefined);
  assert.equal(blocks[6].label,'雾港 · 沙滩');
  manager.serviceSettings.squash_system_messages=true;
  assert.equal(logSources(manager)('system','开场',0).section,4);
});
test('native sent order skips empty macros and holes but keeps repeated blank prompts and tool calls in place',()=>{
  const group=(identifier,...items)=>({identifier,getCollection:()=>items});
  const messages=[
    group('missing',system('','missing')),,
    group('a',system('\n\n','a')),
    group('chatHistory',{role:'assistant',tool_calls:[{function:{name:'marker'}}]}),
    group('b',system('\n\n','b')),group('empty',system('','empty')),group('c',system('\n\n','c')),
  ];
  const manager={messages:{getCollection:()=>messages},serviceSettings:{prompts:['a','b','c'].map(id=>({identifier:id,name:id}))}};
  const blocks=projectDispatch(packet([system('\n\n'),{role:'assistant',tool_calls:[{function:{name:'marker'}}]},
    system('\n\n'),system('\n\n')]),logSources(manager));
  assert.deepEqual(blocks.map(x=>x.section),[0,4,0,0]);
  assert.deepEqual(blocks.filter(x=>x.section===0).map(x=>[x.label,x.text]),[['a','\n\n'],['b','\n\n'],['c','\n\n']]);
});
test('an exact single world match stays separate, a joint depth injection stays one history message',()=>{
  const rows=[system('条目一','chatHistory-1'),system('深度预设\n条目一\n条目二','chatHistory-2')];
  const source=logSources({messages:{getCollection:()=>[{identifier:'chatHistory',getCollection:()=>rows}]}},
    [{world:'场景',comment:'时间线',content:'条目一'},{world:'场景',comment:'天气',content:'条目二'}]);
  const blocks=projectDispatch(packet(rows),source);
  assert.deepEqual(blocks.map(b=>[b.section,b.label,b.text]),[[2,'场景 · 时间线','条目一'],[1,'历史中的插入提示',rows[1].content]]);
});
test('multimedia keeps text, attachment positions and tool names without binary, tool arguments, hidden reasoning, headers or signature',()=>{
  const m=[{ role:'user', content:[{type:'text',text:'<em>原文</em>'},{type:'image_url',image_url:{url:'secret'}},
    {type:'text',text:'后段'},{type:'input_audio',input_audio:{data:'secret'}}],reasoning:'secret', signature:'secret' },
    {role:'assistant',tool_calls:[{function:{name:'callExample',arguments:'secret'}}]},
    {role:'tool',content:'文件 data:image/png;base64,c2VjcmV0'}];
  const rows=projectDispatch(packet(m,{headers:{Authorization:'secret'}}),logSources());
  assert.deepEqual(rows.map(b=>b.text),['<em>原文</em>\n〔图片〕\n后段\n〔音频〕','〔调用 callExample〕','文件 〔媒体〕']);
  assert.doesNotMatch(JSON.stringify(rows),/secret|c2VjcmV0/);
});

const url='/api/backends/chat-completions/generate';
function harness(upstream) {
  const requests=[];
  const host={location:{href:'https://host.invalid/'},setTimeout,clearTimeout,fetch:async(_,init)=>{
    const body=JSON.parse(init.body);requests.push(body);return upstream(requests.length,body);
  }};
  const transport=createChatTransport(host);
  return { requests, async send(onDispatch,extra={},signal,messages=[{role:'user',content:'海风🐑'}]){
    const data={model:'test',type:'normal',chat_completion_source:'openai',stream:false,custom_include_headers:'NOT_IN_LOG',
      messages};
    transport.mark(data,{onDispatch,valid:()=>true,...extra});
    return host.fetch(url,{method:'POST',body:JSON.stringify(data),signal});
  }};
}
const ok=(content,finish_reason='stop')=>Response.json({choices:[{message:{content},finish_reason}]},
  {headers:{'Retry-After-Ms':'1'}});
test('a transformed preset retains its native name and the exact sent text, never its pre-edit tokens or body',async()=>{
  const {prepareAffinity}=require('../.test-build/affinity.js');
  const input='\n\n<memory_log_format>片段</memory_log_format>\n<affinity_format>\n<affinity>\n【本回合变动】\n保留规则。\n***\n💞好感: 0｜🤝信任: 0｜🔗关系: 路人\n</affinity>\n</affinity_format>';
  const manager={serviceSettings:{prompts:[{identifier:'format',name:'插入-功能相关'}]},
    messages:{getCollection:()=>[system(input,'format')]}};
  const ctx=chat(),log=createContextLog({},()=>ctx);
  const h=harness(()=>ok('船开了。'));
  let reported;
  const capture=log.observe(ctx,'normal',undefined,manager);
  await h.send(d=>{reported=d;capture(d);},{affinity:messages=>prepareAffinity(messages,[],undefined,()=>{})},
    undefined,[{role:'system',content:input}]);
  const sent=h.requests[0].messages[0].content;
  assert.notEqual(sent,input);
  const list=await log.list();
  const blocks=await log.read(list.scope,list.rows[0].id,0);
  assert.deepEqual(blocks,[{section:0,label:'插入-功能相关',role:'system',text:sent}]);
  assert.deepEqual(Object.keys(h.requests[0].messages[0]).sort(),['content','role']);
  // An unrecognized subsequent edit, even in the same slot, has no proof of origin.
  for(const row of [{role:'system',content:sent+'额外内容'},{role:'user',content:sent}]){
    assert.equal(projectDispatch({...reported,messages:[row]},logSources(manager))[0].section,4);
  }
  log.dispose();
});
test('tracing a known edit also works inside Unicode tool messages without assigning the tool wrapper to the preset',async()=>{
  const h=harness(()=>Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[
    {type:'function',function:{name:'MieMie_reply',arguments:JSON.stringify({text:'抵达。'})}},
  ]}}]}));
  const source=logSources({messages:{getCollection:()=>[system('旧提示','id')]},
    serviceSettings:{prompts:[{identifier:'id',name:'原条目'}]}});
  let rows;
  await h.send(d=>{rows=projectDispatch(d,source);},{toolReply:true,reply:'plain',
    director:async m=>[{...m[0],content:'新提示'}]},undefined,[{role:'system',content:'旧提示'}]);
  assert.deepEqual(rows.at(-1),{role:'system',text:'新提示',section:0,label:'原条目',nested:true});
  assert.ok(rows.slice(0,-1).every(b=>b.section===4));
  assert.doesNotMatch(JSON.stringify(rows),/旧提示/);
});
test('observe only final dispatch after director; identical retry and automatic continuation consume one round',async()=>{
  const c=chat(),log=createContextLog({},()=>c);
  const h=harness(n=>n===1?ok(''):n===2?ok('风起了，','length'):ok('船离开了码头。'));
  const capture=log.observe(c,'normal',{raw:'{{user}}',before:0});
  const sent=[];
  const response=await h.send(packet=>{sent.push(packet);capture(packet);},
    {director:async ms=>[{role:'system',content:'已插入的规划'},...ms],recovery:true,retryEmpty:true,waitForCompletion:true});
  assert.equal((await response.json()).choices[0].message.content,'风起了，船离开了码头。');
  assert.equal(h.requests.length,3);
  assert.deepEqual(sent.map(s=>s.messages),h.requests.map(r=>r.messages));
  assert.doesNotMatch(JSON.stringify(sent),/NOT_IN_LOG/);
  const list=await log.list();assert.equal(list.rows.length,1);
  const row=list.rows[0];
  assert.deepEqual(row.sends.map(s=>s.kind),['发送','重试','接写']);
  assert.deepEqual(row.sends.map(s=>s.packet),[0,0,2]);
  assert.equal((await log.read(list.scope,row.id,0))[0].text,'已插入的规划');
  assert.match((await log.read(list.scope,row.id,2)).at(-1).text,/继续本轮/);
  log.dispose();
});
test('tool relay and Unicode are readable in order; aborted sends stay out and observer failures never change native delivery',async()=>{
  const h=harness(()=>Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[
    {type:'function',function:{name:'MieMie_reply',arguments:JSON.stringify({text:'抵达。'})}},
  ]}}]}));
  let blocks;
  const res=await h.send(d=>{blocks=projectDispatch(d,logSources());},{toolReply:true,reply:'plain'});
  assert.equal((await res.json()).choices[0].message.content,'抵达。');
  assert.equal(blocks.at(-1).text,'海风🐑'); assert.ok(blocks.at(-1).nested);
  assert.ok(blocks.some(b=>b.role==='tool'));
  const h2=harness(()=>ok('保持原回复'));
  const aborted=new AbortController();aborted.abort();
  let dispatch=0;
  await assert.rejects(h2.send(()=>dispatch++,{},aborted.signal),{name:'AbortError'});
  assert.equal(dispatch,0);assert.equal(h2.requests.length,0);
  assert.equal((await (await h2.send(()=>{throw Error('storage');})).json()).choices[0].message.content,'保持原回复');
  assert.equal(h2.requests.length,1);
});
