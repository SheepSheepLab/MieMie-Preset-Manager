// SPDX-License-Identifier: GPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert/strict');
const { nativeHost, deferred } = require('./helpers/st-native-host.cjs');
const fixtures = require('./fixtures/st-native-contracts.json');
const { createSTAdapter } = require('../.test-build/st-adapter.js');
const { bindingNativeHost, NS } = require('./helpers/binding-native-host.cjs');
const { createBindingHost } = require('../.test-build/chat-binding-host.js');
const { createPresetBinding } = require('../.test-build/chat-preset-coordinator.js');
const turn = () => new Promise(resolve => setImmediate(resolve));
const baseline = fixtures.baselines.find(item => item.version === '1.18.0');
const target = 'QA downloaded preset';
const saves = f => f.controls.http.filter(request => request.pathname === '/api/presets/save');

test('downloaded preset confirms one native write after a continuously progressing directory takes over twenty seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = await nativeHost(baseline);
  const adapter = await createSTAdapter(f.host);
  const original = f.host.fetch;
  const originalSnapshot = await adapter.read();
  const started = deferred();
  let transfer, firstSignal, attempts = 0;
  f.host.fetch = async (url, init) => {
    const response = await original(url, init);
    if (new URL(url).pathname !== '/api/settings/get' || !f.records.has(target)) return response;
    if (++attempts !== 1) return response;
    const body = await response.json();
    firstSignal = init.signal;
    const output = new Response(new ReadableStream({ start(controller) { transfer = controller; } }));
    started.resolve(new TextEncoder().encode(JSON.stringify(body)));
    return output;
  };
  t.after(() => { adapter.dispose(); f.cleanup(); });
  const phases = [];
  const result = adapter.create(originalSnapshot, target, originalSnapshot.raw, { onStage: phase => phases.push(phase) });
  void result.catch(() => {});
  const data = await started.promise;
  try {
    transfer.enqueue(data.subarray(0, 128));
    await turn();
    t.mock.timers.tick(11000);
    transfer.enqueue(data.subarray(128, 256));
    await turn();
    t.mock.timers.tick(11000);
    await turn();
    assert.equal(firstSignal.aborted, false);
    assert.equal(saves(f).length, 1);
  } finally {
    transfer.enqueue(data.subarray(256));
    transfer.close();
    t.mock.timers.tick(1000);
    await turn();
    await result.catch(() => {});
  }
  assert.equal((await result).name, target);
  assert.equal(attempts, 1, 'one independent post-write check covers the file, application uses native state');
  assert.deepEqual(phases, ['checking', 'saving', 'verifying', 'applying']);
});

test('temporary directory failure after native save retries only the read and completes the same import', async t => {
  const f = await nativeHost(baseline);
  const adapter = await createSTAdapter(f.host);
  const snapshot = await adapter.read();
  const phases = [];
  const original = f.host.fetch;
  let failed = false;
  f.host.fetch = async (url, init) => {
    if (!failed && new URL(url).pathname === '/api/settings/get' && f.records.has(target)) {
      failed = true;
      assert.equal(f.live.preset_settings_openai, 'A');
      return new Response(null, { status: 503 });
    }
    return original(url, init);
  };
  t.after(() => { adapter.dispose(); f.cleanup(); });
  assert.equal((await adapter.create(snapshot, target, snapshot.raw, { onStage: stage => phases.push(stage) })).name, target);
  assert.equal(failed, true);
  assert.equal(saves(f).length, 1);
  assert.deepEqual(phases, ['checking', 'saving', 'verifying', 'retrying', 'applying']);
});

test('a downloaded preset is never applied if saved regex differs or the original chat load is superseded', async t => {
  for (const reason of ['disk changed', 'chat changed']) {
    await t.test(reason, async context => {
      const f = await nativeHost(baseline);
      const adapter = await createSTAdapter(f.host);
      const snapshot = await adapter.read();
      const raw = { ...snapshot.raw, extensions: { ...snapshot.raw.extensions, regex_scripts: [{ id: 'expected rule' }] } };
      const original = f.host.fetch;
      let current = true, disturbed = false;
      const phases = [];
      f.host.fetch = async (url, init) => {
        if (new URL(url).pathname === '/api/settings/get' && f.records.has(target) && !disturbed) {
          disturbed = true;
          if (reason === 'chat changed') current = false;
          else f.records.get(target).extensions.regex_scripts[0].id = 'unrelated edit';
        }
        return original(url, init);
      };
      context.after(() => { adapter.dispose(); f.cleanup(); });
      await assert.rejects(adapter.create(snapshot, target, raw, { onStage: stage => phases.push(stage), isCurrent: () => current }),
        reason === 'chat changed' ? /未自动应用/ : /无法确认.*完整保存/);
      assert.equal(saves(f).length, 1);
      assert.equal(f.live.preset_settings_openai, 'A');
      assert.equal(phases.includes('applying'), false);
    });
  }
});

for (const choice of ['accept', 'decline', 'leave and return']) {
  test(`a downloaded preset respects native regex permission choice: ${choice}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const f = await bindingNativeHost('1.18.0');
    const permission = deferred(), answered = deferred();
    let showing = false;
    f.host.document = { querySelector: selector => showing && selector.includes('embedded regex script') ? {} : null };
    f.events.on('changed', async event => {
      if (event?.name !== target) return;
      showing = true;
      permission.resolve();
      const allowed = await answered.promise;
      showing = false;
      if (allowed) {
        f.globals.preset_allowed_regex = { openai: [target] };
        await f.changeChat('single', 'one');
      }
    });
    const adapter = await createSTAdapter(f.host), host = createBindingHost(f.host);
    const binding = createPresetBinding(adapter, host, () => ({ dirty: false, busy: false }));
    t.after(() => { answered.resolve(false); binding.dispose(); adapter.dispose(); f.cleanup(); });
    await binding.start();
    const original = f.files.get('single:one')[NS].presetBindingId;
    const start = await adapter.read();
    const options = { onStage() {} };
    const result = binding.adapter.create(start, target, start.raw, options);
    void result.catch(() => {});
    await permission.promise;
    t.mock.timers.tick(21000);
    await turn();
    assert.equal(saves(f).length, 1);
    assert.equal(f.files.get('single:one')[NS].presetBindingId, original);
    if (choice === 'leave and return') {
      await f.changeChat('single', 'two');
      await f.changeChat('single', 'one');
      answered.resolve(false);
      await assert.rejects(result, /未能确认应用/);
      assert.equal(f.files.get('single:one')[NS].presetBindingId, original);
      assert.equal(f.files.get('single:two')[NS], undefined);
    } else {
      answered.resolve(choice === 'accept');
      assert.equal((await result).name, target);
      assert.equal(f.diskGlobal()[NS].bindings[f.files.get('single:one')[NS].presetBindingId].nativeName, target);
      assert.equal(host.presetRegexAllowed(target), choice === 'accept');
    }
  });
}

test('one valid official asset over 8 MiB preserves the rest of the catalog, verifies bytes, and imports intact', async () => {
  const { createHash, webcrypto } = require('node:crypto');
  const { parseCatalog, releaseLink } = require('../.test-build/preset-catalog-data.js');
  const { fetchCatalogFile } = require('../.test-build/preset-catalog.js');
  const raw = structuredClone(require('./fixtures/st-1.18.0-default.json'));
  const size = 8 * 1024 * 1024 + 1;
  raw.prompts.find(p => typeof p.content === 'string').content += 'x'.repeat(size - Buffer.byteLength(JSON.stringify(raw)));
  const bytes = Buffer.from(JSON.stringify(raw)), tag = 'miemie-preset-v1.0.0', url = releaseLink(tag);
  function variant(id, body) {
    const name = id + '.json';
    return { id, name, size: body.length, sha256: createHash('sha256').update(body).digest('hex'), path: 'presets/ver1.0.0/' + name,
      asset: { name, downloadUrl: url.replace('/tag/', '/download/') + '/' + name } };
  }
  const catalog = { schemaVersion: 1, regex: [], presets: [{ id:'miemie.preset', version:'1.0.0',
    release:{tag,id:7,url}, variants:[variant('big', bytes),variant('small', Buffer.from('{}'))] }] };
  const items = parseCatalog(catalog);
  assert.deepEqual(items.map(i => i.variant).sort(), ['big','small']);
  const item = items.find(i => i.variant === 'big'), host = {fetch: async () => new Response(bytes), crypto:webcrypto};
  const received = await fetchCatalogFile(host, item, new AbortController().signal, () => {});
  assert.deepEqual(JSON.parse(new TextDecoder().decode(received)),raw);
  await assert.rejects(fetchCatalogFile(host, {...item,sha256:'a'.repeat(64)}, new AbortController().signal,()=>{}),/校验失败/);
  await assert.rejects(fetchCatalogFile(host, {...item,size:size-1}, new AbortController().signal,()=>{}),/大小.*不一致/);
  await assert.rejects(fetchCatalogFile(host, {...item,size:size+1}, new AbortController().signal,()=>{}),/大小.*不一致/);
});

test('preset file transport may stay quiet for more than thirty seconds and still completes or cancels on demand',async t=>{
  const { fetchCatalogFile }=require('../.test-build/preset-catalog.js');
  const { createHash,webcrypto }=require('node:crypto');
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const bytes=Buffer.from('{"prompts":[]}'), item={name:'测试',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),tag:'v1',path:'preset.json'};
  for(const cancelled of [false,true]){
    let stream,readerCancelled=false;
    const host={crypto:webcrypto,fetch:async()=>new Response(new ReadableStream({start(s){stream=s;},cancel(){readerCancelled=true;}}))};
    const c=new AbortController(), counts=[];
    const job=fetchCatalogFile(host,item,c.signal,n=>counts.push(n));await turn();
    stream.enqueue(bytes.subarray(0,2));await turn();t.mock.timers.tick(60000);await turn();
    assert.equal(readerCancelled,false);assert.deepEqual(counts,[2]);
    if(cancelled){c.abort();await assert.rejects(job,/已取消/);assert.equal(readerCancelled,true);}
    else {stream.enqueue(bytes.subarray(2));stream.close();assert.deepEqual(Buffer.from(await job),bytes);}
  }
});

test('direct preset catalog, release list and release detail wait for live HTTP and allow cancellation',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const {fetchCatalog,fetchReleases,fetchRelease}=require('../.test-build/preset-catalog.js');
  const tag='miemie-preset-v1.0.0', row={tag_name:tag,id:2,published_at:'2026-01-01T00:00:00Z',body:'说明',draft:false};
  for(const [payload,read] of [[{schemaVersion:1,presets:[],regex:[]},fetchCatalog],[[row],fetchReleases],[row,(host,signal)=>fetchRelease(host,{tag,releaseId:2},signal)]]){
    for(const cancel of [false,true]){
      const release=deferred(), controller=new AbortController();
      let signal;
      const job=read({fetch:(_url,init)=>{signal=init.signal; return release.promise;}},controller.signal);
      await turn();t.mock.timers.tick(60000);assert.equal(signal.aborted,false);
      if(cancel){controller.abort();await assert.rejects(job,/已取消/);assert.equal(signal.aborted,true);}
      release.resolve(Response.json(payload));if(!cancel)assert.ok(await job);
    }
  }
});

for (const scenario of ['normal', 'lost write receipt', 'remote edit after verification']) {
  test('a new preset uses exactly one preflight and one readback: ' + scenario, async t => {
    const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host);
    t.after(() => { adapter.dispose(); f.cleanup(); });
    const snapshot = await adapter.read(), read = f.host.fetch;
    let reads = 0;
    f.host.fetch = async (url, init) => {
      if (new URL(url).pathname === '/api/settings/get') reads++;
      return read(url, init);
    };
    if (scenario === 'lost write receipt') {
      const save = f.native.manager.savePreset.bind(f.native.manager);
      f.native.manager.savePreset = async (...args) => { await save(...args); throw new Error('connection dropped'); };
    }
    if (scenario === 'remote edit after verification') {
      f.events.on('changed', event => { if (event?.name === target) f.records.get(target).remote = 'newer'; });
    }
    const applied = await adapter.create(snapshot, target, snapshot.raw);
    assert.equal(applied.name, target);
    assert.equal(f.live.preset_settings_openai, target);
    assert.equal(reads, 2);
    assert.equal(saves(f).length, 1);
    assert.equal(applied.raw.remote, undefined);
    if (scenario === 'remote edit after verification') {
      assert.equal(f.records.get(target).remote, 'newer');
      assert.equal((await adapter.read()).raw.remote, 'newer');
    }
  });
}

for (const changed of ['A',target]) {
  test('rename keeps the source if either loaded preset changes during application: ' + changed, async t => {
    const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host);
    t.after(() => { adapter.dispose(); f.cleanup(); });
    const snapshot = await adapter.read();
    f.events.on('changed', event => {
      if (event?.name !== target) return;
      f.records.get(changed).remote = 'newer';
      f.native.manager.getCompletionPresetByName(changed).remote = 'newer';
    });
    await assert.rejects(adapter.rename(snapshot, target), /未确认删除/);
    assert.ok(f.records.has('A'));
    assert.equal(f.records.get(changed).remote, 'newer');
    assert.equal(f.controls.http.filter(r => r.pathname === '/api/presets/delete').length, 0);
  });
}
