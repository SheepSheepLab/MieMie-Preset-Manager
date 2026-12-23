// SPDX-License-Identifier: GPL-3.0-or-later
// Real method snapshots with isolated HTTP and independent native/disk state.
const test = require('node:test');
const assert = require('node:assert/strict');
const { nativeHost, copy } = require('./helpers/st-native-host.cjs');
const { baselines } = require('./fixtures/st-native-contracts.json');
const { createSTAdapter } = require('../.test-build/st-adapter.js');
const { createController } = require('../.test-build/controller.js');
const target = '测试 🐑 · 新名称';
const api = f => f.controls.http.map(r => r.pathname.split('/').pop());
async function setup(t, baseline) {
  const f = await nativeHost(baseline, { extra: { thirdparty: {nested: [1, false, '不改动']} } });
  const adapter = await createSTAdapter(f.host);
  const c = createController(adapter);
  t.after(() => { c.dispose(); f.cleanup(); });
  await c.refresh();
  f.controls.http.length = 0;
  return { f, c, adapter };
}
for (const baseline of baselines) {
  const title = baseline.id + ' native rename: ';
  test(title+'independent of settings/get, one save then one delete', async t => {
    const { f, c } = await setup(t, baseline);
    const before = copy(f.records.get('A'));
    f.live.stream_openai = !f.live.stream_openai;
    const real = f.host.fetch;
    let attempts = 0;
    f.host.fetch = (url, init) => {
      if (String(url).endsWith('/api/settings/get')) { attempts++; throw Error('slow directory'); }
      return real(url, init);
    };
    await c.renamePreset(target);
    assert.equal(c.state.error, '');
    assert.equal(c.state.snapshot.name, target);
    assert.deepEqual(api(f), ['save','delete']);
    assert.equal(attempts, 0);
    assert.deepEqual(f.records.get(target), before);
    assert(!f.records.has('A'));
    assert.equal(f.controls.http[1].body.name, 'A');
    assert.equal(f.live.preset_settings_openai, target);
  });
  for (const failure of ['save receipt lost','mismatched receipt','save rejected','never saved','delete receipt lost','delete rejected']) {
    test(title+failure+' never retries a write', async t => {
      const { f, c } = await setup(t, baseline);
      const real = f.host.fetch, remove = f.native.manager.deletePreset.bind(f.native.manager);
      let saves = 0, deletes = 0;
      f.host.fetch = async (url, init) => {
        if (!String(url).endsWith('/api/presets/save')) return real(url, init);
        saves++;
        if (failure === 'save rejected') return new Response(null,{status:403});
        if (failure === 'never saved') throw Error('offline');
        const response = await real(url,init);
        if (failure === 'save receipt lost') throw Error('offline');
        if (failure === 'mismatched receipt') return new Response(JSON.stringify({name:'another'}));
        return response;
      };
      f.native.manager.deletePreset = async name => {
        deletes++;
        const before = f.records.get(name);
        const ok = await remove(name);
        if (failure === 'delete receipt lost') throw Error('offline');
        if (failure === 'delete rejected') { f.records.set(name,before); return false; }
        return ok;
      };
      await c.renamePreset(target);
      const unsaved = ['save rejected','never saved'].includes(failure);
      const kept = unsaved || failure === 'delete rejected';
      assert.equal(saves,1);
      assert.equal(deletes,unsaved ? 0 : 1);
      assert.equal(api(f).filter(x=>x==='get').length,failure==='save rejected'?0:1);
      assert.equal(!!c.state.error,kept,c.state.error);
      assert.equal(f.records.has('A'),kept);
      assert.equal(f.records.has(target),!unsaved);
      assert.equal(c.state.snapshot.name,kept?'A':target);
      if (kept) assert.deepEqual(c.state.snapshot.raw, f.records.get('A'));
    });
  }
  test(title+'a disk-only edit to the destination is visible on demand, not pushed', async t => {
    const { f, c, adapter } = await setup(t, baseline);
    f.events.on('changed', event => { if (event?.name === target) f.records.get(target).remote = 'newer'; });
    await c.renamePreset(target);
    assert.equal(c.state.error, '');
    assert.deepEqual(api(f), ['save','delete']);
    assert.equal(c.state.snapshot.raw.remote, undefined);
    assert.equal(f.records.get(target).remote, 'newer');
    assert.equal((await adapter.read()).raw.remote, 'newer');
    assert.deepEqual(api(f),['save','delete','get']);
  });
  test(title+'manual reload applies the exact verified new name without writing', async t => {
    const { f, c, adapter } = await setup(t, baseline);
    const resolve = adapter.readForReload;
    adapter.readForReload = scope => resolve(scope, async old => { assert.equal(old,'A');return target; });
    const raw = f.records.get('A');
    raw.prompts[1].name = '新条目';
    f.records.set(target,raw); f.records.delete('A');
    assert.equal(c.state.snapshot.name,'A');
    await c.reload();
    assert.equal(c.state.error,'');
    assert.deepEqual(api(f),['get']);
    assert.equal(c.state.snapshot.name,target);
    assert.deepEqual(c.state.snapshot.raw,raw);
    assert.equal(f.live.preset_settings_openai,target);
    assert.equal(f.names.A,undefined);
    assert.equal(f.names.B,1);
  });
  test(title+'no verified identity does not choose an identical-looking file', async t => {
    const { f, c } = await setup(t, baseline);
    f.records.set(target,f.records.get('A')); f.records.delete('A');
    await c.reload();
    assert.match(c.state.error,/改名或删除/);
    assert.deepEqual(api(f),['get']);
    assert.equal(f.live.preset_settings_openai,'A');
    assert.ok(f.records.has(target));
  });
}
