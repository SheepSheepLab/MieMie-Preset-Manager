// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createWorkflowStore } = require('../.test-build/workflow-settings.js');
const { requestWorkflow } = require('../.test-build/workflow-request.js');

const route = require('./helpers/workflow-route.cjs');
const connection = { profileId:'saved', base:'https://workflow.example/v1', model:'fixture', timeout:420, maxTokens:77 };
const output = { director: '<story_scene>合成大纲</story_scene>', polisher: '{"translations":["合成译文"]}' };
const storageKey = 'miemie_preset_manager_workflows_v1';

function fixture(connections) {
  const data = new Map(connections ? [[storageKey, JSON.stringify({ connections })]] : []);
  const host = { localStorage: { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) } };
  return () => createWorkflowStore(host, {});
}

function send(store, kind, upstream, ...options) {
  const host = { setTimeout, clearTimeout, fetch: async (_url, { body }) => upstream(JSON.parse(body)) };
  return requestWorkflow(host, store, kind, [{ role: 'user', content: '合成输入' }], route(...options),
    new AbortController().signal, () => {}, () => {});
}

const cases = [
  { kind: 'director', defaults: 10000, oldLow: 511, oldHigh: 131073 },
  { kind: 'polisher', defaults: 8192, oldLow: 255, oldHigh: 65537 },
];
for (const { kind, defaults, oldLow, oldHigh } of cases) {
  for (const maxTokens of [1, oldLow, oldHigh, 2_000_001, Number.MAX_SAFE_INTEGER]) {
    test(kind + ' sends the preset limit ' + maxTokens + ' even when a different old tool value is saved', async () => {
      const reopen = fixture({[kind]:connection});
      reopen().setProtectedTags('sound');
      const restored = reopen();
      assert.deepEqual(restored.connection(kind), {profileId:'saved'});
      assert.equal(restored.protectedTags(), 'sound');
      const result = await send(restored, kind, request => {
        assert.equal(request.max_tokens, maxTokens);
        return Response.json({ choices: [{ finish_reason: 'stop', message: { content: output[kind] } }] });
      }, maxTokens);
      assert.equal(result, output[kind]);
    });
  }

  test(kind+' does not replace missing native data with the former '+defaults+' default', async () => {
    const store=fixture({[kind]:connection})();
    await send(store,kind,request=>{
      assert.ok(!Object.hasOwn(request,'max_tokens') && !Object.hasOwn(request,'max_completion_tokens'));
      return Response.json({choices:[{message:{content:output[kind]}}]});
    });
  });
  test(kind+' follows changes between requests and uses the correct native field for reasoning models',async()=>{
    const store=fixture({[kind]:connection})();
    for(const [source,model,max,field] of [['openai','o3',320,'max_completion_tokens'],
      ['openrouter','openai/gpt-5',10240,'max_completion_tokens'],['azure_openai','gpt-5-mini',16,'max_completion_tokens'],
      ['custom','gpt-5',344,'max_tokens'],['openai','gpt-4.1',420,'max_tokens']]){
      await send(store,kind,request=>{
        assert.equal(request[field],max);
        assert.equal(Object.hasOwn(request,field==='max_tokens'?'max_completion_tokens':'max_tokens'),false);
        return Response.json({choices:[{message:{content:output[kind]}}]});
      },max,source,model);
    }
  });
}

test('a genuine provider token rejection reports HTTP 400 after one request with the original value', async () => {
  const reopen = fixture({ director: connection });
  const requests = [];
  await assert.rejects(send(reopen(), 'director', request => {
    requests.push(request.max_tokens);
    return Response.json({ error: { message: 'max_tokens exceeds this fixture model limit' } }, { status: 400 });
  }, 2_000_001), error => error.httpStatus === 400);
  assert.deepEqual(requests, [2_000_001]);
});
