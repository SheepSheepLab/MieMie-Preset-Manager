// SPDX-License-Identifier: GPL-3.0-or-later
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {inspectReply}=require('../.test-build/reply-reliability.js');
const {createRouteSession,createRetryWindows,classifyRouteFailure}=require('../.test-build/retry-routing-engine.js');
const {retryBackoff}=require('../.test-build/retry-diagnostics.js');
const {normalizeRetryRouting}=require('../.test-build/retry-settings.js');
const {preferGlobal}=require('../.test-build/vertex-retry-regions.js');
const {noticeRetry}=require('../.test-build/reply-notice-data.js');
const signal=new AbortController().signal;
const vertex={source:'vertexai',region:'us-central1',regionalMode:'standard',model:'gemini-2.5-flash',identity:'project1',name:'灯塔',keys:[]};
const backup={source:'custom',model:'A',identity:'endpoint2',name:'桔子',keys:[]};
const error=(fault,status=500,headers={})=>{
 const response=new Response('',{status,headers});
 return inspectReply({raw:'',packets:[{error:fault}],eventStream:false,complete:true,broken:false},response);
};
const limited=(id='GenerateContentRequestsPerMinutePerProjectPerModel',delay='12s')=>error({
  code:429,message:'You exceeded your current quota, please check your plan and billing details.',
  status:'RESOURCE_EXHAUSTED',details:[{violations:[{quotaId:id}]},{retryDelay:delay}]});
const temporary={disposition:'temporary',outcome:'rate-limit',reason:'rate-limit',delay:0};
test('temporary RPM/TPM, capacity and daily exhaustion on the same wrapped Vertex endpoint are distinct',()=>{
 for(const [quota,kind] of [['GenerateContentRequestsPerMinutePerProjectPerModel','rpm'],['GenerateContentInputTokensPerModelPerMinute','tpm'],['generate_content_tokens_per_minute','tpm'],['RequestsPerSecond','minute']]){
  const r=limited(quota);const step=classifyRouteFailure(r,500);
  assert.equal(step.disposition,'temporary');assert.equal(step.httpStatus,429);assert.equal(step.delay,12000);
  assert.equal(step.limitKind,kind);assert.equal(step.reason,'rate-limit');
 }
 const daily=limited('GenerateContentRequestsPerDayPerProjectPerModel');
 assert.equal(daily.outcome,'quota');assert.equal(daily.metadata.limitKind,'daily');
 assert.equal(classifyRouteFailure(daily,500).disposition,'credential');
 const billing=error({code:429,type:'insufficient_quota',message:'Check your billing details.',details:[{retryDelay:'15s'}]});
 assert.equal(billing.outcome,'quota');assert.equal(billing.metadata.limitKind,'billing');
 assert.equal(error({code:429,status:'RESOURCE_EXHAUSTED',message:'System at capacity'}).metadata.limitKind,'capacity');
 assert.equal(error({code:503,message:'Load balancer overloaded'}).outcome,'overloaded');
 assert.equal(error({code:400,message:'Cannot parse requests per minute'}).outcome,'error');
 const overflow=error({code:429,message:'Maximum context length exceeded'});
 assert.equal(classifyRouteFailure(overflow,429).disposition,'connection');
 assert.equal(classifyRouteFailure(overflow,429).fact,'context-capacity');
 assert.equal(classifyRouteFailure(error({code:429,message:'API key not valid.'}),429).disposition,'credential');
});
test('respect the longest valid provider delay and never reinterpret user content as an error',()=>{
 assert.equal(limited(undefined,'12.00002s').delay,12001);
 assert.equal(error({code:429,message:'Please retry in 12.345s.'}).delay,12345);
 assert.equal(error({code:429,message:'retry after 1900 ms'},429,{'retry-after':'1'}).delay,1900);
 assert.equal(error({code:429,retry_after_ms:3000,details:[{retryDelay:'2s'}]},429,{'retry-after':'1','retry-after-ms':'4000'}).delay,4000);
 assert.equal(error({code:429,retry_after_ms:0},429,{'x-should-retry':'false'}).deniesRetry,true);
 const text='You exceeded your current quota. Please retry in 12.345s.';
 const r=inspectReply({packets:[{choices:[{message:{content:text},finish_reason:'stop'}]}]},new Response());
 assert.equal(r.text,text);assert.equal(r.delay,0);assert.equal(r.outcome,'complete');
});
test('supported native global preferences preserve regional resources, unsupported models, proxies and custom connections',()=>{
 const request={chat_completion_source:'vertexai',vertexai_auth_mode:'full',model:vertex.model,vertexai_region:'us-central1'};
 for(const mode of [undefined,'native','smart'])assert.equal(preferGlobal(request,mode),false);
 assert.equal(preferGlobal(request,'global'),true);
 for(const extra of [{model:'a-custom-model'},{chat_completion_source:'custom'},{reverse_proxy:'https://proxy.invalid'},
   {cachedContent:'projects/a/locations/us-east1/cachedContents/123'},{cached_content:'projects/a/locations/us-west4/cachedContents/124'}])
   assert.equal(preferGlobal({...request,...extra},'global'),false);
 assert.equal(request.vertexai_region,'us-central1');
 const save=normalizeRetryRouting({director:{vertexPolicy:'global'},main:{vertexPolicy:'native'},polisher:{vertexPolicy:'smart'}});
 assert.deepEqual([save.main.vertexPolicy,save.director.vertexPolicy,save.polisher.vertexPolicy],['native','global','smart']);
 assert.equal(normalizeRetryRouting({main:{vertexPolicy:'invalid'}}).main.vertexPolicy,undefined);
});
test('use the chosen backup before sweeping the model deployment map, with jitter even on an alternate region',async()=>{
 const routes=createRouteSession(async()=>[vertex,backup],{});
 const first=await routes.failed(temporary,signal);
 assert.equal(routes.current.region,'global');assert.ok(first.delay>=750&&first.delay<=1000);
 assert.equal(first.detail.waitSource,'backoff');assert.equal(first.detail.fromRegion,'us-central1');
 const second=await routes.failed(temporary,signal);assert.equal(routes.current.connection,backup);
 assert.ok(second.delay>=1500&&second.delay<=2000);assert.equal(second.detail.backup,1);
 const cities=new Set();
 for(let i=0;i<30;i++){const next=await routes.failed(temporary,signal);assert.ok(!next.terminal);cities.add(routes.current.region);}
 assert.ok(cities.has('asia-northeast3')&&cities.size>=22);
 assert.ok(retryBackoff(9000)>=45000&&retryBackoff(9000)<=60000);
 const session=createRouteSession(async()=>[vertex],{});
 const r=await session.failed(classifyRouteFailure(limited(),500),signal);
 assert.equal(r.delay,12000);assert.equal(r.detail.waitSource,'provider');
 const event=noticeRetry({outcome:'rate-limit',phase:'retrying',retryRoute:r.detail,waitingUntil:Date.now()+12000,waitingSeconds:12,
    retryReason:'rate-limit',attempts:1});
 assert.match(event.detail,/每分钟请求/);
 assert.match(event.detail,/global/);assert.match(event.detail,/HTTP 429/);
 assert.match(event.detail,/按接口建议等待，12 秒后/);
});
test('deadline sharing is scoped to the same connection model credential and location, and released on disposal',async()=>{
 const windows=createRetryWindows();
 try{
  const target={connection:{...vertex,regions:[]},region:vertex.region,key:'a',index:0};
  windows.note(target,60000);windows.note(target,10);
  assert.ok(windows.remaining(target)>57000);
  for(const different of [{region:'global'},{key:'b'},{connection:{...vertex,model:'other'}},{connection:{...vertex,identity:'another'}}])
   assert.equal(windows.remaining({...target,...different}),0);
  for(const scope of ['main','director','polisher']){
   const r=createRouteSession(async()=>[{...target.connection,name:scope,initialKey:'a'}],{},windows);
   assert.equal(r.remaining(),0);
   const next=await r.failed({...temporary,delay:1},signal);
   assert.ok(next.delay>57000);assert.equal(next.detail.waitSource,'shared');
  }
  windows.dispose();assert.equal(windows.remaining(target),0);
 }finally{windows.dispose()}
});
