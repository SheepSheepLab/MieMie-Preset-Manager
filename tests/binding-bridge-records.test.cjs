// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const { createChatBindingRecords } = require('../.test-build/binding-bridge-records.js');
const { BindingBridgeError } = require('../.test-build/binding-bridge-transport.js');

function fixture() {
  const files = new Map(), stored = [];
  const store = {
    read: async name => structuredClone(files.get(name)),
    save: async (name, before, next) => {
      assert.deepEqual(files.get(name), before);
      files.set(name, structuredClone(next));
      stored.push(next);
    },
  };
  const host = { SillyTavern: { libs: { sha256: value => createHash('sha256').update(value).digest('hex') } } };
  const records = createChatBindingRecords(host, store);
  return { files, stored, records, store };
}
const key = JSON.stringify(['single', 'owner-example.png', '测试对话']);
const group = JSON.stringify(['group', 'room-id', '测试对话']);
const legacy = { schemaVersion: 2, presetBindingId: '23000000-0000-4000-8000-000000000001', chatKey: key };
const next = '23000000-0000-4000-8000-000000000002';
const source = { chatKey: key, legacyBinding: legacy, integrity: 'original native file id' };

test('legacy chat metadata is read-only and the first changed relationship uses only the current chat file', async () => {
  const { records, stored, files } = fixture();
  const initial = await records.read(source);
  assert.equal(initial.binding.presetBindingId, legacy.presetBindingId);
  assert.equal(initial.source, 'legacy');
  await records.set(initial, legacy.presetBindingId);
  assert.equal(stored.length, 0);
  const saved = await records.set(initial, next);
  assert.equal(saved.source, 'bridge');
  assert.equal(saved.binding.presetBindingId, next);
  assert.equal(stored.length, 1);
  assert.equal((await records.read(source)).binding.presetBindingId, next);
  assert.equal((await records.read({ ...source, chatKey: group, legacyBinding: undefined })).binding, null);
  assert.equal((await records.read({ ...source, integrity: 'new native file id', legacyBinding: undefined })).binding, null);
  assert.equal(files.size, 1);
});

test('foreign copied legacy metadata is surfaced and cannot be automatically inherited', async () => {
  const { records, stored } = fixture();
  const copied = await records.read({ ...source, chatKey: group });
  assert.equal(copied.source, 'legacy-foreign');
  assert.equal(copied.binding.chatKey, key);
  await assert.rejects(records.set(copied, next), /来源|旧对话/);
  assert.equal(stored.length, 0);
});

test('a native chat replacement does not get to write the previous bridge record', async () => {
  const { records, stored } = fixture();
  await assert.rejects(records.read({ ...source, integrity: '' }), /对话/);
  const initial = await records.read(source);
  await assert.rejects(records.set(initial, next, { isCurrent: () => false }), /已改变|已停止/);
  assert.equal(stored.length, 0);
});

test('a superseded bridge write reports the other device’s confirmed effective relationship', async () => {
  const { records, store } = fixture();
  const initial = await records.read(source);
  store.save = async (_name, _expected, attempted) => {
    throw new BindingBridgeError('superseded', 'Concurrent write', undefined, { ...attempted, presetBindingId: legacy.presetBindingId });
  };
  const verified = await records.set(initial, next);
  assert.equal(verified.writeOutcome, 'superseded');
  assert.equal(verified.binding.presetBindingId, legacy.presetBindingId);
});
