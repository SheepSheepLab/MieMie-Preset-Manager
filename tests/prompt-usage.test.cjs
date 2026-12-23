// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { bodyLength, estimateBody, usageFor, observePromptUsage, composition } = require('../.test-build/prompt-usage.js');
const { inspectReply } = require('../.test-build/reply-reliability.js');
const row = (identifier, content, enabled = true, marker = false, role = 'system') =>
  ({ prompt: { identifier, content, marker, role }, enabled, attached: true });

function tavern() {
  const events = new EventEmitter();
  const names = ['CHAT_CHANGED', 'OAI_PRESET_CHANGED_AFTER', 'WORLDINFO_SETTINGS_UPDATED', 'WORLD_INFO_ACTIVATED',
    'GENERATION_AFTER_COMMANDS', 'GENERATE_AFTER_DATA', 'GENERATION_STOPPED', 'GENERATION_ENDED'];
  const ctx = {
    chatId: 'chat-A', characterId: 0, mainApi: 'openai', characters: [{avatar: 'a.png'}],
    eventSource: events, eventTypes: Object.fromEntries(names.map(n => [n,n])),
    chatCompletionSettings: { preset_settings_openai: 'A' }, getTokenizerModel: ()=>'a',
    chatMetadata:{world_info:'chat'}, powerUserSettings:{ persona_description_lorebook:'persona' },
  };
  let unexpected=0, changes=0;
  const unavailable = () => { unexpected++;throw Error('must not read or mutate'); };
  const counts={first:12,chatHistory:819,worldInfoAfter:38,dialogueExamples:21};
  const pm={tokenUsage:890,tokenHandler:{getCounts:()=>counts},messages:{getCollection:()=>[
    {identifier:'first',getCollection:()=>[{content:'一次旅程',role:'system'}]},
    {identifier:'chatHistory',getCollection:unavailable},{identifier:'dialogueExamples',getCollection:unavailable},
    {identifier:'worldInfoAfter',getCollection:unavailable},
  ]}};
  const host={fetch:unavailable,SillyTavern:{getContext:()=>ctx},TavernHelper:{
    builtin:{promptManager:pm},getCharWorldbookNames:()=>({primary:'actor',additional:['second']}),
    getGlobalWorldbookNames:()=>['general','actor'], getWorldbook:unavailable, getPreset:unavailable,
    getTokenCount:unavailable,generate:unavailable,
  }};
  const observer=()=>observePromptUsage(host,()=>changes++);
  const start=(dry=false,kind='normal')=>events.emit('GENERATION_AFTER_COMMANDS',kind,{},dry);
  const activate=entries=>events.emit('WORLD_INFO_ACTIVATED',entries);
  const finish=(dry=false)=>events.emit('GENERATE_AFTER_DATA',{prompt:[]},dry);
  return { observer, pm, ctx, host, counts, events, start, activate, finish, unexpected:()=>unexpected,changes:()=>changes };
}

test('entry length uses the editor value including whitespace, emoji and line endings',()=>{
  for (const s of ['',' ','正文\r\n空行\r\n','🦄你好\r\n\r\n \t','\r\r\nx\n'])
    assert.equal(bodyLength(s),s.replace(/\r\n?/g,'\n').length);
  assert.deepEqual(estimateBody(''),{value:0});
  assert.deepEqual(estimateBody('森林🌲'),{value:Math.ceil(Buffer.byteLength('森林🌲')/3.35),estimate:true});
});

test('preset sum matches enabled authored prompts only; no extra reads or work for individual inactive counts',()=>{
  const t=tavern(), o=t.observer(), {assembly}=o.read('A'),cache=new Map();
  const rows=[row('first','一次旅程'),row('off','冷却中',false),row('dynamic','not counted',true,true),
    row('dialogueExamples','not counted'),row('chatHistory','not counted'),row('worldInfoAfter','not counted'),
    row('charDescription','not counted'),row('personaDescription','not counted'),row('empty',''),
    {...row('detached','未挂接'),attached:false}];
  const summary=usageFor(rows,assembly,cache);
  assert.equal(summary.active,8);assert.equal(summary.count,10);assert.equal(summary.chars,4);
  assert.equal(summary.preset.value,12);assert.equal(summary.preset.estimate,false);
  assert.equal(summary.lengths.get('off'),3);assert.equal(summary.lengths.get('dynamic'),undefined);
  assert.equal(summary.readings,undefined);assert.equal(cache.get('off').estimate,undefined);
  const details=usageFor(rows,assembly,cache,true);
  assert.equal(details.readings.get('off').estimate,true);assert.equal(details.readings.get('first').value,12);
  assert.equal(details.readings.has('dynamic'),false);
  assert.equal(t.unexpected(),0);assert.equal(assembly.total,890);
});

test('editing, changing role or toggling a row immediately replaces stale counts; deleted bodies are released',()=>{
  const t=tavern(),o=t.observer(),cache=new Map(),a=o.read('A').assembly;
  const r=row('first','一次旅程');
  for(const role of ['user','assistant']) {
    r.prompt.role=role;assert.ok(usageFor([r],a,cache).preset.estimate);
  }
  r.prompt.role='system';r.prompt.content='{{char}}走过了桥';
  let next=usageFor([r],a,cache);
  assert.deepEqual(next.preset,estimateBody(r.prompt.content));
  assert.equal(next.assembly.total,890);
  r.enabled=false;assert.equal(usageFor([r],a,cache).preset.value,0);
  r.enabled=true;r.prompt.content='一次旅程';
  assert.deepEqual(usageFor([r],a,cache).preset,{value:12,estimate:false});
  usageFor([],a,cache);assert.equal(cache.size,0);
});

test('actual hits are distinct per book/uid, do not retain text, and survive dry prompt previews',()=>{
  const t=tavern(),o=t.observer();
  assert.deepEqual([...o.read('A').configured().keys()],['actor','second','chat','persona','general']);
  assert.equal(o.read('A').actual,undefined);
  const original=Object.freeze({world:'actor',uid:0,comment:'功能',content:'草稿\r\n通过'});
  t.start();t.activate([original,original,{world:'general',uid:0,key:['触发词'],content:'夜晚'}]);t.finish();
  const a=o.read('A');assert.equal(a.assembly.origin,'本轮');
  assert.deepEqual(a.actual.get('actor').hits,[{title:'功能',length:5,tokens:estimateBody(original.content)}]);
  assert.equal(a.actual.get('general').hits[0].title,'触发词');assert.equal(a.actual.get('second').hits.length,0);
  t.start(true);t.activate([{world:'wrong',uid:9}]);t.pm.tokenUsage=922;t.finish(true);
  assert.equal(o.read('A').assembly.total,922);assert.equal(o.read('A').assembly.origin,'预览');
  assert.equal(o.read('A').actual,a.actual);assert.equal(t.unexpected(),0);
  t.start(false,'regenerate');t.finish();
  assert.equal(o.read('A').actual.get('actor').hits.length,0);
});

test('quiet jobs, stopped requests, mismatched presets, switched models and chat IDs cannot log unrelated prompts',()=>{
  for(const change of [
    t=>{t.ctx.chatId='B';t.events.emit('CHAT_CHANGED');},
    t=>{t.ctx.characters[0].avatar='b.png';},
    t=>{t.ctx.getTokenizerModel=()=> 'b';},
    t=>{t.ctx.chatCompletionSettings.preset_settings_openai='B';t.events.emit('OAI_PRESET_CHANGED_AFTER');},
    t=>{t.ctx.mainApi='textgenerationwebui';},
  ]){
    const t=tavern(),o=t.observer();t.start();t.activate([{world:'wrong',uid:0}]);change(t);t.finish();
    assert.equal(o.read('A').actual,undefined);assert.equal(o.read('A').assembly,undefined);
  }
  const t=tavern(),o=t.observer();
  t.start(false,'quiet');t.activate([{world:'wrong',uid:1}]);t.finish();
  assert.equal(o.read('A').actual,undefined);
  t.start();t.activate([{world:'wrong',uid:2}]);t.events.emit('GENERATION_STOPPED');t.finish();
  assert.equal(o.read('A').actual,undefined);
  t.start();t.finish();assert.equal(o.read('B').actual,undefined);
  o.dispose();assert.deepEqual(t.events.eventNames(),[]);assert.equal(t.unexpected(),0);
});

test('missing native services do not trigger generation, substitute a bogus zero, or block world info',()=>{
  const detached=observePromptUsage({},()=>{});assert.equal(detached.read('A').assembly,undefined);detached.dispose();
  const t=tavern();delete t.host.TavernHelper.builtin;
  const o=t.observer();t.start();t.activate([{world:'actor',uid:3,content:'正文'}]);t.finish();
  assert.equal(o.read('A').assembly,undefined);assert.equal(o.read('A').actual.get('actor').hits.length,1);
  assert.equal(t.unexpected(),0);
});

test('API receipts read independent input/output/total from returned fields, never add thinking twice or fabricate missing data',()=>{
  const get=packets=>inspectReply({raw:'',packets,eventStream:true,complete:true,broken:false},new Response('')).metadata;
  for(const param of [
    {usage:{prompt_tokens:20,completion_tokens:10,total_tokens:30,completion_tokens_details:{reasoning_tokens:8}}},
    {usageMetadata:{promptTokenCount:20,candidatesTokenCount:10,totalTokenCount:38,thoughtsTokenCount:8}},
  ]){
    const u=get([param]);assert.equal(u.inputTokens,20);assert.equal(u.outputTokens,10);assert.equal(u.thinkingTokens,8);
    assert.equal(u.totalTokens,param.usage?30:38);
  }
  const split=get([{message:{usage:{input_tokens:20}}},{usage:{output_tokens:0}}]);
  assert.equal(split.inputTokens,20);assert.equal(split.outputTokens,0);assert.equal(split.totalTokens,undefined);
  const missing=get([{usage:{total_tokens:-1,prompt_tokens:'10',completion_tokens:1.5}}]);
  assert.equal(missing.totalTokens,undefined);assert.equal(missing.inputTokens,undefined);assert.equal(missing.outputTokens,undefined);
});

test('the five categories describe exactly one assembly; editing the draft never reclassifies that assembly',()=>{
  const t=tavern(),o=t.observer(), a=o.read('A').assembly;
  assert.deepEqual(composition(a),[12,819,38,0,21]);
  const cache=new Map(), draft=usageFor([row('first','修改了'),row('off','离线副本',false)],a,cache,'active');
  assert.equal(draft.preset.estimate,true);
  assert.equal(cache.get('off').estimate,undefined);
  assert.equal(draft.inactiveReading({identifier:'off'}),cache.get('off').estimate);
  assert.deepEqual(composition(a),[12,819,38,0,21]);
  assert.equal(composition({...a,total:1}),undefined);
  assert.equal(composition({...a,counts:new Map()}),undefined);
  assert.equal(t.unexpected(),0);
});

test('grouped main, markers, overrides, dialogue examples and extensions are never double counted',()=>{
  const t=tavern();
  Object.assign(t.counts,{main:120,extra:23,worldInfoBefore:18,charDescription:42,scenario:100,charPersonality:5,personaDescription:40,controlPrompts:11});
  t.pm.tokenUsage=Object.values(t.counts).reduce((a,b)=>a+b);
  t.pm.serviceSettings={prompts:[{identifier:'main'},{identifier:'first'},{identifier:'extra',marker:true},{identifier:'scenario'}]};
  t.pm.overriddenPrompts=['first'];
  t.pm.messages.getCollection=()=>[{identifier:'main',getCollection:()=>[
    {identifier:'extension',tokens:90},{identifier:'main',tokens:30,content:'主提示',role:'system'}]}];
  const a=t.observer().read('A').assembly;
  assert.deepEqual(composition(a),[30,819,56,187,157]);
  assert.equal(a.bodies.has('main'),false);
  assert.equal(t.unexpected(),0);
});

test('dynamic text length is read lazily once, excluding media URLs and non-text metadata',()=>{
  const t=tavern();
  let reads=0;
  t.pm.messages.getCollection=()=>[{identifier:'chatHistory',getCollection:()=>{
    reads++;return [{content:'A\r\nB'},{content:[{type:'text',text:'天空'},{type:'image_url',image_url:{url:'private'}}]}];
  }}];
  const a=t.observer().read('A').assembly;
  assert.equal(reads,0);
  assert.equal(a.dynamicLengths().get('chatHistory'),5);
  assert.equal(a.dynamicLengths().get('chatHistory'),5);
  assert.equal(reads,1);assert.equal(t.unexpected(),0);
});

test('signed tokenizer adjustments stay in the native category, never in a displayed body count',()=>{
  const t=tavern();
  t.pm.serviceSettings={prompts:[{identifier:'first'}, ...Array.from({length:7},(_,i)=>({identifier:'short'+i}))]};
  Object.assign(t.counts,{first:18913,chatHistory:7,dialogueExamples:0,worldInfoBefore:31,worldInfoAfter:34,charDescription:670});
  const groups=t.pm.messages.getCollection();
  for(let i=0;i<7;i++){
    const identifier='short'+i;
    t.counts[identifier]=-1;
    groups.push({identifier,getCollection:()=>[{identifier,role:'system',content:'\n'}]});
  }
  t.pm.messages.getCollection=()=>groups;
  t.pm.tokenUsage=19648;
  const a=t.observer().read('A').assembly;
  assert.deepEqual(composition(a),[18906,7,65,670,0]);
  const draft=usageFor([row('short0','\n')],a,new Map(),true);
  assert.equal(draft.readings.get('short0').estimate,true);
  assert.ok(draft.preset.value>=0);
  assert.equal(t.counts.short0,-1);
  assert.equal(t.unexpected(),0);
});

test('an incomplete or negative breakdown has no token shares, while the native total remains readable',()=>{
  const t=tavern();
  t.pm.tokenUsage=39333;
  for(const k of Object.keys(t.counts))delete t.counts[k];
  const a=t.observer().read('A').assembly;
  assert.equal(a.total,39333);
  assert.equal(composition(a),undefined);
  Object.assign(t.counts,{first:39334,chatHistory:-1});
  const b=t.observer().read('A').assembly;
  assert.equal(composition(b),undefined);
  assert.equal(b.total,39333);
  assert.equal(t.unexpected(),0);
});
