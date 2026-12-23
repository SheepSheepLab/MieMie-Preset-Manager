// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const { createPresetBridgeRegistry } = require('../.test-build/preset-bridge-registry.js');

const legacyId = '23000000-0000-4000-8000-000000000001';
const legacy = { schemaVersion: 2, revision: 1, defaultBindingId: legacyId, bindings: { [legacyId]: { nativeName: '已有预设' } } };

function fixture() {
  const files = new Map(), writes = [], testState = { beforeSave: undefined };
  const host = { SillyTavern: { libs: { sha256: value => createHash('sha256').update(value).digest('hex') } } };
  const transport = {
    read: async name => structuredClone(files.get(name)),
    patch: async (name, update) => {
      const actual = await transport.read(name);
      const next = update(actual);
      if (next !== undefined) await transport.save(name, actual, next);
    },
    save: async (name, expected, next) => {
      assert.deepEqual(files.get(name), expected);
      await testState.beforeSave?.(next);
      files.set(name, structuredClone(next));
      writes.push({ name, next });
    },
  };
  return { make: confirmRecreated => createPresetBridgeRegistry(host, transport, () => legacy, confirmRecreated), files, writes, testState };
}

test('existing registrations and the default remain read-only until a player changes them', async () => {
  const { make, writes } = fixture(), registry = make();
  assert.equal((await registry.findByName('已有预设')).id, legacyId);
  assert.equal((await registry.register('已有预设')).id, legacyId);
  assert.equal(await registry.readDefault(), legacyId);
  await registry.setDefault(legacyId, legacyId);
  assert.equal(writes.length, 0);
});

test('different preset names create independent records and the default is a separate relation', async () => {
  const { make, writes } = fixture(), registry = make();
  const [a, b] = await Promise.all([registry.register('甲'), registry.register('乙')]);
  assert.notEqual(a.id, b.id);
  assert.equal((await make().findByName('甲')).id, a.id);
  assert.equal((await make().findById(b.id)).name, '乙');
  const afterRegistration = writes.length;
  assert.equal(afterRegistration, 4);
  await registry.setDefault(legacyId, b.id);
  assert.equal(await make().readDefault(), b.id);
  assert.equal(writes.length, afterRegistration + 1);
  await assert.rejects(registry.setDefault(legacyId, a.id), /改变|更新/);
  assert.equal(await registry.readDefault(), b.id);
});

test('a verified rename keeps the same ID and a verified delete retires that generation permanently', async () => {
  const { make } = fixture(), registry = make();
  const original = await registry.findByName('已有预设');
  const renamed = await registry.rename(original, '新名字');
  assert.equal(renamed.id, legacyId);
  assert.equal(await make().findByName('已有预设'), undefined);
  assert.equal((await make().findById(legacyId)).name, '新名字');
  await registry.remove(renamed);
  assert.equal(await make().findByName('新名字'), undefined);
  assert.equal((await make().findById(legacyId)).removed, true);
  const replacement = await make().register('新名字');
  assert.notEqual(replacement.id, legacyId);
  assert.equal((await make().findByName('新名字')).id, replacement.id);
});

test('a cut between destination reservation and stable rename cannot allocate a second ID', async () => {
  const { make, testState } = fixture(), registry = make();
  const original = await registry.findByName('已有预设');
  testState.beforeSave = record => { if (record.kind === 'preset-id' && !record.renameTo) throw Error('synthetic temporary write failure'); };
  await assert.rejects(registry.rename(original, '目标'), /temporary/);
  const retry = make();
  await assert.rejects(retry.register('目标'), /登记已改变/);
  testState.beforeSave = undefined;
  await retry.rename(await retry.findByName('已有预设'), '目标');
  assert.equal((await make().findByName('目标')).id, legacyId);
});

test('a stale native choice cannot resurrect a tombstoned preset; verified recreation gets a new ID', async () => {
  const { make } = fixture(), registry = make();
  await registry.remove(await registry.findByName('已有预设'));
  await assert.rejects(make(async () => false).register('已有预设'), /登记已改变/);
  const created = await make(async name => name === '已有预设').register('已有预设');
  assert.notEqual(created.id, legacyId);
});
