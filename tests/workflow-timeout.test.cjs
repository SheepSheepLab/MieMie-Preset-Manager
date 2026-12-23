// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createWorkflowStore } = require('../.test-build/workflow-settings.js');
const { requestWorkflow } = require('../.test-build/workflow-request.js');

const key = 'miemie_preset_manager_workflows_v1';
const connection = { profileId: 'saved', base: 'https://workflow.example/v1', model: 'fixture', maxTokens: 800 };
const route = require('./helpers/workflow-route.cjs');
const output = { director: '<story_scene>合成导演计划</story_scene>', polisher: '{"translations":["合成润色正文"]}' };
const plain = content => ({ choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] });

function storeFixture(connections, legacy) {
  const data = new Map(connections === undefined ? [] : [[key, JSON.stringify({ connections })]]);
  const host = { localStorage: { getItem: name => data.get(name) ?? null, setItem: (name, value) => data.set(name, value) } };
  const bridge = legacy ? { getVariables: ({ extension_id }) => legacy[extension_id] } : {};
  return { host, reopen: () => createWorkflowStore(host, bridge), saved: () => JSON.parse(data.get(key) ?? 'null') };
}

function stagedResponse(t, store, kind, delay, status = 200) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const timers = new Map();
  const installed = [];
  let aborted = false;
  let canceledBody = false;
  let attempts = 0;
  const outer = new AbortController();
  const host = {
    setTimeout(callback, wait) {
      assert.ok(wait <= 2_147_483_647, 'timer uses the browser-representable interval');
      installed.push(wait);
      const id = setTimeout(callback, wait);
      timers.set(id, wait);
      return id;
    },
    clearTimeout(id) { timers.delete(id); clearTimeout(id); },
    async fetch(_url, { signal }) {
      attempts++;
      signal.addEventListener('abort', () => { aborted = true; }, { once: true });
      let responseTimer;
      return new Response(new ReadableStream({
        start(controller) {
          if (delay === undefined) return;
          responseTimer = setTimeout(() => {
            const body = status === 200 ? plain(output[kind]) : { error: { message: 'Test upstream rejection' } };
            controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
            controller.close();
          }, delay);
        },
        cancel() { canceledBody = true; clearTimeout(responseTimer); },
      }), { status, headers: { 'content-type': 'application/json' } });
    },
  };
  const result = requestWorkflow(host, store, kind, [{ role: 'user', content: '合成输入' }], route(800), outer.signal, () => {}, () => {})
    .then(content => ({ content }), error => ({ error }));
  return { result, timers, installed, get attempts() { return attempts; }, get aborted() { return aborted; },
    get canceledBody() { return canceledBody; },
    cancel: () => outer.abort(),
    async advance(time) { for (let i = 0; i < 16; i++) await Promise.resolve(); t.mock.timers.tick(time); },
  };
}

for (const kind of ['director', 'polisher']) {
  test(kind + ' finishes a 301-second response when the old connection stored the historical 300 seconds', async t => {
    const fixture = storeFixture({ [kind]: { ...connection, timeout: 300 } });
    const run = stagedResponse(t, fixture.reopen(), kind, 301_000);
    await run.advance(301_000);
    assert.deepEqual(await run.result, { content: output[kind] });
    assert.deepEqual(run.installed, []);
    assert.equal(run.attempts, 1);
    assert.equal(run.aborted, false);
    assert.equal(run.canceledBody, false);
  });

  test(kind + ' ignores even an explicitly saved deadline while waiting for the native response', async t => {
    const fixture = storeFixture({[kind]:{...connection,timeout:300,timeoutExplicit:true}});
    const store = fixture.reopen();
    const run = stagedResponse(t, store, kind, 301_000);
    await run.advance(300_000);
    assert.equal(run.aborted,false);
    await run.advance(1000);
    assert.deepEqual(await run.result,{content:output[kind]});
    assert.deepEqual(run.installed,[]);
    assert.equal(run.canceledBody,false);
    store.setProtectedTags('sound');
    assert.deepEqual(fixture.saved().connections[kind],{profileId:'saved'});
  });
}

test('new settings and old independent default connections save unrelated settings without writing a timeout', () => {
  const legacy = {
    meeme_story_planner_v1: { ...connection, timeout: 300 },
    meeme_translation_v1: { config: { ...connection, timeoutSeconds: 300 } },
  };
  for (const fixture of [storeFixture(), storeFixture(undefined, legacy)]) {
    const store = fixture.reopen();
    assert.equal(fixture.saved(), null);
    store.setProtectedTags('sound');
    for (const kind of ['director', 'polisher']) {
      assert.equal(fixture.reopen().connection(kind).timeout, undefined);
      assert.equal(Object.hasOwn(fixture.saved().connections[kind], 'timeout'), false);
    }
    assert.equal(fixture.reopen().protectedTags(), 'sound');
  }
});

test('independent legacy connections do not enable an old endpoint or deadline', () => {
  const fixture = storeFixture(undefined, {
    meeme_story_planner_v1: { ...connection, timeout: 420 },
    meeme_translation_v1: { config: { ...connection, timeoutSeconds: 1801 } },
  });
  const store = fixture.reopen();
  store.setProtectedTags('sound');
  assert.deepEqual(fixture.reopen().connection('director'),{});
  assert.deepEqual(fixture.reopen().connection('polisher'),{});
});

for (const [kind, seconds] of [['director', 420], ['polisher', 1801]]) {
  test(kind + ' ignores the old ' + seconds + ' second deadline even past its expiry', async t => {
    const fixture = storeFixture({ [kind]: { ...connection, timeout: seconds } });
    const run = stagedResponse(t, fixture.reopen(), kind, (seconds + 1) * 1000);
    await run.advance((seconds + 1) * 1000);
    assert.deepEqual(await run.result, { content: output[kind] });
    assert.deepEqual(run.installed, []);
    assert.equal(run.timers.size, 0);
  });
}

test('an old deadline above the platform timer range cannot interrupt an ongoing response', async t => {
  const fixture = storeFixture({polisher:{...connection,timeout:2_147_484}});
  const run = stagedResponse(t, fixture.reopen(), 'polisher');
  await run.advance(2_147_483_647);
  await run.advance(353);
  assert.equal(run.aborted, false);
  assert.deepEqual(run.installed, []);
  run.cancel();
  assert.equal((await run.result).error?.name,'AbortError');
  assert.equal(run.canceledBody, true);
});

test('without a deadline the player can still cancel the waiting response', async t => {
  const fixture = storeFixture({ director: connection });
  const run = stagedResponse(t, fixture.reopen(), 'director', 301_000);
  await run.advance(300_000);
  run.cancel();
  assert.equal((await run.result).error?.name, 'AbortError');
  assert.deepEqual(run.installed, []);
  assert.equal(run.aborted, true);
  assert.equal(run.canceledBody, true);
});

test('without a deadline an upstream error after 300 seconds keeps its actual HTTP status', async t => {
  const fixture = storeFixture({ director: connection });
  const run = stagedResponse(t, fixture.reopen(), 'director', 301_000, 401);
  await run.advance(301_000);
  assert.equal((await run.result).error?.httpStatus, 401);
  assert.deepEqual(run.installed, []);
});
