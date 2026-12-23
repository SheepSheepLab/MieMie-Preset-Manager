// SPDX-License-Identifier: GPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPresetTools } = require('../.test-build/preset-tools.js');

test('Retry selection persists ordered native references in each preset and scope, without copying the catalog', () => {
  const stored = new Map();
  const config = { preset_settings_openai: '甲', chat_completion_source: 'custom' };
  const host = {
    SillyTavern: { getContext: () => ({ mainApi: 'openai', chatCompletionSettings: config }) },
    localStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
  };
  const tools = createPresetTools(host);
  const main = { keyRotation: true, keyIds: ['key-ref'], backupEnabled: true, profileIds: ['C', 'B'] };
  const director = { keyRotation: false, keyIds: [], backupEnabled: true, profileIds: ['D'] };
  assert.equal(tools.settings().retryRouting, undefined);
  assert.ok(tools.setSettings({ autoRetry: true, retryRouting: {
    main: { ...main, profileIds: ['C', 'B', 'C'], credentials: 'test-private-value', endpoint: 'test-private-address' },
    director,
  } }));
  assert.deepEqual(tools.settings().retryRouting, { main, director });
  assert.ok(tools.setSettings({ autoRetry: false }));
  assert.deepEqual(tools.settings().retryRouting, { main, director });
  config.preset_settings_openai = '乙';
  assert.equal(tools.settings().retryRouting, undefined);
  assert.equal(tools.setSettings({ retryRouting: {} }, '甲'), false);
  assert.doesNotMatch([...stored.values()].join(''), /test-private/);
  tools.dispose();
  config.preset_settings_openai = '甲';
  const reopened = createPresetTools(host);
  assert.deepEqual(reopened.settings().retryRouting, { main, director });
  config.chat_completion_source = 'vertexai';
  assert.match(reopened.retryKeyNote('main'), /当前凭据.*适用地区/);
  assert.equal(reopened.retryKeyNote('director'), undefined);
  config.reverse_proxy = 'https://proxy.invalid';
  assert.match(reopened.retryKeyNote('main'), /地区由代理处理/);
  reopened.dispose();
});
