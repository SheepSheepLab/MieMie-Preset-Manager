// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const test = require('node:test');
const { resolveRetryRoutes, retryCatalog, testRetryConnection } = require('../.test-build/retry-native.js');

function fixture() {
  const source = 'custom';
  const urls = { A: 'https://a.example/v1', B: 'https://b.example/v1?tenant=b' };
  const key = id => ({ id, active: id === 'a1', label: '凭据 ' + id, value: '••••' });
  const secrets = {
    SECRET_KEYS: { CUSTOM: 'api_key_custom', GENERIC: 'api_key_generic' },
    secret_state: { api_key_custom: ['a1', 'a2', 'b'].map(key), api_key_generic: [key('t')] },
  };
  const config = { openai_max_tokens: 8642, chat_completion_source: source, custom_model: 'm', custom_url: urls.A };
  const profile = (id, endpoint, ref, more) => ({ id, name: id, mode: 'cc', api: 'custom', model: 'm', 'api-url': endpoint, 'secret-id': ref, ...more });
  const profiles = [profile('A', urls.A, 'a1'), profile('A2', urls.A, 'a2'), profile('B', urls.B, 'b', { preset: 'B-preset' })];
  const presets = { 'B-preset': { custom_url: urls.B } };
  const ctx = { mainApi: 'openai', chatCompletionSettings: config, getChatCompletionModel: () => 'm',
    getPresetManager: () => ({ getCompletionPresetByName: name => presets[name] }),
    getRequestHeaders: () => ({ 'x-csrf-token': 'synthetic' }),
    CONNECT_API_MAP: { custom: {selected:'openai', source}, 'tc-generic': {selected:'textgenerationwebui', type:'generic'} },
    extensionSettings: { connectionManager: { selectedProfile: 'A', profiles } },
    getTextGenServer: () => 'https://text.example/v1',
    TextCompletionService: { createRequestData: args => ({ ...args, max_new_tokens: args.max_tokens }) },
    extractMessageFromData: body => body.choices?.[0]?.text,
  };
  const records = [], imports = [], openai = { proxies: [], model_list: [] };
  let answer = () => Response.json({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
  const host = {
    location: { href: 'https://tavern.example/' },
    SillyTavern: { libs: { yaml: { parse: JSON.parse } }, getContext: () => ctx },
    Function(arg, source) {
      assert.equal(arg, 'url');
      assert.equal(source, 'return import(url)');
      return async url => {
        const path = new URL(url).pathname; imports.push(path);
        if (path === '/scripts/secrets.js') return secrets;
        if (path === '/scripts/openai.js') return openai;
        throw Error('unexpected native module');
      };
    },
    fetch: async (url, init) => {
      records.push({ url, body: JSON.parse(init.body) });
      return answer();
    },
  };
  const scope = { keyRotation: true, backupEnabled: true, keyIds: ['a2','b'], profileIds: ['B'] };
  const body = { chat_completion_source: source, custom_url: urls.A, model:'m', messages:[{role:'user',content:'not-for-probe'}] };
  return { host, config, ctx, profiles, profile, presets, secrets, urls, records, imports, scope, body, openai,
    probe: id => testRetryConnection(host, 'main', id, new AbortController().signal),
    resolve: () => resolveRetryRoutes(host, 'main', body, scope),
    answer: responder => { answer = responder; } };
}

test('Native route uses host-realm metadata, exact custom endpoints and only their saved secret references', async () => {
  const f = fixture();
  const catalog = await retryCatalog(f.host, 'main');
  assert.equal(catalog.current.id, 'A');
  assert.deepEqual(catalog.keys.map(k=>k.id), ['a1','a2']);
  assert.equal(f.records.length, 0);
  assert(f.imports.includes('/scripts/secrets.js'));
  const [a, b] = await f.resolve();
  assert.deepEqual(a.keys, ['a2']);
  const request = await b.build(f.body, b.initialKey);
  assert.equal(request.custom_url, f.urls.B);
  assert.equal(request.secret_id, 'b');
  f.secrets.secret_state.api_key_custom.pop();
  assert.throws(() => b.build(f.body, b.initialKey), /凭据已移除/);
  f.profiles[2]['api-url'] = f.urls.A;
  assert.throws(() => b.build(f.body, b.initialKey), /设置已变化/);
  assert.equal(f.records.length, 0);
});

test('Key rotation automatically includes verified keys in native order, independent of stale manual selections', async () => {
  const f = fixture();
  f.profiles.push(f.profile('A3', f.urls.A, 'a3'));
  f.secrets.secret_state.api_key_custom.push({ id: 'a3', label: 'Third' }, { id: 'unknown', label: 'Unassigned' });
  for (const keyIds of [[], ['a3', 'b'], ['deleted']]) {
    f.scope.keyIds = keyIds;
    const [a, b] = await f.resolve();
    assert.equal(a.initialKey, 'a1');
    assert.deepEqual(a.keys, ['a2', 'a3']);
    assert.deepEqual(b.keys, []);
    assert.equal((await a.build(f.body, 'a3')).secret_id, 'a3');
  }
  f.scope.keyRotation = false;
  assert.deepEqual((await f.resolve())[0].keys, []);
  f.scope.keyRotation = true;
  const [a] = await f.resolve();
  f.profiles.push(f.profile('alsoB', f.urls.B, 'a3'));
  assert.throws(() => a.build(f.body, 'a3'), /凭据属于当前端点/);
  assert.equal(f.records.length, 0);
});

test('Vertex retains its active credential and regional routing when Key rotation is enabled', async () => {
  const f = fixture();
  f.secrets.SECRET_KEYS.VERTEXAI = 'vertex';
  f.secrets.secret_state.vertex = [{ id: 'google1', active: true }, { id: 'google2' }];
  const body = { chat_completion_source: 'vertexai', model: 'gemini', vertexai_region: 'europe-west4' };
  const [route] = await resolveRetryRoutes(f.host, 'main', body, { ...f.scope, keyIds: ['google2'] });
  assert.equal(route.initialKey, 'google1');
  assert.deepEqual(route.keys, []);
  assert.equal((await route.build(body, route.initialKey, 'us-central1')).vertexai_region, 'us-central1');
  assert.equal((await route.build(body, route.initialKey)).secret_id, undefined);
});

test('Picker names the selected native profile even after model edits, while transport still verifies identity', async () => {
  const f = fixture();
  f.profiles[0].name = '正式主连接';
  f.profiles[0].model = 'saved-model';
  f.scope.profileIds = ['A'];
  const catalog = await retryCatalog(f.host, 'main');
  assert.deepEqual(catalog.current, { id: 'A', name: '正式主连接' });
  const [actual, saved] = await f.resolve();
  assert.equal(actual.id, '@current');
  assert.equal(actual.model, 'm');
  assert.equal(saved.id, 'A');
  assert.equal(saved.model, 'saved-model');
  for (const scope of ['director', 'polisher']) {
    const store = { connection: () => ({ base: f.urls.A, model: scope + '-model' }) };
    assert.deepEqual((await retryCatalog(f.host, scope, store)).current, { id: '@current', name: '尚未选择 API' });
  }
  assert.equal(f.records.length, 0);
});

test('Only the model at the matching loaded endpoint supplies media capabilities without a catalog fetch', async () => {
  const f = fixture();
  const declared = { id: 'm', architecture: { input_modalities: ['text', 'image'] } };
  f.openai.model_list.push({ id: 'other-model' }, declared);
  const [current, backup] = await f.resolve();
  assert.equal(current.loadedModel, declared);
  assert.equal(backup.loadedModel, undefined);
  f.config.custom_url = f.urls.B;
  const [oldEndpoint, activeEndpoint] = await f.resolve();
  assert.equal(oldEndpoint.loadedModel, undefined);
  assert.equal(activeEndpoint.loadedModel, declared);
  assert.equal(f.records.length, 0);
});

test('Ambiguous endpoint key, proxy credentials and custom authorization are never offered as verified rotation', async () => {
  const f = fixture();
  f.profiles.push(f.profile('B2', f.urls.B, 'a2'));
  assert.deepEqual((await retryCatalog(f.host,'main')).keys.map(k=>k.id), ['a1']);
  f.config.custom_include_headers = JSON.stringify({ Authorization:'synthetic-token' });
  const header = await retryCatalog(f.host,'main');
  assert.deepEqual(header.keys, []);
  assert.match(header.keyNote, /自定义认证头/);
  f.config.chat_completion_source = 'openai'; f.config.reverse_proxy = 'https://proxy.example';
  const proxy = await retryCatalog(f.host,'main');
  assert.deepEqual(proxy.keys, []);
  assert.match(proxy.keyNote, /代理/);
  assert.equal(f.records.length, 0);
});

test('Snapshot credentials stay pinned after active changes, and an ambiguous or unverifiable target never borrows them', async () => {
  const f = fixture();
  const [current] = await f.resolve();
  const all = f.secrets.secret_state.api_key_custom;
  all[0].active = false; all[2].active = true;
  f.config.custom_url = f.urls.B;
  assert.equal((await current.build(f.body,current.initialKey)).secret_id, 'a1');
  f.profiles[0]['api-url'] = f.urls.B;
  assert.throws(() => current.build(f.body,current.initialKey), /无法确认/);
  f.host.Function = () => { throw Error('blocked'); };
  const result = await f.probe('B');
  assert.equal(result.ok, false);
  assert.match(result.summary,/凭据归属/);
  assert.equal(f.records.length, 0);
});

test('Clicking a single probe preserves the target’s required custom options and never transmits the native chat', async () => {
  const f = fixture();
  Object.assign(f.presets['B-preset'], {
    custom_include_headers: JSON.stringify({ 'X-Deployment': 'b' }),
    custom_include_body: JSON.stringify({ provider: { order: ['mandatory'] }, messages: f.body.messages,
      extra_body: { instructions:'private instructions', deployment:'required' } }),
    custom_exclude_body: JSON.stringify(['temperature']),
  });
  assert.deepEqual(await f.probe('B'), { ok:true, summary:'已收到模型回复。' });
  assert.equal(f.records.length,1);
  const sent = f.records[0].body;
  assert.equal(sent.custom_url, f.urls.B);
  assert.equal(sent.secret_id, 'b');
  assert.equal(sent.max_tokens,16);
  assert.equal(sent.messages.length,1);
  assert.deepEqual(JSON.parse(sent.custom_include_body), {provider:{order:['mandatory']},extra_body:{deployment:'required'}});
  assert.deepEqual(JSON.parse(sent.custom_exclude_body), ['temperature']);
  assert.doesNotMatch(JSON.stringify(sent),/not-for-probe|private instructions/);
  assert.equal(f.ctx.extensionSettings.connectionManager.selectedProfile, 'A');
});

test('Text-completion probe honors its protocol, endpoint and error receipt; no response and bad JSON stay distinct', async () => {
  const f = fixture();
  f.profiles.push({id:'T',name:'Text',mode:'tc',api:'tc-generic',model:'text-only','api-url':'https://text.example/v1','secret-id':'t'});
  f.answer(() => Response.json({error:true,status:401,response:'private upstream details'}));
  const failed = await f.probe('T');
  assert.match(failed.summary,/认证失败.*401/);
  assert.doesNotMatch(failed.summary,/private/);
  assert.equal(f.records[0].url,'/api/backends/text-completions/generate');
  assert.equal(f.records[0].body.secret_id,'t');
  assert.equal(f.records[0].body.model,'text-only');
  assert.equal(f.records[0].body.messages, undefined);
  f.answer(() => Response.json({choices:[{text:'hello'}]}));
  assert.equal((await f.probe('T')).ok,true);
  f.answer(() => { throw Error('private network detail'); });
  assert.match((await f.probe('B')).summary,/未收到接口响应/);
  f.answer(() => new Response('<html>private</html>'));
  assert.match((await f.probe('B')).summary,/已收到响应/);
  assert.equal(f.records.length,4);
});

test('Same-site custom generations keep unknown future fields; cross-site unknown contracts fail before sending', async () => {
  const f = fixture();
  f.scope.profileIds = ['A2','B'];
  const [native, sameSite, remote] = await f.resolve();
  const body = { ...f.body, future_native_option:{ mode:'future', weights:[1,2] } };
  assert.deepEqual((await native.build(body,native.initialKey)).future_native_option, body.future_native_option);
  assert.deepEqual((await sameSite.build(body,sameSite.initialKey)).future_native_option, body.future_native_option);
  assert.throws(() => remote.build(body,remote.initialKey),/无法原样承接/);
  assert.equal(f.records.length,0);
});

test('Equivalent parsed custom settings represent one route while different array order, header values and key references remain distinct', async () => {
  const f = fixture();
  f.presets.copy = {custom_url:f.urls.A};
  const duplicate = f.profile('duplicate',f.urls.A+'/', 'a1',{preset:'copy'});
  f.profiles.push(duplicate);
  f.scope.profileIds = [duplicate.id];
  const pair = () => f.resolve();
  Object.assign(f.presets.copy, {custom_include_headers:'{}', custom_include_body:' [ ] ', custom_exclude_body:'[]'});
  let [first,copy] = await pair();
  assert.equal(copy.identity,first.identity);
  assert.equal(copy.initialKey,first.initialKey);
  Object.assign(f.body, {
    custom_include_headers:'{"X-Region":"east","X-Limits":"1"}',
    custom_include_body:'{"reasoning":{"effort":"high","exclude":true},"order":["x","y"]}',
    custom_exclude_body:'["x","y"]',
  });
  Object.assign(f.presets.copy, {
    custom_include_headers:' [ {"x-Limits":1}, {"X-Region":"east"} ] ',
    custom_include_body:'[{"order":["x","y"]},{"reasoning":{"exclude":true,"effort":"high"}}]',
    custom_exclude_body:'{"y":true,"x":false}',
  });
  [first,copy] = await pair();
  assert.equal(copy.identity,first.identity);
  duplicate['secret-id']='a2';
  [first,copy] = await pair();
  assert.notEqual(first.initialKey,copy.initialKey);
  f.presets.copy.custom_include_headers='{"X-Region":"west","X-Limits":"1"}';
  [first,copy] = await pair();
  assert.notEqual(copy.identity,first.identity);
  f.presets.copy.custom_include_headers=f.body.custom_include_headers;
  f.presets.copy.custom_include_body='{"reasoning":{"effort":"high","exclude":true},"order":["y","x"]}';
  [first,copy] = await pair();
  assert.notEqual(copy.identity,first.identity);
  assert.equal(f.records.length,0);
});

test('Auxiliary reasoning / cache and custom body vendor parameters survive native custom transport; target credentials stay local', async () => {
  const f = fixture();
  const store = { connection: () => ({profileId:'A'}), secret: () => ({key:'local-only'}) };
  const direct = { model:'m', messages:f.body.messages, thinking:{type:'enabled',budget_tokens:512}, cache_control:{type:'ephemeral'},
    reasoning:{effort:'high',exclude:true}, extra_body:{google:{thinking_config:{include_thoughts:false}}},
    min_p:0.23, top_logprobs:4, repetition_penalty:1.14, stream:false };
  const [,backup] = await resolveRetryRoutes(f.host,'director',direct,f.scope,store);
  const sent = await backup.build(direct, backup.initialKey);
  const extras = JSON.parse(sent.custom_include_body);
  for (const key of ['thinking','cache_control','reasoning','extra_body','min_p','top_logprobs','repetition_penalty'])
    assert.deepEqual(extras[key],direct[key]);
  assert.equal(sent.secret_id,'b');
  const privateField = { ...direct, extra_body:{google:{authToken:'do-not-copy'}} };
  assert.throws(() => backup.build(privateField,backup.initialKey),/无法原样承接/);
  const [,nativeBackup] = await f.resolve();
  const native = { ...f.body, custom_include_body:JSON.stringify({thinking:direct.thinking,cache_control:direct.cache_control}),
    custom_exclude_body:JSON.stringify(['temperature']) };
  const moved = await nativeBackup.build(native,nativeBackup.initialKey);
  assert.deepEqual(JSON.parse(moved.custom_include_body), {thinking:direct.thinking,cache_control:direct.cache_control});
  assert.deepEqual(JSON.parse(moved.custom_exclude_body), ['temperature']);
  assert.equal(f.records.length,0);
});

test('Stored overrides that change generation parameters or message postprocessing cannot silently change the turn', async () => {
  const f = fixture();
  f.presets['B-preset'].custom_include_body = JSON.stringify({temperature:0.9});
  const [, custom] = await f.resolve();
  const body = { ...f.body, temperature:0.2 };
  assert.throws(() => custom.build(body,custom.initialKey),/无法原样承接/);
  f.presets['B-preset'].custom_include_body = '';
  f.profiles[2]['prompt-post-processing'] = 'single';
  const [, single] = await f.resolve();
  assert.throws(() => single.build(body,single.initialKey),/后处理/);
  assert.equal(single.build({...body,custom_prompt_post_processing:'single'}, single.initialKey).custom_prompt_post_processing,'single');
  f.profiles[2]['prompt-post-processing'] = 'none'; // Native slash command serializes its empty setting as "none".
  const [, plain] = await f.resolve();
  assert.equal(plain.build({...body,custom_prompt_post_processing:''}, plain.initialKey).custom_prompt_post_processing,'');
  assert.equal(f.records.length,0);
});

for (const [source,first,other] of [['siliconflow','global','cn'],['minimax','global','cn'],['zai','common','coding']]) {
  test('Endpoint credential proof distinguishes '+source+' native endpoint variants', async () => {
    const f = fixture(), type=source.toUpperCase(), bucket='api_key_'+source;
    f.ctx.CONNECT_API_MAP[source]={selected:'openai', source};
    f.config.chat_completion_source=source;
    f.config[source+'_endpoint']=first;
    f.secrets.SECRET_KEYS[type]=bucket;
    f.secrets.secret_state[bucket]=f.secrets.secret_state.api_key_custom;
    f.profiles.forEach((p,index)=>{p.api=source; p['api-url']=index<2?first:other;});
    const catalog=await retryCatalog(f.host,'main');
    assert.deepEqual(catalog.keys.map(k=>k.id),['a1','a2']);
    f.profiles.push({...f.profiles[2],id:'ambiguous','secret-id':'a2'});
    assert.deepEqual((await retryCatalog(f.host,'main')).keys.map(k=>k.id),['a1']);
  });
}

test('A queued probe never follows an edited endpoint, model or credential and does not block the next profile', async () => {
  for (const patch of [{'api-url':'https://different.example/v1'}, {'secret-id':'a2'}, {model:'changed'}]) {
    const f=fixture(), catalog=await retryCatalog(f.host,'main');
    const probe=catalog.prepareTest('B'), next=catalog.prepareTest('A2');
    Object.assign(f.profiles.find(p=>p.id==='B'),patch);
    const signal=new AbortController().signal;
    const changed=await probe(signal);
    assert.equal(changed.ok,false);
    assert.match(changed.summary,/变化/);
    assert.equal(f.records.length,0);
    assert.equal((await next(signal)).ok,true);
    assert.equal(f.records.length,1);
    assert.equal(f.records[0].body.secret_id,'a2');
  }
});
test('A changed text completion profile is skipped, while unrelated edits have no effect on the selected probe', async () => {
  const f=fixture();
  const p={id:'T',name:'Text',mode:'tc',api:'tc-generic',model:'text-only','api-url':'https://text.example/v1','secret-id':'t'};
  f.profiles.push(p);
  const catalog=await retryCatalog(f.host,'main');
  const probe=catalog.prepareTest('B'), text=catalog.prepareTest('T');
  f.presets['B-preset'].prompts=[{role:'user',content:'unrelated'}];
  p.model='another';
  assert.equal((await text(new AbortController().signal)).ok,false);
  assert.equal(f.records.length,0);
  assert.equal((await probe(new AbortController().signal)).ok,true);
  assert.equal(f.records.length,1);
});
test('Removed credentials and invalid auxiliary configuration are local to that test',async()=>{
  const f=fixture(), store={connection(){throw Error('incomplete')}};
  const catalog=await retryCatalog(f.host,'director',store);
  const current=catalog.prepareTest(), first=catalog.prepareTest('B'), other=catalog.prepareTest('A2');
  f.secrets.secret_state.api_key_custom.pop();
  const signal=new AbortController().signal;
  assert.equal((await current(signal)).ok,false);
  assert.equal((await first(signal)).ok,false);
  assert.equal(f.records.length,0);
  assert.equal((await other(signal)).ok,true);
  assert.equal(f.records.length,1);
});

function managed(f, kind, id, prefs) {
  const { requestWorkflow } = require('../.test-build/workflow-request.js');
  const store = {connection: () => ({ profileId:id,base:'invalid manual address',model:'old-direct',maxTokens:12 }),
    secret:() => { throw Error('Do not load legacy credentials'); }};
  const config = {autoRetry:!!prefs, maxTokens:f.config.openai_max_tokens, requestHeaders:f.ctx.getRequestHeaders,
    resolveRoutes:(k,body,captured) => resolveRetryRoutes(f.host,k,body,prefs,store,captured) };
  const send = (options={}) => requestWorkflow(f.host,store,kind,[{role:'user',content:'real QA'}],
    {...config,...options},new AbortController().signal,()=>{},()=>{});
  return {store,send};
}

test('saved profile is the current connection for both catalog and actual auxiliary probe',async()=>{
  const f=fixture(),{store}=managed(f,'director','B');
  const initial=structuredClone(f.ctx.extensionSettings);
  const catalog=await retryCatalog(f.host,'director',store);
  assert.deepEqual(catalog.current,{id:'B',name:'B'});
  const result=await catalog.prepareTest()(new AbortController().signal);
  assert.ok(result.ok);
  assert.equal(f.records[0].body.custom_url,f.urls.B);
  assert.equal(f.records[0].body.secret_id,'b');
  assert.deepEqual(f.records[0].body.messages,[{role:'user',content:'Reply OK.'}]);
  assert.deepEqual(f.ctx.extensionSettings,initial);
  const queued = catalog.prepareTest();
  f.profiles[2].model='other';
  assert.equal((await queued(new AbortController().signal)).ok,false);
  assert.equal(f.records.length,1);
});

test('renames and live model changes follow the profile ID; a deleted profile never sends to a replacement with the same name',async()=>{
  const f=fixture(),m=managed(f,'polisher','B');
  f.profiles[2].name='新名称'; f.profiles[2].model='deepseek-chat';
  assert.equal((await retryCatalog(f.host,'polisher',m.store)).current.name,'新名称');
  assert.equal(await m.send(),'OK');
  assert.equal(f.records[0].body.model,'deepseek-chat');
  assert.deepEqual(JSON.parse(f.records[0].body.custom_include_body).thinking,{type:'disabled'});
  f.profiles[2].id='different';
  await assert.rejects(m.send(),/找不到|选择/);
  const result=await testRetryConnection(f.host,'polisher',undefined,new AbortController().signal,m.store);
  assert.equal(result.ok,false);
  assert.equal(f.records.length,1);
  await assert.rejects(m.send({resolveRoutes:undefined}),/选择/);
  assert.equal(f.records.length,1);
});

test('saved primary handles same-site key rotation before a distinct selected backup, never itself twice',async()=>{
  const f=fixture(),m=managed(f,'polisher','A',{...f.scope,profileIds:['A','A2','B']});
  f.answer(()=>f.records.length===3?Response.json({choices:[{finish_reason:'stop',message:{content:'done'}}]}):
    Response.json({error:{message:'invalid api key'}},{status:401}));
  assert.equal(await m.send(),'done');
  assert.deepEqual(f.records.map(({body})=>[body.secret_id,body.custom_url]),
    [['a1',f.urls.A],['a2',f.urls.A],['b',f.urls.B]]);
  assert.ok(f.records.every(x=>x.body.max_tokens===8642&&x.body.messages[0].content==='real QA'));
  assert.equal(f.ctx.extensionSettings.connectionManager.selectedProfile,'A');
});

test('saved profile failure uses only enabled backups and is local to that tool',async()=>{
  const f=fixture(),prefs={...f.scope,keyRotation:false,profileIds:['missing','B']};
  await assert.rejects(managed(f,'polisher','missing').send(),/找不到/);
  assert.equal(f.records.length,0);
  assert.equal(await managed(f,'polisher','missing',prefs).send(),'OK');
  assert.equal(f.records[0].body.secret_id,'b');
  f.ctx.extensionSettings.disabledExtensions=['connection-manager'];
  await assert.rejects(managed(f,'polisher','B').send(),/找不到/);
  assert.equal(f.records.length,1);
});

test('Vertex profile retains its own model and region with the active native credential; another Google reference is not silently substituted',async()=>{
  const f=fixture();
  f.secrets.SECRET_KEYS.VERTEXAI='vertex';
  f.secrets.secret_state.vertex=[{id:'google1',active:true},{id:'google2'}];
  f.ctx.CONNECT_API_MAP.vertexai={selected:'openai',source:'vertexai'};
  f.profiles.push(f.profile('V','europe-west4','google1',{api:'vertexai',model:'gemini-2.5-flash'}));
  const m=managed(f,'polisher','V');
  assert.equal(await m.send(),'OK');
  const data=f.records[0].body;
  assert.equal(data.vertexai_region,'europe-west4');assert.equal(data.secret_id,undefined);
  assert.equal(data.chat_completion_source,'vertexai');assert.equal(data.reasoning_effort,'min');
  assert.equal(data.custom_url,undefined);assert.equal(data.model,'gemini-2.5-flash');
  f.profiles.at(-1)['secret-id']='google2';
  await assert.rejects(m.send(),/Vertex/);
  assert.equal(f.records.length,1);
});

test('ST 1.14–1.17 cannot use an inactive key for a test, generation or fallback. The correct active one remains usable',async()=>{
  for(const version of ['1.14.0','1.15.0','1.16.0','1.17.0']){
    const f=fixture();
    f.host.TavernHelper={getTavernVersion:()=>version};
    const first=managed(f,'director','A'), other=managed(f,'polisher','B');
    const result=await testRetryConnection(f.host,'polisher','B',new AbortController().signal,other.store);
    assert.equal(result.ok,false);
    assert.match(result.summary,/当前启用的密钥/);
    await assert.rejects(other.send(),/当前启用的密钥/);
    const [active,standby]=await f.resolve();
    assert.deepEqual(active.keys,[]);
    assert.throws(()=>standby.build(f.body,standby.initialKey),/当前启用的密钥/);
    assert.equal(f.records.length,0);
    const plan='<story_scene>观察周围。</story_scene>';
    f.answer(()=>Response.json({choices:[{message:{content:f.records.length===1?plan:'OK'},finish_reason:'stop'}]}));
    assert.equal(await first.send(),plan);
    assert.equal(f.records.length,1);
    for(const k of f.secrets.secret_state.api_key_custom)k.active=k.id==='b';
    assert.throws(()=>active.build(f.body,active.initialKey),/当前启用的密钥/);
    assert.equal(await other.send(),'OK');
    assert.deepEqual(f.records.map(r=>r.body.custom_url),[f.urls.A,f.urls.B]);
  }
});

test('a saved local profile without a key never inherits another endpoint’s bearer during a test or real operation',async()=>{
  for (const version of ['1.17.0','1.18.0','1.19.0']) {
    const f=fixture();
    f.host.TavernHelper={getTavernVersion:()=>version};
    const url='http://127.0.0.1:8050/v1';
    f.profiles.push(f.profile('local',url,undefined,{preset:'local'}));
    f.presets.local={custom_url:url,custom_include_headers:JSON.stringify({'X-Client':'client'})};
    const before=JSON.stringify([f.secrets,f.presets]);
    const m=managed(f,'polisher','local');
    assert.ok((await testRetryConnection(f.host,'polisher',undefined,new AbortController().signal,m.store)).ok);
    assert.equal(await m.send(),'OK');
    assert.equal(f.records.length,2);
    for(const {body} of f.records){
      assert.deepEqual(JSON.parse(body.custom_include_headers),{'X-Client':'client',Authorization:''});
      assert.equal(body.secret_id,undefined);
    }
    assert.equal(JSON.stringify([f.secrets,f.presets]),before);
    f.answer(()=>Response.json({error:{message:'unauthorized'}},{status:401}));
    assert.match((await testRetryConnection(f.host,'polisher','local',new AbortController().signal,m.store)).summary,/绑定密钥/);
    f.profiles.at(-1)['api-url']='https://different.example/v1';
    await assert.rejects(m.send(),/无法确认/);
    assert.equal(f.records.length,3);
  }
});

test('director and polisher use the selected native Vertex policy independently without rewriting the profile',async()=>{
  for (const kind of ['director','polisher']) {
    const f=fixture();
    f.secrets.SECRET_KEYS.VERTEXAI='vertex';
    f.secrets.secret_state.vertex=[{id:'google1',active:true}];
    f.ctx.CONNECT_API_MAP.vertexai={selected:'openai',source:'vertexai'};
    const profile=f.profile('V','europe-west4','google1',{api:'vertexai',model:'gemini-2.5-flash'});
    f.profiles.push(profile);
    f.config.vertexai_express_project_id='fixture-project';
    const done=kind==='director'?'<story_scene>观察周围。</story_scene>':'润色完成';
    const ok=()=>Response.json({choices:[{message:{content:done},finish_reason:'stop'}]});
    for(const [vertexPolicy,expected] of [['native',['europe-west4','europe-west4']],['global',['global','us-west1']],['smart',['europe-west4','global']]]){
      const first=f.records.length;
      f.answer(()=>f.records.length===first+1?Response.json({error:{code:429,status:'RESOURCE_EXHAUSTED',message:'Too many requests',details:[
        {violations:[{quotaId:'TokensPerMinute'}]},{retryDelay:'0.005s'}]}},{status:500}):ok());
      const prefs={keyRotation:false,backupEnabled:false,keyIds:[],profileIds:[],vertexPolicy};
      assert.equal(await managed(f,kind,'V',prefs).send(),done);
      const calls=f.records.slice(first);
      assert.deepEqual(calls.map(c=>c.body.vertexai_region),expected);
      assert.deepEqual(calls[0].body.messages,calls[1].body.messages);
      assert.equal(profile['api-url'],'europe-west4');
      assert.equal(f.config.chat_completion_source,'custom');
    }
    f.answer(ok);
    assert.equal(await managed(f,kind,'V').send(),done);
    assert.equal(f.records.at(-1).body.vertexai_region,'europe-west4');
    delete f.config.vertexai_express_project_id;
    f.answer(()=>f.records.at(-2)?.body?.vertexai_express_project_id
      ? Response.json({error:{code:429,retry_after_ms:5}},{status:429}):ok());
    assert.equal(await managed(f,kind,'V',{...f.scope,vertexPolicy:'global',backupEnabled:false}).send(),done);
    assert.deepEqual(f.records.slice(-2).map(c=>c.body.vertexai_region),['global','global']);
  }
});
