// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createPresetTools } = require('../.test-build/preset-tools.js');
const { createWorkflowStore } = require('../.test-build/workflow-settings.js');
const { projectReplyNoticeState } = require('../.test-build/reply-notice-state.js');

const mainPath = '/api/backends/chat-completions/generate';
const directorUrl = 'https://director.example/v1';
const polisherUrl = 'https://polisher.example/v1';
const draft = '<story_scene>她把门推开。<sound>doorslam</sound></story_scene>\n<status>原状态</status>';
const polished = draft.replace('她把门推开。', '她推开了那扇沉重的门。');
const plain = content => Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
const tool = content => Response.json({ choices: [{ finish_reason: 'tool_calls', message: {
  tool_calls: [{ id: 'call-output', type: 'function', function: { name: 'MieMie_reply', arguments: JSON.stringify({ text: content }) } }],
} }] });
const storage = (entries = []) => {
  const values = new Map(entries);
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key) };
};
const delay = () => new Promise(resolve => setTimeout(resolve, 2));
async function until(predicate) {
  for (let i = 0; !predicate() && i < 100; i++) await delay();
  assert(predicate(), 'expected the workflow to settle');
}
function fixture(upstream, legacy = {}, initialStorage = []) {
  const eventSource = new EventEmitter();
  const eventTypes = Object.fromEntries(['GENERATION_STARTED', 'GENERATION_AFTER_COMMANDS', 'GENERATE_AFTER_DATA',
    'GENERATION_STOPPED', 'GENERATION_ENDED', 'CHAT_CHANGED', 'MESSAGE_RECEIVED',
    'CHAT_COMPLETION_PROMPT_READY', 'CHAT_COMPLETION_SETTINGS_READY'].map(key => [key, key]));
  const chat = [{ is_user: true, mes: '上一次的输入' }, { mes: '<story_scene>之前的回复。</story_scene>' }];
  const config = { preset_settings_openai: 'A', openai_max_tokens: 400 };
  const story = '<story_driver>规划变量值</story_driver>', format = '<format>这是固定格式</format>';
  const preset = { prompts: [
    { id: 'rules', name: '规划', enabled: true, content: '{{setvar::story_think_ini::规划变量值}}' },
    { id: '72ffe882-e589-4382-933e-fd6c30fc77ec', name: '格式', enabled: true, role: 'system', content: format },
    { id: '20f5f445-aba9-42aa-a1f4-927e28384f84', name: '故事模式', enabled: true, role: 'system',
      content: '<story_driver>{{getvar::story_think_ini}}</story_driver>' },
  ] };
  let savedFile = [];
  const commit = () => { savedFile = [{ chat_metadata: {} }, ...structuredClone(chat)]; };
  const ctx = { chat, chatId: 'test-chat', characterId: 0, characters: [{ avatar: 'card.png' }], mainApi: 'openai',
    chatMetadata: {}, chatCompletionSettings: config, eventSource, eventTypes,
    CONNECT_API_MAP: { custom: { selected:'openai', source:'custom' } },
    getRequestHeaders: () => ({'Content-Type':'application/json'}),
    extensionSettings: { connectionManager: { profiles: [
      {id:'d',name:'director',mode:'cc',api:'custom',model:'director','api-url':directorUrl,'secret-id':'key-d'},
      {id:'p',name:'polisher',mode:'cc',api:'custom',model:'editor','api-url':polisherUrl,'secret-id':'key-p'},
    ] } },
    substituteParams: text => text.replace(/\{\{getvar::([^}]+)\}\}/g, (_, name) => name === 'story_think_ini' ? '规划变量值' : '')
      .replace(/\{\{user\}\}/gi, '玩家').replace(/\{\{char\}\}/gi, '角色'),
    saveChat: commit };
  const requests = [], writes = [];
  const host = {
    location: { href: 'https://tavern.test/' }, setTimeout, clearTimeout, crypto: require('node:crypto').webcrypto,
    localStorage: storage(initialStorage), SillyTavern: { getContext: () => ctx },
    document: { getElementById: id => id === 'send_form' ? {} : null },
    Function: () => async url => url.endsWith('/secrets.js') ? { SECRET_KEYS:{CUSTOM:'custom'},
      secret_state:{custom:[{id:'key-d'},{id:'key-p'}]} } : {proxies:[]},
    fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(url, mainPath, 'Every workflow uses the native tavern backend');
      const request = { url, target: body.custom_url ?? url, body, signal: init.signal };
      requests.push(request);
      return upstream(request, requests);
    },
  };
  const bridge = { getPreset: () => preset, getVariables: scope => legacy[scope.extension_id],
    readChatFile: async () => savedFile,
    setChatMessages(values) {
      writes.push(...values);
      for (const row of values) chat[row.message_id].mes = row.message;
    },
  };
  const tools = createPresetTools(host, bridge);
  const reports = [];
  tools.onReplyChange(() => { const report = tools.lastReply(); if (report) reports.push(report); });
  const send = async (toolContinuation = false, editMessages, afterCommands, playerText = '现在推开门。') => {
    eventSource.emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false);
    afterCommands?.();
    if (!toolContinuation) chat.push({ is_user: true, mes: playerText });
    const messages = [{ role: 'system', content: story }, { role: 'system', content: format },
      { role: 'user', content: playerText }];
    if (toolContinuation) messages.push({ role: 'assistant', content: null, tool_calls: [
      { id: 'call-external', type: 'function', function: { name: 'lookup', arguments: '{}' } },
    ] }, { role: 'tool', tool_call_id: 'call-external', content: '大厅已开灯。' });
    editMessages?.(messages);
    const body = { type: 'normal', chat_completion_source: 'openai', model: 'writer', stream: false, messages };
    eventSource.emit('CHAT_COMPLETION_PROMPT_READY', { chat: messages, dryRun: false });
    eventSource.emit('GENERATE_AFTER_DATA', { prompt: messages }, false);
    for (const listener of eventSource.listeners('CHAT_COMPLETION_SETTINGS_READY')) await listener(body);
    return host.fetch(mainPath, { method: 'POST', body: JSON.stringify(body) });
  };
  const receive = content => {
    chat.push({ mes: content, swipe_id: 0 });
    eventSource.emit('MESSAGE_RECEIVED', chat.length - 1, 'normal');
    eventSource.emit('GENERATION_ENDED', chat.length);
  };
  return { ctx, chat, tools, host, requests, writes, reports, send, receive, commit, bridge };
}

function nativeHistory(host, messages, start, end, toolFloor) {
  const history = messages.slice(start, end).map((message, index) => ({
    ...message, identifier: message.role === 'tool' ? message.tool_call_id :
      message.tool_calls ? 'toolCall-chatHistory-' + toolFloor : 'chatHistory-' + (index + 1),
  }));
  host.TavernHelper = { builtin: { promptManager: { messages: { getCollection: () => [
    ...messages.slice(0, start), { identifier: 'chatHistory', getCollection: () => history }, ...messages.slice(end),
  ] } } } };
}
function configure(tools) {
  tools.workflows.selectProfile('director', 'd');
  tools.workflows.selectProfile('polisher', 'p');
  tools.workflows.setProtectedTags('sound');
}

test('first native send keeps auto polishing when CHAT_CHANGED arrives for its already loaded chat', async t => {
  const h = fixture(({ target }) => target === mainPath ? plain(draft) : plain(JSON.stringify({ translations: ['她推开了那扇沉重的门。<mm_protected_0/>'] })));
  t.after(() => h.tools.dispose());
  configure(h.tools);
  assert(h.tools.setSettings({ polisher: true }));
  h.ctx.chatId = 'new-chat';
  h.ctx.chatMetadata = { integrity: 'new-load' };
  h.chat.splice(0, h.chat.length);
  const reply = await h.send(false, undefined, () => h.ctx.eventSource.emit('CHAT_CHANGED', h.ctx.chatId));
  h.receive((await reply.json()).choices[0].message.content);
  await until(() => h.chat.at(-1).mes === polished);
  assert.deepEqual(h.requests.map(r => r.target), [mainPath, polisherUrl]);
  assert.equal(h.tools.workflowBackup()?.source, draft);
});

test('a late same-load event keeps existing native transport and leaves the active polish running', async t => {
  let finishPolish;
  const holdPolish = new Promise(resolve => { finishPolish = resolve; });
  const h = fixture(({ target }) => {
    if (target === directorUrl) return plain('<story_scene>先推开门。</story_scene>');
    if (target === mainPath) return plain(draft);
    return holdPolish;
  });
  t.after(() => h.tools.dispose());
  configure(h.tools);
  assert(h.tools.setSettings({ director: true, polisher: true }));
  const onChat = () => h.ctx.eventSource.emit('CHAT_CHANGED', h.ctx.chatId);
  const reply = await h.send(false, undefined, onChat);
  h.receive((await reply.json()).choices[0].message.content);
  await until(() => h.requests.some(r => r.target === polisherUrl));
  onChat();
  const auxiliary = h.requests.at(-1);
  assert.equal(auxiliary.signal.aborted, false);
  finishPolish(plain(JSON.stringify({ translations: ['她推开了那扇沉重的门。<mm_protected_0/>'] })));
  await until(() => h.chat.at(-1).mes === polished);
  assert.deepEqual(h.requests.map(r => r.target), [directorUrl, mainPath, polisherUrl]);
});

for (const [label, switchChat] of [
  ['different chat ID in the reused native chat array', ctx => { ctx.chatId = 'other-chat'; }],
  ['same chat ID on a different character', ctx => { ctx.characterId = 1; }],
  ['same chat ID on a group', ctx => { ctx.groupId = 'other-group'; }],
  ['reload of the same chat ID', ctx => { ctx.chatMetadata = { ...ctx.chatMetadata }; }],
  ['no confirmed current character', ctx => { ctx.characters.length = 0; }],
]) {
  test('chat change abandons old auto polishing for ' + label, async t => {
    const h = fixture(() => plain(draft));
    t.after(() => h.tools.dispose());
    configure(h.tools);
    assert(h.tools.setSettings({ polisher: true }));
    h.ctx.characters.push({ avatar: 'other-card.png' });
    const reply = await h.send(false, undefined, () => {
      switchChat(h.ctx);
      h.ctx.eventSource.emit('CHAT_CHANGED', h.ctx.chatId);
    });
    h.receive((await reply.json()).choices[0].message.content);
    await delay();
    assert.deepEqual(h.requests.map(r => r.target), [mainPath]);
    assert.equal(h.chat.at(-1).mes, draft);
    assert.equal(h.writes.length, 0);
  });
}

test('notification actions use the live polishing switch and last message scope', async () => {
  const h = fixture(() => plain(JSON.stringify({ translations: ['新正文<mm_protected_0/>'] })));
  try {
    configure(h.tools);
    h.chat.push({ mes: draft, swipe_id: 0 });
    assert.equal(h.tools.noticeActions().active, false);
    assert(h.tools.setSettings({ polisher: true }));
    const actions = h.tools.noticeActions();
    assert.equal(actions.active, true);
    assert.equal(typeof actions.redo, 'function');
    assert.equal(actions.canViewOriginal, false);
    assert.equal(actions.setSendOriginal(true), true);
    const persist = h.host.localStorage.setItem;
    h.host.localStorage.setItem = () => { throw Error('storage denied'); };
    assert.equal(h.tools.noticeActions().setSendOriginal(false), false);
    assert.equal(h.tools.noticeActions().sendOriginal, true);
    h.host.localStorage.setItem = persist;

    assert(h.tools.setSettings({ polisher: false }));
    assert.equal(actions.setSendOriginal(false), false);
    await actions.redo();
    assert.equal(h.requests.length, 0);
    assert(h.tools.setSettings({ polisher: true }));
    const fresh = h.tools.noticeActions();
    await fresh.redo();
    const view = h.tools.noticeActions();
    assert.equal(view.canViewOriginal, true);
    assert.equal(view.displayedOriginal, false);
    const result = h.chat.at(-1).mes;
    await view.swap();
    assert.equal(h.chat.at(-1).mes, draft);
    assert.equal(h.tools.noticeActions().displayedOriginal, true);
    await h.tools.noticeActions().swap();
    assert.equal(h.chat.at(-1).mes, result);
    h.chat.at(-1).swipe_id = 1;
    assert.equal(await view.swap(), '末条回复已变化，请重新核对。');
    await view.redo();
    assert.equal(h.requests.length, 1);
  } finally { h.tools.dispose(); }
});

test('The running redo button cancels the tracked auxiliary call instead of starting it twice', async () => {
  const h = fixture(({ signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once:true});
  }));
  try {
    configure(h.tools);
    h.chat.push({ mes: draft, swipe_id: 0 });
    assert(h.tools.setSettings({ polisher: true }));
    const job = h.tools.noticeActions().redo();
    await until(() => h.requests.length === 1);
    assert.equal(h.tools.noticeActions().running, true);
    await h.tools.noticeActions().redo();
    await job;
    assert.equal(h.requests.length, 1);
    assert.deepEqual(h.writes, []);
    assert.equal(h.chat.at(-1).mes, draft);
    assert.equal(Boolean(h.tools.noticeActions().running), false);
  } finally { h.tools.dispose(); }
});

test('director, writer and polisher run in order and only the failing auxiliary stage retries', async () => {
  const h = fixture(({ target }, calls) => {
    if (target === directorUrl) return tool('<story_scene>安排她进入房间。</story_scene>');
    if (target === mainPath) return tool(draft);
    assert.equal(target, polisherUrl);
    return calls.filter(call => call.target === polisherUrl).length === 1 ?
      Response.json({ error: { code: 429 } }, { status: 429, headers: { 'Retry-After-Ms': '1' } }) :
      tool(JSON.stringify({ translations: ['她推开了那扇沉重的门。<mm_protected_0/>'] }));
  });
  try {
    configure(h.tools);
    assert(h.tools.setSettings({ director: true, polisher: true, toolReply: true, autoRetry: true }));
    const result = await (await h.send()).json();
    const main = h.requests[1];
    assert.equal(result.choices[0].message.content, draft);
    assert.deepEqual(h.requests.map(call => call.target), [directorUrl, mainPath]);
    assert.equal(main.body.tools[0].function.name, 'MieMie_reply');
    const mainContext = JSON.parse(main.body.messages.at(-1).content).messages;
    assert.equal(mainContext.at(-1).content, '安排她进入房间。');
    h.receive(result.choices[0].message.content);
    await until(() => h.writes.length > 0 && !h.tools.lastReply()?.phase);
    assert.deepEqual(h.requests.map(call => call.target), [directorUrl, mainPath, polisherUrl, polisherUrl]);
    assert.equal(h.chat.at(-1).mes, polished);
    assert(h.reports.some(report => report.workflowStage === 'director'));
    assert(h.reports.some(report => report.workflowStage === 'polisher' && report.phase === 'retrying'));
    assert(h.reports.some(report => report.directorCompleted && report.phase === 'sending'));
    assert(h.reports.some(report => report.workflowStage === 'polisher' && report.phase === 'applying' && !report.cancelWait));
    assert(h.reports.some(report => report.workflowRetryReason === 'rate-limit'));
    assert.equal(h.tools.lastReply().workflowResult, 'complete');
    const directorTrace = h.tools.workflowDiagnostic('director', 'A'), polishTrace = h.tools.workflowDiagnostic('polisher', 'A');
    assert.equal(directorTrace.trace.request.model, 'director');
    assert.equal(directorTrace.trace.httpStatus, 200);
    assert.match(directorTrace.report, /安排她进入房间/);
    assert.equal(polishTrace.trace.attempt, 2);
    assert.equal(h.tools.workflowDiagnostic('polisher', 'B'), undefined);
    h.tools.clearWorkflowDiagnostic('director');
    assert.equal(h.tools.workflowDiagnostic('director', 'A'), undefined);
    await h.tools.restorePolisher(true);
    assert.equal(h.chat.at(-1).mes, draft);
    await h.tools.restorePolisher(true);
    assert.equal(h.chat.at(-1).mes, polished);
    await h.tools.restorePolisher();
    assert.equal(h.chat.at(-1).mes, draft);
    assert.equal(h.requests.length, 4);
  } finally { h.tools.dispose(); }
});

test('shared prompt edits and migrated data survive restart while presets retain separate switches and selections', () => {
  const oldDirector = { base: 'https://director.example/v1', model: 'legacy-director',
    plannings: [{ id: 'sample-plan', name: '我的规划', content: '旧规划文本', enabled: true }] };
  const oldPolisher = { config: { base: 'https://polisher.example/v1', model: 'legacy-editor', protectedTags: 'sound' },
    library: [{ id: 'my-edit', name: '旧润色提示词', mode: 'polish', data: { rules: '润色正文', target: '简体中文' } }],
    cards: { 'card.png': { selectedPromptId: 'my-edit', sendOriginal: true, terms: '铃 = bell' } },
    backups: [{ id: 1, swipe: 0, scope: '["card.png","test-chat",null]', source: draft, expected: polished }] };
  const legacy = { meeme_story_planner_v1: oldDirector, meeme_translation_v1: oldPolisher };
  const h = fixture(() => { throw Error('unexpected network'); }, legacy, [
    ['meeme_translation_key_v1', JSON.stringify({ base: 'https://polisher.example/v1', key: 'fixture-key' })],
  ]);
  try {
    const store = h.tools.workflows;
    assert.equal(store.selectedDirector(h.tools.settings())[0].id, 'sample-plan');
    assert.equal(store.selectedPolisher(h.tools.settings(), 'card.png').id, 'my-edit');
    assert.equal(store.backup('["card.png","test-chat",null]', 1, 0).source, draft);
    assert.deepEqual(store.connection('polisher'), {});
    assert(h.tools.setSettings({ director: true, polisherPrompt: 'my-edit', directorPrompts: ['sample-plan'] }));
    h.ctx.chatCompletionSettings.preset_settings_openai = 'B';
    assert.equal(h.tools.settings().director, undefined);
    assert(h.tools.setSettings({ polisher: true, polisherPrompt: 'my-edit' }));
    store.savePrompt({ id: 'my-edit', lane: 'polish', name: '新提示词名称', content: '共享修改' });
    store.selectProfile('polisher','p');
    const reopened = createWorkflowStore(h.host, { getVariables: scope => legacy[scope.extension_id] });
    assert.equal(reopened.selectedPolisher(h.tools.settings('A'), 'card.png').content, '共享修改');
    assert.equal(reopened.selectedPolisher(h.tools.settings('B'), 'card.png').content, '共享修改');
    assert.equal(h.tools.settings('A').polisher, undefined);
    assert.equal(h.tools.settings('B').polisher, true);
    assert.deepEqual(reopened.connection('polisher'), { profileId:'p' });
    assert.match(h.host.localStorage.getItem('meeme_translation_key_v1'), /fixture-key/);
  } finally { h.tools.dispose(); }
});

test('canceling the polisher preserves chat text and releases the current stage', async () => {
  const h = fixture(({ signal }) => new Promise((_resolve, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
  try {
    configure(h.tools);
    h.chat.push({ mes: draft });
    const pending = h.tools.processPolisher();
    await until(() => h.requests.length === 1);
    h.tools.lastReply().cancelWait();
    await pending;
    assert.equal(h.chat.at(-1).mes, draft);
    assert.deepEqual(h.writes, []);
    assert.match(h.tools.lastReply().cancellation, /润色或翻译请求已停止/);
    assert.equal(h.tools.lastReply().workflowResult, 'canceled');
  } finally { h.tools.dispose(); }
});

test('polishing stays in writeback when the native save resolves before the updated swipe is on disk', async () => {
  const h = fixture(() => plain(JSON.stringify({ translations: ['她推开了那扇沉重的门。<mm_protected_0/>'] })));
  try {
    configure(h.tools);
    h.chat.push({ mes: draft, swipe_id: 1 });
    h.commit();
    // saveChatConditional can return normally after waiting for another save.
    h.ctx.saveChat = () => {};
    const pending = h.tools.processPolisher();
    await until(() => h.chat.at(-1).mes === polished);
    await delay();
    assert.equal(h.tools.lastReply().phase, 'applying');
    assert.equal(h.tools.lastReply().noticeFinal, false);
    h.commit();
    await pending;
    assert.equal(h.tools.lastReply().workflowResult, 'complete');
    assert.equal(h.tools.lastReply().noticeFinal, true);
  } finally { h.tools.dispose(); }
});

test('canceling a director request ends that stage and avoids sending the main request', async () => {
  const h = fixture(({ signal }) => new Promise((_resolve, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
  try {
    configure(h.tools);
    assert(h.tools.setSettings({ director: true }));
    const pending = h.send();
    const rejected = assert.rejects(pending, { name: 'AbortError' });
    await until(() => h.requests.length === 1);
    h.tools.lastReply().cancelWait();
    await rejected;
    assert.deepEqual(h.requests.map(call => call.target), [directorUrl]);
    assert.equal(h.tools.lastReply().workflowResult, 'canceled');
    assert.equal(h.tools.lastReply().phase, undefined);
  } finally { h.tools.dispose(); }
});

test('director automatically retries genuine HTTP failures and only sends the main request after a valid outline', async () => {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const h = fixture(async ({ target }, calls) => {
    if (target === mainPath) return plain(draft);
    if (calls.length < 3) return Response.json({ error: { message: 'Private internal details' } }, {
      status: 500, headers: { 'Retry-After-Ms': '10' },
    });
    await wait;
    return plain('<story_scene>安排她进入房间。</story_scene>');
  });
  try {
    configure(h.tools);
    assert(h.tools.setSettings({ director: true, autoRetry: true }));
    const pending = h.send();
    await until(() => h.requests.length === 3);
    assert.deepEqual(h.requests.map(call => call.target), [directorUrl, directorUrl, directorUrl]);
    const waiting = h.reports.filter(report => report.phase === 'retrying');
    assert.deepEqual(waiting.map(report => report.directorAttempts), [1, 2]);
    const notice = projectReplyNoticeState(waiting.at(-1), { director: { enabled: true }, features: { autoRetry: {} } });
    assert.match(notice.channels.find(channel => channel.id === 'director').problem.detail, /HTTP 500.*自动重试/);
    assert.equal(notice.progress.retry, '重试 2 次');
    release();
    assert.equal((await (await pending).json()).choices[0].message.content, draft);
    assert.deepEqual(h.requests.map(call => call.target), [directorUrl, directorUrl, directorUrl, mainPath]);
  } finally { release(); h.tools.dispose(); }
});

test('director times out and waits for recovery, then honors Stop without ever sending main', async () => {
  const h = fixture(() => { throw new DOMException('upstream timeout', 'TimeoutError'); });
  try {
    configure(h.tools);
    assert(h.tools.setSettings({ director: true, autoRetry: true }));
    const rejected = assert.rejects(h.send(), { name: 'AbortError' });
    await until(() => h.tools.lastReply()?.phase === 'retrying');
    const status = h.tools.lastReply();
    assert.equal(status.workflowFailure.fact, 'timeout');
    assert.equal(status.directorAttempts, 1);
    assert.equal(h.requests[0].signal.aborted, false, 'no client-side deadline');
    status.cancelWait();
    await rejected;
    assert.deepEqual(h.requests.map(call => call.target), [directorUrl]);
    assert.equal(h.tools.lastReply().workflowResult, 'canceled');
  } finally { h.tools.dispose(); }
});

test('director keeps long Retry-After and a cancelable backoff, without repeated sending', async () => {
  const retrySeconds = 2147484;
  const h = fixture(() => Response.json({ error: { message: 'Limit', code: 429 } }, {
    status: 429, headers: { 'Retry-After': String(retrySeconds) },
  }));
  try {
    configure(h.tools);
    assert(h.tools.setSettings({ director: true, autoRetry: true }));
    const rejected = assert.rejects(h.send(), { name: 'AbortError' });
    await until(() => h.tools.lastReply()?.phase === 'retrying');
    assert.equal(h.tools.lastReply().waitingSeconds, retrySeconds);
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.deepEqual(h.requests.map(call => call.target), [directorUrl]);
    h.tools.lastReply().cancelWait();
    await rejected;
  } finally { h.tools.dispose(); }
});

test('polisher honors a Retry-After longer than a browser timer and stop keeps the native reply', async t => {
  const seconds = 2_147_484;
  const h = fixture(({ target }) => target === mainPath ? plain(draft) : Response.json({ error: { code: 429 } }, {
    status: 429, headers: { 'Retry-After': String(seconds) },
  }));
  t.after(() => h.tools.dispose());
  configure(h.tools);
  assert(h.tools.setSettings({ polisher: true, autoRetry: true }));
  const result = await (await h.send()).json();
  h.receive(result.choices[0].message.content);
  await until(() => h.tools.lastReply()?.phase === 'retrying');
  assert.equal(h.tools.lastReply().waitingSeconds, seconds);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.deepEqual(h.requests.map(call => call.target), [mainPath, polisherUrl]);
  h.tools.lastReply().cancelWait();
  await until(() => h.tools.lastReply()?.workflowResult === 'canceled');
  assert.equal(h.chat.at(-1).mes, draft);
  assert.deepEqual(h.writes, []);
});

test('polisher honors the final gateway 429 and can cancel its next round without replaying main', async t => {
  const h = fixture(({ target }) => target === mainPath ? plain(draft) : Response.json({
    error: { code: 429, type: 'rate_limit_error', retry_owner: 'gateway', retry_after: '60' },
  }, { status: 429 }));
  t.after(() => h.tools.dispose());
  configure(h.tools);
  assert(h.tools.setSettings({ polisher: true, autoRetry: true }));
  h.receive((await (await h.send()).json()).choices[0].message.content);
  await until(() => h.tools.lastReply()?.phase === 'retrying');
  assert.equal(h.tools.lastReply().workflowFailure.outcome, 'rate-limit');
  assert.equal(h.tools.lastReply().waitingSeconds, 60);
  h.tools.lastReply().cancelWait();
  await until(() => h.tools.lastReply()?.workflowResult === 'canceled');
  assert.deepEqual(h.requests.map(call => call.target), [mainPath, polisherUrl]);
  assert.equal(h.chat.at(-1).mes, draft);
  assert.deepEqual(h.writes, []);
});

test('director honors an explicit no-retry instruction from its only route', async t => {
  const h = fixture(({target}) => target === mainPath ? plain(draft) : Response.json({error: {message: 'temporary'}}, {
    status: 500, headers: {'X-Should-Retry': 'false'},
  }));
  t.after(() => h.tools.dispose());
  configure(h.tools);
  assert(h.tools.setSettings({director: true, autoRetry: true}));
  let original;
  assert.equal((await (await h.send(false, messages => { original = structuredClone(messages); })).json()).choices[0].message.content, draft);
  assert.deepEqual(h.requests.map(call => call.target), [directorUrl, mainPath]);
  assert.deepEqual(h.requests[1].body.messages, original);
  assert.equal(h.tools.lastReply().directorCompleted, false);
  assert.match(h.tools.lastReply().settingIssues.find(item => item.setting === '故事导演').problem, /HTTP 500/);
});

test('malformed director output cannot inject its partial plan, duplicate a turn, or expose upstream details', async t => {
  const h = fixture(({target}) => target === mainPath ? plain(draft) : plain('SECRET-PLAN <story_scene>broken'));
  t.after(() => h.tools.dispose());
  configure(h.tools);
  assert(h.tools.setSettings({director:true, autoRetry:false}));
  let original;
  const response = await h.send(false, messages => { original = structuredClone(messages); });
  assert.equal((await response.json()).choices[0].message.content, draft);
  assert.deepEqual(h.requests.map(call => call.target), [directorUrl,mainPath]);
  assert.deepEqual(h.requests[1].body.messages, original);
  const report = h.tools.lastReply();
  assert.equal(report.directorCompleted, false);
  const notice = require('../.test-build/reply-notice-data.js').noticeEvent({...report,noticeFinal:true,notificationId:5});
  assert.equal(notice.tone,'warning');
  assert.match(notice.detail,/跳过导演规划/);
  assert.doesNotMatch(notice.detail,/SECRET-PLAN|主请求尚未发出/);
});

test('a failed director never replays a stale turn after the player input changed', async t => {
  let finish;
  const h = fixture(() => new Promise(resolve => { finish=resolve; }));
  t.after(() => h.tools.dispose());
  configure(h.tools);
  assert(h.tools.setSettings({director:true, autoRetry:false}));
  const pending = assert.rejects(h.send(), {name:'AbortError'});
  await until(() => Boolean(finish));
  h.chat.at(-1).mes = '已改写';
  finish(Response.json({error:{message:'private-detail'}},{status:401}));
  await pending;
  assert.deepEqual(h.requests.map(call => call.target),[directorUrl]);
  assert.equal(h.chat.at(-1).mes,'已改写');
});

test('repeated director limits remain cancelable on chat switch without sending main or modifying either chat', async t => {
  const h = fixture(() => Response.json({ error: { code: 429 } }, {
    status: 429, headers: { 'Retry-After-Ms': String(h.requests.length < 12 ? 1 : 10_000) },
  }));
  t.after(() => h.tools.dispose());
  configure(h.tools);
  assert(h.tools.setSettings({ director: true, autoRetry: true }));
  const rejected = assert.rejects(h.send(), { name: 'AbortError' });
  await until(() => h.tools.lastReply()?.phase === 'retrying' && h.tools.lastReply()?.directorAttempts === 12);
  const previous = structuredClone(h.chat);
  const next = [{ mes: '另一聊天的原文' }];
  h.ctx.chatId = 'other-chat';
  h.ctx.chat = next;
  h.ctx.eventSource.emit('CHAT_CHANGED', h.ctx.chatId);
  await rejected;
  assert.equal(h.requests.length, 12);
  assert(h.requests.every(({ target }) => target === directorUrl));
  assert.deepEqual(h.chat, previous);
  assert.deepEqual(h.ctx.chat, [{ mes: '另一聊天的原文' }]);
  assert.deepEqual(h.writes, []);
});

test('director with auto retry off retains the cause and the ordinary player retry path', async () => {
  const h = fixture(({ target }, calls) => target === mainPath ? plain(draft) : calls.length === 1 ?
    Response.json({ error: { message: 'Unauthorized' } }, { status: 401 }) : plain('<story_scene>可用大纲</story_scene>'));
  try {
    configure(h.tools);
    assert(h.tools.setSettings({ director: true, autoRetry: false }));
    const previous = h.chat[1].mes;
    let original;
    assert.equal((await (await h.send(false, messages => { original = structuredClone(messages); })).json()).choices[0].message.content, draft);
    const issue = h.tools.lastReply().settingIssues.find(item => item.setting === '故事导演');
    assert.match(issue.problem, /HTTP 401/);
    assert.match(issue.solution, /跳过导演规划.*密钥/);
    assert.deepEqual(h.requests[1].body.messages, original);
    assert.equal(h.chat[1].mes, previous);
    assert.equal(h.chat.at(-1).mes, '现在推开门。');
    assert.deepEqual(h.requests.map(call => call.target), [directorUrl, mainPath]);
    assert.equal((await (await h.send()).json()).choices[0].message.content, draft);
    assert.deepEqual(h.requests.map(call => call.target), [directorUrl, mainPath, directorUrl, mainPath]);
    assert.match(JSON.stringify(h.requests[3].body.messages), /可用大纲/);
  } finally { h.tools.dispose(); }
});

test('director preserves native group chats, images and split user content', async () => {
  const cases = [
    { groupId: 'single-bot-group' },
    { content: [{ type: 'text', text: '现在推开门。' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] },
    { content: [{ type: 'text', text: '现在' }, { type: 'text', text: '推开门。' }] },
  ];
  for (const config of cases) {
    const h = fixture(({ target }) => {
      assert.equal(target, mainPath);
      return plain(draft);
    });
    try {
      configure(h.tools);
      if (config.groupId) h.ctx.groupId = config.groupId;
      assert(h.tools.setSettings({ director: true, autoRetry: true }));
      const response = await h.send(false, messages => { if (config.content) messages.at(-1).content = config.content; });
      assert.deepEqual(h.requests[0].body.messages.at(-1).content, config.content ?? '现在推开门。');
      assert.equal((await response.json()).choices[0].message.content, draft);
      assert.deepEqual(h.requests.map(call => call.target), [mainPath]);
    } finally { h.tools.dispose(); }
  }
});

test('director replaces the current native 继续 floor with the outline and leaves identical history and preset messages in place', async t => {
  const outline = '本轮大纲。';
  const h = fixture(({ target }) => target === directorUrl ? plain('<story_scene>' + outline + '</story_scene>') : plain(draft));
  t.after(() => h.tools.dispose());
  configure(h.tools);
  assert(h.tools.setSettings({ director: true, autoRetry: false }));
  h.chat[0].mes = '继续';
  const previous = structuredClone(h.chat);
  const response = await h.send(false, messages => {
    messages.splice(2, 0, { role: 'user', content: '继续' }, { role: 'assistant', content: previous[1].mes });
    messages.push({ role: 'user', content: '继续' });
    nativeHistory(h.host, messages, 2, 5);
  }, undefined, '继续');
  assert.equal((await response.json()).choices[0].message.content, draft);
  assert.deepEqual(h.requests.map(call => call.target), [directorUrl, mainPath]);
  assert.deepEqual(h.requests[1].body.messages.slice(2), [
    { role: 'user', content: '继续' }, { role: 'assistant', content: previous[1].mes },
    { role: 'user', content: outline }, { role: 'user', content: '继续' },
  ]);
  assert.deepEqual(h.chat, [...previous, { is_user: true, mes: '继续' }]);
  assert.deepEqual(h.writes, []);
});

test('an indistinguishable user-role depth prompt does not lend its position to the director', async t => {
  const h = fixture(({target}) => { assert.equal(target, mainPath); return plain(draft); });
  t.after(() => h.tools.dispose());
  configure(h.tools);
  assert(h.tools.setSettings({ director: true }));
  h.chat[0].mes = '继续';
  const previous = structuredClone(h.chat);
  let original;
  await h.send(false, messages => {
    messages.splice(2, 0, { role: 'user', content: '继续' }, { role: 'assistant', content: previous[1].mes },
      { role: 'user', content: '继续' });
    nativeHistory(h.host, messages, 2, 6);
    original = structuredClone(messages);
  }, undefined, '继续');
  assert.equal(h.tools.lastReply().settingIssues.find(item => item.setting === '故事导演').noticeFact, 'director-context');
  assert.deepEqual(h.requests.map(call => call.target), [mainPath]);
  assert.deepEqual(h.requests[0].body.messages, original);
  assert.deepEqual(h.chat, [...previous, { is_user: true, mes: '继续' }]);
});

test('a native tool follow-up after repeating 继续 reuses its outline without changing older user messages or tool results', async t => {
  const outline = '本轮继续前先查看大厅。';
  const h = fixture(({ target }) => target === directorUrl ? plain('<story_scene>' + outline + '</story_scene>') : plain(draft));
  t.after(() => h.tools.dispose());
  configure(h.tools);
  assert(h.tools.setSettings({ director: true }));
  h.chat[0].mes = '继续';
  const history = (messages, toolFloor) => {
    messages.splice(2, 0, { role: 'user', content: '继续' }, { role: 'assistant', content: h.chat[1].mes });
    nativeHistory(h.host, messages, 2, messages.length, toolFloor);
  };
  await (await h.send(false, messages => history(messages), undefined, '继续')).json();
  h.chat.push({ is_system: true, mes: '', extra: { tool_invocations: [{ id: 'call-external', name: 'lookup', result: '大厅已开灯。' }] } });
  await (await h.send(true, messages => history(messages, 4), undefined, '继续')).json();
  assert.deepEqual(h.requests.map(call => call.target), [directorUrl, mainPath, mainPath]);
  const followUp = h.requests[2].body.messages;
  assert.equal(followUp[2].content, '继续');
  assert.equal(followUp[4].content, outline);
  assert.deepEqual(followUp.slice(5), [
    { role: 'assistant', content: null, tool_calls: [
      { id: 'call-external', type: 'function', function: { name: 'lookup', arguments: '{}' } },
    ] },
    { role: 'tool', tool_call_id: 'call-external', content: '大厅已开灯。' },
  ]);
});

test('scoped original retention keeps all candidates on two real floors and other chats untouched', async () => {
  const h = fixture(() => plain(JSON.stringify({ translations: ['新正文<mm_protected_0/>'] })));
  const scope = '["card.png","test-chat",null]', other = '["card.png","other-chat",null]';
  try {
    configure(h.tools);
    assert(h.tools.setSettings({ polisher: true }));
    for (let id = 0; id < 13; id++) h.tools.workflows.rememberBackup({ scope: other, id, swipe: 0, source: draft, expected: polished });
    const add = stamp => {
      const message = { mes: draft, swipe_id: 0, send_date: stamp };
      h.chat.push(message);
      return message;
    };
    add('old');
    await h.tools.noticeActions().redo();
    const older = h.chat.length - 1;
    const previous = add('previous-0');
    const prior = h.chat.length - 1;
    await h.tools.noticeActions().redo();
    const previousEdited = previous.mes;
    previous.swipes = [previousEdited, draft];
    previous.swipe_info = [{ send_date: 'previous-0' }, { send_date: 'previous-1' }];
    previous.swipe_id = 1;
    previous.mes = draft;
    await h.tools.noticeActions().redo();
    previous.swipes[1] = previous.mes;
    assert.equal(h.tools.workflows.backup(scope, older, 0).source, draft);
    add('current');
    const current = h.chat.length - 1;
    await h.tools.noticeActions().redo();
    assert.equal(h.tools.workflows.backup(scope, older, 0), undefined);
    assert.deepEqual(h.tools.workflows.backupsFor(scope).map(entry => [entry.id, entry.swipe]), [[prior, 0], [prior, 1], [current, 0]]);
    assert.equal(h.tools.workflows.backupsFor(other).length, 13);
    h.chat.splice(older, 1);
    const view = h.tools.noticeActions();
    assert.equal(view.canViewOriginal, true);
    await view.swap();
    assert.equal(h.chat.at(-1).mes, draft);
    h.chat.at(-1).swipes = [draft];
    h.chat.at(-1).swipe_id = 1;
    assert.equal(h.tools.noticeActions().canViewOriginal, false);
    const reopened = createWorkflowStore(h.host, {});
    assert.equal(reopened.backupsFor(other).length, 13);
  } finally { h.tools.dispose(); }
});

test('the integrated prompt library accepts valid data above the former item and text cutoffs', () => {
  const store = createWorkflowStore({ crypto: require('node:crypto').webcrypto, localStorage: storage() }, {});
  const content = '长'.repeat(200001), name = '标题'.repeat(101);
  const entries = Array.from({ length: 201 }, (_, index) => ({ name: index === 0 ? name : `条目 ${index}`,
    lane: 'requirement', content: index === 0 ? content : '普通内容' }));
  assert.equal(store.importPrompts({ format: 'miemie-workflow-prompts', version: 1, entries }, 'director'), 201);
  assert.equal(store.library().find(entry => entry.name === name).content, content);
});

test('a failed polisher keeps the completed main reply and reports its own failure', async () => {
  const h = fixture(({ target }) => target === mainPath ? plain(draft) :
    Response.json({ error: { message: 'Unauthorized' } }, { status: 401 }));
  try {
    configure(h.tools);
    assert(h.tools.setSettings({ polisher: true, autoRetry: true }));
    const result = await (await h.send()).json();
    h.receive(result.choices[0].message.content);
    await until(() => h.tools.lastReply()?.workflowResult === 'error');
    const report = h.tools.lastReply();
    assert.equal(report.outcome, 'complete');
    assert.equal(report.httpStatus, 200);
    assert.equal(report.attempts, 1);
    assert.equal(report.workflowStage, 'polisher');
    assert.equal(report.workflowResult, 'error');
    assert.equal(report.noticeFinal, true);
    assert.match(report.settingIssues[0].problem, /认证失败.*本轮原文未被覆盖/);
    assert.deepEqual(h.requests.map(call => call.target), [mainPath, polisherUrl]);
    const dashboard = projectReplyNoticeState(report, h.tools.noticeConfiguration());
    assert.deepEqual(dashboard.channels.map(channel => [channel.id, channel.state]), [['main', 'complete'], ['polisher', 'error']]);
    assert.equal(dashboard.features.find(feature => feature.id === 'autoRetry').text, '主 API · 重试 0 次');
    assert.equal(h.chat.at(-1).mes, draft);
    assert.deepEqual(h.writes, []);
  } finally { h.tools.dispose(); }
});

test('SillyTavern tool follow-ups retain the outline and external tool result without asking the director again', async () => {
  const h = fixture(({ target }) => target === directorUrl ? plain('<story_scene>等待查看大厅，再进入房间。</story_scene>') : plain(draft));
  try {
    configure(h.tools);
    assert(h.tools.setSettings({ director: true }));
    await (await h.send()).json();
    await (await h.send(true)).json();
    assert.deepEqual(h.requests.map(call => call.target), [directorUrl, mainPath, mainPath]);
    assert.deepEqual(h.requests[2].body.messages.slice(2), [
      { role: 'user', content: '等待查看大厅，再进入房间。' },
      { role: 'assistant', content: null, tool_calls: [
        { id: 'call-external', type: 'function', function: { name: 'lookup', arguments: '{}' } },
      ] },
      { role: 'tool', tool_call_id: 'call-external', content: '大厅已开灯。' },
    ]);
  } finally { h.tools.dispose(); }
});

test('automatic polishing leaves a main reply with a length finish intact', async () => {
  const h = fixture(() => Response.json({ choices: [{ finish_reason: 'length', message: { content: draft } }] }));
  try {
    configure(h.tools);
    assert(h.tools.setSettings({ polisher: true }));
    const result = await (await h.send()).json();
    h.receive(result.choices[0].message.content);
    await delay();
    assert.deepEqual(h.requests.map(call => call.target), [mainPath]);
    assert.equal(h.chat.at(-1).mes, draft);
  } finally { h.tools.dispose(); }
});

test('an auxiliary API tool or thinking rejection falls back within the current stage', async () => {
  const h = fixture((_request, calls) => calls.length === 1 ?
    Response.json({ error: { message: 'This model does not support tool calling.' } }, { status: 400 }) :
    calls.length === 2 ? Response.json({ error: { message: 'Unknown parameter reasoning_effort.' } }, { status: 400 }) :
      plain(JSON.stringify({ translations: ['她推开了那扇沉重的门。<mm_protected_0/>'] })));
  try {
    configure(h.tools);
    h.ctx.extensionSettings.connectionManager.profiles[1].model = 'gemini-2.5-flash';
    h.chat.push({ mes: draft });
    assert(h.tools.setSettings({ toolReply: true, lowThinking: true }));
    await h.tools.processPolisher();
    assert.deepEqual(h.requests.map(call => call.target), [polisherUrl, polisherUrl, polisherUrl]);
    assert(h.requests[0].body.tools?.length);
    assert.equal(h.requests[1].body.tools, undefined);
    assert.equal(h.requests[1].body.reasoning_effort, 'none');
    assert.equal(h.requests[2].body.reasoning_effort, undefined);
    assert.equal(h.chat.at(-1).mes, polished);
    assert.deepEqual(h.tools.lastReply().settingIssues.map(issue => issue.setting), ['工具调用回复', '低思考模式']);
  } finally { h.tools.dispose(); }
});

test('long auxiliary API thinking diagnostics can recover the same stage', async () => {
  const h = fixture((_request, calls) => calls.length === 1 ?
    Response.json({ error: { message: 'This model does not support tool calling.' } }, { status: 400 }) :
    calls.length === 2 ? Response.json({ error: { message: '附加诊断。'.repeat(1000) + ' Unknown parameter reasoning_effort.' } }, { status: 400 }) :
      plain(JSON.stringify({ translations: ['她推开了那扇沉重的门。<mm_protected_0/>'] })));
  try {
    configure(h.tools);
    h.ctx.extensionSettings.connectionManager.profiles[1].model = 'gemini-2.5-flash';
    h.chat.push({ mes: draft });
    assert(h.tools.setSettings({ toolReply: true, lowThinking: true }));
    await h.tools.processPolisher();
    assert.deepEqual(h.requests.map(call => call.target), [polisherUrl, polisherUrl, polisherUrl]);
    assert(h.requests[0].body.tools?.length);
    assert.equal(h.requests[1].body.tools, undefined);
    assert.equal(h.requests[1].body.reasoning_effort, 'none');
    assert.equal(h.requests[2].body.reasoning_effort, undefined);
    assert.equal(h.chat.at(-1).mes, polished);
    assert.deepEqual(h.tools.lastReply().settingIssues.map(issue => issue.setting), ['工具调用回复', '低思考模式']);
  } finally { h.tools.dispose(); }
});

test('polishing waits for one slow native save and keeps the complete confirmed result', async t => {
  const h = fixture(() => plain(JSON.stringify({ translations: ['她推开了那扇沉重的门。<mm_protected_0/>'] })));
  try {
    configure(h.tools); h.chat.push({ mes: draft, swipe_id: 1 }); h.commit();
    let saving, release;
    const entered = new Promise(resolve => { saving = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    h.ctx.saveChat = async () => { saving(); await gate; h.commit(); };
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const pending = h.tools.processPolisher(); void pending.catch(() => {});
    await entered;
    t.mock.timers.tick(35000); await new Promise(resolve => setImmediate(resolve));
    release(); await pending;
    assert.equal(h.tools.lastReply().workflowResult, 'complete');
    assert.equal(h.chat.at(-1).mes, polished);
  } finally { h.tools.dispose(); }
});

test('rendering a single polished swipe does not arm a second helper save or fetch the chat after a matching receipt', async t => {
  const h = fixture(() => plain(JSON.stringify({ translations: ['她推开了那扇沉重的门。<mm_protected_0/>'] })));
  t.after(() => h.tools.dispose());
  configure(h.tools);
  const extra = { annotation: 'untouched' };
  const row = { mes: draft, swipe_id: 1, swipes: ['保留的候选',draft], extra };
  h.chat.push(row);
  h.commit();
  let sends=0, reads=0, draws=0;
  h.bridge.refreshOneMessage = id => {
    draws++;
    assert.equal(id, 2);
    assert.equal(h.chat[id], row);
    assert.equal(row.mes, polished);
    assert.deepEqual(row.swipes, ['保留的候选',polished]);
  };
  h.bridge.saveReply = async (message, save, signal) => {
    assert.equal(message, row); assert(!signal.aborted);
    await save(); return true;
  };
  h.ctx.saveChat = async () => { sends++; h.commit(); };
  const read=h.bridge.readChatFile;
  h.bridge.readChatFile=signal=>{reads++;return read(signal);};
  await h.tools.processPolisher();
  assert.equal(h.tools.lastReply().workflowResult, 'complete');
  assert.deepEqual({draws,sends,reads,debounced:h.writes.length},{draws:1,sends:1,reads:0,debounced:0});
  assert.equal(row.extra,extra);
  assert.equal((await read()).at(-1).swipes[1],polished);
});

test('a failed redraw before submission restores the original swipe without touching an adjacent message', async t => {
  const h = fixture(() => plain(JSON.stringify({ translations: ['她推开了那扇沉重的门。<mm_protected_0/>'] })));
  t.after(() => h.tools.dispose());
  configure(h.tools);
  const row = { mes:draft, swipe_id:0, swipes:[draft,'另一候选'] };
  h.chat.push(row); h.commit();
  let saves=0;
  h.ctx.saveChat = async () => { saves++;h.commit(); };
  h.bridge.refreshOneMessage=()=>{throw Error('redraw failed');};
  await h.tools.processPolisher().catch(()=>{});
  assert.equal(row.mes,draft);
  assert.deepEqual(row.swipes,[draft,'另一候选']);
  assert.equal(saves,0);
  assert.equal(h.writes.length,0);
});

test('a host refusing the polished save is distinct from a model error and retains the backup',async t=>{
  const {createNativeReplySaves}=require('../.test-build/native-chat-binding-receipt.js');
  const {noticeEvent}=require('../.test-build/reply-notice-data.js');
  const writes=createNativeReplySaves();
  const native={kind:'single',characterName:'Example',filename:'test-chat',avatar:'card.png',key:'single'};
  const h=fixture(()=>plain(JSON.stringify({translations:['她推开了那扇沉重的门。<mm_protected_0/>']})));
  t.after(()=>h.tools.dispose());
  configure(h.tools);
  const row={mes:draft, swipe_id:0,swipes:[draft,'另一个候选']};
  h.chat.push(row);h.commit();
  let sends=0;
  h.bridge.refreshOneMessage=()=>{};
  h.bridge.saveReply=(m,send,signal)=>writes.save(native,m,send,signal);
  h.ctx.saveChat=async()=>{
    sends++;
    const body=JSON.stringify({ch_name:'Example',file_name:'test-chat',chat:[{},...h.chat],avatar_url:'card.png',force:false});
    writes.sent({method:'POST',body},Promise.resolve(new Response('PRIVATE-DATA',{status:403})));
  };
  await h.tools.processPolisher().catch(()=>{});
  const report=h.tools.lastReply(),event=noticeEvent({...report,noticeFinal:true,notificationId:17});
  assert.equal(sends,1);
  assert.equal(report.workflowFailure.fact,'write-unconfirmed');
  assert.equal(report.workflowFailure.httpStatus,403);
  assert.match(event.detail,/酒馆.*HTTP 403.*权限/);
  assert.doesNotMatch(event.detail,/PRIVATE-DATA|接口认证|密钥|重新生成/);
  assert.equal(h.chat.at(-1).mes,polished);
  assert.equal((await h.bridge.readChatFile()).at(-1).mes,draft);
  assert.equal(h.chat.at(-1).swipes[1],'另一个候选');
});

test('a failed redraw leaves a reply with no saved swipe slots exactly as it was',async t=>{
  const h=fixture(()=>plain(JSON.stringify({translations:['她推开了那扇沉重的门。<mm_protected_0/>']})));
  t.after(()=>h.tools.dispose()); configure(h.tools);
  const row={mes:draft,swipes:[]},before=structuredClone(row);
  h.chat.push(row);h.commit();
  h.bridge.refreshOneMessage=()=>{throw Error('renderer unavailable');};
  await h.tools.processPolisher().catch(()=>{});
  assert.deepEqual(row,before);
  assert.equal(h.writes.length,0);
});

for (const autoRetry of [false, true]) test('profile director, writer and profile polisher stay separate, auto retry ' + autoRetry, async t => {
  const h = fixture(({ body }) => {
    if (body.model === 'scene') return plain('<story_scene>先推开门。</story_scene>');
    if (body.model === 'writer') return plain(draft);
    if (body.model === 'polish') return plain(JSON.stringify({ translations:['她推开了那扇沉重的门。<mm_protected_0/>'] }));
    throw Error('unexpected endpoint');
  });
  t.after(() => h.tools.dispose());
  const profiles = ['scene','writer','polish'].map(id => ({ id, name:'QA ' + id, mode:'cc', api:'custom',
    model:id, 'api-url':'https://' + id + '.example/v1', 'secret-id':'ref-' + id, 'prompt-post-processing':'merge' }));
  const secrets = { SECRET_KEYS:{ CUSTOM:'custom' }, secret_state:{ custom:profiles.map(p => ({
    id:p['secret-id'],active:p.id==='writer',label:p.name,
  })) }};
  Object.assign(h.ctx, { CONNECT_API_MAP:{ custom:{selected:'openai', source:'custom'} },
    getRequestHeaders:() => ({'Content-Type':'application/json'}),
    extensionSettings:{connectionManager:{profiles,selectedProfile:'writer'}} });
  h.host.Function = () => async url => url.endsWith('/secrets.js') ? secrets : { proxies:[] };
  const before = JSON.stringify([h.ctx.extensionSettings, h.ctx.chatCompletionSettings, secrets]);
  const store = h.tools.workflows;
  store.setProtectedTags('sound');
  store.selectProfile('director','scene');
  store.selectProfile('polisher','polish');
  store.secret = () => { throw Error('Managed profiles must never read a manual key'); };
  assert(h.tools.setSettings({ director:true, polisher:true, autoRetry }));
  const reply = await h.send();
  h.receive((await reply.json()).choices[0].message.content);
  await until(() => h.chat.at(-1).mes === polished);
  assert.deepEqual(h.requests.map(({url,body})=>[url,body.model,body.custom_url,body.secret_id]),[
    [mainPath,'scene',profiles[0]['api-url'],'ref-scene'],[mainPath,'writer',undefined,undefined],
    [mainPath,'polish',profiles[2]['api-url'],'ref-polish'],
  ]);
  assert.equal(h.requests[0].body.custom_prompt_post_processing,'merge');
  assert.equal(h.requests[2].body.custom_prompt_post_processing,'merge');
  assert.equal(JSON.stringify([h.ctx.extensionSettings, h.ctx.chatCompletionSettings, secrets]),before);
  assert.equal(h.tools.workflowBackup().source,draft);
  for (const kind of ['director','polisher']) {
    const diagnostic = h.tools.workflowDiagnostic(kind,'A');
    assert.equal(diagnostic.trace.request.model,kind==='director'?'scene':'polish');
    assert.doesNotMatch(JSON.stringify(diagnostic),/ref-(scene|polish)|secret_id|proxy_password|custom_include_headers/);
  }
});

test('only profile IDs are persisted, stale manual credentials stay unread, failed profile changes roll back', () => {
  const key = 'miemie_preset_manager_workflows_v1';
  const old = {base:'https://manual.example/v1',model:'manual',maxTokens:777,timeout:300,timeoutExplicit:true};
  const host = {localStorage: storage([[key, JSON.stringify({connections:{director:old,polisher:{...old,profileId:'p'}}})]])};
  const read = host.localStorage.getItem, touched=[];
  host.localStorage.getItem = name => { touched.push(name); return read(name); };
  const store = createWorkflowStore(host,{});
  assert.deepEqual(store.connection('director'), {});
  assert.deepEqual(store.connection('polisher'), {profileId:'p'});
  store.selectProfile('director','d');
  const reloaded = createWorkflowStore(host,{});
  assert.deepEqual(reloaded.connection('director'), {profileId:'d'});
  assert.deepEqual(reloaded.connection('polisher'), {profileId:'p'});
  assert.deepEqual(JSON.parse(read(key)).connections,{director:{profileId:'d'},polisher:{profileId:'p'}});
  assert.ok(touched.every(name=>!name.includes('_key_')));
  assert.doesNotMatch(host.localStorage.getItem('miemie_preset_manager_workflows_v1'),/manual-only/);
  host.localStorage.setItem = () => { throw Error('storage unavailable'); };
  assert.throws(()=>reloaded.selectProfile('polisher','other'),/保存/);
  assert.equal(reloaded.connection('polisher').profileId,'p');
});

test('obsolete manual credentials and limits never reroute an unconfigured tool or prevent a normal reply', async t => {
  const old = {base:directorUrl,model:'former',maxTokens:70,timeout:1,timeoutExplicit:true};
  const h = fixture(() => plain(draft),{},[
    ['miemie_preset_manager_workflows_v1',JSON.stringify({connections:{director:old,polisher:old}})],
    ['miemie_preset_manager_workflows_v1_key_director',JSON.stringify({base:directorUrl,key:'manual-only'})],
  ]);
  t.after(()=>h.tools.dispose());
  assert(h.tools.setSettings({director:true,polisher:true,autoRetry:true}));
  const reply=await h.send();
  assert.ok(h.tools.lastReply().settingIssues.some(item=>item.setting==='故事导演'&&item.solution.includes('接口与调试')));
  h.receive((await reply.json()).choices[0].message.content);
  await until(()=>h.tools.lastReply()?.workflowFailure?.fact==='connection-settings');
  assert.deepEqual(h.requests.map(r=>r.target),[mainPath]);
  assert.equal(h.chat.at(-1).mes,draft);
  assert.equal(h.requests[0].body.messages.at(-1).content,'现在推开门。');
  assert.doesNotMatch(JSON.stringify(h.requests),/manual-only|former/);
});

test('both automatic stages take the live preset output on each turn; manual polish follows subsequent preset edits',async t=>{
  const h=fixture(({target})=>target===directorUrl?plain('<story_scene>先推开门。</story_scene>'):
    target===mainPath?plain(draft):plain(JSON.stringify({translations:['她推开了那扇沉重的门。<mm_protected_0/>']})));
  t.after(()=>h.tools.dispose());configure(h.tools);
  const profile=h.ctx.chatCompletionSettings;
  for (const [name,max] of [['A',511],['B',131073]]) {
    profile.preset_settings_openai=name;profile.openai_max_tokens=max;
    assert(h.tools.setSettings({director:true,polisher:true}));
    const start=h.requests.length, reply=await h.send();
    h.receive((await reply.json()).choices[0].message.content);
    await until(()=>h.chat.at(-1).mes===polished);
    assert.deepEqual(h.requests.slice(start).map(r=>[r.target,r.body.max_tokens]),[[directorUrl,max],[mainPath,undefined],[polisherUrl,max]]);
  }
  profile.openai_max_tokens=2000001;
  h.chat.push({mes:draft});
  await h.tools.processPolisher();
  assert.equal(h.requests.at(-1).body.max_tokens,2000001);
  assert.equal(h.requests.at(-1).target,polisherUrl);
});
