// Copyright (C) 2026 louisSSR
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

import assert from 'node:assert/strict';
import test from 'node:test';
import { createSTAdapter, PresetOperationError } from '../st-adapter';
import { MAX_CLASSIC_ST_MINOR, MIN_CLASSIC_ST_MINOR, SUPPORTED_CLASSIC_RANGE } from '../host-compat';
import { createController } from '../controller';
import type { RawPreset } from '../contracts';
import { boundRegexCount, type PresetRegex } from '../preset-regex';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

test('downloaded regex appends to an inactive preset in file order and keeps edited rules on repeat downloads', async () => {
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  try {
    const active = await adapter.read();
    const previous = f.records.get('B')!;
    const original = { id: 'existing', scriptName: '用户的正则', findRegex: '自己修改', disabled: true };
    const first = { id: 'existing', scriptName: '公开正则一', findRegex: '原始内容', disabled: false };
    const second = { id: 'download', scriptName: '公开正则二', disabled: true };
    const raw = { ...previous, extensions: { future: 1, regex_scripts: [original] } };
    f.records.set('B', raw);
    f.presets[1] = copy(raw);
    assert.equal(boundRegexCount((await adapter.readPresetByName!('B')).raw), 1);
    await adapter.bindRegex!(active, 'B', [first, second]);
    const after = await adapter.read();
    assert.equal(after.name, 'A');
    assert.deepEqual(after.raw, active.raw);
    const saved = f.records.get('B')!;
    const entries = (saved.extensions as { regex_scripts: PresetRegex[] }).regex_scripts;
    assert.equal(entries.length, 3);
    assert.notEqual(entries[1].id, original.id);
    assert.deepEqual(entries, [original, { ...first, id: entries[1].id }, second]);
    assert.deepEqual(saved, { ...previous, extensions: { future: 1, regex_scripts: entries } });
    assert.deepEqual(f.presets[1], saved);
    await adapter.bindRegex!(after, 'B', [first, second]);
    const repeated = (f.records.get('B')!.extensions as { regex_scripts: PresetRegex[] }).regex_scripts;
    assert.deepEqual(repeated.slice(0, 3), entries);
    assert.deepEqual(repeated.slice(3), [{ ...first, id: repeated[3].id }, { ...second, id: repeated[4].id }]);
    assert.equal(new Set(repeated.map(entry => entry.id)).size, 5);
    assert.equal(f.controls.saveCalls, 2);
  } finally { adapter.dispose?.(); }
});

function preset(content = 'text'): RawPreset {
  return {
    temperature: 0.7, future_top: { untouched: ['x', 2] },
    prompts: [{ identifier: 'main', name: 'Main', system_prompt: true, role: 'system', content },
      { identifier: 'custom', name: 'Custom', system_prompt: false, role: 'user', content: 'custom', future_prompt: { x: 1 } }],
    prompt_order: [
      { character_id: 100000, future_group: 1, order: [{ identifier: 'custom', enabled: false, future_order: 5 }] },
      { character_id: 100001, order: [{ identifier: 'main', enabled: true }, { identifier: 'custom', enabled: true }] },
    ],
  };
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
function fake(version = '1.19.0') {
  const records = new Map<string, RawPreset>([['A', preset()], ['B', preset('other')]]);
  const names: Record<string, number> = { A: 0, B: 1 };
  const presets: RawPreset[] = [copy(records.get('A')!), copy(records.get('B')!)];
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const events = { OAI_PRESET_CHANGED_BEFORE: 'before', PRESET_CHANGED: 'changed', PRESET_DELETED: 'deleted', PRESET_RENAMED: 'renamed', SETTINGS_UPDATED: 'settings' };
  const on = (event: string, fn: (...args: unknown[]) => void) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(fn);
  };
  const emit = (event: string, payload?: unknown) => { for (const fn of [...(listeners.get(event) ?? [])]) fn(payload); };
  let selected = 'A';
  const live: Record<string, unknown> = {};
  const controls = {
    failSave: false, failDelete: false, diskFailure: false,
    saveGate: undefined as undefined | ReturnType<typeof deferred>,
    saveStarted: undefined as undefined | ReturnType<typeof deferred>,
    deleteGate: undefined as undefined | ReturnType<typeof deferred>,
    deleteStarted: undefined as undefined | ReturnType<typeof deferred>,
    saveCalls: 0,
  };
  const applyLive = (name: string) => {
    const raw = presets[names[name]];
    Object.keys(live).forEach(key => delete live[key]);
    Object.assign(live, copy(raw), { temp_openai: raw.temperature, bind_preset_to_connection: false, extensions: raw.extensions ?? {} });
  };
  async function commitPreset(name: string, value: RawPreset) {
    controls.saveCalls++;
    controls.saveStarted?.resolve();
    await controls.saveGate?.promise;
    if (controls.failSave) throw new Error('Network failure');
    records.set(name, copy(value));
  }
  const manager = {
    getAllPresets: () => Object.keys(names),
    getSelectedPresetName: () => selected,
    findPreset: (name: string) => names[name],
    getCompletionPresetByName: (name: string) => presets[names[name]],
    getPresetList: () => ({ presets, preset_names: names, settings: live }),
    selectPreset(value: number): void | Promise<void> {
      const application = (async () => {
        const name = Object.keys(names).find(key => names[key] === value)!;
        if (!name) throw new Error('Missing name');
        selected = name;
        emit('before', { presetName: name });
        await Promise.resolve();
        applyLive(name);
        emit('changed', { apiId: 'openai', name });
      })();
      return version.startsWith('1.18.') ? undefined : application;
    },
    updateList(name: string, value: RawPreset) {
      if (names[name] === undefined) names[name] = presets.length;
      presets[names[name]] = copy(value);
      void manager.selectPreset(names[name]);
    },
    async savePreset(name: string, value: RawPreset, options: { skipUpdate: boolean }) {
      assert.equal(options.skipUpdate, true);
      await commitPreset(name, value);
    },
    async deletePreset(name: string) {
      delete names[name]; // Native code changes cache before receiving the server response.
      if (!Object.keys(names).length) selected='';
      controls.deleteStarted?.resolve();
      await controls.deleteGate?.promise;
      if (controls.failDelete) return false;
      records.delete(name);
      return true;
    },
  };
  applyLive('A');
  const ctx = {
    getPresetManager: () => manager,
    getRequestHeaders: () => ({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'fixture' }),
    chatCompletionSettings: live,
    eventTypes: events,
    eventSource: { on, removeListener: (event: string, fn: (...args: unknown[]) => void) => listeners.get(event)?.delete(fn) },
  };
  const promptManager = { configuration: { promptOrder: { strategy: 'global', dummyId: 100001 } } };
  const host = {
    location: { href: 'http://localhost:8000/' },
    SillyTavern: { getContext: () => ctx },
    TavernHelper: { getTavernVersion: () => version, builtin: { promptManager } },
    fetch: async (url: string, init: RequestInit) => {
      assert.equal(init.method, 'POST');
      if (url === 'http://localhost:8000/api/presets/save') {
        const { name, preset, apiId } = JSON.parse(String(init.body));
        assert.equal(apiId, 'openai');
        await commitPreset(name, preset);
        return Response.json({ name });
      }
      assert.equal(url, 'http://localhost:8000/api/settings/get');
      if (controls.diskFailure) return { ok: false, json: async () => ({}) };
      return { ok: true, json: async () => ({ openai_setting_names: [...records.keys()], openai_settings: [...records.values()].map(value => JSON.stringify(value)) }) };
    },
    setTimeout, clearTimeout,
  } as unknown as Window;
  return { host, records, names, presets, live, controls, manager, listeners, ctx, promptManager };
}

test('opening is independent of a transient settings failure and an explicit refresh still retries', async () => {
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  const controller = createController(adapter);
  const errors: string[] = [];
  const originalFetch = f.host.fetch;
  let reads = 0;
  const sentTokens: string[] = [];
  f.ctx.getRequestHeaders = () => ({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'host-token-' + reads });
  f.host.fetch = async (url, init) => {
    sentTokens.push(new Headers(init?.headers).get('X-CSRF-Token')!);
    if (++reads === 1) return new Response('private server response', { status: 503 });
    return originalFetch(url, init);
  };
  controller.subscribe(() => { if (controller.state.error) errors.push(controller.state.error); });
  try {
    await controller.prepareOpen();
    assert.equal(controller.loadedPreview?.()?.name, 'A');
    assert.deepEqual(sentTokens, []);
    await controller.refresh();
    assert.equal(controller.state.snapshot?.name, 'A');
    assert.deepEqual(errors, []);
    assert.deepEqual(sentTokens, ['host-token-0', 'host-token-1']);
    assert.equal(f.controls.saveCalls, 0);
  } finally { controller.dispose(); }
});

test('explicit refresh finishes one slow native directory read beyond the old deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  const controller = createController(adapter);
  const originalFetch = f.host.fetch;
  const late = deferred();
  let reads = 0, initialSignal: AbortSignal | undefined;
  f.host.fetch = async (url, init) => {
    if (++reads === 1) {
      initialSignal = init?.signal ?? undefined;
      await late.promise;
      return originalFetch(url, init);
    }
    return originalFetch(url, init);
  };
  try {
    const opening = controller.refresh();
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(35000);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(initialSignal?.aborted, false);
    assert.equal(reads, 1);
    late.resolve();
    await opening;
    assert.equal(initialSignal?.aborted, false);
    assert.equal(controller.state.snapshot?.name, 'A');
    assert.equal(controller.state.error, '');
    assert.equal(reads, 1);
    late.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(controller.state.snapshot?.name, 'A');
    assert.equal(f.controls.saveCalls, 0);
  } finally { late.resolve(); controller.dispose(); }
});

test('opening displays native data without restarting a pending explicit refresh', async () => {
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  const controller = createController(adapter);
  await controller.refresh();
  f.presets[0].future_top = { thirdPartyCacheChange: true };
  const originalFetch = f.host.fetch;
  let reads = 0;
  const release = deferred();
  f.host.fetch = async (url, init) => { reads++; await release.promise; return originalFetch(url, init); };
  const refreshing = controller.refresh();
  const first = controller.prepareOpen();
  const second = controller.prepareOpen();
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(controller.state.snapshot, null);
    assert.equal(controller.loadedPreview?.()?.name, 'A');
    assert.equal(controller.state.busy, false, 'view confirmation is not a write');
    assert.equal(reads, 1);
    assert.equal(controller.state.error, '');
  } finally {
    release.resolve();
    await Promise.all([first, second, refreshing]);
    controller.dispose();
  }
});

test('closing a view removes its preview without interrupting an independent refresh', async () => {
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  const controller = createController(adapter);
  await controller.refresh();
  f.presets[0].future_top = { thirdPartyCacheChange: true };
  const originalFetch = f.host.fetch;
  const release = deferred();
  let signal: AbortSignal | null | undefined;
  f.host.fetch = async (url, init) => {
    signal = init?.signal;
    await release.promise;
    return originalFetch(url, init);
  };
  const refreshing = controller.refresh();
  try {
    await controller.prepareOpen();
    await new Promise(resolve => setImmediate(resolve));
    controller.cancelOpen?.();
    assert.equal(signal?.aborted, false);
    assert.equal(controller.loadedPreview?.(), undefined);
    assert.equal(f.controls.saveCalls, 0);
  } finally { release.resolve(); await refreshing; controller.dispose(); }
});

test('opening does not restart a directory transfer that keeps receiving bytes after twenty seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  const controller = createController(adapter);
  const originalFetch = f.host.fetch;
  const source = await originalFetch('http://localhost:8000/api/settings/get', { method: 'POST' });
  const bytes = new TextEncoder().encode(JSON.stringify({ ...await source.json(), padding: 'a'.repeat(4096) }));
  let streamController!: ReadableStreamDefaultController<Uint8Array>;
  let reads = 0, initialSignal: AbortSignal | undefined;
  f.host.fetch = async (url, init) => {
    if (++reads !== 1) return originalFetch(url, init);
    initialSignal = init?.signal ?? undefined;
    return new Response(new ReadableStream({ start(ctl) { streamController = ctl; } }));
  };
  const opening = controller.refresh();
  await controller.prepareOpen();
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
  try {
    await tick(0);
    for (const piece of [bytes.subarray(0, 256), bytes.subarray(256, 512)]) {
      streamController.enqueue(piece);
      await tick(11500);
    }
    assert.equal(initialSignal?.aborted, false);
    assert.equal(controller.state.snapshot, null);
    streamController.enqueue(bytes.subarray(512));
    streamController.close();
    await opening;
    assert.equal(controller.state.snapshot?.name, 'A');
    assert.equal(controller.state.error, '');
    assert.equal(reads, 1);
  } finally {
    controller.dispose();
    await opening;
  }
});

for (const [phase, delayedRead] of [['before application', 1], ['after application', 2]] as const) {
  test(`switch verification ${phase} keeps a progressing transfer past twenty seconds`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const f = fake('1.18.0'), adapter = await createSTAdapter(f.host);
    const expected = await adapter.read();
    const fetch = f.host.fetch;
    const template = await fetch('http://localhost:8000/api/settings/get', { method: 'POST' });
    const bytes = new TextEncoder().encode(JSON.stringify({ ...await template.json(), padding: 'x'.repeat(4096) }));
    const entered = deferred();
    let reads = 0, transport: AbortSignal | null | undefined;
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    f.host.fetch = (async (url, init) => {
      if (++reads !== delayedRead) return fetch(url, init);
      transport = init?.signal;
      return new Response(new ReadableStream({ start(controller) { stream = controller; entered.resolve(); } }));
    }) as typeof fetch;
    const attempt = new AbortController();
    const selection = adapter.select('B', expected, () => !attempt.signal.aborted,
      { signal: attempt.signal, isCurrent: () => !attempt.signal.aborted });
    void selection.catch(() => undefined);
    try {
      await entered.promise;
      assert.equal(f.manager.getSelectedPresetName(), delayedRead === 1 ? 'A' : 'B');
      for (const piece of [bytes.subarray(0, 256), bytes.subarray(256, 512)]) {
        stream.enqueue(piece);
        await new Promise(resolve => setImmediate(resolve));
        t.mock.timers.tick(11500);
        await new Promise(resolve => setImmediate(resolve));
      }
      assert.equal(transport?.aborted, false, `existing ${phase} read should still be active`);
      assert.equal(reads, delayedRead);
      stream.enqueue(bytes.subarray(512));
      stream.close();
      assert.equal((await selection).name, 'B');
      assert.equal(reads, 2);
      assert.equal(f.controls.saveCalls, 0);
    } finally {
      attempt.abort();
      adapter.dispose?.();
      await selection.catch(() => undefined);
    }
  });
}

test('migration opens the host names and copies only the preset selected for preview', async t => {
  const f = fake('1.18.0'), adapter = await createSTAdapter(f.host);
  const controller = createController(adapter);
  t.after(() => controller.dispose());
  await controller.refresh();
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => { reads++; return fetch(url, init); };
  const lookup = f.manager.getCompletionPresetByName;
  const bodies: string[] = [];
  f.manager.getCompletionPresetByName = name => { bodies.push(name); return lookup(name); };
  f.names.C = 2;

  assert.equal(await controller.migration.open(), true);
  assert.deepEqual(controller.migration.state.names, ['B', 'C']);
  assert.deepEqual(bodies, []);
  await controller.migration.load('B');
  assert.deepEqual(bodies, ['B']);
  assert.equal(controller.migration.state.source?.raw.prompts[0].content, 'other');
  f.presets[1].prompts[0].content = 'new native content after preview';
  assert.equal(controller.migration.state.source?.raw.prompts[0].content, 'other');
  assert.equal(reads, 0);
});

test('migration stages without a directory read and refuses a disk-only source change before saving', async t => {
  const f = fake('1.18.0'), adapter = await createSTAdapter(f.host);
  const controller = createController(adapter);
  t.after(() => controller.dispose());
  await controller.refresh();
  await controller.migration.open();
  await controller.migration.load('B');
  controller.migration.select('main');
  controller.migration.bridge();
  assert.equal(controller.migration.state.step, 'compare');
  controller.migration.right('draft from the chosen source');
  f.records.get('B')!.prompts[0].content = 'external disk content';
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => { reads++; return fetch(url, init); };
  assert.equal(await controller.migration.confirm(), true);
  assert.equal(reads, 0);
  await controller.saveChanges();
  assert.match(controller.state.error, /迁移来源已修改/);
  assert.equal(controller.state.pendingRaw?.prompts[0].content, 'draft from the chosen source');
  assert.equal(f.controls.saveCalls, 0);
});

test('the directory read repairs a stale CSRF header with the official same-origin token endpoint', async () => {
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  const originalFetch = f.host.fetch;
  const calls: string[] = [];
  const freshToken = 'a1'.repeat(32);
  f.host.fetch = async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.credentials, 'same-origin');
    assert.equal(init?.redirect, 'error');
    if (String(url).endsWith('/csrf-token')) {
      assert.equal(init?.method, 'GET');
      assert.equal(new Headers(init?.headers).get('X-CSRF-Token'), null);
      return Response.json({ token: freshToken });
    }
    if (new Headers(init?.headers).get('X-CSRF-Token') !== freshToken)
      return new Response('private server response', { status: 403 });
    return originalFetch(url, init);
  };
  try {
    assert.equal((await adapter.read()).name, 'A');
    assert.deepEqual(calls.map(url => new URL(url).pathname), ['/api/settings/get', '/csrf-token', '/api/settings/get']);
    assert.equal(f.ctx.getRequestHeaders()['X-CSRF-Token'], 'fixture');
    assert.equal(f.controls.saveCalls, 0);
  } finally { adapter.dispose!(); }
});

test('an unauthorized read leaves the manager draft intact and reports the host session status', async () => {
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  const controller = createController(adapter);
  try {
    await controller.refresh();
    controller.state.pendingRaw = copy(controller.state.snapshot!.raw);
    controller.state.dirty = true;
    const draft = controller.state.pendingRaw;
    f.host.fetch = async () => new Response('private server response', { status: 401 });
    await controller.reload();
    assert.equal(controller.state.pendingRaw, draft);
    assert.match(controller.state.error, /管理器内的未保存修改仍保留.*酒馆登录会话.*HTTP 401/);
    assert.doesNotMatch(controller.state.error, /private|检查连接|重新读取。|模型/);
    assert.equal(f.controls.saveCalls, 0);
  } finally { controller.dispose(); }
});

test('transport failure and a short rate limit both recover within the same directory read', async () => {
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  const originalFetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = async (url, init) => {
    if (++reads === 1) throw new TypeError('private connection information');
    if (reads === 2) return new Response('private retry body', { status: 429, headers: { 'Retry-After': '0' } });
    return originalFetch(url, init);
  };
  try {
    assert.equal((await adapter.read()).name, 'A');
    assert.equal(reads, 3);
    assert.equal(f.controls.saveCalls, 0);
  } finally { adapter.dispose!(); }
});

test('canceling during directory backoff stops further requests', async () => {
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  const controller = new AbortController();
  let reads = 0;
  f.host.fetch = async () => {
    reads++;
    return new Response(null, { status: 503 });
  };
  try {
    const reading = adapter.read(controller.signal);
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    await assert.rejects(reading, /取消/);
    assert.equal(reads, 1);
  } finally { adapter.dispose!(); }
});

test('a native preset change cancels directory recovery for the stale selection', async () => {
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  let reads = 0;
  f.host.fetch = async () => {
    reads++;
    return new Response(null, { status: 503 });
  };
  try {
    const reading = adapter.read();
    await new Promise(resolve => setImmediate(resolve));
    await f.manager.selectPreset(1);
    await assert.rejects(reading, /切换了预设/);
    assert.equal(reads, 1);
    assert.equal(f.controls.saveCalls, 0);
  } finally { adapter.dispose!(); }
});

test('a malformed successful response cannot replace a verified preset', async () => {
  const f = fake();
  const adapter = await createSTAdapter(f.host);
  const controller = createController(adapter);
  try {
    await controller.refresh();
    const snapshot = controller.state.snapshot;
    let reads = 0;
    f.host.fetch = async () => {
      reads++;
      return Response.json({ openai_setting_names: ['A', 'B'], openai_settings: ['{}'] });
    };
    await controller.reload();
    assert.equal(controller.state.snapshot, snapshot);
    assert.match(controller.state.error, /格式不兼容/);
    assert.equal(reads, 1);
    assert.equal(f.controls.saveCalls, 0);
  } finally { controller.dispose(); }
});

for (const version of ['1.14.0', '1.15.0', '1.16.0', '1.17.0']) {
  test(version + ' preserves a newer preset setting absent from the live host', async () => {
    const f = fake(version);
    f.records.get('A')!.pollinations_endpoint = 'https://example.invalid/v1';
    const adapter = await createSTAdapter(f.host);
    try {
      const snapshot = await adapter.read();
      assert.equal(snapshot.raw.pollinations_endpoint, 'https://example.invalid/v1');
      f.live.temp_openai = 1.4;
      await assert.rejects(adapter.read(), /未保存/);
      assert.equal(f.controls.saveCalls, 0);
    } finally {
      adapter.dispose!();
    }
  });
}

test('TT Agent markers and native order additions preserve raw data and reject other live edits', async t => {
  const f = fake();
  const adapterHost = Object.assign(f.host, {
    __TAURITAVERN_HOST__: {}, __TAURI_INTERNALS__: { invoke() {} },
  });
  const older = await createSTAdapter(adapterHost);
  assert.deepEqual((await older.read()).raw, f.records.get('A'));
  older.dispose?.();
  Object.assign(f.promptManager, {
    ensureAgentPromptOrderReferences() {},
    normalizeAgentPromptMarkerDefinitions() {},
  });
  const adapter = await createSTAdapter(adapterHost);
  t.after(() => adapter.dispose?.());
  const original = copy(f.records.get('A')!);
  const live = f.live as unknown as RawPreset;
  const markers = [
    ['agentSystemPrompt', 'Agent System Prompt', 'system'],
    ['agentTask', 'Agent Task', 'user'],
    ['agentResults', 'Agent Results', 'system'],
  ] as const;
  for (const [identifier, name, role] of markers) {
    live.prompts.push({ identifier, name, role, content: '', system_prompt: true, marker: true });
  }
  for (const group of live.prompt_order) {
    const [system, task, results] = markers.map(([identifier]) => ({ identifier, enabled: true }));
    if (group.character_id === 100001) group.order.unshift(system);
    else group.order.push(system);
    group.order.push(task, results);
  }
  assert.deepEqual((await adapter.read()).raw, original);
  const regular = await createSTAdapter({ ...f.host, __TAURITAVERN_HOST__: undefined } as Window);
  t.after(() => regular.dispose?.());
  await assert.rejects(regular.read(), /未保存修改/);
  live.prompts[1].content = 'native unsaved content';
  await assert.rejects(adapter.read(), /未保存修改/);
  live.prompts[1].content = original.prompts[1].content;
  live.prompt_order[1].order.at(-1)!.enabled = false;
  await assert.rejects(adapter.read(), /未保存修改/);
  assert.deepEqual(f.records.get('A'), original);
  assert.equal(f.controls.saveCalls, 0);
});

test('TT writes the preset filename as its internal name while verifying all other data', async t => {
  const f = fake();
  const order = (characterId: number) => [
    ...(characterId === 100001 ? ['agentSystemPrompt', 'main', 'custom'] : ['custom', 'agentSystemPrompt']),
    'agentTask', 'agentResults',
  ];
  const setup = (raw: RawPreset) => {
    raw.prompts.push(
      { identifier: 'agentSystemPrompt', name: 'Agent System Prompt', role: 'system', content: '', system_prompt: true, marker: true },
      { identifier: 'agentTask', name: 'Agent Task', role: 'user', content: '', system_prompt: true, marker: true },
      { identifier: 'agentResults', name: 'Agent Results', role: 'system', content: '', system_prompt: true, marker: true },
    );
    for (const group of raw.prompt_order) group.order = order(Number(group.character_id)).map(identifier => ({ identifier, enabled: true }));
  };
  setup(f.records.get('A')!);
  setup(f.live as unknown as RawPreset);
  const adapter = await createSTAdapter(Object.assign(f.host, {
    __TAURITAVERN_HOST__: {}, __TAURI_INTERNALS__: { invoke() {} },
  }));
  t.after(() => adapter.dispose?.());
  const source = await adapter.read();
  const raw = copy(source.raw);
  raw.name = 'Default';
  const output = await adapter.create(source, 'New TT preset', raw);
  assert.deepEqual(output.raw, { ...raw, name: 'New TT preset' });
  assert.deepEqual(f.records.get('A'), source.raw);
  const next = copy(output.raw);
  next.prompts[1].content = 'explicitly saved prompt';
  assert.deepEqual((await adapter.save(output, next)).raw, next);
  assert.equal(f.controls.saveCalls, 2);
});

test('ordinary saves accept an exact native filename containing only non-ASCII space and reject a rewritten filename', async t => {
  const f = fake('1.18.0'), adapter = await createSTAdapter(f.host);
  t.after(() => adapter.dispose?.());
  const legal = '\u2003', rewritten = 'sibling?.name';
  for (const name of [legal, rewritten]) {
    const raw = preset(name);
    f.records.set(name, raw);
    f.manager.updateList(name, raw);
    await Promise.resolve();
    const expected = await adapter.read(), next = copy(expected.raw);
    next.prompts[1].name = 'Saved title';
    if (name === legal) {
      await adapter.save(expected, next);
      assert.deepEqual(f.records.get(name), next);
    } else {
      await assert.rejects(adapter.save(expected, next), /改变这个预设文件名/);
      assert.deepEqual(f.records.get(name), raw);
    }
  }
  assert.equal(f.controls.saveCalls, 1);
});

for (const version of ['1.18.0', '1.19.0', '1.20.0']) {
test(version + ' applied preset proof survives unrelated settings saves within the same native preset', async t => {
  const f = fake(version), adapter = await createSTAdapter(f.host);
  t.after(() => adapter.dispose?.());
  const verified = await adapter.read();
  assert.equal(adapter.matchesAppliedPreset!(verified), true);
  for (const listener of f.listeners.get(f.ctx.eventTypes.SETTINGS_UPDATED)!) listener();
  assert.equal(adapter.coversNotifications!(verified), false);
  assert.equal(adapter.matchesAppliedPreset!(verified), true);
  assert.equal(adapter.matchesAppliedPreset!(copy(verified)), false);

  f.live.temp_openai = 0.9;
  assert.equal(adapter.matchesAppliedPreset!(verified), false);
  f.live.temp_openai = 0.7;
  f.presets[0].future_top = 'unapplied change to native cache';
  assert.equal(adapter.matchesAppliedPreset!(verified), false);
  assert.equal(adapter.matchesAppliedPreset!(await adapter.read()), false);
  f.presets[0] = copy(f.records.get('A')!);

  for (const key of ['PRESET_CHANGED', 'PRESET_DELETED', 'PRESET_RENAMED', 'OAI_PRESET_CHANGED_BEFORE'] as const) {
    const fresh = await adapter.read();
    assert.equal(adapter.matchesAppliedPreset!(fresh), true);
    for (const listener of f.listeners.get(f.ctx.eventTypes[key])!) listener({ name: 'A', apiId: 'openai' });
    assert.equal(adapter.matchesAppliedPreset!(fresh), false);
  }
  const fresh = await adapter.read();
  f.manager.getCompletionPresetByName = () => { throw Error('host lookup failed'); };
  assert.equal(adapter.matchesAppliedPreset!(fresh), false);
});
test(version + ' migration source read is disk-only, detached, never select/apply/save or target receipt', async () => {
  const f = fake(version), adapter = await createSTAdapter(f.host), before = await adapter.read();
  const live = copy(f.live); let selections = 0;
  const select = f.manager.selectPreset; f.manager.selectPreset = value => { selections++; return select(value); };
  const other = await adapter.readPresetByName!('B');
  assert.equal(other.name, 'B'); assert.equal(f.manager.getSelectedPresetName(), 'A');
  assert.deepEqual(f.live, live); assert.equal(selections, 0); assert.equal(f.controls.saveCalls, 0);
  assert.equal((await adapter.read()).revision, before.revision);
  assert.equal(adapter.coversNotifications!(other as never), false);
  other.raw.prompts[0].content = 'temporary'; assert.notEqual(f.records.get('B')!.prompts[0].content, 'temporary');
  const original = await adapter.readPresetByName!('B'); f.records.get('B')!.prompts[0].content = 'source mutation';
  assert.notEqual((await adapter.readPresetByName!('B')).fingerprint, original.fingerprint);
  f.live.temp_openai = 1.4; await adapter.readPresetByName!('B'); await assert.rejects(adapter.read(), /未保存/);
  f.records.delete('B'); await assert.rejects(adapter.readPresetByName!('B'), /删除或重命名/);
  adapter.dispose!(); await assert.rejects(adapter.readPresetByName!('A'), /停用/);
});
test(version + ' missing real capabilities fail before any persistence', async () => {
  const mutations = [
    (f: ReturnType<typeof fake>) => Object.assign(f.manager, { updateList: undefined }),
    (f: ReturnType<typeof fake>) => Object.assign(f.ctx.eventSource, { on: true }),
    (f: ReturnType<typeof fake>) => Object.assign(f.ctx.eventTypes, { PRESET_CHANGED: '' }),
    (f: ReturnType<typeof fake>) => Object.assign(f.ctx.eventTypes, { OAI_PRESET_CHANGED_BEFORE: undefined }),
    (f: ReturnType<typeof fake>) => Object.assign(f.ctx, { chatCompletionSettings: null }),
  ];
  for (const mutate of mutations) {
    const f = fake(version);
    const original = copy([...f.records]);
    mutate(f);
    await assert.rejects(createSTAdapter(f.host), /缺少已核验/);
    assert.equal(f.controls.saveCalls, 0);
    assert.deepEqual([...f.records], original);
    assert.equal([...f.listeners.values()].reduce((sum, set) => sum + set.size, 0), 0);
  }
});

test(version + ' adapter reads the disk object unchanged and preserves defaults/unknown fields', async () => {
  const f = fake(version);
  f.live.show_thoughts = false; // Native default absent from raw is not an unsaved edit.
  const adapter = await createSTAdapter(f.host);
  const snapshot = await adapter.read();
  assert.deepEqual(snapshot.raw, f.records.get('A'));
  snapshot.raw.prompts[0].content = 'local draft';
  assert.equal(f.records.get('A')!.prompts[0].content, 'text');
  adapter.dispose!();
  assert.equal([...f.listeners.values()].reduce((count, set) => count + set.size, 0), 0);
});

test(version + ' adapter blocks unsaved native changes and locally observed saved revisions', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  const snapshot = await adapter.read();
  f.live.temp_openai = 1;
  await assert.rejects(adapter.save(snapshot, snapshot.raw), /未保存修改/);
  assert.equal(f.controls.saveCalls, 0);
  f.live.temp_openai = 0.7;
  f.records.get('A')!.future_top = 'externally saved';
  f.presets[f.names.A] = copy(f.records.get('A')!);
  await assert.rejects(adapter.save(snapshot, snapshot.raw), /其他地方改变/);
  assert.equal(f.controls.saveCalls, 0);
  adapter.dispose!();
});

test(version + ' adapter waits for native selection and verifies current name', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  const snapshot = await adapter.select('B', await adapter.read());
  assert.equal(snapshot.name, 'B');
  assert.equal(snapshot.raw.prompts[0].content, 'other');
  adapter.dispose!();
});

test(version + ' save is lossless, persists first, and applies the saved raw', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  const snapshot = await adapter.read();
  const next = copy(snapshot.raw);
  next.prompts[1].name = 'Edited title';
  const result = await adapter.save(snapshot, next);
  assert.deepEqual(result.raw, next);
  assert.deepEqual(f.records.get('A'), next);
  assert.deepEqual(f.presets[f.names.A], next);
  assert.deepEqual(result.raw.prompt_order[0], snapshot.raw.prompt_order[0]);
  adapter.dispose!();
});

test(version + ' failed saves do not modify native cache or disk', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  const snapshot = await adapter.read();
  f.controls.failSave = true;
  const next = copy(snapshot.raw); next.prompts[1].name = 'Not saved';
  await assert.rejects(adapter.save(snapshot, next), /未确认/);
  assert.deepEqual(f.presets[f.names.A], snapshot.raw);
  assert.deepEqual(f.records.get('A'), snapshot.raw);
  assert.equal(f.manager.getSelectedPresetName(), 'A');
  adapter.dispose!();
});

test(version + ' external switch during save preserves B and reports persistence to A', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  const snapshot = await adapter.read();
  f.controls.saveGate = deferred(); f.controls.saveStarted = deferred();
  const next = copy(snapshot.raw); next.prompts[1].name = 'Saved A';
  const operation = adapter.save(snapshot, next);
  await f.controls.saveStarted.promise;
  await f.manager.selectPreset(f.names.B);
  f.controls.saveGate.resolve();
  await assert.rejects(operation, error => error instanceof PresetOperationError && error.persistedName === 'A');
  assert.equal(f.manager.getSelectedPresetName(), 'B');
  assert.equal((f.live.prompts as RawPreset['prompts'])[0].content, 'other');
  assert.deepEqual(f.records.get('A'), next);
  adapter.dispose!();
});

test(version + ' same-preset live edits during save are preserved and persistence is reported', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  const snapshot = await adapter.read();
  f.controls.saveGate = deferred(); f.controls.saveStarted = deferred();
  const next = copy(snapshot.raw); next.prompts[1].name = 'Saved title';
  const operation = adapter.save(snapshot, next);
  await f.controls.saveStarted.promise;
  (f.live.prompts as RawPreset['prompts'])[1].content = 'Unsaved native edit';
  f.controls.saveGate.resolve();
  await assert.rejects(operation, error => error instanceof PresetOperationError && error.persistedName === 'A' && /未保存修改/.test(error.message));
  assert.equal((f.live.prompts as RawPreset['prompts'])[1].content, 'Unsaved native edit');
  assert.equal(f.manager.getSelectedPresetName(), 'A');
  assert.deepEqual(f.records.get('A'), next);
  adapter.dispose!();
});

test(version + ' create preserves source, generates native cache entry, and switches', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  const original = await adapter.read();
  const next = await adapter.create(original, 'A copy', original.raw);
  assert.equal(next.name, 'A copy');
  assert.deepEqual(f.records.get('A'), original.raw);
  assert.deepEqual(f.records.get('A copy'), original.raw);
  await assert.rejects(adapter.create(next, 'A COPY', next.raw), /同名/);
  adapter.dispose!();
});

test(version + ' disposal during save reports completed persistence without applying', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  const snapshot = await adapter.read();
  f.controls.saveGate = deferred(); f.controls.saveStarted = deferred();
  const operation = adapter.create(snapshot, 'Copied while closing', snapshot.raw);
  await f.controls.saveStarted.promise;
  adapter.dispose!();
  f.controls.saveGate.resolve();
  await assert.rejects(operation, error => error instanceof PresetOperationError && error.persistedName === 'Copied while closing');
  assert.equal(f.manager.getSelectedPresetName(), 'A');
  assert(f.records.has('Copied while closing'));
});

test(version + ' rename failure reports both saved names; delete failure restores original cache', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  f.controls.failDelete = true;
  await assert.rejects(adapter.rename(await adapter.read(), 'Renamed'), error => error instanceof PresetOperationError && error.persistedName === 'Renamed');
  assert(f.records.has('A')); assert(f.records.has('Renamed'));
  assert(f.names.A !== undefined);
  await assert.rejects(adapter.remove(await adapter.read()), /删除失败/);
  assert(f.records.has('A')); assert(f.names.A !== undefined);
  adapter.dispose!();
});

test(version + ' delete selects a survivor and verifies old preset absence', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  const result = await adapter.remove(await adapter.read());
  assert.equal(result.name, 'B');
  assert(!f.records.has('A'));
  assert.equal(f.names.A, undefined);
  adapter.dispose!();
});

test(version + ' rename preserves a locally updated source after the new copy was saved', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  const originalSelect = f.manager.selectPreset;
  f.manager.selectPreset = async value => {
    await originalSelect(value);
    if (f.manager.getSelectedPresetName() === 'Renamed') {
      f.records.get('A')!.future_top = 'Changed during rename';
      f.manager.getCompletionPresetByName('A').future_top = 'Changed during rename';
    }
  };
  await assert.rejects(adapter.rename(await adapter.read(), 'Renamed'), error => error instanceof PresetOperationError && error.persistedName === 'Renamed');
  assert.equal(f.records.get('A')!.future_top, 'Changed during rename');
  assert(f.records.has('Renamed'));
  assert.equal(f.names.A, 0);
  adapter.dispose!();
});

test(version + ' delete failure does not replace native edits made in the surviving preset', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  f.controls.failDelete = true;
  f.controls.deleteGate = deferred(); f.controls.deleteStarted = deferred();
  const operation = adapter.remove(await adapter.read());
  await f.controls.deleteStarted.promise;
  (f.live.prompts as RawPreset['prompts'])[0].content = 'Unsaved B';
  f.controls.deleteGate.resolve();
  await assert.rejects(operation, /删除失败/);
  assert.equal(f.manager.getSelectedPresetName(), 'B');
  assert.equal((f.live.prompts as RawPreset['prompts'])[0].content, 'Unsaved B');
  assert(f.records.has('A'));
  adapter.dispose!();
});

test(version + ' legacy migration and unsupported hosts fail before writes', async () => {
  const f = fake(version);
  const adapter = await createSTAdapter(f.host);
  const snapshot = await adapter.read();
  const legacy = copy(snapshot.raw); legacy.main_prompt = 'legacy';
  await assert.rejects(adapter.create(snapshot, 'Legacy', legacy), /旧格式迁移/);
  assert.equal(f.controls.saveCalls, 0);
  adapter.dispose!();
  const helper = (f.host as unknown as { TavernHelper: { getTavernVersion(): string } }).TavernHelper;
  for (const unsupported of [`1.${MIN_CLASSIC_ST_MINOR - 1}.5`, `1.${MAX_CLASSIC_ST_MINOR + 1}.0`]) {
    helper.getTavernVersion = () => unsupported;
    await assert.rejects(createSTAdapter(f.host), error => error instanceof Error && error.message.includes(SUPPORTED_CLASSIC_RANGE));
  }
});

}

test('1.20.0 preserves 1.19 model migration projections and applies openai_token_limit_parameter live checks only from 1.20', async t => {
  // On 1.19, openai_token_limit_parameter is absent from native settingsToUpdate and stays untouched in raw.
  const f19 = fake('1.19.0');
  f19.records.get('A')!.openai_token_limit_parameter = 'max_completion_tokens';
  f19.live.bind_preset_to_connection = true;
  f19.live.openai_token_limit_parameter = 'auto';
  const a19 = await createSTAdapter(f19.host);
  t.after(() => a19.dispose?.());
  assert.equal((await a19.read()).raw.openai_token_limit_parameter, 'max_completion_tokens');

  // On 1.20, preview model names still project to stable names, and openai_token_limit_parameter participates in live connection checks.
  const f20 = fake('1.20.0');
  f20.records.get('A')!.google_model = 'gemini-3.1-flash-lite-preview';
  f20.records.get('A')!.openai_token_limit_parameter = 'max_completion_tokens';
  f20.live.bind_preset_to_connection = true;
  f20.live.google_model = 'gemini-3.1-flash-lite';
  f20.live.openai_token_limit_parameter = 'max_completion_tokens';
  const a20 = await createSTAdapter(f20.host);
  t.after(() => a20.dispose?.());
  const snap = await a20.read();
  assert.equal(snap.raw.google_model, 'gemini-3.1-flash-lite-preview');
  assert.equal(snap.raw.openai_token_limit_parameter, 'max_completion_tokens');

  // Native unsaved change to openai_token_limit_parameter is rejected when bound to connection.
  f20.live.openai_token_limit_parameter = 'max_tokens';
  await assert.rejects(a20.read(), /未保存/);
  f20.live.bind_preset_to_connection = false;
  assert.equal((await a20.read()).raw.openai_token_limit_parameter, 'max_completion_tokens');

  // Invalid saved value projects to native 'auto' fallback without modifying raw.
  f20.records.get('A')!.openai_token_limit_parameter = 'legacy-invalid';
  f20.live.bind_preset_to_connection = true;
  f20.live.openai_token_limit_parameter = 'auto';
  assert.equal((await a20.read()).raw.openai_token_limit_parameter, 'legacy-invalid');
});

for (const version of ['1.18.0', '1.19.0', '1.20.0']) {
  test(version + ' exact enabled Helper projection is read-only; other native edits still conflict', async () => {
    const f = fake(version);
    Object.assign(f.records.get('A')!, { openai_max_context: 4096, max_context_unlocked: false });
    Object.assign(f.live, { openai_max_context: 2000000, max_context_unlocked: true });
    const a = await createSTAdapter(f.host), original = copy(f.records.get('A'));
    for (const helper of [{ script: {} }, { optimize: {} }, { optimize: { maximize_preset_context_length: true } }]) {
      Object.assign(f.ctx, { extensionSettings: { tavern_helper: helper } });
      assert.deepEqual((await a.read()).raw, original);
    }
    f.live.temp_openai = 0.9; await assert.rejects(a.read(), /未保存/); f.live.temp_openai = 0.7;
    f.live.openai_max_context = 12345; await assert.rejects(a.read(), /未保存/);
    f.live.openai_max_context = 2000000;
    Object.assign(f.ctx, { extensionSettings: { tavern_helper: { optimize: { maximize_preset_context_length: false } } } });
    await assert.rejects(a.read(), /未保存/); assert.deepEqual(f.records.get('A'), original); a.dispose!();
  });
  test(version + ' aborted and disposed reads finish even if transport ignores signal', async () => {
    const f = fake(version), a = await createSTAdapter(f.host), controller = new AbortController();
    let observed: AbortSignal | undefined;
    Object.assign(f.host, { fetch: (_url: string, init: RequestInit) => { observed = init.signal as AbortSignal; return new Promise(() => {}); } });
    const reading = a.read(controller.signal); await new Promise(r => setImmediate(r)); controller.abort();
    await assert.rejects(reading, /取消/); assert(observed?.aborted);
    const second = a.read(); await new Promise(r => setImmediate(r)); a.dispose!(); await assert.rejects(second, /取消/);
  });
}

test('slow native preset creation and deletion wait for the actual receipt', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    for (const action of ['create', 'remove'] as const) {
      const f = fake();
      const adapter = await createSTAdapter(f.host);
      try {
        const snapshot = await adapter.read();
        const started = deferred(), gate = deferred();
        if (action === 'create') {
          f.controls.saveGate = gate; f.controls.saveStarted = started;
        } else {
          f.controls.deleteGate = gate; f.controls.deleteStarted = started;
        }
        const pending = action === 'create' ? adapter.create(snapshot, 'Slow copy', snapshot.raw) : adapter.remove(snapshot);
        let settled = false;
        void pending.then(() => { settled = true; }, () => { settled = true; });
        await started.promise;
        t.mock.timers.tick(15000);
        await new Promise(resolve => setImmediate(resolve));
        const prematurelySettled = settled;
        gate.resolve();
        await pending;
        assert.equal(prematurelySettled, false);
        assert.equal(f.records.has(action === 'create' ? 'Slow copy' : 'A'), action === 'create');
      } finally { adapter.dispose!(); }
    }
  } finally { t.mock.timers.reset(); }
});

test('manual switch waits for slow native preset confirmation beyond the old deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fake('1.18.0'), adapter = await createSTAdapter(f.host);
  const expected = await adapter.read(), started = deferred(), release = deferred();
  const realSelect = f.manager.selectPreset.bind(f.manager);
  f.manager.selectPreset = value => { started.resolve(); void release.promise.then(() => realSelect(value)); };
  const scope = new AbortController();
  const operation = adapter.select('B', expected, () => !scope.signal.aborted, { signal: scope.signal, isCurrent: () => !scope.signal.aborted });
  void operation.catch(() => undefined);
  try {
    await started.promise;
    for (const listener of f.listeners.get('changed') ?? []) listener({ apiId: 'openai', name: 'A' });
    t.mock.timers.tick(35000);
    await new Promise(resolve => setImmediate(resolve));
    release.resolve();
    assert.equal((await operation).name, 'B');
  } finally { release.resolve(); scope.abort(); adapter.dispose!(); }
});

for(const version of ['1.14.0','1.15.0','1.16.0','1.17.0','1.18.0','1.19.0','1.20.0']){
  test(version+' deletes last native preset without a replacement, then creates the first from an empty picker',async()=>{
    const f=fake(version);
    f.records.delete('B');delete f.names.B;
    const adapter=await createSTAdapter(f.host);
    const last=await adapter.read();
    const empty=await adapter.remove(last);
    assert.equal(empty.name,'');assert.deepEqual(empty.names,[]);assert.equal(f.records.size,0);
    assert.equal(adapter.readLoadedForDisplay!()!.name,'');
    assert.deepEqual((await adapter.read()).names,[]);
    const next=await adapter.create(empty,'After empty',last.raw);
    assert.equal(next.name,'After empty');assert.deepEqual(f.records.get(next.name),last.raw);
    assert.equal(f.controls.saveCalls,1);adapter.dispose!();
  });
  test(version+' failed last delete restores optimistic native removal and leaves the saved bytes intact',async()=>{
    const f=fake(version);
    f.records.delete('B');delete f.names.B;f.controls.failDelete=true;
    const adapter=await createSTAdapter(f.host),last=await adapter.read();
    await assert.rejects(adapter.remove(last),/删除失败/);
    assert.equal(f.manager.getSelectedPresetName(),'A');assert.deepEqual(f.manager.getCompletionPresetByName('A'),last.raw);
    assert.deepEqual(f.records.get('A'),last.raw);assert.equal(f.controls.saveCalls,0);
    adapter.dispose!();
  });
}

function ttSaveHost(receipt: 'ok' | 'wrong' | 'rejected' = 'ok') {
  const f = fake('1.19.1'), requests: string[] = [], send = f.host.fetch;
  Object.assign(f.host, { __TAURITAVERN_HOST__: {}, __TAURI_INTERNALS__: { invoke() {} } });
  f.host.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    requests.push(path);
    if (path === '/api/presets/save' && receipt === 'rejected') return new Response(null, { status: 401 });
    const response = await send(url, init);
    return path === '/api/presets/save' && receipt === 'wrong' ? Response.json({ name: 'B' }) : response;
  };
  return { ...f, requests };
}

test('TT ordinary saves reuse exact hydrated defaults and receive one receipt per edit', async t => {
  const f = ttSaveHost();
  const hydrate = () => Object.assign(f.presets[0], {
    strip_old_tool_calls: false, claude_fast_mode: false, additional_parameters_by_source: {},
    additional_parameters_migration_version: 1, custom_models_by_source: {},
  });
  hydrate();
  const adapter = await createSTAdapter(f.host);
  t.after(() => adapter.dispose?.());
  let source = await adapter.read();
  f.requests.length = 0;
  for (const text of ['first', 'second']) {
    const next = copy(source.raw);
    next.prompts[1].content = text;
    source = await adapter.save(source, next);
    assert.deepEqual(source.raw, { ...next, name: 'A' });
    assert.deepEqual(f.records.get('A'), source.raw);
    assert.equal(Object.hasOwn(source.raw, 'additional_parameters_by_source'), false);
    hydrate();
  }
  assert.deepEqual(f.requests, ['/api/presets/save', '/api/presets/save']);
  assert.equal(f.controls.saveCalls, 2);
});

test('TT non-default, explicit and unknown fields are never mistaken for hydrated defaults', async t => {
  for (const [key, value] of [['strip_old_tool_calls', true], ['claude_fast_mode', true],
    ['additional_parameters_by_source', { test: true }], ['additional_parameters_migration_version', 2],
    ['custom_models_by_source', { test: ['model'] }], ['future', false]] as const) {
    const f = ttSaveHost();
    const adapter = await createSTAdapter(f.host);
    t.after(() => adapter.dispose?.());
    const source = await adapter.read();
    f.requests.length = 0;
    Object.assign(f.presets[0], { [key]: value });
    assert.equal(adapter.matchesDraftSource?.(source), false, key);
    await assert.rejects(adapter.save(source, copy(source.raw)), /其他地方改变/);
    assert.deepEqual(f.requests, []);
    assert.equal(f.controls.saveCalls, 0);
  }
});

test('TT anomalous receipt checks the stored file once and never replays a write', async t => {
  for (const mode of ['wrong', 'rejected'] as const) {
    const f = ttSaveHost(mode);
    const adapter = await createSTAdapter(f.host);
    t.after(() => adapter.dispose?.());
    const source = await adapter.read(), next = copy(source.raw);
    next.prompts[1].content = 'only once';
    f.requests.length = 0;
    if (mode === 'rejected') {
      await assert.rejects(adapter.save(source, next), /HTTP 401/);
      assert.deepEqual(f.requests, ['/api/presets/save']);
      assert.deepEqual(f.records.get('A'), source.raw);
      assert.equal(f.controls.saveCalls, 0);
    } else {
      assert.deepEqual((await adapter.save(source, next)).raw, { ...next, name: 'A' });
      assert.deepEqual(f.requests, ['/api/presets/save', '/api/settings/get']);
      assert.equal(f.controls.saveCalls, 1);
    }
  }
});

test('TT in-flight save to A cannot switch back from B', async t => {
  const f = ttSaveHost();
  const adapter = await createSTAdapter(f.host);
  t.after(() => adapter.dispose?.());
  const source = await adapter.read(), next = copy(source.raw), other = copy(f.records.get('B')!);
  next.prompts[1].content = 'A only';
  f.requests.length = 0;
  f.controls.saveStarted = deferred();
  f.controls.saveGate = deferred();
  const saving = adapter.save(source, next);
  await f.controls.saveStarted.promise;
  await f.manager.selectPreset(f.names.B);
  f.controls.saveGate.resolve();
  await assert.rejects(saving, error => error instanceof PresetOperationError && error.persistedName === 'A');
  assert.deepEqual(f.requests, ['/api/presets/save']);
  assert.deepEqual(f.records.get('A'), { ...next, name: 'A' });
  assert.deepEqual(f.records.get('B'), other);
  assert.equal(f.manager.getSelectedPresetName(), 'B');
});

test('TT rename consults its own filename resolver and preserves the logical name without a settings download', async t => {
  const f = ttSaveHost(), name = '夜话：A/B? #1', checks: string[] = [];
  Object.assign(f.host, { __TAURITAVERN__: { invoke: {
    async safeInvoke(command: string, args: { name: string; apiId: string }) {
      assert.equal(command, 'preset_exists');
      assert.deepEqual(args, { name, apiId: 'openai' });
      checks.push(args.name);
      return false;
    },
  } } });
  const adapter = await createSTAdapter(f.host);
  t.after(() => adapter.dispose?.());
  const source = await adapter.read();
  f.requests.length = 0;
  const renamed = await adapter.rename(source, name);
  assert.deepEqual(renamed.raw, { ...source.raw, name });
  assert.deepEqual(f.records.get(name), renamed.raw);
  assert.equal(f.records.has('A'), false);
  assert.deepEqual(checks, [name]);
  assert.deepEqual(f.requests, ['/api/presets/save']);
});

test('TT new files keep the logical name and ask the native canonical and legacy path resolver', async t => {
  const f = ttSaveHost(), checks: string[] = [];
  const name = '夜话：A/B? #1';
  Object.assign(f.host, { __TAURITAVERN__: { invoke: {
    async safeInvoke(command: string, args: { name: string; apiId: string }) {
      assert.equal(command, 'preset_exists');
      assert.deepEqual(args, { name, apiId: 'openai' });
      checks.push(args.name);
      return false;
    },
  } } });
  const adapter = await createSTAdapter(f.host);
  t.after(() => adapter.dispose?.());
  const source = await adapter.read();
  const created = await adapter.create(source, name, copy(source.raw));
  assert.equal(created.name, name);
  assert.equal(created.raw.name, name);
  f.requests.length = 0;
  const next = copy(created.raw);
  next.prompts[1].content = 'edited';
  await adapter.save(created, next);
  assert.deepEqual(f.records.get(name), next);
  assert.deepEqual(f.requests, ['/api/presets/save']);
  assert.deepEqual(checks, [name]);
  assert.deepEqual(f.records.get('A'), source.raw);
});

test('TT native path aliases, conflicts and malformed answers cannot overwrite existing files', async t => {
  for (const result of [true, undefined, 'false', new Error('conflicting paths')]) {
    const f = ttSaveHost(), original = [...f.records].map(([k,v]) => [k,copy(v)]);
    Object.assign(f.host, { __TAURITAVERN__: { invoke: {
      async safeInvoke() { if (result instanceof Error) throw result; return result; },
    } } });
    const adapter = await createSTAdapter(f.host);
    t.after(() => adapter.dispose?.());
    const source = await adapter.read();
    await assert.rejects(adapter.create(source, '夜话#1', copy(source.raw)), /文件/);
    await assert.rejects(adapter.rename(source, 'A?'), /文件/);
    assert.deepEqual([...f.records], original);
    assert.equal(f.controls.saveCalls, 0);
    assert.equal(f.manager.getSelectedPresetName(), 'A');
  }
});

test('TT switching away during file lookup cancels only the pending creation', async t => {
  const f = ttSaveHost();
  Object.assign(f.host, { __TAURITAVERN__: { invoke: {
    async safeInvoke() { await f.manager.selectPreset(f.names.B); return false; },
  } } });
  const adapter = await createSTAdapter(f.host);
  t.after(() => adapter.dispose?.());
  const source = await adapter.read();
  await assert.rejects(adapter.create(source, 'TT test', copy(source.raw)), /改变|切换/);
  assert.equal(f.controls.saveCalls, 0);
  assert.equal(f.manager.getSelectedPresetName(), 'B');
});

function ttSwitchHost(web: boolean) {
  const f = ttSaveHost();
  if (web) Reflect.deleteProperty(f.host, '__TAURI_INTERNALS__');
  const raw = { ...f.presets[1], image_inlining: true, claude_use_sysprompt: false, extensions: { other: { keep: '原样' } } };
  f.records.set('B', copy(raw));
  f.presets[1] = copy(raw);
  const select = f.manager.selectPreset;
  f.ctx.eventSource.on('before', (event: any) => { event.preset = copy(f.manager.getCompletionPresetByName(event.presetName)); });
  // TT writes the migrated clone into the list before emitting BEFORE.
  f.manager.selectPreset = index => {
    if (index === 1 && Object.hasOwn(f.presets[index], 'image_inlining')) {
      const migrated = copy(f.presets[index]);
      migrated.media_inlining = migrated.image_inlining;
      delete migrated.image_inlining;
      delete migrated.claude_use_sysprompt;
      f.presets[index] = Object.assign(migrated, {
        strip_old_tool_calls: false, claude_fast_mode: false, additional_parameters_by_source: {},
        additional_parameters_migration_version: 1, custom_models_by_source: {},
      });
    }
    return select(index);
  };
  return { ...f, raw, scope: { isCurrent: () => true, signal: new AbortController().signal } };
}

for (const web of [false,true]) test('TT picker accepts the native migration and keeps the original fields across reselection ' + (web ? 'web' : 'desktop'), async t => {
  const f = ttSwitchHost(web);
  const adapter = await createSTAdapter(f.host);
  t.after(() => adapter.dispose?.());
  const a = adapter.captureAppliedPreset!('A');
  const b = await adapter.selectLoaded!('B', a, f.scope);
  assert.deepEqual(b.raw, f.raw);
  assert.equal(f.presets[1].media_inlining, true);
  assert(adapter.matchesLoadedPreset!(b));
  const back = await adapter.selectLoaded!('A', b, f.scope);
  const again = await adapter.selectLoaded!('B', back, f.scope);
  assert.deepEqual(again.raw, f.raw);
  assert.deepEqual(adapter.readLoadedPresetByName!('B').raw, f.raw);
  assert.deepEqual(JSON.parse(adapter.exportSavedPreset!('B').text),f.raw);
  assert.deepEqual(f.requests, []);
  const edit = copy(again.raw);
  edit.prompts[1].content = 'new';
  await adapter.save(again,edit);
  assert.deepEqual(f.requests, ['/api/presets/save']);
  assert.deepEqual(f.records.get('B'), web ? edit : { ...edit,name:'B' });
});

test('TT picker does not accept an altered media value, unknown setting or third-party content as a migration', async t => {
  for (const change of [{media_inlining:false},{another:'X'},{extensions:{other:{keep:'changed'}}}]) {
    const f = ttSwitchHost(false);
    const adapter = await createSTAdapter(f.host);
    t.after(()=>adapter.dispose?.());
    f.ctx.eventSource.on('changed',()=>Object.assign(f.presets[1],change));
    await assert.rejects(adapter.selectLoaded!('B', adapter.captureAppliedPreset!('A'),f.scope), /目标预设已改变/);
    assert.deepEqual(f.requests, []);
    assert.deepEqual(f.records.get('B'),f.raw);
  }
});

function withNativePromptEditor(version: string) {
  const f = fake(version);
  const ui = { settings: 0, renders: 0, quick: new Map<string, string>(), selections: 0 };
  const live = f.live as unknown as RawPreset;
  Object.assign(f.ctx, { saveSettingsDebounced() { ui.settings++; } });
  Object.assign(f.promptManager, {
    serviceSettings: f.live,
    getPromptById(id: string) { return live.prompts.find(p => p.identifier === id); },
    updateQuickEdit(id: string, item: { content: string }) { ui.quick.set(id, item.content); },
    sanitizeServiceSettings() {},
    renderDebounced() { ui.renders++; }
  });
  const select = f.manager.selectPreset;
  f.manager.selectPreset = value => { ui.selections++; return select(value); };
  return { ...f, ui, runtime: live };
}

for (const version of ['1.14.0','1.15.0','1.16.0','1.17.0','1.18.0','1.19.0','1.20.0']) {
  test(version+' host turn saves twice immediately and applies one combined edit after the reply', async t => {
    const f = withNativePromptEditor(version);
    const a = await createSTAdapter(f.host);
    t.after(() => a.dispose?.());
    f.controls.diskFailure = true; // No directory request is needed to save a loaded edit.
    const first = a.captureAppliedPreset!('A');
    const next = copy(first.raw);
    next.prompts[0].content = '第一次保存';
    const edit = await a.saveForTurn!(first, next, first, () => true);
    assert.deepEqual(f.records.get('A'), next);
    assert.equal(f.runtime.prompts[0].content, 'text');
    const second = copy(next);
    second.prompts[0].content = '最终内容';
    second.prompt_order[1].order[1].enabled = false;
    const latest = await a.saveForTurn!(edit.saved, second, edit.original, () => true);
    assert.deepEqual(f.records.get('A'), second);
    assert.equal(f.runtime.prompt_order[1].order[1].enabled, true);
    assert.equal(f.ui.settings, 0);
    f.runtime.prompts[1].content = '本地临时内容';
    const result = await latest.apply(() => true);
    assert.deepEqual(result?.raw, second);
    assert.equal(f.runtime.prompts[0].content, '最终内容');
    assert.equal(f.runtime.prompts[1].content, '本地临时内容');
    assert.equal(f.runtime.prompt_order[1].order[1].enabled, false);
    assert.equal(f.controls.saveCalls, 2);
    assert.equal(f.ui.settings, 1);
    assert.equal(f.ui.selections, 0);
  });
  test(version+' editing a prompt keeps temporary native values without selecting the same preset', async t => {
    const f = withNativePromptEditor(version);
    const a = await createSTAdapter(f.host);
    t.after(() => a.dispose?.());
    f.live.temp_openai = 0.43;
    f.live.stream_openai = true;
    f.live.function_calling = true;
    const snap = a.captureAppliedPreset!('A');
    const next = copy(snap.raw);
    next.prompts[0].content = 'new main';
    const saved = await a.save(snap, next);
    assert.equal(f.live.temp_openai, 0.43);
    assert.equal(f.live.stream_openai, true);
    assert.equal(f.live.function_calling, true);
    assert.equal(f.ui.quick.get('main'), 'new main');
    assert.equal(f.ui.selections, 0);
    assert.equal(f.ui.renders, 1);
    assert.equal(f.ui.settings, 1);
    assert.equal(f.controls.saveCalls, 1);
    assert.deepEqual(f.runtime.prompts, next.prompts);
    assert.notEqual(f.runtime.prompts, f.presets[0].prompts);
    assert.deepEqual(f.records.get('A'), next);
    assert.equal(a.matchesLoadedPreset!(saved), true);
    const off = copy(saved.raw);
    off.prompt_order[1].order[1].enabled = false;
    const second = await a.save(saved,off);
    assert.equal(a.matchesLoadedPreset!(second), true);
    assert.deepEqual(f.runtime.prompt_order, off.prompt_order);
    assert.equal(f.live.temp_openai, 0.43);
    assert.equal(f.ui.selections, 0);
  });
}

test('editing a prompt during an unrelated runtime change never resets another native control or prompt', async t => {
  const f = withNativePromptEditor('1.18.0');
  const a = await createSTAdapter(f.host);
  t.after(() => a.dispose?.());
  const snap = await a.read();
  const next = copy(snap.raw);
  next.prompts[0].content = 'new main';
  f.live.temp_openai = 0.43;
  f.controls.saveGate = deferred();
  f.controls.saveStarted = deferred();
  const pending = a.save(snap,next);
  const first = await Promise.race([f.controls.saveStarted.promise.then(()=>true),pending.then(()=>false)]);
  assert.equal(first,true);
  f.runtime.prompts[1].content = 'private live edit';
  f.live.temp_openai = 0.31;
  f.controls.saveGate.resolve();
  await pending;
  assert.equal(f.runtime.prompts[0].content,'new main');
  assert.equal(f.runtime.prompts[1].content,'private live edit');
  assert.equal(f.live.temp_openai,0.31);
  assert.deepEqual(f.records.get('A'), next);
  assert.equal(f.ui.selections,0);
});

test('prompt save rejects a competing edit of the same native field and never writes a new target',async t=>{
  const f = withNativePromptEditor('1.18.0');
  const a = await createSTAdapter(f.host);
  t.after(() => a.dispose?.());
  const snap = a.captureAppliedPreset!('A');
  const next = copy(snap.raw);
  next.prompts[0].content = 'other main';
  f.runtime.prompts[0].content='real conflict';
  await assert.rejects(a.save(snap,next), /未保存修改/);
  assert.equal(f.controls.saveCalls,0);
  f.runtime.prompts[0].content=snap.raw.prompts[0].content;
  f.controls.saveGate=deferred();
  f.controls.saveStarted=deferred();
  const pending = a.save(snap,next);
  await f.controls.saveStarted.promise;
  f.runtime.prompts[0].content='newer';
  f.controls.saveGate.resolve();
  await assert.rejects(pending,/已保存/);
  assert.equal(f.controls.saveCalls,1);
  assert.equal(f.runtime.prompts[0].content,'newer');
  assert.equal(f.ui.selections,0);
  assert.equal(f.ui.settings,0);
});

test('deferred room changes never overwrite a later native edit or apply in another chat', async t => {
  const f = withNativePromptEditor('1.18.0');
  const a = await createSTAdapter(f.host);
  t.after(() => a.dispose?.());
  const current = a.captureAppliedPreset!('A');
  const next = copy(current.raw);
  next.prompts[0].content = 'saved';
  const edit = await a.saveForTurn!(current, next, current, () => true);
  assert.equal(await edit.apply(() => false), undefined);
  assert.equal(f.runtime.prompts[0].content,'text');
  f.runtime.prompts[0].content = 'external edit';
  await assert.rejects(edit.apply(() => true),/未覆盖/);
  assert.equal(f.runtime.prompts[0].content,'external edit');
  assert.equal(f.controls.saveCalls,1);
  assert.equal(f.ui.settings,0);
});

test('adding, copying and removing definitions preserve independent live fields and character groups', async t => {
  const f = withNativePromptEditor('1.18.0');
  const a = await createSTAdapter(f.host);
  t.after(() => a.dispose?.());
  f.runtime.prompts[0].content = 'temporary main in native editor';
  f.runtime.prompt_order[0].order[0].enabled = !f.runtime.prompt_order[0].order[0].enabled;
  const privateGroup = copy(f.runtime.prompt_order[0]);
  const initial = a.captureAppliedPreset!('A');
  const added = copy(initial.raw);
  const extra = { ...added.prompts[1], identifier: '新增', name:'新条目' };
  added.prompts.splice(1,0, extra);
  added.prompt_order[1].order.push({identifier:extra.identifier,enabled:true});
  const inserted = await a.save(initial,added);
  assert.equal(f.runtime.prompts[0].content,'temporary main in native editor');
  assert.deepEqual(f.runtime.prompt_order[0],privateGroup);
  assert.equal(f.runtime.prompts[1].identifier,'新增');
  assert.deepEqual(f.runtime.prompt_order[1],added.prompt_order[1]);
  assert.deepEqual(f.records.get('A'),added);
  f.runtime.prompts[2].content='newer unrelated prompt';
  await a.save(inserted,copy(initial.raw));
  assert.equal(f.runtime.prompts[0].content,'temporary main in native editor');
  assert.equal(f.runtime.prompts[1].content,'newer unrelated prompt');
  assert.deepEqual(f.runtime.prompt_order[0],privateGroup);
  assert.deepEqual(f.runtime.prompt_order[1],initial.raw.prompt_order[1]);
  assert.deepEqual(f.records.get('A'),initial.raw);
  assert.equal(f.ui.selections,0);
});

test('editing one group while another native group changes keeps both without a second write', async t => {
  const f = withNativePromptEditor('1.18.0');
  const a = await createSTAdapter(f.host);
  t.after(() => a.dispose?.());
  const initial = a.captureAppliedPreset!('A');
  const next = copy(initial.raw);
  next.prompt_order[1].order[1].enabled = false;
  f.controls.saveStarted=deferred();
  f.controls.saveGate=deferred();
  const saved=a.save(initial,next);
  await f.controls.saveStarted.promise;
  f.runtime.prompt_order[0].order[0].enabled = !f.runtime.prompt_order[0].order[0].enabled;
  const other = copy(f.runtime.prompt_order[0]);
  f.controls.saveGate.resolve();
  await saved;
  assert.deepEqual(f.runtime.prompt_order[0], other);
  assert.deepEqual(f.runtime.prompt_order[1],next.prompt_order[1]);
  assert.equal(f.controls.saveCalls,1);
});

test('a different native preset rename event is not an edit conflict on the current preset', async t => {
  const f = withNativePromptEditor('1.18.0');
  const a = await createSTAdapter(f.host);
  t.after(() => a.dispose?.());
  const initial = a.captureAppliedPreset!('A');
  const next = copy(initial.raw);
  next.prompts[1].name='中文标题';
  for (const cb of f.listeners.get('renamed') ?? []) cb({oldName:'B',newName:'Other'});
  await a.save(initial,next);
  assert.equal(f.runtime.prompts[1].name,'中文标题');
  assert.equal(f.controls.saveCalls,1);
});

test('a conflicting delete or order update never overwrites a newer native edit of the same target', async t => {
  const f = withNativePromptEditor('1.18.0');
  const a = await createSTAdapter(f.host);
  t.after(() => a.dispose?.());
  const initial = a.captureAppliedPreset!('A');
  const removed = copy(initial.raw);
  removed.prompts.pop();
  for (const group of removed.prompt_order) group.order=group.order.filter(p=>p.identifier!=='custom');
  f.runtime.prompts[1].content = 'another editor';
  await assert.rejects(a.save(initial,removed),/未保存修改/);
  assert.equal(f.runtime.prompts[1].content,'another editor');
  const reordered = copy(initial.raw);
  reordered.prompt_order[1].order[0].enabled=false;
  f.runtime.prompt_order[1].order.reverse();
  await assert.rejects(a.save(initial,reordered),/未保存修改/);
  assert.equal(f.controls.saveCalls,0);
  assert.equal(f.ui.selections,0);
});

test('a native-only entry with a colliding identifier is never replaced when adding a new entry',async t=>{
  const f=withNativePromptEditor('1.18.0');
  const a=await createSTAdapter(f.host);
  t.after(()=>a.dispose?.());
  f.runtime.prompts.push({...f.runtime.prompts[1],identifier:'new',content:'other extension'});
  const initial=a.captureAppliedPreset!('A');
  const added=copy(initial.raw);
  added.prompts.push({...added.prompts[1],identifier:'new',content:'own'});
  await assert.rejects(a.save(initial,added), /未保存修改/);
  assert.equal(f.controls.saveCalls,0);
  assert.equal(f.runtime.prompts.at(-1)?.content,'other extension');
});

for(const when of ['editor','typing','after edit','other preset']) {
  test('late native settings leave a local edit usable without a directory read: '+when,async t=>{
    const f=withNativePromptEditor('1.18.0');
    let reads=0;
    const rawFetch=f.host.fetch;
    f.host.fetch=async(url,init)=>{
      if(url.endsWith('/api/settings/get')) reads++;
      return rawFetch(url,init);
    };
    const a=await createSTAdapter(f.host), c=createController(a);
    t.after(()=>{c.dispose();a.dispose?.();});
    await c.refresh();
    await c.prepareOpen();
    const change=async()=>{
      Object.assign(f.live,{temp_openai:0.43,custom_url:'https://runtime.example.invalid/v1',bind_preset_to_connection:true});
      for(const listener of f.listeners.get(when==='other preset'?'renamed':'settings')??[])listener({oldName:'B',newName:'D'});
      await new Promise(resolve=>setImmediate(resolve));
    };
    reads=0;
    if(when==='editor')await change();
    c.edit('custom');
    c.draft({content:'edited through dialog'});
    if(when==='typing')await change();
    await c.saveEdit();
    if(when==='after edit'||when==='other preset')await change();
    assert.equal(c.state.conflict,false,c.state.error);
    assert.equal(c.state.dirty,true);
    assert.equal(reads,0);
    await c.saveChanges();
    assert.equal(c.state.error,'');
    assert.equal(f.controls.saveCalls,1);
    assert.equal(f.records.get('A')!.prompts[1].content,'edited through dialog');
    assert.equal(f.records.get('A')!.temperature,0.7);
    assert.equal(f.live.temp_openai,0.43);
    assert.equal(f.live.custom_url,'https://runtime.example.invalid/v1');
    assert.equal(f.ui.selections,0);
    assert.equal(reads,0);
  });
}

test('a late settings update that really changed the saved source still protects the draft',async t=>{
  const f=withNativePromptEditor('1.18.0');
  const a=await createSTAdapter(f.host), c=createController(a);
  t.after(()=>{c.dispose();a.dispose?.();});
  await c.refresh();
  c.edit('custom');c.draft({content:'my draft'});await c.saveEdit();
  f.presets[0].prompts[1].content='changed externally';
  f.records.set('A',copy(f.presets[0]));
  for(const listener of f.listeners.get('settings')??[])listener({});
  await new Promise(resolve=>setImmediate(resolve));
  await c.saveChanges();
  assert.equal(c.state.conflict,true);
  assert.equal(c.state.dirty,true);
  assert.equal(f.controls.saveCalls,0);
  assert.equal(f.records.get('A')!.prompts[1].content,'changed externally');
});

for (const when of ['before open', 'while editing', 'during save']) {
  test('separate toggles in one order preserve native-only state '+when,async t=>{
    const f=withNativePromptEditor('1.18.0');
    const a=await createSTAdapter(f.host);
    t.after(()=>a.dispose?.());
    const group=f.runtime.prompt_order[1];
    const native=()=>{group.order[0].enabled=false;};
    if(when==='before open')native();
    const initial=a.captureAppliedPreset!('A');
    const next=copy(initial.raw);
    next.prompt_order[1].order[1].enabled=false;
    if(when==='while editing')native();
    f.controls.saveStarted=deferred();
    f.controls.saveGate=deferred();
    const saved=a.save(initial,next);
    await Promise.race([f.controls.saveStarted.promise,saved]);
    if(when==='during save')native();
    f.controls.saveGate.resolve();
    await saved;
    assert.equal(f.runtime.prompt_order[1].order[0].enabled,false,'other native switch');
    assert.equal(f.runtime.prompt_order[1].order[1].enabled,false,'edited switch');
    assert.equal(f.records.get('A')!.prompt_order[1].order[0].enabled,true,'other switch is temporary');
    assert.equal(f.records.get('A')!.prompt_order[1].order[1].enabled,false,'persist only edited switch');
    assert.equal(f.controls.saveCalls,1);
    assert.equal(f.ui.selections,0);
  });
}

test('moving a reference keeps a temporary switch and extension fields with the same identifier',async t=>{
  const f=withNativePromptEditor('1.18.0');
  const a=await createSTAdapter(f.host);
  t.after(()=>a.dispose?.());
  const initial=a.captureAppliedPreset!('A');
  const next=copy(initial.raw);
  next.prompt_order[1].order.reverse();
  const runtime=f.runtime.prompt_order[1].order;
  runtime[0].enabled=false;
  runtime[1].temporary={color:'blue'};
  const expected=copy(runtime).reverse();
  await a.save(initial,next);
  assert.deepEqual(f.runtime.prompt_order[1].order,expected);
  assert.deepEqual(f.records.get('A'),next);
  assert.equal(f.controls.saveCalls,1);
});

test('changing a switch keeps a temporary property on the reference and checks real removal conflicts',async t=>{
  const f=withNativePromptEditor('1.18.0');
  const a=await createSTAdapter(f.host);
  t.after(()=>a.dispose?.());
  const initial=a.captureAppliedPreset!('A');
  const next=copy(initial.raw);
  next.prompt_order[1].order[1].enabled=false;
  f.runtime.prompt_order[1].order[1].temporary='preserve';
  const saved=await a.save(initial,next);
  assert.deepEqual(f.runtime.prompt_order[1].order[1],{...next.prompt_order[1].order[1],temporary:'preserve'});
  assert.deepEqual(f.records.get('A'),next);
  f.runtime.prompt_order[1].order[1].temporary='modified again';
  const remove=copy(next);
  remove.prompt_order[1].order.pop();
  await assert.rejects(a.save(saved,remove),/未保存修改/);
  assert.equal(f.controls.saveCalls,1);
  assert.equal(f.runtime.prompt_order[1].order[1].temporary,'modified again');
});

for (const change of ['temporary entry', 'duplicate references']) {
  test('one switch preserves '+change+' elsewhere in the native group',async t=>{
    const f=withNativePromptEditor('1.18.0');
    const a=await createSTAdapter(f.host);
    t.after(()=>a.dispose?.());
    const live=f.runtime.prompt_order[1].order;
    if (change==='temporary entry') {
      f.runtime.prompts.push({...f.runtime.prompts[1],identifier:'side',content:'side'});
      live.splice(1,0,{identifier:'side',enabled:true,uncommitted:true});
    } else {
      const extra={identifier:'main',enabled:true,thirdParty:'duplicate'};
      f.records.get('A')!.prompt_order[1].order.push(copy(extra));
      f.presets[0].prompt_order[1].order.push(copy(extra));
      live.push(copy(extra));
    }
    live[0].enabled=false;
    const initial=a.captureAppliedPreset!('A');
    const next=copy(initial.raw);
    next.prompt_order[1].order[1].enabled=false;
    const wanted=copy(live);
    wanted.find(x=>x.identifier==='custom')!.enabled=false;
    await a.save(initial,next);
    assert.deepEqual(f.runtime.prompt_order[1].order,wanted);
    assert.deepEqual(f.records.get('A'),next);
    assert.equal(f.controls.saveCalls,1);
  });
}

for(const op of ['insert','reorder','delete','combined']){
test('temporary in-group reference plus structural '+op,async t=>{
  const f=withNativePromptEditor('1.18.0'), a=await createSTAdapter(f.host);
  t.after(()=>a.dispose?.());
  f.runtime.prompts.push({...f.runtime.prompts[1],identifier:'side',content:'side'});
  const extra={identifier:'side',enabled:true,uncommitted:true};
  f.runtime.prompt_order[1].order.push(copy(extra));
  f.runtime.prompt_order[1].order[0].enabled=false;
  const initial=a.captureAppliedPreset!('A');
  const next=copy(initial.raw),order=next.prompt_order[1].order;
  if(op==='insert'||op==='combined'){
    next.prompts.push({...next.prompts[1],identifier:'fresh',content:'fresh'});
    order.push({identifier:'fresh',enabled:true});
  }
  if(op==='reorder')order.reverse();
  if(op==='delete')order.pop();
  if(op==='combined')order[1].enabled=false;
  await a.save(initial,next);
  const active=f.runtime.prompt_order[1].order;
  assert.deepEqual(active.find(x=>x.identifier==='side'),extra);
  assert.equal(active.find(x=>x.identifier==='main')?.enabled,false);
  assert.deepEqual(active.map(x=>x.identifier),[...order.map(x=>x.identifier),'side']);
  if(op==='combined')assert.equal(active.find(x=>x.identifier==='custom')?.enabled,false);
  assert.deepEqual(f.records.get('A'),next);
  assert.equal(f.controls.saveCalls,1);
});
}

test('native detach and a temporary neighbour survive a disjoint reference change',async t=>{
  const f=withNativePromptEditor('1.18.0');
  const a=await createSTAdapter(f.host);
  t.after(()=>a.dispose?.());
  const initial=a.captureAppliedPreset!('A');
  const next=copy(initial.raw);
  next.prompt_order[1].order[1].enabled=false;
  f.runtime.prompts.push({...f.runtime.prompts[1],identifier:'side'});
  const extra={identifier:'side',enabled:false,privateNote:'in use'};
  f.runtime.prompt_order[1].order.splice(0,1,extra);
  await a.save(initial,next);
  assert.deepEqual(f.runtime.prompt_order[1].order,[extra,next.prompt_order[1].order[1]]);
  assert.deepEqual(f.records.get('A'),next);
  assert.equal(f.controls.saveCalls,1);
});

test('a native sort before opening stays local when all the player saves is a switch',async t=>{
  const f=withNativePromptEditor('1.18.0');
  const a=await createSTAdapter(f.host);
  t.after(()=>a.dispose?.());
  const reordered=f.runtime.prompt_order[1].order.reverse();
  const wanted=copy(reordered);
  wanted[0].enabled=false;
  const initial=a.captureAppliedPreset!('A');
  const next=copy(initial.raw);
  next.prompt_order[1].order[1].enabled=false;
  await a.save(initial,next);
  assert.deepEqual(f.runtime.prompt_order[1].order,wanted);
  assert.deepEqual(f.records.get('A'),next);
});
