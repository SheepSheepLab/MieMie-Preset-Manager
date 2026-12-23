// Copyright (C) 2026 louisSSR
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

/* Native method bodies are upstream AST fixtures; the surrounding host is mocked, not actual SillyTavern. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fixtures = require('./fixtures/st-native-contracts.json');
const { nativeHost, deferred, copy } = require('./helpers/st-native-host.cjs');
const { createSTAdapter } = require('../.test-build/st-adapter.js');
const { createController } = require('../.test-build/controller.js');
const options = { timeout: 2500 };
const turn = () => new Promise(resolve => setImmediate(resolve));

test.describe('Version-pinned native contract snippets with mocked dependencies', { timeout: 12000 }, () => {
for (const baseline of fixtures.baselines) {
  const label = `[native snippets ${baseline.id}; mocked host]`;
  const is18 = baseline.version.startsWith('1.18.');
  test(`${label} imports an old preset under a long valid Chinese filename without rewriting its source`, options, async t => {
    const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host), controller = createController(adapter);
    t.after(() => { controller.dispose(); f.cleanup(); });
    const name = '预'.repeat(61), before = copy(f.records.get('A'));
    const old = { main_prompt: '旧正文', nsfw_prompt: '旧辅助', temperature: 0.4,
      extensions: { plugin: { keep: true } }, future_top: { keep: ['旧设置'] } };
    await controller.refresh();
    await controller.importText(`${name}.json`, JSON.stringify(old));
    assert.equal(controller.state.error, '');
    assert.equal(controller.state.snapshot.name, name);
    const saved = f.records.get(name);
    assert.equal(saved.prompts.find(entry => entry.identifier === 'main').content, old.main_prompt);
    assert.equal(saved.prompts.find(entry => entry.identifier === 'nsfw').content, old.nsfw_prompt);
    assert.ok(saved.prompt_order.find(entry => entry.character_id === 100001).order.some(entry => entry.identifier === 'main'));
    assert.deepEqual(saved.extensions, old.extensions);
    assert.deepEqual(saved.future_top, old.future_top);
    assert.equal(saved.main_prompt, undefined);
    assert.deepEqual(f.records.get('A'), before);
    const saves = f.controls.http.filter(request => request.pathname === '/api/presets/save').length;
    await controller.importText('Invalid.json', JSON.stringify({ ...old, prompts: 'broken' }));
    assert.match(controller.state.error, /已损坏/);
    assert.equal(f.controls.http.filter(request => request.pathname === '/api/presets/save').length, saves);
  });
  test(`${label} keeps missing or empty ordering intact in the saved raw preset, including independent groups and fields`, options, async t => {
    const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host), controller = createController(adapter);
    t.after(() => { controller.dispose(); f.cleanup(); });
    const raw = copy(f.records.get('A'));
    const alternate = raw.prompt_order[0];
    await controller.refresh();
    await controller.importText('Missing Order.json', JSON.stringify({ ...raw, prompt_order: [alternate] }));
    assert.equal(controller.state.error, '');
    const missing = f.records.get('Missing Order');
    assert.deepEqual(missing.prompt_order[0], alternate);
    assert.deepEqual(missing,{...raw,prompt_order:[alternate]});
    await controller.importText('Empty Order.json', JSON.stringify({ ...raw, prompt_order: [alternate, { character_id: 100001,
      order: [], future_group: { keep: true } }] }));
    assert.equal(controller.state.error, '');
    const empty = f.records.get('Empty Order').prompt_order.find(entry => entry.character_id === 100001);
    assert.deepEqual(empty.order, []);
    assert.deepEqual(empty.future_group, { keep: true });
  });
  test(`${label} new preset reads the shipped Default regardless of the selected or edited Default preset`, options, async t => {
    const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host), controller = createController(adapter);
    t.after(() => { controller.dispose(); f.cleanup(); });
    const stock = require(is18 ? './fixtures/st-1.18.0-default.json' : './fixtures/st-1.19.0-default.json');
    const custom = copy(f.records.get('A'));
    const editedDefault = copy(custom);
    editedDefault.prompts[0].name = 'Edited Main';
    editedDefault.prompt_order[1].order.reverse();
    await adapter.create(await adapter.read(), 'Default', editedDefault);
    await controller.refresh();
    await controller.newPreset('From edited Default');
    assert.equal(controller.state.error, '');
    await controller.select('A');
    await controller.newPreset('From custom');
    assert.equal(controller.state.error, '');
    assert.deepEqual(f.records.get('From edited Default'), stock);
    assert.deepEqual(f.records.get('From custom'), stock);
    assert.deepEqual(f.records.get('Default'), editedDefault);
    assert.deepEqual(f.records.get('A'), custom);
    f.controls.defaultAvailable = false;
    const saved = f.controls.http.filter(r => r.pathname === '/api/presets/save').length;
    await controller.newPreset('Missing template');
    assert.equal(controller.state.error, '');
    const fallback=f.records.get('Missing template');
    assert.deepEqual(fallback.prompts,stock.prompts);
    assert.equal(fallback.proxy_password,stock.proxy_password);
    assert.equal(fallback.bind_preset_to_connection,true);
    assert.equal(f.controls.http.filter(r => r.pathname === '/api/presets/save').length, saved+1);
  });
  test(`${label} opening preserves native edits and only manual reload applies the saved preset`, options, async t => {
    const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host), controller = createController(adapter);
    t.after(() => { controller.dispose(); f.cleanup(); });
    const saved = copy(f.records.get('A'));
    const selections = f.controls.changes.length;
    f.live.prompts[1].content = 'unsaved native edit';
    await controller.refresh();
    assert.match(controller.state.error, /原生界面有未保存修改/);
    assert.equal(f.live.prompts[1].content, 'unsaved native edit');
    assert.equal(f.controls.changes.length, selections);
    await controller.prepareOpen();
    assert.equal(f.live.prompts[1].content, 'unsaved native edit');
    assert.equal(f.controls.changes.length, selections);
    assert.deepEqual(controller.loadedPreview().raw, saved);
    await controller.reload();
    assert.equal(controller.state.error, '');
    assert.equal(f.live.prompts[1].content, saved.prompts[1].content);
    assert.deepEqual(controller.state.snapshot.raw, saved);
    assert.equal(f.controls.changes.length, selections + 1);
    await controller.prepareOpen();
    assert.equal(f.controls.changes.length, selections + 1, 'clean open does not reapply the preset');

    controller.edit('custom'); controller.draft({ content: 'manager draft' });
    f.live.prompts[1].content = 'later native edit';
    await controller.prepareOpen();
    assert.equal(controller.state.draft.patch.content, 'manager draft');
    assert.equal(f.live.prompts[1].content, 'later native edit');
    await controller.reload();
    assert.equal(controller.state.error, '');
    assert.equal(controller.state.draft, null);
    assert.equal(f.live.prompts[1].content, saved.prompts[1].content);
    assert.deepEqual(f.records.get('A'), saved);
    assert.equal(f.controls.http.filter(r => r.pathname === '/api/presets/save').length, 0);
  });
  test(`${label} an explicit restore cannot target a different selected preset`, options, async t => {
    const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host);
    t.after(() => { adapter.dispose(); f.cleanup(); });
    await adapter.select('B', await adapter.read());
    const selections = f.controls.changes.length;
    f.live.prompts[1].content = 'edit on B';
    await assert.rejects(adapter.restoreSavedPreset('A'), /已切换到其他预设/);
    assert.equal(f.live.prompts[1].content, 'edit on B');
    assert.equal(f.controls.changes.length, selections);
  });
  for (const [key, value] of [['injection_depth', 7], ['injection_order', 100], ['third_party_added', { preserve: 'synthetic external edit' }]]) {
    test(`${label} B1 refresh cannot rebase a draft over live-added ${key}`, options, async t => {
      const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host), controller = createController(adapter);
      t.after(() => { controller.dispose(); f.cleanup(); });
      await controller.refresh();
      const original = copy(f.records.get('A')), revision = controller.state.snapshot.revision;
      assert.equal(Object.hasOwn(original.prompts[1], key), false);
      f.live.prompts[1][key] = copy(value);
      await controller.refresh();
      assert.match(controller.state.error, /未保存修改/);
      assert.equal(controller.state.snapshot.revision, revision, 'conflicted live must not become a safe revision');
      controller.edit('custom'); controller.draft({ name: 'only title changed' });
      await controller.saveEdit(); await controller.saveChanges();
      assert.match(controller.state.error, /未保存修改/);
      assert.deepEqual(f.live.prompts[1][key], value);
      assert.deepEqual(f.records.get('A'), original);
      assert.equal(f.controls.http.filter(r => r.pathname === '/api/presets/save').length, 0);
    });
  }
  test(`${label} B1 rejects added order-entry/group fields and existing prompt edits`, options, async t => {
    for (const mutate of [
      f => { f.live.prompt_order[1].order[0].third_party_added = { keep: true }; },
      f => { f.live.prompt_order[0].third_party_added = { keep: true }; },
      f => { f.live.prompts[1].future_prompt.x = 2; },
    ]) {
      const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host);
      t.after(() => { adapter.dispose(); f.cleanup(); });
      const snapshot = await adapter.read(); mutate(f);
      await assert.rejects(adapter.read(), /未保存修改/);
      await assert.rejects(adapter.save(snapshot, snapshot.raw), /未保存修改/);
    }
  });
  test(`${label} B1 permits exact native missing-marker defaults but rejects edits and unknown additions`, options, async t => {
    const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host);
    t.after(() => { adapter.dispose(); f.cleanup(); });
    const original = copy(f.records.get('A'));
    const marker = { identifier: 'chatHistory', name: 'Chat History', system_prompt: true, marker: true };
    f.live.prompts.push(marker);
    const snapshot = await adapter.read();
    assert.deepEqual(snapshot.raw, original, 'native supplement must not be copied into raw');
    marker.third_party_added = { keep: true };
    await assert.rejects(adapter.read(), /未保存修改/);
    delete marker.third_party_added; marker.name = 'external title';
    await assert.rejects(adapter.read(), /未保存修改/);
  });

  test(`${label} selectPreset has the upstream void / promise return contract`, options, async t => {
    const f = await nativeHost(baseline); t.after(() => f.cleanup());
    const completed = deferred();
    f.events.on('changed', payload => { if (payload.name === 'B') completed.resolve(); });
    const result = f.native.manager.selectPreset(f.native.manager.findPreset('B'));
    if (is18) assert.equal(result, undefined);
    else assert.equal(typeof result?.then, 'function');
    await completed.promise; await result;
    assert.equal(f.native.manager.getSelectedPresetName(), 'B');
    assert.deepEqual(copy(f.native.manager.getCompletionPresetByName('B')), f.records.get('B'));
  });

  test(`${label} subscribes before selection and waits through BEFORE + AFTER; wrong events cannot unlock`, options, async t => {
    const f = await nativeHost(baseline);
    const adapter = await createSTAdapter(f.host);
    const before = f.gate('before'), after = f.gate('after');
    t.after(() => { before.release(); after.release(); adapter.dispose(); f.cleanup(); });
    const baselineListeners = f.events.count('changed');
    let settled = false;
    const pending = adapter.select('B', await adapter.read());
    pending.then(() => { settled = true; }, () => { settled = true; });
    await before.entered;
    assert(f.controls.changes.at(-1).completionListenersBeforeTrigger > baselineListeners);
    assert.equal(settled, false);
    await f.events.emit('changed', { apiId: 'textgenerationwebui', name: 'B' });
    await f.events.emit('changed', { apiId: 'openai', name: 'A' });
    await turn(); assert.equal(settled, false);
    before.release(); await after.entered;
    assert.equal(f.live.prompts[0].content, 'B');
    await turn(); assert.equal(settled, false, 'visible settings are not the AFTER completion barrier');
    after.release();
    const selected = await pending;
    assert.equal(selected.name, 'B');
    assert.equal(f.events.count('changed'), baselineListeners);
    assert.equal(f.controls.activeTimers.size, 0);
  });

  test(`${label} native save/create/rename/delete retain complete raw JSON and unrelated presets`, options, async t => {
    const f = await nativeHost(baseline), adapter = await createSTAdapter(f.host);
    t.after(() => { adapter.dispose(); f.cleanup(); });
    const originalA = copy(f.records.get('A')), originalB = copy(f.records.get('B'));
    const a = await adapter.read(), edited = copy(a.raw);
    edited.prompts[1].name = '只改标题';
    const saved = await adapter.save(a, edited);
    assert.deepEqual(saved.raw, edited);
    assert.deepEqual(f.records.get('A'), edited);
    assert.deepEqual(edited.prompt_order, originalA.prompt_order);
    const created = await adapter.create(saved, 'A copy', edited);
    assert.equal(created.name, 'A copy');
    assert.deepEqual(created.raw, edited);
    assert.deepEqual(f.records.get('A'), edited);
    const renamed = await adapter.rename(created, 'Renamed');
    assert.equal(renamed.name, 'Renamed');
    assert(!f.records.has('A copy'));
    assert.deepEqual(f.records.get('Renamed'), edited);
    const deleted = await adapter.remove(renamed);
    assert.equal(deleted.name, 'A');
    assert(!f.records.has('Renamed'));
    assert.deepEqual(f.records.get('A'), edited);
    assert.deepEqual(f.records.get('B'), originalB);
    const saves = f.controls.http.filter(call => call.pathname === '/api/presets/save');
    assert.equal(saves.length, 3);
    for (const call of saves) assert.deepEqual(call.body.preset, edited);
  });

  test(`${label} preserves pollinations_endpoint with the version-specific native live target`, options, async t => {
    for (const bound of [true, false]) {
    const endpoint = 'https://endpoint.invalid/synthetic';
    const f = await nativeHost(baseline, { extra: { pollinations_endpoint: endpoint } });
    f.live.bind_preset_to_connection = bound;
    const adapter = await createSTAdapter(f.host); t.after(() => { adapter.dispose(); f.cleanup(); });
    assert.equal(Object.hasOwn(f.native.settingsToUpdate, 'pollinations_endpoint'), !is18);
    assert.equal(f.live.pollinations_endpoint, is18 ? 'host-default' : endpoint);
    const snapshot = await adapter.read(); assert.equal(snapshot.raw.pollinations_endpoint, endpoint);
    const edited = copy(snapshot.raw); edited.prompts[1].name = 'endpoint preserved';
    await adapter.save(snapshot, edited);
    assert.equal(f.records.get('A').pollinations_endpoint, endpoint);
    f.live.pollinations_endpoint = 'manually changed';
    if (is18 || !bound) assert.equal((await adapter.read()).raw.pollinations_endpoint, endpoint);
    else await assert.rejects(adapter.read(), /未保存修改/);
    }
  });

  test(`${label} preserves unmigrated model values and rejects actual connection edits`, options, async t => {
    const model = is18 ? 'gemini-3.1-flash-lite-preview' : 'constructor';
    const f = await nativeHost(baseline, { extra: { google_model: model } });
    const adapter = await createSTAdapter(f.host); t.after(() => { adapter.dispose(); f.cleanup(); });
    assert.equal(f.live.google_model, model);
    const original = await adapter.read();
    assert.equal((await adapter.save(original, original.raw)).raw.google_model, model);
    f.live.google_model = 'a-different-model';
    await assert.rejects(adapter.read(), /未保存修改/);
  });

  test(`${label} abort/dispose release subscriptions even while native BEFORE is pending`, options, async t => {
    for (const mode of ['abort', 'dispose']) {
      const f = await nativeHost(baseline);
      const adapter = await createSTAdapter(f.host), gate = f.gate('before');
      t.after(() => { gate.release(); adapter.dispose(); f.cleanup(); });
      const subscriptions = f.events.count('changed');
      const caller = new AbortController();
      const pending = adapter.select('B', await adapter.read(), () => !caller.signal.aborted, { signal: caller.signal, isCurrent: () => !caller.signal.aborted });
      const rejected = assert.rejects(pending, mode === 'abort' ? /cancelled by player/ : /停用/);
      await gate.entered;
      if (mode === 'dispose') adapter.dispose(); else caller.abort(new Error('cancelled by player'));
      await rejected;
      assert.equal(f.events.count('changed'), mode === 'dispose' ? 0 : subscriptions);
      assert.equal(f.controls.activeTimers.size, 0);
      gate.release(); await turn();
      adapter.dispose();
      assert.equal(f.events.count('changed'), 0);
    }
  });

  if (!is18) {
    test(`${label} all three google/vertexai migrations are comparison-only and raw remains unchanged`, options, async t => {
      for (const stable of ['gemini-3.1-flash-lite', 'gemini-3.1-flash-image', 'gemini-3-pro-image']) {
        const legacy = stable + '-preview';
        const f = await nativeHost(baseline, { extra: { google_model: legacy, vertexai_model: legacy } });
        const adapter = await createSTAdapter(f.host); t.after(() => { adapter.dispose(); f.cleanup(); });
        assert.equal(f.live.google_model, stable); assert.equal(f.live.vertexai_model, stable);
        const snapshot = await adapter.read();
        assert.equal(snapshot.raw.google_model, legacy); assert.equal(snapshot.raw.vertexai_model, legacy);
        const edited = copy(snapshot.raw); edited.prompts[1].name = 'model migration preserved';
        const saved = await adapter.save(snapshot, edited);
        assert.deepEqual(saved.raw, edited); assert.deepEqual(f.records.get('A'), edited);
        f.live.google_model = 'other-user-selected-model';
        await assert.rejects(adapter.read(), /未保存修改/);
        f.live.google_model = stable; f.live.vertexai_model = 'other-user-selected-model';
        await assert.rejects(adapter.read(), /未保存修改/);
        adapter.dispose();
      }
    });

    test(`${label} PRESET_CHANGED alone cannot trap abort/dispose in a later native listener`, options, async t => {
      for (const mode of ['abort', 'dispose']) {
        const f = await nativeHost(baseline);
        const adapter = await createSTAdapter(f.host), entered = deferred(), release = deferred();
        let tailListener;
        // Register after the adapter's completion listener, while native application is beginning.
        f.events.on('before', () => {
          tailListener = async payload => { if (payload.name === 'B') { entered.resolve(); await release.promise; } };
          f.events.on('changed', tailListener);
        });
        t.after(() => { release.resolve(); adapter.dispose(); f.cleanup(); });
        const permanent = f.events.count('changed');
        let settled = false;
        const caller = new AbortController();
      const pending = adapter.select('B', await adapter.read(), () => !caller.signal.aborted, { signal: caller.signal, isCurrent: () => !caller.signal.aborted });
        pending.then(() => { settled = true; }, () => { settled = true; });
        const rejected = assert.rejects(pending, mode === 'abort' ? /cancelled by player/ : /停用/);
        await entered.promise;
        assert.equal(settled, false);
        assert(f.events.history.some(item => item.event === 'changed' && item.payload.name === 'B'));
        if (mode === 'dispose') adapter.dispose(); else caller.abort(new Error('cancelled by player'));
        await rejected;
        assert.equal(f.controls.activeTimers.size, 0);
        assert.equal(f.events.count('changed'), mode === 'dispose' ? 1 : permanent + 1, 'only fixture tail listener may remain beyond permanent subscriptions');
        release.resolve(); await f.native.getPresetApplicationPromise();
        f.events.removeListener('changed', tailListener); adapter.dispose();
        assert.equal(f.events.count('changed'), 0);
      }
    });
  }
}
});
