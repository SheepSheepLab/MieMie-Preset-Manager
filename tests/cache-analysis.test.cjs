// SPDX-License-Identifier: GPL-3.0-or-later
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {cacheMetrics,cachePercent,compareLogPrefix,previewChange}=require('../.test-build/cache-analysis.js');
const {inspectReply}=require('../.test-build/reply-reliability.js');
const {createContextLog}=require('../.test-build/context-log.js');
const {createChatTransport}=require('../.test-build/unicode-chat.js');
const {estimateBody}=require('../.test-build/prompt-usage.js');
const usage=(...packets)=>inspectReply({raw:'',packets,eventStream:true,complete:true,broken:false},new Response()).metadata;
const block=(text,extra={})=>({text,role:'system',section:0,...extra});

test('cache counters combine separated SSE counters, preserve zero and never turn omissions, invalid numbers or cold input into hits',()=>{
 for(const metadata of [
   usage({usageMetadata:{promptTokenCount:300,cachedContentTokenCount:75,totalTokenCount:600}}),
   usage({usage:{input_tokens:300}},{usage:{input_tokens_details:{cached_tokens:75}}}),
   usage({usage:{prompt_tokens:300,prompt_tokens_details:{cached_tokens:75}}},{usage:{total_tokens:1200}}),
   usage({usage:{prompt_tokens:300,prompt_cache_hit_tokens:75}}),
 ])assert.deepEqual(cacheMetrics(metadata),{input:300,hit:75,miss:225,rate:.25,conflict:false});
 const zero=usage({usageMetadata:{promptTokenCount:300,cachedContentTokenCount:0}});
 assert.deepEqual(cacheMetrics(zero),{input:300,hit:0,miss:300,rate:0,conflict:false});
 for(const n of [undefined,null,NaN,Infinity,'90',-1,.3,Number.MAX_SAFE_INTEGER+1]){
   const m=cacheMetrics(usage({usage:{prompt_tokens:300,prompt_tokens_details:{cached_tokens:n}}}));
   assert.equal(m.hit,undefined);assert.equal(m.rate,undefined);assert.equal(m.miss,undefined);
 }
 const invalid=cacheMetrics({inputTokens:100,cachedTokens:105});
 assert.ok(invalid.conflict);assert.equal(invalid.rate,undefined);assert.equal(invalid.miss,undefined);
 assert.equal(cacheMetrics({inputTokens:0,cachedTokens:0}).rate,undefined);
 assert.equal(cacheMetrics({cachedTokens:12}).miss,undefined);
 assert.deepEqual([undefined,0,.00001,.5,.8551,.99999,1].map(cachePercent),['—','0%','<0.1%','50%','85.5%','>99.9%','100%']);
});
test('compare the first changing character with the correct source even inside a world entry, without conflating later matches',()=>{
 const a=[block('开头',{tokens:20,label:'甲'}),block('时刻：2026-12-18\n海边',{section:2}),block('安全',{tokens:50})];
 const b=[block('开头',{tokens:18,label:'乙'}),block('时刻：2026-12-19\n海边',{section:2}),a[2]];
 const prefix='时刻：2026-12-1',n=estimateBody(prefix).value;
 const result=compareLogPrefix(a,b);
 assert.deepEqual(result,{reason:'text',index:1,offset:prefix.length,shared:{value:18+n,estimate:true},sections:[18,0,n,0,0],opaque:false});
 assert.deepEqual(previewChange(b[1],result.offset,false),{leading:prefix,changed:'9↵海边'});
 assert.equal(compareLogPrefix([block('🌇x')],[block('🌅x')]).offset,0);
 assert.equal(compareLogPrefix([block('快🦊a')],[block('快🦊b')]).offset,3);
 assert.equal(previewChange(block('🌊'.repeat(200)),19*2,false).changed.includes('�'),false);
 assert.equal(compareLogPrefix([block('1234')],[block('123')]).offset,3);
});
test('matching text alone does not bridge an identity, message boundary, envelope, or missing message',()=>{
 const a=[block('A',{tokens:15})],b=[block('B',{tokens:20})];
 for(const extra of [{role:'assistant'},{nested:true},{name:'other'}]){
  const diff=compareLogPrefix(a,[block('A',extra)]);
  assert.equal(diff.reason,'role');assert.equal(diff.shared.value,0);
 }
 assert.equal(compareLogPrefix(a,a).reason,'same');
 assert.equal(compareLogPrefix(a,[...a,...b]).reason,'added');
 assert.equal(compareLogPrefix([...a,...b],a).reason,'ended');
 assert.equal(compareLogPrefix(a,[block('A',{section:2,label:'条目',tokens:15})]).reason,'same');
 const protectedBlocks=[block('〔图片〕'),block('〔调用 test〕')];
 assert.equal(compareLogPrefix(protectedBlocks,protectedBlocks).opaque,true);
 assert.equal(compareLogPrefix([],[]).shared.value,0);
 const body='共同开头 🌙'.repeat(200000);
 const long=compareLogPrefix([block(body+'A')],[block(body+'B')]);
 assert.equal(long.offset,body.length);assert.equal(long.shared.value,estimateBody(body).value);
});
function fixture(){
 const current={chatId:'one',characterId:0,characters:[{avatar:'test.png'}],chat:[{is_user:true,mes:'你好',send_date:1}]};
 const api=createContextLog({},()=>current);
 return {current,api};
}
test('out-of-order cache receipts remain with each dispatch, including a same-body retry and continuation while viewing a different chat',async()=>{
 const {current,api}=fixture();
 const dispatch=api.observe(current,'normal',{raw:'原始输入',before:0});
 const packet={messages:[{role:'user',content:'你好'}],model:'M'};
 const a=dispatch(packet), b=dispatch(packet);
 const c=api.observe(current,'continue')({...packet,continuation:true});
 current.chatId='other';
 b({inputTokens:80,cachedTokens:0,secret:'not saved'});c({inputTokens:120,cachedTokens:30});
 a({inputTokens:60,cachedTokens:6});
 assert.equal((await api.list()).rows.length,0);
 current.chatId='one';
 const list=await api.list();
 assert.equal(list.rows.length,1);
 assert.deepEqual(list.rows[0].sends.map(s=>[s.kind,s.packet,s.usage]),[
   ['发送',0,{inputTokens:60,cachedTokens:6}],['重试',0,{inputTokens:80,cachedTokens:0}],['接写',2,{inputTokens:120,cachedTokens:30}]]);
 assert.equal(JSON.stringify(list).includes('not saved'),false);
 const delayed=api.observe(current,'swipe')(packet);
 for(let i=0;i<5;i++)api.observe(current,'normal')(packet);
 delayed({inputTokens:600,cachedTokens:500});
 const latest=await api.list();assert.equal(latest.rows.length,5);assert.equal(latest.rows.some(r=>r.sends.some(s=>s.usage)),false);
 api.dispose();
});
for(const stream of [true,false]) for(const managed of [true,false]) test('main '+(managed?'managed':'passive')+' cache receipt in '+(stream?'stream':'JSON')+' stays outside host reply and subsequent rounds',async()=>{
 const {current,api}=fixture();
 let count=0;
 const host={location:{href:'https://host.invalid'},fetch:async()=>{
  const content='正文'+ ++count;
  const usage=count===1?{prompt_tokens:300,prompt_tokens_details:{cached_tokens:35}}:undefined;
  return stream?new Response([{choices:[{delta:{content}}]},{choices:[{delta:{},finish_reason:'stop'}]},{choices:[],usage}]
    .map(p=>'data: '+JSON.stringify(p)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}}):
    Response.json({choices:[{message:{content},finish_reason:'stop'}],usage});
 }};
 const driver=createChatTransport(host);
 for(let i=1;i<=2;i++){
  const req={type:'normal',model:'mock',chat_completion_source:'openai',stream,messages:[{role:'user',content:'测试'}]};
  driver.mark(req,{valid:()=>true,recovery:managed,retryRateLimit:managed,waitForCompletion:managed,diagnose:true,progress:false,
    onDispatch:api.observe(current,'normal'),onReport:()=>{}});
  const response=await host.fetch('/api/backends/chat-completions/generate',{method:'POST',body:JSON.stringify(req)});
  assert.match(await response.text(),new RegExp('正文'+i));
  const list=await api.list();
  const last=list.rows[0].sends[0];assert.equal(last.usage?.cachedTokens,i===1?35:undefined);
  assert.equal(last.usage?.inputTokens,i===1?300:undefined);
 }
 assert.equal(count,2);
 driver.dispose();api.dispose();
});
