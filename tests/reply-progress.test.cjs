// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createReplyTimings, replyTimingKey } = require('../.test-build/reply-timing.js');
const { projectReplyNoticeState } = require('../.test-build/reply-notice-state.js');
const { noticeEvent } = require('../.test-build/reply-notice-data.js');
const { createPresetTools } = require('../.test-build/preset-tools.js');

test('reply estimates use completed observations and survive a reload', () => {
  const values = new Map();
  const storage = () => ({ getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) });
  const key = replyTimingKey('custom', 'model-a', true);
  const timing = createReplyTimings(storage);
  assert.equal(timing.estimate(key), undefined);
  timing.record(key, 2000);
  assert.equal(timing.estimate(key), undefined);
  timing.record(key, 4000);
  timing.record(key, 9000);
  timing.record(key, Infinity);
  assert.equal(createReplyTimings(storage).estimate(key), 4000);
  assert.equal(timing.estimate(replyTimingKey('custom', 'model-a', false)), undefined);
});

test('elapsed time, estimates and overdue responses are visually distinct', () => {
  const now = 18000;
  const report = { phase: 'receiving', outcome: 'unknown', attempts: 1, turnStartedAt: 10000 };
  const first = projectReplyNoticeState(report, {}, now).progress;
  assert.equal(first.time, '已等待 8 秒');
  assert.ok(first.width > 0);
  const informed = projectReplyNoticeState({ ...report, estimateMs: 20000 }, {}, now).progress;
  assert.equal(informed.time, '预计剩余 12 秒');
  assert.ok(informed.width > first.width);
  const overtime = projectReplyNoticeState({ ...report, estimateMs: 5000 }, {}, now).progress;
  assert.equal(overtime.time, '已等待 8 秒');
  assert.ok(overtime.width > informed.width && overtime.width < 1);
  assert.equal(overtime.overrun, true);
});

test('retry countdown comes from its actual deadline and keeps the round count in errors', () => {
  const report = { phase: 'retrying', outcome: 'rate-limit', attempts: 1, waitingSince: 10000, waitingUntil: 18000,
    retryReason: 'rate-limit', retryRound: { attempt: 2, maxAttempts: 3 } };
  const waiting = projectReplyNoticeState(report, { features: {autoRetry:{}} }, 14000).progress;
  assert.equal(waiting.retry, '网关重试 2/3');
  assert.equal(waiting.time, '4 秒后重试');
  assert.ok(waiting.width > 0 && waiting.width < 1);
  const stopped = { ...report, phase: undefined, waitingUntil: undefined, turnFinishedAt: 18000, noticeFinal: true, notificationId: 1 };
  assert.equal(projectReplyNoticeState(stopped, {}, 19000).progress, undefined);
  assert.equal(noticeEvent(stopped).title, '主请求失败');
  assert.match(noticeEvent(stopped).detail, /限流/);
});

test('local retry counters remain visible after 1000 attempts for main and polishing', () => {
  const config = { polisher: { enabled: true }, features: { autoRetry: {} } };
  const report = { phase: 'retrying', outcome: 'rate-limit', attempts: 1001,
    retryRound: { attempt: 1001 }, waitingUntil: 18000, retryReason: 'rate-limit' };
  assert.equal(projectReplyNoticeState(report, config, 16000).progress.retry, '重试 1001 次');
  const workflow = { ...report, workflowStage: 'polisher', polisherAttempts: 1001, workflowRetryReason: 'rate-limit' };
  const state = projectReplyNoticeState(workflow, config, 16000);
  assert.equal(state.progress.retry, '重试 1001 次');
  assert.equal(state.features.find(feature => feature.id === 'autoRetry').text, '重试 1001 次');
});

test('short-apology retries show their own count during backoff, dispatch and after success', () => {
  const report = { outcome: 'suspected-refusal', attempts: 4, retryRound: { attempt: 3 },
    retryReason: 'short-apology', apologyRetries: 2, waitingUntil: 15000 };
  const config = { features: { autoRetry: {} } };
  assert.equal(projectReplyNoticeState({ ...report, phase: 'retrying' }, config, 14000).progress.retry, '重试 2 次');
  const active = { ...report, phase: 'receiving', waitingUntil: undefined };
  assert.equal(projectReplyNoticeState(active, config, 16000).progress.retry, '重试 2 次');
  const done = { ...active, phase: undefined, outcome: 'complete' };
  assert.equal(projectReplyNoticeState(done, config, 16000).progress, undefined);
  assert.match(projectReplyNoticeState(done, config, 16000).features[0].detail, /短道歉回复/);
});

test('native generation uses the one status panel for receiving, completed, canceled and no reply', async () => {
  const events = ['GENERATION_AFTER_COMMANDS', 'GENERATE_AFTER_DATA', 'GENERATION_STOPPED', 'GENERATION_ENDED',
    'CHAT_CHANGED', 'CHAT_COMPLETION_PROMPT_READY', 'CHAT_COMPLETION_SETTINGS_READY', 'STREAM_TOKEN_RECEIVED', 'MESSAGE_RECEIVED',
    'WORLD_INFO_ACTIVATED', 'WORLDINFO_SCAN_DONE'];
  const source = new EventEmitter();
  const context = { eventTypes: Object.fromEntries(events.map(key => [key, key])), eventSource: source,
    chat: [], chatId: 'mock', mainApi: 'textgenerationwebui',
    getPresetManager: () => ({ getSelectedPresetName: () => '测试预设' }) };
  context.stopGeneration = () => {
    source.emit('GENERATION_ENDED');
    source.emit('GENERATION_STOPPED');
  };
  const host = { SillyTavern: { getContext: () => context }, fetch: async () => Response.json({}),
    localStorage: { getItem: () => null, setItem: () => {} } };
  const tools = createPresetTools(host);
  host.document = { getElementById: key => key === 'send_form' ? {} : null };
  const begin = () => {
    source.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false);
    source.emit('WORLDINFO_SCAN_DONE', { budget: { current: 800, overflowed: true } });
    source.emit('WORLD_INFO_ACTIVATED', [{ id: 'fixture-entry' }]);
    source.emit('GENERATE_AFTER_DATA', {}, false);
  };
  try {
    begin();
    assert.equal(tools.lastReply()?.phase, 'sending');
    assert.equal(tools.lastReply()?.worldInfoEntries, 1);
    assert.equal(tools.lastReply()?.worldInfoBudget, 800);
    assert.equal(tools.lastReply()?.worldInfoOverflow, true);
    source.emit('STREAM_TOKEN_RECEIVED', '中途文字');
    assert.equal(tools.lastReply()?.phase, 'receiving');
    context.chat.push({ mes: '完成文字' });
    source.emit('MESSAGE_RECEIVED', 0, 'normal');
    assert.equal(tools.lastReply()?.phase, 'applying');
    source.emit('GENERATION_ENDED');
    await Promise.resolve();
    assert.equal(tools.lastReply()?.outcome, 'complete');
    begin();
    tools.lastReply()?.cancelWait?.();
    await Promise.resolve();
    assert.equal(tools.lastReply()?.outcome, 'canceled');
    begin();
    source.emit('GENERATION_ENDED');
    await Promise.resolve();
    assert.equal(tools.lastReply()?.outcome, 'error');
    assert.match(tools.lastReply()?.failure, /未收到可用回复/);
  } finally { tools.dispose(); }
});

test('the native notice surface ignores retired per-preset switches across reload and preset changes', () => {
  let name = '一号预设';
  const storage = new Map([['miemie_preset_manager_message_tools_by_preset_v2',
    JSON.stringify({ '一号预设': {notificationCenter: false, autoRetry: true} })]]);
  const toasts = [];
  const ctx = { chatId: 'current', chat: [], getPresetManager: () => ({ getSelectedPresetName: () => name }) };
  const host = { SillyTavern: { getContext: () => ctx },
    document: { getElementById: id => id === 'send_form' ? {} : null },
    localStorage: { getItem: id => storage.get(id), setItem: (id, value) => storage.set(id, value) },
    toastr: { warning: text => toasts.push(text) } };
  const tools = createPresetTools(host);
  try {
    assert.equal(tools.notificationEnabled(), true);
    tools.notify('连接提示', 'warning');
    assert.equal(tools.lastReply()?.failure, '连接提示');
    assert.equal(tools.settings().notificationCenter, undefined);
    assert.equal(tools.settings().autoRetry, true);
    tools.notify('旧开关不影响通知', 'warning');
    assert.equal(tools.lastReply()?.failure, '旧开关不影响通知');
    assert.deepEqual(toasts, []);
    name = '二号预设';
    assert.equal(tools.notificationEnabled(), true);
    assert.equal(tools.lastReply(), undefined);
    name = '一号预设';
    assert.equal(tools.notificationEnabled(), true);
  } finally { tools.dispose(); }
});

test('legacy recovery switches migrate independently per preset and can be turned off together', () => {
  let name = '接写';
  const storage = new Map([['miemie_preset_manager_message_tools_by_preset_v2', JSON.stringify({
    接写: { replyRecovery: true }, 重试: { rateLimitRetry: true }, 关闭: { autoRetry: false, replyRecovery: true },
  })]]);
  const ctx = { chat: [], getPresetManager: () => ({ getSelectedPresetName: () => name }) };
  const tools = createPresetTools({
    SillyTavern: { getContext: () => ctx },
    document: { getElementById: id => id === 'send_form' ? {} : null },
    localStorage: { getItem: id => storage.get(id), setItem: (id, value) => storage.set(id, value) },
  });
  try {
    assert.equal(tools.settings('接写').autoRetry, true);
    assert.equal(tools.settings('重试').autoRetry, true);
    assert.equal(Boolean(tools.settings('关闭').autoRetry), false);
    assert.equal(tools.setSettings({ autoRetry: false }), true);
    assert.equal(Boolean(tools.settings().autoRetry), false);
    name = '另一个预设';
    assert.equal(tools.setSettings({ toolReply: true, lowThinking: true }), true);
    assert.equal(tools.settings().toolReply, true);
    assert.equal(tools.lastReply(), undefined);
    assert.deepEqual(tools.settingWarnings?.().filter(name => name !== '标签隔离'), ['工具调用回复', '低思考模式']);
  } finally { tools.dispose(); }
});

test('notification compact progress preserves elapsed time and retries across real report stages', () => {
  const config = { features: { autoRetry: {} }, director: { enabled: true }, polisher: { enabled: true } };
  const base = { outcome: 'unknown', attempts: 1, phase: 'sending', turnStartedAt: 10000,
    estimateMs: 20000, retryRound: { attempt: 0, maxAttempts: 3 } };
  const main = projectReplyNoticeState(base, config, 18000).progress;
  assert.equal(main.title, '主请求中');
  assert.equal(main.time, '预计剩余 12 秒');
  assert.equal(main.overrun, false);
  assert.equal(main.retry, '网关重试 0/3');
  const overdue = projectReplyNoticeState(base, config, 32000).progress;
  assert.equal(overdue.time, '已等待 22 秒');
  assert.ok(overdue.width > main.width && overdue.width < 1);
  assert.equal(overdue.overrun, true);
  const retry = { ...base, phase: 'retrying', waitingUntil: 22000, retryRound: { attempt: 1, maxAttempts: 3 } };
  const waiting = projectReplyNoticeState(retry, config, 18000).progress;
  assert.equal(waiting.time, '4 秒后重试');
  assert.equal(waiting.retry, '网关重试 1/3');
  assert.equal(waiting.waiting, true);
  assert.ok(waiting.width > 0 && waiting.width < 1);
  const disabled = projectReplyNoticeState(retry, {}, 18000).progress;
  assert.equal(disabled.retry, undefined);
  assert.equal(disabled.time, '已等待 8 秒');
  assert.equal(disabled.waiting, false);
  assert.equal(projectReplyNoticeState({ ...base, workflowStage: 'director', workflowStartedAt: 14000 }, config, 18000).progress.title, '导演规划中');
  assert.equal(projectReplyNoticeState({ ...base, workflowStage: 'polisher', workflowStartedAt: 14000 }, config, 18000).progress.title, '润色中');
  const writeback = projectReplyNoticeState({ ...base, phase: 'applying' }, config, 18000).progress;
  assert.equal(writeback.title, '写回中');
  assert.ok(writeback.width >= .82 && writeback.width < 1);
});

test('duration estimates distinguish long model and source names across reload and long replies', () => {
  const values = new Map();
  const storage = () => ({getItem:key=>values.get(key),setItem:(key,v)=>values.set(key,v)});
  const source='source'.repeat(20), model='model'.repeat(100);
  const first=replyTimingKey(source,model+'a',true);
  const second=replyTimingKey(source,model+'b',true);
  const third=replyTimingKey(source+'x',model+'a',true);
  const timing=createReplyTimings(storage);
  for(const duration of [1_200_000,1_400_000])timing.record(first,duration);
  for(const duration of [50,150])timing.record(second,duration);
  const fresh=createReplyTimings(storage);
  assert.equal(fresh.estimate(first),1_300_000);
  assert.equal(fresh.estimate(second),100);
  assert.equal(fresh.estimate(third),undefined);
});
