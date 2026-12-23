// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const { protectNativeToolRelay } = require('../.test-build/tool-relay.js');

const host = { location: { href: 'https://tavern.test/' } };

test('Only packed tool messages upgrade native prompt modes to their tool-aware equivalents', async () => {
  const modes = [
    ['merge', 'merge_tools'], ['claude', 'merge_tools'], ['semi', 'semi_tools'],
    ['strict', 'strict_tools'], ['single', 'strict_tools'], ['', ''], ['merge_tools', 'merge_tools'],
    ['semi_tools', 'semi_tools'], ['strict_tools', 'strict_tools'],
  ];
  for (const [mode, expected] of modes) {
    const request = { chat_completion_source: 'openai', custom_prompt_post_processing: mode };
    await protectNativeToolRelay(request, host, false);
    assert.equal(request.custom_prompt_post_processing, mode);
    await protectNativeToolRelay(request, host, true);
    assert.equal(request.custom_prompt_post_processing, expected);
  }
});

test('Custom tool requests retain unrelated included fields and excluded fields', async () => {
  const request = {
    chat_completion_source: 'custom',
    custom_include_body: JSON.stringify([
      { messages: 'stale override', temperature: 0.8 },
      { tools: [], tool_choice: 'none', extra_body: { messages: 'nested value' } },
      { temperature: 0.6 },
    ]),
    custom_exclude_body: '[["messages"], "tools", "tool_choice", "max_tokens"]',
  };
  await protectNativeToolRelay(request, host, true);
  assert.deepEqual(JSON.parse(request.custom_include_body),
    [{ temperature: 0.8 }, { extra_body: { messages: 'nested value' } }, { temperature: 0.6 }]);
  assert.deepEqual(JSON.parse(request.custom_exclude_body), ['max_tokens']);
});

test('Custom exclusions can be stock mapping or scalar style and no-conflict settings retain exact bytes', async () => {
  const request = {
    chat_completion_source: 'custom',
    custom_include_body: ' { "max_tokens": 280 } ',
    custom_exclude_body: '{"messages": null, "temperature": true}',
  };
  await protectNativeToolRelay(request, host, false);
  assert.equal(request.custom_include_body, ' { "max_tokens": 280 } ');
  assert.deepEqual(JSON.parse(request.custom_exclude_body), { temperature: true });
  request.custom_exclude_body = '"tools"';
  await protectNativeToolRelay(request, host, false);
  assert.deepEqual(JSON.parse(request.custom_exclude_body), []);
  request.custom_exclude_body = ' [ "temperature" ] ';
  await protectNativeToolRelay(request, host, false);
  assert.equal(request.custom_exclude_body, ' [ "temperature" ] ');
});

function withHostYaml(loadYaml) {
  const source = fs.readFileSync(require.resolve('../.test-build/tool-relay.js'), 'utf8');
  const exports = {};
  vm.runInThisContext(`(function (require, exports) {${source}\n})`)(id => {
    assert.equal(id, 'https://tavern.test/lib.js');
    return { yaml: loadYaml() };
  }, exports);
  return exports.protectNativeToolRelay;
}

test('The host YAML parser supplies native string options and invalid YAML retains its original bytes', async () => {
  const realYaml = 'messages: []\nmax_tokens: 280';
  const invalidYaml = '[';
  let loads = 0;
  const protect = withHostYaml(() => {
    loads++;
    return { parse: value => {
      if (value === realYaml) return { messages: [], max_tokens: 280 };
      throw Error('parse failure');
    } };
  });
  const request = { chat_completion_source: 'custom', custom_include_body: realYaml, custom_exclude_body: invalidYaml };
  await protect(request, host, true);
  assert.equal(loads, 1);
  assert.deepEqual(JSON.parse(request.custom_include_body), { max_tokens: 280 });
  assert.equal(request.custom_exclude_body, invalidYaml);
});

test('A missing host YAML parser fails before changing a request with unknown Custom fields', async () => {
  const protect = withHostYaml(() => { throw Error('module missing'); });
  const request = { chat_completion_source: 'custom', custom_prompt_post_processing: 'strict', custom_exclude_body: 'messages' };
  const snapshot = structuredClone(request);
  await assert.rejects(protect(request, host, true), /无法检查自定义接口的附加参数/);
  assert.deepEqual(request, snapshot);
});
