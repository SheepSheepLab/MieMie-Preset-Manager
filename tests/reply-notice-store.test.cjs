// SPDX-License-Identifier: GPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert/strict');
const { noticeEvent } = require('../.test-build/reply-notice-data');
const { createReplyNoticeStore } = require('../.test-build/reply-notice-store');

test('notification history preserves the existing storage shape, scope, and deduplication over reloads', () => {
  const data = new Map();
  const storage = () => ({ get length() { return data.size; }, key: i => [...data.keys()][i] ?? null, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) });
  const first = 'chat-a/preset-one', next = 'chat-a/preset-two';
  let history = createReplyNoticeStore(storage);
  const event = { taskId: 'fixture-1', title: '已核对写回', detail: '合成条目。', kind: 'success' };
  assert.equal(history.add(first, event), true);
  assert.equal(history.add(first, event), false);
  assert.equal(history.list(next).length, 0);
  const entry = history.list(first)[0];
  assert.equal(entry.unread, true);
  history.markRead(first, entry.taskId);
  history.setDeleted(first, entry.taskId, true);
  assert.equal(history.add(first, event), false);
  assert.equal(history.list(first).length, 0);
  history.setDeleted(first, entry.taskId, false);
  history = createReplyNoticeStore(storage);
  assert.deepEqual(history.list(first).map(item => [item.taskId, item.unread]), [[entry.taskId, false]]);
});

test('only final, meaningful business results produce outward notices', () => {
  const main = { outcome: 'complete', attempts: 1, notificationId: 1, noticeFinal: true };
  const polish = { ...main, manualWorkflow: 'polish', workflowStage: 'polisher', workflowResult: 'complete' };
  for (const report of [main, { ...polish, phase: 'applying', noticeFinal: false },
    { ...main, workflowStage: 'polisher', workflowResult: 'complete' },
    { ...main, outcome: 'canceled', retryRound: { attempt: 3 } },
    { ...main, continuations: 2 }, { ...main, retryRound: { attempt: 1 } }])
    assert.equal(noticeEvent(report), undefined);
  assert.match(noticeEvent({ ...main, retryRound: { attempt: 2 } }).detail, /重试 2 次/);
  assert.equal(noticeEvent(polish).tone, 'success');
  assert.equal(noticeEvent({ ...polish, workflowResult: 'error' }).tone, 'error');
  assert.equal(noticeEvent({ ...main, outcome: 'undelivered' }).tone, 'warning');
});

function recordingStorage() {
  const data = new Map(), reads = [], writes = [];
  const api = { get length() { return data.size; }, key: i => [...data.keys()][i] ?? null,
    getItem(key) { reads.push(key); return data.get(key) ?? null; },
    setItem(key, value) { if (api.fail) throw Error('QuotaExceededError'); writes.push([key, value.length]); data.set(key, value); } };
  return { api, data, reads, writes };
}
const entry = id => ({ taskId: String(id), title: '完成', detail: '一条通知的正文', kind: 'success' });
test('retains 130 notices and 70 scopes after reload without serializing unrelated notices', () => {
  const { api, reads, writes } = recordingStorage(), store = createReplyNoticeStore(() => api);
  for (let n = 0; n < 130; n++) store.add('first', entry(n));
  for (let n = 0; n < 70; n++) store.add('other' + n, entry(n));
  const restored = createReplyNoticeStore(() => api);
  assert.equal(restored.list('first').length, 130);
  assert.equal(restored.list('other0').length, 1);
  reads.length = writes.length = 0;
  restored.add('first', entry('last'));
  restored.markRead('first', 'last');
  restored.markRead('first', 'last');
  assert.equal(writes.filter(([key]) => key.startsWith('miemie_preset_manager_reply_notice_v2:')).length, 2);
  assert.equal(writes.filter(([key]) => key.startsWith('miemie_preset_manager_reply_order_v2:')).length, 1);
  assert.ok(writes.every(([, bytes]) => bytes < 350));
  assert.ok(reads.length <= 4);
});
test('retains legacy entries while updating individual records and exposes actual quota failures', () => {
  const { api, data, writes } = recordingStorage();
  const legacy = 'miemie_preset_manager_reply_notices_v1';
  data.set(legacy, JSON.stringify([['first', [{ ...entry('old'), at: 1, unread: true }]]]));
  let warned = 0;
  const store = createReplyNoticeStore(() => api, () => warned++);
  store.markRead('first', 'old');
  assert.equal(store.add('first', entry('old')), false);
  api.fail = true;
  store.add('first', entry('unsaved')); store.add('first', entry('unsaved2'));
  assert.equal(warned, 1);
  assert.equal(store.list('first').length, 3);
  api.fail = false; store.add('first', entry('recover'));
  const refreshed = createReplyNoticeStore(() => api);
  assert.equal(refreshed.list('first').length, 4);
  assert.equal(refreshed.list('first').find(row => row.taskId === 'old').unread, false);
  assert.equal(writes.filter(([key]) => key === legacy).length, 0);
});

test('quota recovery merges changed flags and never resurrects a deleted or duplicate event from another tab', () => {
  const { api, data } = recordingStorage();
  const a = createReplyNoticeStore(() => api), b = createReplyNoticeStore(() => api);
  a.add('chat', entry('existing'));
  api.fail = true;
  a.markRead('chat', 'existing');
  a.add('chat', entry('duplicate'));
  api.fail = false;
  b.setDeleted('chat', 'existing', true);
  b.add('chat', { ...entry('duplicate'), detail: '持久副本' });
  b.markRead('chat', 'duplicate');
  b.setDeleted('chat', 'duplicate', true);
  assert.equal(a.list('chat').length, 0);
  a.add('chat', entry('flush'));
  const restored = createReplyNoticeStore(() => api);
  assert.deepEqual(restored.list('chat').map(row => row.taskId), ['flush']);
  restored.setDeleted('chat', 'existing', false);
  restored.setDeleted('chat', 'duplicate', false);
  assert.equal(restored.list('chat').find(row => row.taskId === 'existing').unread, false);
  const duplicate = restored.list('chat').find(row => row.taskId === 'duplicate');
  assert.equal(duplicate.unread, false);
  assert.equal(duplicate.detail, '持久副本');
  assert.equal([...data.keys()].filter(key => key.startsWith('miemie_preset_manager_reply_notice_v2:')).length, 3);
});

test('constructing and preparing a history page reads nothing, and paging reads only requested bodies', () => {
  const { api, reads } = recordingStorage();
  const writer = createReplyNoticeStore(() => api);
  for (let i = 0; i < 200; i++) writer.add(i % 2 ? 'one' : 'two', entry(i));
  reads.length = 0;
  const reader = createReplyNoticeStore(() => api);
  const rows = reader.ordered(['one']);
  assert.equal(reads.length, 0);
  for (let i = 0; i < 24; i++) assert.equal(rows.next().done, false);
  assert.equal(reads.filter(key => key.startsWith('miemie_preset_manager_reply_notice_v2:')).length, 24);
  assert.equal(reads.some(key => key.includes('"two"')), false);
  for (let i = 0; i < 24; i++) assert.equal(rows.next().done, false);
  assert.equal(reads.filter(key => key.startsWith('miemie_preset_manager_reply_notice_v2:')).length, 48);
});
