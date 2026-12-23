// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { advanceReplyWidth, projectReplyNoticeState, visibleReplyReport } = require('../.test-build/reply-notice-state.js');
const { noticeEvent } = require('../.test-build/reply-notice-data.js');

test('the dashboard separates a successful HTTP exchange from a failed workflow and only exposes public aliases', () => {
  const state = projectReplyNoticeState({
    outcome: 'complete', attempts: 3, source: 'openrouter',
    requestedModel: 'google/gemini-2.5-pro', reportedModel: 'https://user:secret@private.invalid/v1',
    reportedProvider: 'Google AI Studio', requestedProviders: ['Google AI Studio'],
    routing: 'applied', routingVerification: { model: 'different', provider: 'match' },
    httpStatus: 200, retryRound: { attempt: 2, maxAttempts: 5 }, retryReason: 'overloaded',
    workflowStage: 'polisher', polisherAttempts: 1, workflowResult: 'error',
    directorCompleted: true, directorAttempts: 1, directorElapsedMs: 800,
    directorAPI: { source: 'openrouter', requestedModel: 'arbitrary-private-model', httpStatus: 200 },
    polisherAPI: { source: 'custom', requestedModel: 'gpt-4o', reportedProvider: 'Bearer fake-key', httpStatus: 200 },
    turnStartedAt: 1000, turnFinishedAt: 5000, workflowStartedAt: 3000, mainElapsedMs: 1200,
    failure: 'raw error at https://private.invalid/v1', partialText: 'private body', thinking: 'private analysis',
    settingIssues: [{ problem: 'secret error details', setting: 'private', solution: 'private', blocking: true }],
  }, { director: { enabled: true }, polisher: { enabled: true }, features: { failure: { mode: 'private-mode' } } }, 6000);
  const [main, director, polisher] = state.channels;
  assert.equal(state.elapsedMs, 4000);
  assert.equal(main.state, 'complete');
  assert.equal(main.requestedModel, 'google/gemini-2.5-pro');
  assert.equal(main.reportedModel, undefined);
  assert.equal(main.requestedService, 'OpenRouter');
  assert.equal(main.reportedService, 'Google AI Studio');
  assert.equal(main.httpStatus, 200);
  assert.equal(director.requestedModel, undefined);
  assert.equal(director.elapsedMs, 800);
  assert.equal(director.state, 'complete');
  assert.equal(polisher.state, 'error');
  assert.equal(polisher.httpStatus, 200);
  assert.equal(polisher.elapsedMs, 2000);
  assert.equal(polisher.requestedModel, undefined, 'a custom endpoint label does not disclose even a recognized model name');
  assert.equal(polisher.requestedService, '自定义接口');
  assert.doesNotMatch(JSON.stringify(state), /private|secret|fake-key|raw error|重试|防路由/);
});

test('every enabled option has one row and only measured values become readings', () => {
  const config = { main: { enabled: true, source: 'openai', model: 'gpt-4o' },
    director: { enabled: true, model: 'planner' }, polisher: { enabled: false },
    features: {
      toolReply: { mode: '多工具', observable: true }, autoRetry: {}, lowThinking: { observable: true },
      pinProvider: {}, affinity: {}, status: {}, worldReport: {}, tagIsolation: { unsupported: true },
      input: { mode: 'Unicode 转义' }, reply: { mode: 'Unicode 转义' },
    } };
  const idle = projectReplyNoticeState(undefined, config);
  assert.deepEqual(idle.channels.map(({ id, state }) => [id, state]), [['main', 'idle'], ['director', 'idle']]);
  assert.equal(idle.channels[0].configuredModel, 'gpt-4o');
  assert.equal(idle.channels[0].requestedModel, undefined);
  assert.deepEqual(idle.features.map(reading => reading.id),
    ['affinity', 'status', 'worldReport', 'tagIsolation', 'toolReply', 'autoRetry', 'lowThinking', 'pinProvider', 'input', 'reply']);
  assert.deepEqual(idle.features.slice(0, 4).map(reading => reading.label), ['好感度引擎', '状态栏引擎', '世界运行报告引擎', '标签隔离']);
  assert.equal(idle.features.find(reading => reading.id === 'tagIsolation').state, 'unsupported');

  const report = { outcome: 'rate-limit', attempts: 1, phase: 'retrying', waitingForTool: true, retryRound: { attempt: 1, maxAttempts: 3 },
    retryReason: 'rate-limit', turnStartedAt: 100, thinkingTokens: 0, worldInfoEntries: 400,
    routing: 'applied', routingVerification: { provider: 'different' } };
  const running = projectReplyNoticeState(report, config, 200);
  const features = Object.fromEntries(running.features.map(feature => [feature.id, feature]));
  assert.equal(features.autoRetry.text, '网关重试 1/3');
  assert.match(features.autoRetry.detail, /临时限流/);
  assert.equal(features.toolReply.text, '等待工具回复');
  assert.deepEqual(features.lowThinking.measure, { value: 0, unit: 'tokens' });
  assert.match(features.pinProvider.text, /已限定供应商.*回报不一致/);
  assert.equal(features.worldReport.state, 'enabled');
  assert.doesNotMatch(JSON.stringify(running), /400/);

  const changed = projectReplyNoticeState(report, { ...config, features: {} }, 200);
  assert.equal(changed.channels[0].phase, 'sending');
  assert.deepEqual(changed.features, []);
  assert.doesNotMatch(JSON.stringify(changed), /重试|思考|tokens|等待工具/);
});

test('applied preset tools keep their status without repeating the generic success label', () => {
  const report = { outcome: 'complete', attempts: 1, noticeFinal: true, toolBuffered: true,
    conversationStates: { affinity: true, status: true, worldReport: true },
    settingIssues: [{ setting: '状态栏引擎', blocking: false }] };
  const config = { features: { affinity: {}, status: {}, worldReport: {}, toolReply: { mode: '多工具' } } };
  const result = projectReplyNoticeState(report, config).features;
  assert.deepEqual(result.map(({ id, mode, state, text }) => [id, mode, state, text]), [
    ['affinity', undefined, 'applied', undefined],
    ['status', undefined, 'warning', '本轮未确认'],
    ['worldReport', undefined, 'applied', undefined],
    ['toolReply', '多工具', 'applied', undefined],
  ]);
  assert.match(result[1].detail, /状态栏引擎未能确认本轮变动/);
});

test('changing a setting invalidates its old evidence while a later view can still display genuine main activity', () => {
  const report = { outcome: 'rate-limit', attempts: 1, phase: 'retrying', notificationId: 11,
    retryRound: { attempt: 2 }, waitingUntil: 20_000, waitingForTool: true, thinkingTokens: 999,
    turnStartedAt: 100, noticeEpochs: { autoRetry: 1, lowThinking: 2, toolReply: 3, notificationCenter: 4 },
  };
  const config = { features: { autoRetry: {}, lowThinking: { observable: true }, toolReply: { mode: '单工具' } },
    epochs: { autoRetry: 5, lowThinking: 6, toolReply: 7, notificationCenter: 4 } };
  const shown = projectReplyNoticeState(report, config, 200);
  assert.equal(shown.channels[0].phase, 'sending');
  assert.equal(shown.channels[0].elapsedMs, 100);
  assert.deepEqual(shown.features.map(feature => feature.state), ['enabled', 'enabled', 'enabled']);
  assert.equal(visibleReplyReport(report, config).waitingUntil, undefined);
  assert.doesNotMatch(JSON.stringify(shown), /999|重试 2/);
  const newReport = { ...report, noticeEpochs: config.epochs, notificationId: 12 };
  assert.equal(projectReplyNoticeState(newReport, config, 300).features.find(feature => feature.id === 'lowThinking').measure.value, 999);
  assert.equal(projectReplyNoticeState(report, { ...config, epochs: { notificationCenter: 8 } }, 300).phase, 'sending');
});

test('the meter advances without history, advances after its ETA, and retains the widest applied stage', () => {
  const active = { outcome: 'unknown', phase: 'sending', attempts: 1, turnStartedAt: 1000 };
  const width = (report, now) => projectReplyNoticeState(report, {}, now).progress.width;
  assert.ok(width(active, 11_000) > width(active, 2000));
  const estimated = {...active, estimateMs: 10_000};
  assert.ok(width(estimated, 160_000) > width(estimated, 71_000));
  assert.ok(width(estimated, 160_000) < .95);
  assert.ok(advanceReplyWidth(.78, .12, 500) > .78);
  assert.ok(advanceReplyWidth(.949, .1, 12_000) < .95);
});

test('failure notices use observed stage and allowlisted facts without copying payloads', () => {
  const report = { notificationId: 4, noticeFinal: true, outcome: 'error', attempts: 0,
    workflowStage: 'director', workflowResult: 'error', workflowFailure: { httpStatus: 429 },
    failure: 'https://unsafe.invalid/?key=private', partialText: 'private text',
    settingIssues: [{ setting: '故事导演', problem: 'unsafe freeform', solution: 'unsafe freeform' }] };
  const result = noticeEvent(report);
  assert.equal(result.title, '导演规划失败');
  assert.match(result.detail, /限流.*主请求尚未发出/);
  const config = { director: { enabled: true }, polisher: { enabled: true } };
  assert.equal(projectReplyNoticeState(report, config).channels[1].problem.detail, result.detail);
  assert.match(result.detail, /^导演规划.*HTTP 429.*可稍后重新发送。$/);
  assert.doesNotMatch(JSON.stringify(result), /unsafe|private/);
  const unknown = noticeEvent({ ...report, workflowStage: undefined, workflowResult: undefined });
  assert.equal(unknown.title, '主请求失败');
  assert.doesNotMatch(unknown.detail, /接口|主请求尚未发出|未受影响/);
  assert.equal(noticeEvent({ ...report, outcome: 'canceled' }), undefined);
});

test('only the currently failed or retrying channel carries the safe explanation', () => {
  const config = { director: { enabled: true }, polisher: { enabled: true }, features: { autoRetry: {} } };
  const main = { outcome: 'complete', attempts: 1, mainElapsedMs: 142, httpStatus: 200, notificationId: 7 };
  const polish = { ...main, noticeFinal: true, workflowStage: 'polisher', workflowResult: 'error',
    workflowFailure: { httpStatus: 500, beforeWrite: true }, failure: 'Bearer pretended-private-token' };
  const [mainRow, , polishRow] = projectReplyNoticeState(polish, config, 3000, '重做最后回复').channels;
  assert.equal(mainRow.problem, undefined);
  assert.equal(polishRow.problem.detail, noticeEvent(polish, true, '重做最后回复').detail);
  assert.match(polishRow.problem.detail, /HTTP 500.*原文未被覆盖.*重做最后回复/);
  assert.doesNotMatch(polishRow.problem.detail, /private|token/);
  const waiting = { ...polish, phase: 'retrying', noticeFinal: false, workflowResult: undefined,
    polisherAPI: { httpStatus: 429 }, workflowRetryReason: 'rate-limit' };
  assert.match(projectReplyNoticeState(waiting, config).channels[2].problem.detail, /HTTP 429.*系统.*自动重试/);
  assert.equal(noticeEvent(waiting), undefined);
  const uncertain = { outcome: 'undelivered', attempts: 1, failureFact: 'no-response', noticeFinal: true, notificationId: 8 };
  const uncertainDetail = projectReplyNoticeState(uncertain, config).channels[0].problem.detail;
  assert.match(uncertainDetail, /未收到 HTTP 响应.*无法确认上游.*当前对话/);
  assert.doesNotMatch(uncertainDetail, /HTTP \d+|重发|重新发送/);
  const unconfirmed = { ...polish, workflowFailure: { fact: 'write-unconfirmed' }, polisherAPI: {httpStatus:200} };
  const writeback = projectReplyNoticeState(unconfirmed, config).channels[2];
  assert.equal(writeback.httpStatus, 200);
  assert.equal(writeback.state, 'pending');
  assert.match(writeback.problem.detail, /写回待确认.*未能确认.*保存.*核对/);
  assert.equal(noticeEvent(unconfirmed).tone, 'warning');
});

test('unavailable or outdated auxiliary events cannot become current tasks or override the main channel', () => {
  const report = { outcome: 'complete', attempts: 1, workflowStage: 'polisher', workflowResult: 'error',
    workflowStartedAt: 3000, turnStartedAt: 1000, mainElapsedMs: 2000, polisherAttempts: 2,
    source: 'openai', httpStatus: 200, polisherAPI: { httpStatus: 503 }, failure: 'secret problem' };
  const state = projectReplyNoticeState(report, { polisher: { enabled: false } }, 4000);
  assert.deepEqual(state.channels.map(({ id, state, httpStatus }) => [id, state, httpStatus]), [['main', 'complete', 200]]);
  assert.equal(state.activeChannel, undefined);
  const manual = visibleReplyReport({ ...report, manualWorkflow: 'polish', phase: 'receiving' }, {});
  assert.equal(manual, undefined);
});

test('zero retries are displayed only when the main request outcome is observably final', () => {
  const config = { features: { autoRetry: {} } };
  const reading = (report) => projectReplyNoticeState(report, config).features[0];
  const observed = { outcome: 'complete', attempts: 1, noticeFinal: true, source: 'custom', httpStatus: 200 };
  assert.equal(reading(observed).text, '重试 0 次');
  assert.equal(reading({ ...observed, retryRound: { attempt: 1 } }).text, '重试 1 次');
  assert.equal(reading({ ...observed, retryRound: { attempt: 1, maxAttempts: 3 } }).text, '网关重试 1/3');
  const continued = reading({ ...observed, attempts: 2, continuations: 1 });
  assert.equal(continued.text, '接续');
  assert.deepEqual(continued.measure, { value: 1, unit: '次' });
  for (const incomplete of [
    undefined, { ...observed, httpStatus: undefined }, { ...observed, attempts: 0 },
    { ...observed, noticeFinal: false }, { ...observed, outcome: 'unknown' },
    { ...observed, phase: 'applying' }, { ...observed, attempts: 3 },
    { ...observed, workflowStage: 'polisher', manualWorkflow: 'polish', polisherAttempts: 1 },
  ]) assert.equal(reading(incomplete).text, '仅启用');
});

test('an automatic polisher failure keeps a main-only zero while its own attempts take precedence when observed', () => {
  const config = { polisher: { enabled: true }, features: { autoRetry: {} } };
  const reading = (report) => projectReplyNoticeState(report, config).features[0].text;
  const report = { outcome: 'complete', attempts: 1, noticeFinal: true, source: 'custom', httpStatus: 200,
    mainElapsedMs: 4125, workflowStage: 'polisher', workflowResult: 'error', polisherAPI: { httpStatus: 401 } };
  assert.equal(reading(report), '主 API · 重试 0 次');
  assert.equal(reading({ ...report, polisherAttempts: 1 }), '主 API · 重试 0 次');
  assert.equal(reading({ ...report, polisherAttempts: 2 }), '重试 1 次');
  for (const unknown of [{ mainElapsedMs: undefined }, { attempts: 0 }, { noticeFinal: false }, { httpStatus: undefined },
    { retryRound: { attempt: 1 } }, { mainGatewayRetries: 1 }, { apologyRetries: 1 }, { manualWorkflow: 'polish' }])
    assert.equal(reading({ ...report, ...unknown }), '仅启用');
});

test('one turn can report a skipped director and a failed polisher without hiding either reason', () => {
  const {directorFallback, directorSkipNotice} = require('../.test-build/reply-notice-data.js');
  const {replyNoticeDependencies} = require('../.test-build/reply-notice-state.js');
  const reasons = directorFallback({httpStatus:401});
  const report = {noticeFinal:true, notificationId:14, outcome:'complete', attempts:1,
    workflowStage:'polisher', workflowResult:'error', workflowFailure:{httpStatus:503, beforeWrite:true},
    failure:'SECRET-PAYLOAD', settingIssues:[{setting:'故事导演',blocking:false,...reasons}]};
  const main = noticeEvent(report);
  assert.match(main.detail,/润色未完成.*HTTP 503.*原文未被覆盖/);
  const secondary=directorSkipNotice(report);
  assert.match(secondary.detail,/HTTP 401.*已跳过导演规划.*密钥/);
  assert.doesNotMatch(JSON.stringify([secondary,main]),/SECRET-PAYLOAD/);
  assert.deepEqual(replyNoticeDependencies(report,secondary.title),['director']);
  assert.deepEqual(replyNoticeDependencies(report,main.title),['polisher']);
  for (const patch of [{noticeFinal:false},{outcome:'canceled'},{workflowResult:'canceled'},{notificationId:undefined},
    {settingIssues:[{setting:'故事导演',blocking:true,problem:'private',solution:'private'}]}])
    assert.equal(directorSkipNotice({...report,...patch}),undefined);
  assert.equal(directorSkipNotice(visibleReplyReport(report,{polisher:{enabled:true}})),undefined);
  const successful={...report,workflowResult:'complete'};
  assert.deepEqual(noticeEvent(successful),directorSkipNotice(successful));
});
