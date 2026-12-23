// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
// Production adapter + pinned native methods; all HTTP and host dependencies are synthetic.
const test = require('node:test');
const assert = require('node:assert/strict');
const fixtures = require('./fixtures/st-native-contracts.json');
const { nativeHost, copy, deferred } = require('./helpers/st-native-host.cjs');
const { createSTAdapter } = require('../.test-build/st-adapter.js');
const { createController } = require('../.test-build/controller.js');
const reads = f => f.controls.http.filter(r => r.pathname === '/api/settings/get').length;
const writes = f => f.controls.http.filter(r => r.pathname === '/api/presets/save').length;
async function setup(baseline, t) {
  const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host), c = createController(adapter);
  t.after(() => { c.dispose(); f.cleanup(); }); await c.refresh();
  f.controls.http.length = 0; f.controls.changes.length = 0;
  return { f, adapter, c };
}
test('migration still checks the source and target after a preflight delivering chunks for more than 28 seconds', async t => {
  const { f, c, adapter } = await setup(fixtures.baselines.find(baseline => baseline.version === '1.18.0'), t);
  const fetch = f.host.fetch;
  const original = await fetch('http://native-contract.invalid/api/settings/get', { method: 'POST', body: '{}' });
  const bytes = new TextEncoder().encode(JSON.stringify(await original.json()));
  const entered = deferred(), turn = () => new Promise(resolve => setImmediate(resolve));
  let transport, stream;
  f.host.fetch = async (url, init) => {
    if (transport || new URL(url).pathname !== '/api/settings/get') return fetch(url, init);
    transport = init.signal;
    return new Response(new ReadableStream({ start(controller) { stream = controller; entered.resolve(); } }));
  };
  const next = copy(c.state.snapshot.raw);
  next.prompts[1].name = 'Saved over a slow link';
  const migrationSource = adapter.readLoadedPresetByName('B');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const saving = adapter.save(c.state.snapshot, next, [migrationSource]);
  void saving.catch(() => undefined);
  try {
    await entered.promise;
    for (let index = 0; index < 3; index++) {
      stream.enqueue(bytes.subarray(index * 32, (index + 1) * 32));
      await turn();
      t.mock.timers.tick(11000);
      await turn();
      if (transport.aborted) break;
    }
    assert.equal(transport.aborted, false);
    assert.equal(writes(f), 0, 'wait for the complete conflict check before writing');
    stream.enqueue(bytes.subarray(96)); stream.close();
    await saving;
    assert.equal(writes(f), 1);
    assert.equal(f.records.get('A').prompts[1].name, 'Saved over a slow link');
  } finally {
    try { stream?.error(Error('test completed')); } catch { /* Already consumed. */ }
    await turn();
    t.mock.timers.tick(1000);
    await saving.catch(() => undefined);
  }
});

test('a committed migration keeps verifying its saved file while directory chunks still arrive after 28 seconds', async t => {
  const { f, c, adapter } = await setup(fixtures.baselines.find(baseline => baseline.version === '1.18.0'), t);
  const fetch = f.host.fetch, entered = deferred();
  const turn = () => new Promise(resolve => setImmediate(resolve));
  let stream, transport, bytes;
  let confirmations = 0;
  f.host.fetch = async (url, init) => {
    if (new URL(url).pathname !== '/api/settings/get' || !writes(f) || ++confirmations !== 1) return fetch(url, init);
    const actual = await fetch(url, init);
    bytes = new TextEncoder().encode(JSON.stringify(await actual.json()));
    transport = init.signal;
    return new Response(new ReadableStream({ start(controller) { stream = controller; entered.resolve(); } }));
  };
  const next = copy(c.state.snapshot.raw);
  next.prompts[1].name = 'Migration saved over a slow link';
  const source = adapter.readLoadedPresetByName('B');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const saving = adapter.save(c.state.snapshot, next, [source]);
  void saving.catch(() => undefined);
  try {
    await entered.promise;
    assert.equal(writes(f), 1);
    for (let index = 0; index < 3; index++) {
      stream.enqueue(bytes.subarray(index * 32, (index + 1) * 32));
      await turn(); t.mock.timers.tick(11000); await turn();
      if (transport.aborted) break;
    }
    assert.equal(transport.aborted, false);
    stream.enqueue(bytes.subarray(96)); stream.close();
    assert.deepEqual((await saving).raw, next);
    assert.equal(writes(f), 1);
  } finally {
    try { stream?.error(Error('test completed')); } catch { /* Already consumed. */ }
    await turn(); t.mock.timers.tick(1000);
    await saving.catch(() => undefined);
  }
});

test('manual reload keeps its real directory read alive and restores a mismatched native value from that response', async t => {
  const { f, c } = await setup(fixtures.baselines.find(baseline => baseline.version === '1.18.0'), t);
  f.live.temp_openai = 0.42;
  const fetch = f.host.fetch, entered = deferred(), turn = () => new Promise(resolve => setImmediate(resolve));
  const actual = await fetch('http://native-contract.invalid/api/settings/get', { method: 'POST', body: '{}' });
  const bytes = new TextEncoder().encode(JSON.stringify(await actual.json()));
  let stream, transport, directoryReads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname !== '/api/settings/get' || ++directoryReads !== 1) return fetch(url, init);
    transport = init.signal;
    return Promise.resolve(new Response(new ReadableStream({ start(controller) { stream = controller; entered.resolve(); } })));
  };
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const reloading = c.reload();
  try {
    await entered.promise;
    for (let index = 0; index < 3; index++) {
      stream.enqueue(bytes.subarray(index * 32, (index + 1) * 32));
      await turn(); t.mock.timers.tick(11000); await turn();
      if (transport.aborted) break;
    }
    assert.equal(transport.aborted, false);
    stream.enqueue(bytes.subarray(96)); stream.close();
    await reloading;
    assert.equal(c.state.error, '');
    assert.equal(f.live.temp_openai, f.records.get('A').temperature);
    assert.equal(writes(f), 0);
    assert.equal(directoryReads, 1);
  } finally {
    try { stream?.error(Error('test completed')); } catch { /* Already consumed. */ }
    await turn(); t.mock.timers.tick(1000);
    await reloading;
  }
});

for (const outcome of ['wrong name', 'lost response', 'clear rejection', 'no commit']) {
  test(`ordinary save checks the actual native response and safely handles ${outcome}`, async t => {
    const { f, c } = await setup(fixtures.baselines.find(baseline => baseline.version === '1.18.0'), t);
    const fetch = f.host.fetch;
    let attempts = 0;
    f.host.fetch = async (url, init) => {
      if (new URL(url).pathname !== '/api/presets/save') return fetch(url, init);
      attempts++;
      assert.equal(init.method, 'POST');
      assert.equal(new Headers(init.headers).get('X-Test-Only'), 'mock');
      const body = JSON.parse(init.body);
      assert.equal(body.name, 'A'); assert.equal(body.apiId, 'openai');
      if (outcome === 'clear rejection') return new Response('', { status: 403 });
      if (outcome === 'no commit') throw new TypeError('Transport closed before commit');
      await fetch(url, init);
      if (outcome === 'wrong name') return Response.json({ name: 'B' });
      throw new TypeError('Transport closed after commit');
    };
    c.edit('custom'); c.draft({ name: 'Desired text' }); await c.saveEdit(); await c.saveChanges();
    assert.equal(attempts, 1);
    const committed = outcome === 'wrong name' || outcome === 'lost response';
    assert.equal(f.records.get('A').prompts[1].name, committed ? 'Desired text' : '写作-正文');
    assert.equal(c.state.dirty, !committed);
    if (committed) {
      assert.equal(c.state.error, '');
      assert.equal(reads(f), 1);
      assert.equal(c.state.snapshot.raw.prompts[1].name, 'Desired text');
    } else {
      assert.equal(f.live.prompts[1].name, '写作-正文');
      assert.match(c.state.error, outcome === 'clear rejection' ? /403/ : /未确认|未完成|失败/);
      assert.equal(c.state.pendingRaw.prompts[1].name, 'Desired text');
      if (outcome === 'clear rejection') assert.equal(reads(f), 0);
    }
  });
}
for (const baseline of fixtures.baselines) {
  const label = `save performance [native ${baseline.id}; mocked host]`;
  test(`${label} switch and delete consolidate directory reads without losing disk verification`, async t => {
    const { f, c } = await setup(baseline, t);
    await c.select('B');
    assert.equal(c.state.error, ''); assert.equal(c.state.snapshot.name, 'B');
    assert.equal(reads(f), 2);
    f.controls.http.length = 0;
    await c.deletePreset();
    assert.equal(c.state.error, ''); assert.equal(c.state.snapshot.name, 'A');
    assert.equal(reads(f), 3);
    assert.deepEqual(c.state.snapshot.names, ['A']);
    assert.equal(f.records.has('B'), false);
    assert.deepEqual(c.state.snapshot.raw, f.records.get('A'));
  });
  test(`${label} edited title uses the one native write receipt and no directory reads`, async t => {
    const { f, c } = await setup(baseline, t); const before = copy(f.records.get('A'));
    c.edit('custom'); c.draft({ name: 'Changed synthetic title' }); await c.saveEdit(); await c.saveChanges();
    assert.equal(c.state.error, ''); assert.equal(c.state.draft, null); assert.equal(writes(f), 1); assert.equal(reads(f), 0);
    before.prompts.find(p => p.identifier === 'custom').name = 'Changed synthetic title';
    assert.deepEqual(f.records.get('A'), before); assert.deepEqual(c.state.snapshot.raw, before);
  });
  test(`${label} reorder saves once without reading back the directory`, async t => {
    const { f, c } = await setup(baseline, t);
    await c.move('custom', 'main', c.revision()); await c.saveChanges();
    assert.equal(c.state.error, ''); assert.equal(writes(f), 1); assert.equal(reads(f), 0);
    assert.deepEqual(c.rows().filter(r => r.attached).map(r => r.prompt.identifier), ['custom', 'main']);
  });
  test(`${label} only exact receipts cover notifications; live edits, cloning and newer events invalidate`, async t => {
    const { f, adapter } = await setup(baseline, t); const s = await adapter.read();
    assert.equal(adapter.coversNotifications(s), true); assert.equal(adapter.coversNotifications(copy(s)), false);
    f.live.prompts[1].third_party_added = { retain: true };
    assert.equal(adapter.coversNotifications(s), false); delete f.live.prompts[1].third_party_added;
    assert.equal(adapter.coversNotifications(s), true);
    await f.events.emit('settings', {}); assert.equal(adapter.coversNotifications(s), false);
    const fresh = await adapter.read(); assert.equal(adapter.coversNotifications(fresh), true);
    await f.events.emit('before', {}); assert.equal(adapter.coversNotifications(fresh), false);
  });
  test(`${label} newer external notification after final save read is not swallowed`, async t => {
    const { f, adapter, c } = await setup(baseline, t); const save = adapter.save.bind(adapter);
    adapter.save = async (...args) => {
      const saved = await save(...args), actual = copy(f.records.get('A'));
      actual.prompts[1].late_external = { retained: true };
      f.records.set('A', actual); f.live.prompts[1].late_external = { retained: true };
      await f.events.emit('settings', {}); return saved;
    };
    c.edit('custom'); c.draft({ name: 'Changed' }); await c.saveEdit(); await c.saveChanges();
    assert.equal(reads(f), 1); assert.equal(writes(f), 1);
    assert.deepEqual(c.state.snapshot.raw.prompts[1].late_external, { retained: true });
  });
  test(`${label} an unchanged native settings notification during confirmed save does not read the directory`, async t => {
    const { f, c } = await setup(baseline, t); const fetch = f.host.fetch.bind(f.host);
    f.host.fetch = async (...args) => {
      const response = await fetch(...args);
      if (new URL(String(args[0])).pathname === '/api/presets/save') {
        const json = response.json.bind(response);
        response.json = async () => { const value = await json(); await f.events.emit('settings', {}); return value; };
      }
      return response;
    };
    c.edit('custom'); c.draft({ name: 'Changed' }); await c.saveEdit(); await c.saveChanges();
    assert.equal(c.state.error, ''); assert.equal(reads(f), 0); assert.equal(writes(f), 1);
  });
  test(`${label} explicit refresh during pending save is never discarded as a covered notification`, async t => {
    const { f, c } = await setup(baseline, t); const gate = f.gate('before'); t.after(() => gate.release());
    c.edit('custom'); c.draft({ name: 'Changed' }); await c.saveEdit(); const pending = c.saveChanges();
    await gate.entered; await c.refresh(); gate.remove(); gate.release(); await pending;
    assert.equal(c.state.error, ''); assert.equal(reads(f), 1); assert.equal(writes(f), 1);
  });
  test(`${label} unchanged edit stays local with no read, HTTP write or apply cycle`, async t => {
    const { f, c } = await setup(baseline, t); const before = copy(f.records.get('A'));
    c.edit('custom'); await c.saveEdit(); await c.saveChanges();
    assert.equal(c.state.error, ''); assert.equal(c.state.draft, null);
    assert.equal(reads(f), 0); assert.equal(writes(f), 0); assert.equal(f.controls.changes.length, 0);
    assert.deepEqual(f.records.get('A'), before);
  });
  test(`${label} ordinary save rejects a changed current native value; a disk-only change follows native overwrite`, async t => {
    const { f, c } = await setup(baseline, t); c.edit('custom'); c.draft({ name: 'local' });
    const actual = copy(f.records.get('A')); actual.prompts[1].content = 'synthetic external edit';
    f.records.set('A', actual); f.live.prompts[1].content = 'synthetic external edit';
    await c.saveEdit(); await c.saveChanges();
    assert.equal(writes(f), 0); assert(c.state.dirty); assert(c.state.conflict); assert.match(c.state.error, /修改|保存/);
    assert.deepEqual(f.records.get('A'), actual); assert.equal(c.state.pendingRaw.prompts[1].name, 'local');
    f.presets[f.names.A] = copy(actual);
    await c.reload();
    f.records.get('A').prompts[1].content = 'silent external edit after reload';
    c.edit('custom'); c.draft({ name: 'Explicit native overwrite' }); await c.saveEdit();
    await c.saveChanges();
    assert.equal(c.state.error, ''); assert.equal(writes(f), 1);
    assert.equal(f.records.get('A').prompts[1].name, 'Explicit native overwrite');
    assert.equal(f.records.get('A').prompts[1].content, 'synthetic external edit');
  });
}

for (const baseline of fixtures.baselines) test(baseline.version + ' native Save As optional undefined values follow the actual JSON wire format for open, switch, migration and edit', async t => {
  // Unit-level adapter call. The real bound controller route is covered in binding-safety.
  const f=await nativeHost(baseline),adapter=await createSTAdapter(f.host);
  t.after(()=>{adapter.dispose();f.cleanup();});
  for(const name of ['A','B']){
    const preset=f.native.manager.getCompletionPresetByName(name);
    preset.optional_field=undefined;
    preset.extra={kept:'保留',empty:undefined,sequence:[undefined,7]};
  }
  const loaded=adapter.readLoadedForDisplay();
  const equivalent=copy(f.native.manager.getCompletionPresetByName('A'));
  assert.deepEqual(loaded.raw,equivalent);
  assert.deepEqual(adapter.readLoadedPresetByName('B').raw.extra,{kept:'保留',sequence:[null,7]});
  assert.equal(Object.hasOwn(f.native.manager.getCompletionPresetByName('A'),'optional_field'),true,'host cache remains untouched');
  const scope={signal:new AbortController().signal,isCurrent:()=>true};
  const after=await adapter.selectLoaded('B',loaded,scope);
  assert.equal(after.name,'B');
  assert.equal(adapter.matchesLoadedPreset(after),true);
  assert.deepEqual(after.raw.extra,equivalent.extra);
  const next=copy(after.raw);
  next.prompts[1].name='edited after Save As';
  await adapter.save(after,next);
  assert.equal(reads(f),0);
  assert.equal(writes(f),1);
  assert.deepEqual(f.records.get('B').extra,equivalent.extra);
  f.native.manager.getCompletionPresetByName('A').broken=Infinity;
  assert.throws(()=>adapter.readLoadedPresetByName('A'),/非有限/);
});

for(const baseline of fixtures.baselines){
  const version=baseline.id;
  for(const scenario of ['temporary parameters','source changed','source changed during selection','renaming a changed source']) {
    test(version+' delete and rename check the affected file only: '+scenario, async t=>{
      const {f,c}=await setup(baseline,t);
      const original=copy(f.records.get('B'));
      const change=()=>{
        f.records.get('A').peerData='saved on another device';
        // Standalone deletion still verifies disk. Rename observes the native
        // session only. A disk-only change is tested separately below.
        if (scenario.startsWith('renaming'))
          f.native.manager.getCompletionPresetByName('A').peerData='saved on another device';
      };
      if(scenario==='temporary parameters'){
        f.live.stream_openai=!f.live.stream_openai;f.live.function_calling=!f.live.function_calling;
        f.live.impersonation_prompt='temporary';
      }else if(scenario==='source changed during selection'){
        const select=f.native.manager.selectPreset.bind(f.native.manager);
        f.native.manager.selectPreset=async value=>{const result=await select(value);change();return result;};
      }else change();
      if(scenario.startsWith('renaming')) await c.renamePreset('Rename target');
      else await c.deletePreset();
      const deletes=f.controls.http.filter(r=>r.pathname==='/api/presets/delete').length;
      assert.equal(writes(f),0,'an already stale source must not create a renamed file');
      assert.deepEqual(f.records.get('B'),original);
      if(scenario==='temporary parameters'){
        assert.equal(c.state.error,'');assert.equal(deletes,1);assert(!f.records.has('A'));
        assert.equal(c.state.snapshot.name,'B');assert.deepEqual(c.state.snapshot.raw,original);
      }else{
        assert(c.state.error);assert.equal(deletes,0);
        assert.equal(f.records.get('A').peerData,'saved on another device');
        if(scenario!=='source changed during selection')assert.equal(f.native.manager.getSelectedPresetName(),'A');
      }
    });
  }
}

for (const baseline of fixtures.baselines) {
  for (const mode of ['unbound edit', 'unrelated broadcast', 'bound edit', 'changed binding mode']) {
    test(baseline.id + ' draft settings receipt: ' + mode, async t => {
      const originalUrl = 'https://old.example.invalid/v1', nextUrl = 'https://different.example.invalid/v1';
      const f = await nativeHost(baseline, {extra:{custom_url: originalUrl, custom_model:'stored'}});
      const bound = mode === 'bound edit';
      f.live.bind_preset_to_connection = bound;
      const adapter = await createSTAdapter(f.host), c = createController(adapter);
      t.after(() => { c.dispose(); f.cleanup(); });
      await c.refresh(); c.edit('custom'); c.draft({name:'Keep this edit'}); await c.saveEdit();
      f.controls.http.length=0;
      if (mode === 'changed binding mode') f.live.bind_preset_to_connection = true;
      if (mode.endsWith('edit')) Object.assign(f.live, {custom_url:nextUrl, custom_model:'temporary'});
      await f.events.emit('settings', {});
      await new Promise(resolve => setImmediate(resolve));
      await c.saveChanges();
      if (bound || mode === 'changed binding mode') {
        assert.equal(writes(f), 0);
        assert.equal(c.state.dirty, true);
        return;
      }
      assert.equal(c.state.error,'');
      assert.equal(writes(f),1);
      assert.equal(f.records.get('A').prompts[1].name,'Keep this edit');
      assert.equal(f.records.get('A').custom_url,originalUrl);
      assert.equal(f.records.get('A').custom_model,'stored');
      if (mode === 'unbound edit') {
        assert.equal(f.live.custom_url,nextUrl); assert.equal(f.live.custom_model,'temporary');
      }
      assert.equal(reads(f),0,'unrelated settings must not trigger a directory read');
    });
  }
}

for (const baseline of fixtures.baselines) {
  for (const mode of ['enabled', 'disabled', 'different limit', 'manual parameter']) {
    test(baseline.id + ' late Helper context projection during an open draft: ' + mode, async t => {
      const f = await nativeHost(baseline, { extra:{openai_max_context:4095,max_context_unlocked:false} });
      const ctx=f.host.SillyTavern.getContext();
      ctx.extensionSettings={tavern_helper: {optimize: {maximize_preset_context_length:mode !== 'disabled'}}};
      f.host.SillyTavern.getContext=()=>ctx;
      f.live.bind_preset_to_connection=false;
      const adapter=await createSTAdapter(f.host),c=createController(adapter);
      t.after(()=>{c.dispose();f.cleanup();});
      await c.refresh();f.controls.http.length=0;
      c.edit('custom');c.draft({name:'New title'});
      Object.assign(f.live,{openai_max_context:mode==='different limit'?1999999:2000000, max_context_unlocked:true});
      if(mode==='manual parameter') f.live.temp_openai=0.1234;
      await f.events.emit('settings');await new Promise(resolve=>setImmediate(resolve));
      await c.saveEdit(); f.live.custom_model='only at runtime';
      await f.events.emit('settings');await new Promise(resolve=>setImmediate(resolve));
      await c.saveChanges();
      if (mode!=='enabled') {
        assert.equal(writes(f),0);assert(c.state.conflict && c.state.dirty);
        return;
      }
      assert.equal(c.state.error,'');
      assert.equal(reads(f),0);assert.equal(writes(f),1);
      assert.equal(f.records.get('A').prompts[1].name,'New title');
      assert.equal(f.records.get('A').openai_max_context,4095);
      assert.equal(f.records.get('A').max_context_unlocked,false);
      assert.equal(f.live.custom_model,'only at runtime');
    });
  }
}

for (const baseline of fixtures.baselines) {
  for (const mode of ['free text','in list','bound','other source','input changed','already selected']) {
    test(baseline.id+' custom model stays live when Helper reissues model change: '+mode, async t=>{
      const f=await nativeHost(baseline,{extra:{custom_model:'stored',chat_completion_source:'custom'}});
      f.live.bind_preset_to_connection=mode==='bound';
      const model=mode==='bound'?'stored':'temporary';
      const current=mode==='already selected'?'temporary':'stored';
      const choice={ value:current, options:[{value:''},{value:'stored'}] };
      if (mode==='in list'||mode==='already selected') choice.options.push({value:'temporary'});
      const input={value:mode==='input changed'?'newer':model};
      f.host.document={getElementById(id){return id==='model_custom_select'?choice:id==='custom_model_id'?input:null;}};
      f.live.chat_completion_source=mode==='other source'?'openai':'custom';
      const adapter=await createSTAdapter(f.host),c=createController(adapter);
      t.after(()=>{c.dispose();f.cleanup();});
      await c.refresh();f.controls.http.length=0;
      c.edit('custom');c.draft({name:'Changed title'});await c.saveEdit();
      f.live.custom_model=model;
      // Helper unlocks context on the AFTER event. ST retriggers the model
      // select's change handler, including a previous selection for free text.
      f.events.on('after',()=>{
        if (f.live.chat_completion_source==='custom' && choice.value && mode!=='input changed') f.live.custom_model=choice.value;
      });
      await c.saveChanges();
      assert.equal(c.state.error,'');
      assert.equal(reads(f),0);assert.equal(writes(f),1);
      assert.equal(f.records.get('A').custom_model,'stored');
      assert.equal(f.live.custom_model,model);
      assert.equal(choice.value,mode==='free text'?'':mode==='in list'?'temporary':current);
    });
  }
}

for (const [existing, requested] of [['Cafe','Café'], ['A版','Ａ版'], ['简体第1卷','简体第①卷'], ['文\u200d字','文字'], ['A1','A[1]'], ['I','ı']]) {
  test('distinct native file names can coexist: ' + existing + ' / ' + requested, async t => {
    const { f, adapter, c } = await setup(fixtures.baselines.find(b => b.version === '1.18.0'), t);
    const prior = copy(f.records.get('B'));
    f.records.set(existing, copy(prior));
    const snapshot = c.state.snapshot;
    const actual = await adapter.create(snapshot, requested, snapshot.raw);
    assert.equal(actual.name, requested);
    assert.deepEqual(f.records.get(requested), snapshot.raw);
    assert.deepEqual(f.records.get(existing), prior);
    assert.equal(writes(f), 1);
  });
}
for (const [existing, requested] of [['A','a'], ['e\u0301','é'], ['Σ','ς'], ['K','K'], ['A[1]','a[1]'], ['A','A']]) {
  test('native file name collision cannot overwrite another preset: ' + existing + ' / ' + requested, async t => {
    const { f, adapter, c } = await setup(fixtures.baselines.find(b => b.version === '1.18.0'), t);
    const prior = copy(f.records.get('B'));
    f.records.set(existing, copy(prior));
    await assert.rejects(adapter.create(c.state.snapshot, requested, c.state.snapshot.raw), /已存在同名预设/);
    assert.deepEqual(f.records.get(existing), prior);
    assert.equal(writes(f), 0);
  });
}
