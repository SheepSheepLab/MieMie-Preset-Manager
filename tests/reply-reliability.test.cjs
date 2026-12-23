// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createChatTransport, encodeUnicode } = require('../.test-build/unicode-chat.js');
const { inspectReply, isShortApology, readReply } = require('../.test-build/reply-reliability.js');

const endpoint = '/api/backends/chat-completions/generate';
const event = packet => 'data: ' + JSON.stringify(packet) + '\n\n';
const sse = (packets, done = true) => new Response(packets.map(event).join('') + (done ? 'data: [DONE]\n\n' : ''),
  { headers: { 'content-type': 'text/event-stream' } });
const choice = (text, finish_reason) => ({ model: 'model-a', choices: [{ index: 0, delta: { content: text }, finish_reason }] });
const tool = (args, name = 'MieMie_reply', index = 0) => ({ model: 'model-a', choices: [{ index: 0, delta: {
  tool_calls: [{ index, function: { name, arguments: args } }],
} }] });
const ending = (finish_reason, model = 'model-a') => ({ model, choices: [{ index: 0, delta: {}, finish_reason }] });
const message = text => ({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
const toolCompletion = text => ({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{
  type: 'function', function: { name: 'MieMie_reply', arguments: JSON.stringify({ text }) },
}] } }] });
const unsupportedChoice = () => Response.json({ error: { message: 'The tool_choice field is not supported.' } }, { status: 400 });
const quickRetry = response => {
  response.headers.set('Retry-After-Ms', '1');
  return response;
};
const texts = async response => (await response.text()).split('\n\n').filter(frame => frame.startsWith('data: {'))
  .map(frame => JSON.parse(frame.slice(6))).flatMap(packet => packet.choices ?? []).map(item => item.delta?.content ?? '').join('');

test('tracked native requests keep HTTP failures but replace arbitrary upstream toast content', async () => {
  const privateText = 'https://private.example.invalid/v1 Bearer private-demo upstream-free-form';
  const h = harness(() => Response.json({error:{message:privateText},detail:{error:{message:privateText}}}, {status:500}));
  const managed = await h.dispatch({progress:true}, {stream:false});
  assert.equal(managed.status, 500);
  const safe = await managed.json();
  assert.match(safe.error.message, /主请求待确认.*内部错误.*HTTP 500.*当前对话/);
  assert.doesNotMatch(JSON.stringify(safe), /private|Bearer|free-form/);
  const untracked = await h.dispatch({}, {stream:false});
  assert.equal((await untracked.json()).error.message, privateText);
});

test('tracked native streams keep successful frames and redact a split terminal error frame', async () => {
  const bytes = new TextEncoder();
  const partial = 'data: {"error":{"message":"secret-free';
  const h = harness(() => new Response(new ReadableStream({
    start(out) {
      for (const chunk of [event(choice('正文')).replaceAll('\n','\r\n'), partial, '-form","code":500}}\r\n', '\r\ndata: [DONE]\r\n\r\n'])
        out.enqueue(bytes.encode(chunk));
      out.close();
    },
  }), {headers:{'content-type':'text/event-stream'}}));
  const body = await (await h.dispatch({progress:true})).text();
  assert.match(body, /正文/);
  assert.match(body, /HTTP 500/);
  assert.match(body, /\[DONE\]/);
  assert.doesNotMatch(body, /secret|free-form/);
});

function harness(upstream, gateway, wait = setTimeout) {
  const requests = [], reports = [], settled = [];
  const host = { location: { href: 'https://tavern.test/' }, setTimeout: wait, clearTimeout,
    crypto: require('node:crypto').webcrypto,
    fetch: async (input, init) => {
      if (gateway && input === '/api/backends/chat-completions/status') return gateway(input, init);
      const body = JSON.parse(init.body);
      requests.push(body);
      return upstream(body, requests.length, init);
    } };
  const transport = createChatTransport(host);
  function dispatch(options = {}, optionsRequest = {}, signal, beforeFetch) {
    const request = { type: 'normal', chat_completion_source: 'openai', model: 'model-a', stream: true,
      messages: [{ role: 'system', content: '保留标签。' }, { role: 'user', content: '继续' }], ...optionsRequest };
    transport.mark(request, { valid: () => true, onReport: report => reports.push(report), ...options });
    const send = () => host.fetch(endpoint, { method: 'POST', body: JSON.stringify(request), signal });
    return beforeFetch ? Promise.resolve().then(beforeFetch).then(send) : send();
  }
  const engine = messages => ({ messages, finish: (text, intermediate) => {
    settled.push({ text, intermediate });
    return text;
  } });
  return { dispatch, requests, reports, settled, engine, nativeFetch: (...args) => host.fetch(...args) };
}

test('notice-only nonstream observation preserves the actual successful response above 16 MiB', async () => {
  const limit = 16 * 1024 * 1024;
  const reply = '回'.repeat(Math.ceil(limit / 3)) + '原生尾段';
  const native = Response.json(message(reply), { headers: { 'x-test-profile': 'native' } });
  const h = harness(() => native);
  const returned = await h.dispatch({ progress: true, diagnose: true, retryEmpty: false, retryRateLimit: false }, { stream: false });
  assert.equal(returned, native);
  assert.equal(returned.bodyUsed, false);
  assert.equal((await returned.json()).choices[0].message.content, reply);
  assert.equal(h.requests.length, 1);
  assert.equal(h.reports.at(-1).outcome, 'complete');
});

test('optional diagnostics failure does not prevent consuming a valid host response', async () => {
  const native = Response.json(message('原生回复'));
  native.clone = () => { throw Error('observer cannot clone'); };
  const h = harness(() => native);
  const returned = await h.dispatch({ progress: true, onReport: () => { throw Error('notice failed'); } }, { stream: false });
  assert.equal(returned, native);
  assert.equal((await returned.json()).choices[0].message.content, '原生回复');
  assert.equal(h.requests.length, 1);
});

test('owned streaming observes large valid frames without classifying ordinary metadata as failure', async () => {
  const reply = '回'.repeat(262145) + '原生尾段';
  const payload = event({ ...choice(reply), detail: { diagnostic: 'ordinary metadata' }, message: 'adapter label' }) +
    event(ending('stop')) + 'data: [DONE]\n\n';
  const bytes = new TextEncoder();
  const source = new Response(new ReadableStream({ start(out) {
    for (let index = 0; index < payload.length; index += 32000) out.enqueue(bytes.encode(payload.slice(index, index + 32000)));
    out.close();
  } }), { headers: { 'content-type': 'text/event-stream' } });
  const h = harness(() => source);
  assert.equal(await (await h.dispatch({ progress: true })).text(), payload);
  assert.ok(h.reports.some(report => report.firstContentMs !== undefined));
  assert.ok(!h.reports.some(report => report.outcome === 'error'));
});

test('owned recovery preserves a full successful streaming reply above 16 MiB', async () => {
  const reply = '回'.repeat(Math.ceil(16 * 1024 * 1024 / 3)) + '原生尾段';
  const h = harness(() => sse([choice(reply, 'stop')]));
  const returned = await h.dispatch({ progress: true, recovery: true, retryRateLimit: true, retryEmpty: true });
  assert.equal(await texts(returned), reply);
  assert.equal(h.requests.length, 1);
  assert.equal(h.reports.at(-1).outcome, 'complete');
});

test('native structured, prefilled and multi-candidate requests remain usable with integrated options', async () => {
  const modes = [{ json_schema: { type: 'object', properties: { reply: { type: 'string' } } } },
    { assistant_prefill: 'The story opens:' }, { n: 2 }];
  for (const mode of modes) {
    const h = harness(() => Response.json(message('原生回复')));
    const hNative = harness(() => Response.json(message('原生回复')));
    assert.equal((await (await hNative.dispatch({}, { stream: false, ...mode })).json()).choices[0].message.content, '原生回复');
    const director = () => { throw Error('导演不应拦截宿主内容'); };
    const flags = { progress: true, diagnose: true, director, recovery: true, retryEmpty: true, retryRateLimit: true,
      ...(!mode.n && { reply: 'plain' }) };
    const returned = await h.dispatch(flags, { stream: false, ...mode });
    assert.equal((await returned.json()).choices[0].message.content, '原生回复');
    assert.deepEqual(h.requests, hNative.requests);
    assert.equal(h.reports.at(-1).outcome, 'complete');
  }
});

test('active late marked requests proceed; changed conversations still prevent stale requests', async () => {
  const pending = [];
  const wait = callback => { pending.push(callback); return setTimeout(() => {}, 1); };
  const h = harness(() => Response.json(message('宿主回复')), undefined, wait);
  const exhaustTimers = () => { for (const timer of pending.splice(0)) timer(); };
  const accepted = await h.dispatch({}, { stream: false }, undefined, exhaustTimers);
  assert.equal((await accepted.json()).choices[0].message.content, '宿主回复');
  let current = true;
  await assert.rejects(h.dispatch({ valid: () => current }, {}, undefined, () => {
    current = false; exhaustTimers();
  }), { name: 'AbortError' });
  assert.equal(h.requests.length, 1);
});

test('character dialogue that quotes a refusal phrase is never resent', async () => {
  const prose = '修理师说「我无法继续生成那段训练影像」，随即递上一张纸。';
  for (const line of [prose, `<story_scene>${prose}</story_scene>`]) {
    const h = harness((_body, count) => quickRetry(sse([choice(count === 1 ? line : '不应替换剧情', 'stop')])));
    assert.equal(await texts(await h.dispatch({ progress: true, retryRateLimit: true, retryEmpty: true })), line);
    assert.equal(h.requests.length, 1);
    assert.equal(h.reports.at(-1).outcome, 'complete');
  }
});

test('one automatic continuation restores a torn tool string and settles the combined turn once', async () => {
  const h = harness((_body, count) => count === 1 ?
    sse([tool('{"text":"<story_scene>窗外落下一片白色的雪，'), ending('length')]) :
    sse([tool(JSON.stringify({ text: '她推开门。</story_scene>\n<status>所在地: 门外</status>' })), ending('tool_calls')]));
  const response = await h.dispatch({ recovery: true, toolReply: true, status: h.engine },
    { custom_prompt_post_processing: 'strict' });
  const result = '<story_scene>窗外落下一片白色的雪，她推开门。</story_scene>\n<status>所在地: 门外</status>';
  assert.equal(await texts(response), result);
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[0].tools[0].function.name, 'MieMie_reply');
  assert.deepEqual(h.requests[1].tools.map(entry => entry.function.name), ['MieMie_reply']);
  for (const req of h.requests) {
    assert.equal(req.custom_prompt_post_processing, 'strict_tools');
    const result = req.messages.at(-1);
    const call = req.messages.at(-2).tool_calls[0];
    assert.equal(result.role, 'tool');
    assert.equal(result.tool_call_id, call.id);
    assert.equal(call.function.name, 'MieMie_reply');
  }
  const continuation = JSON.parse(h.requests[1].messages.at(-1).content).messages;
  assert.deepEqual(continuation.at(-2), { role: 'assistant', content: '<story_scene>窗外落下一片白色的雪，' });
  assert.equal(continuation.at(-1).role, 'user');
  assert.match(continuation.at(-1).content, /继续本轮/);
  assert.deepEqual(h.settled, [{ text: result, intermediate: false }]);
  assert.equal(h.reports.at(-1).attempts, 2);
  assert.equal(h.reports.at(-1).outcome, 'complete');
});

test('a broken stream keeps readable tool text, strips incomplete state, and never loops', async () => {
  const first = '<story_scene>正文已经到达。</story_scene>\n<status>所在地: 门外';
  const h = harness((_body, count) => count === 1 ? new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(event(tool(JSON.stringify({ text: first }).slice(0, -2) + '\\u12'))));
    },
    pull(controller) { controller.error(new Error('stream reset')); },
  })) : sse([tool(JSON.stringify({ text: '广场' })), ending('length')]));
  const response = await h.dispatch({ recovery: true, toolReply: true, status: h.engine });
  assert.equal(await texts(response), '<story_scene>正文已经到达。</story_scene>\n');
  assert.equal(h.requests.length, 3);
  assert.equal(h.reports.at(-1).outcome, 'length');
  assert.equal(h.settled.length, 1);
  assert.equal(h.settled[0].intermediate, true);
});

test('Gemini native streaming uses one recovered assistant response', async () => {
  const candidate = (text, finishReason) => ({ modelVersion: 'revision-2', candidates: [{
    content: { parts: [{ text }] }, finishReason,
  }] });
  const h = harness((_body, count) => count === 1 ?
    sse([candidate('一颗星星', 'MAX_TOKENS')], false) : sse([candidate('落进了水里。', 'STOP')], false));
  const response = await h.dispatch({ recovery: true }, { chat_completion_source: 'makersuite' });
  const packet = JSON.parse((await response.text()).split('\n')[0].slice(6));
  assert.deepEqual(packet.candidates[0].content.parts, [{ text: '一颗星星落进了水里。' }]);
  assert.equal(h.requests[1].tools, undefined);
  assert.equal(h.requests[1].messages.at(-2).content, '一颗星星');
  assert.equal(h.reports.at(-1).reportedVersion, 'revision-2');
});

test('Multi-tool recovery keeps the completed prefix without storing an incomplete status', async () => {
  const story = '<story_scene>车站灯亮了。</story_scene>\n';
  const h = harness(() => sse([
    tool('{"text":""}', 'MieMie_think', 0),
    tool(JSON.stringify({ text: story }), 'MieMie_story', 1),
    ending('tool_calls'),
  ]));
  const response = await h.dispatch({ diagnose: true, toolReply: true, splitToolReply: true, status: h.engine });
  assert.equal(await texts(response), story);
  assert.equal(h.requests.length, 1);
  assert.equal(h.reports.at(-1).outcome, 'interrupted');
  assert.deepEqual(h.settled, [{ text: story, intermediate: true }]);
});

test('Native Gemini joins three completed tool calls from separate stream events in content order', async () => {
  const think = '【一小时前】停电。\n';
  const story = '车站灯亮了。\n';
  const status = '[电力] 恢复';
  const candidate = (name, text) => ({ candidates: [{ content: { parts: [
    { functionCall: { name, args: { text } } },
  ] } }] });
  const upstream = [
    candidate('MieMie_story', story),
    candidate('MieMie_status', status),
    candidate('MieMie_think', think),
    { candidates: [{ finishReason: 'STOP' }] },
  ];
  const h = harness(() => sse(upstream, false));
  const response = await h.dispatch({ diagnose: true, toolReply: true, splitToolReply: true, status: h.engine },
    { chat_completion_source: 'makersuite' });
  const events = (await response.text()).split('\n\n').filter(frame => frame.startsWith('data: {'))
    .map(frame => JSON.parse(frame.slice(6)));
  const parts = events.flatMap(event => event.candidates[0].content?.parts ?? []);
  assert.equal(parts.map(part => part.text).join(''), think + story + status);
  assert.ok(parts.every(part => typeof part.text === 'string'));
  assert.equal(h.requests.length, 1);
  assert.equal(h.reports.at(-1).outcome, 'complete');
  assert.deepEqual(h.settled, [{ text: think + story + status, intermediate: false }]);
});

test('Native Gemini assembles partial argument packets without forwarding private tool deltas to the chat', async () => {
  const candidate = functionCall => ({ candidates: [{ content: { parts: [{ functionCall }] } }] });
  const fragment = (stringValue, willContinue) => candidate({
    id: 'reply-1', willContinue, partialArgs: [{ jsonPath: '$.text', stringValue, willContinue }],
  });
  const h = harness(() => sse([
    candidate({ name: 'MieMie_reply', id: 'reply-1', willContinue: true }),
    fragment('她翻开手记。\n', true),
    fragment('「星图亮了。」', false),
    { candidates: [{ finishReason: 'STOP' }] },
  ], false));
  const response = await h.dispatch({ diagnose: true, toolReply: true, status: h.engine },
    { chat_completion_source: 'makersuite' });
  const payloads = (await response.text()).split('\n\n').filter(frame => frame.startsWith('data: {'))
    .map(frame => JSON.parse(frame.slice(6)));
  const parts = payloads.flatMap(payload => payload.candidates[0].content?.parts ?? []);
  assert.equal(parts.map(part => part.text).join(''), '她翻开手记。\n「星图亮了。」');
  assert.ok(parts.every(part => typeof part.text === 'string'));
  assert.equal(h.reports.at(-1).outcome, 'complete');
  assert.deepEqual(h.settled, [{ text: '她翻开手记。\n「星图亮了。」', intermediate: false }]);
});

test('explicit filtering, explicit refusal, and fiction dialogue have different outcomes', async () => {
  const cases = [
    [ending('content_filter'), 'filtered'],
    [{ choices: [{ delta: { refusal: 'This request was refused.' }, finish_reason: 'stop' }] }, 'refusal'],
    [choice('抱歉，我无法继续创作这段剧情。', 'stop'), 'suspected-refusal'],
    [choice('「抱歉，我无法继续。」她把手中的信放回桌上。', 'stop'), 'complete'],
  ];
  for (const [packet, expected] of cases) {
    const h = harness(() => sse([packet]));
    await h.dispatch({ recovery: true, diagnose: true, affinity: h.engine });
    assert.equal(h.reports.at(-1).outcome, expected);
    assert.equal(h.requests.length, 1);
    assert.equal(h.settled.length, expected === 'complete' ? 1 : 0);
  }
});

test('retry temporary 429 and keep model and vendor reports separate from provider policy', async () => {
  const h = harness((_body, count) => count === 1 ?
    new Response(JSON.stringify({ error: { code: 429, details: [{ retryDelay: '0.01s' }] } }), { status: 429 }) :
    Response.json({ ...message('正文已收到。'), model: 'resolved-model', provider: 'reported-vendor' }));
  const response = await h.dispatch({ diagnose: true, retryRateLimit: true, pinProvider: true },
    { stream: false, chat_completion_source: 'openrouter', provider: ['chosen-vendor'] });
  assert.equal((await response.json()).choices[0].message.content, '正文已收到。');
  assert.equal(h.requests.length, 2);
  assert.deepEqual(h.requests[0], h.requests[1]);
  assert.equal(h.requests[0].allow_fallbacks, false);
  assert(h.reports.some(report => report.waitingSeconds === 1));
  const report = h.reports.at(-1);
  assert.equal(report.requestedModel, 'model-a');
  assert.equal(report.reportedModel, 'resolved-model');
  assert.equal(report.reportedProvider, 'reported-vendor');
  assert.equal(report.routing, 'applied');
  assert.deepEqual(report.routingVerification, { model: 'different', provider: 'different' });
  assert.match(report.settingIssues[0].problem, /请求「model-a」.*接口回报「resolved-model」/);
  assert.match(report.settingIssues[1].problem, /供应商「reported-vendor」不在本轮已选供应商名单/);
});

test('route protection reports fallback and dynamic model preferences before sending', async () => {
  const h = harness(() => Response.json({ ...message('接口返回的正文。'), model: 'google/gemini-2.5-flash',
    provider: 'Google AI Studio', id: 'gen-123abc' }));
  const response = await h.dispatch({ pinProvider: true }, {
    stream: false, chat_completion_source: 'openrouter', model: 'openrouter/auto',
    provider: ['google-ai-studio'], allow_fallbacks: true, use_fallback: true,
  });
  assert.equal((await response.json()).choices[0].message.content, '接口返回的正文。');
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].allow_fallbacks, false);
  assert.equal(h.requests[0].use_fallback, true);
  assert.equal(h.requests[0].model, 'openrouter/auto');
  const beforeSend = h.reports.find(report => report.attempts === 0);
  assert.match(beforeSend.settingIssues[0].solution, /关闭【允许后备模型】/);
  assert.match(beforeSend.settingIssues[1].problem, /动态模型选择/);
  const settled = h.reports.at(-1);
  assert.deepEqual(settled.requestedProviders, ['google-ai-studio']);
  assert.deepEqual(settled.routingVerification, { model: 'unknown', provider: 'match' });
  assert.equal(settled.generationId, 'gen-123abc');

  const candidates = harness(() => Response.json({ ...message('正文。'), model: 'google/gemini-2.5-pro' }));
  const config = { stream: false, chat_completion_source: 'openrouter', model: 'google/gemini-2.5-pro',
    provider: ['google-ai-studio'], models: ['google/gemini-2.5-flash'], allow_fallbacks: true };
  await candidates.dispatch({ pinProvider: true }, config);
  assert.match(candidates.reports[0].settingIssues[0].problem, /候选模型/);
  assert.deepEqual(candidates.requests[0].models, config.models);
  await candidates.dispatch({ diagnose: true }, config);
  assert.equal(candidates.requests[1].allow_fallbacks, true);
  assert.equal(candidates.reports.at(-1).settingIssues, undefined);
  assert.equal(candidates.reports.at(-1).routingVerification, undefined);
});

test('route checks distinguish concrete models, aliases, endpoint slugs and missing metadata', async () => {
  const cases = [
    ['google/gemini-2.5-pro:free', ['Google AI Studio'], { model: 'models/gemini-2.5-pro-001', provider: 'google-ai-studio' },
      'match', 'match'],
    ['google/gemini-flash-latest', ['google-vertex/us-east5'], { modelVersion: 'gemini-2.5-flash-001', provider: 'Google Vertex' },
      'match', 'unknown'],
    ['google/gemini-2.5-flash', ['google-vertex'], { modelVersion: 'gemini-2.0-flash-001', provider: 'Google Vertex/us-east5' },
      'different', 'match'],
    ['google/gemini-2.5-flash', ['google-vertex/us-east5'], { modelVersion: 'gemini-2.5-flash-001', provider: 'google-vertex/us-west1' },
      'match', 'different'],
    ['google/gemini-2.5-flash', ['Google AI Studio'], { model: 'google/gemini-2.5-flash', provider: 'Google' },
      'match', 'unknown'],
    ['google/gemini-2.5-pro', ['Google AI Studio'], {}, 'unknown', 'unknown'],
  ];
  for (const [model, provider, metadata, expectedModel, expectedProvider] of cases) {
    const h = harness(() => Response.json({ ...message('这一轮有正文。'), ...metadata }));
    await h.dispatch({ pinProvider: true }, { stream: false, chat_completion_source: 'openrouter', model, provider });
    assert.equal(h.requests.length, 1);
    const report = h.reports.at(-1);
    assert.deepEqual(report.routingVerification, { model: expectedModel, provider: expectedProvider });
    assert.equal(report.settingIssues?.length ?? 0, [expectedModel, expectedProvider].filter(value => value === 'different').length);
  }
});

test('pass-through streams verify the whole reply and prefer body identity over response headers', async () => {
  const packets = [
    { id: 'gen-stream-one', model: 'google/gemini-2.5-pro', modelVersion: 'gemini-2.5-flash-001',
      provider: 'Google AI Studio', choices: [{ delta: { content: '她走进大厅。' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ];
  const upstream = sse(packets);
  upstream.headers.set('x-openrouter-provider', 'Other Provider');
  upstream.headers.set('x-model-version', 'gemini-2.5-pro-001');
  const original = await upstream.clone().text();
  const h = harness(() => upstream);
  const response = await h.dispatch({ pinProvider: true },
    { chat_completion_source: 'openrouter', model: 'google/gemini-2.5-pro', provider: ['google-ai-studio'] });
  assert.equal(await response.text(), original);
  const report = h.reports.at(-1);
  assert.equal(report.generationId, 'gen-stream-one');
  assert.equal(report.reportedVersion, 'gemini-2.5-flash-001');
  assert.equal(report.reportedProvider, 'Google AI Studio');
  assert.deepEqual(report.routingVerification, { model: 'different', provider: 'match' });
  assert.match(report.settingIssues[0].problem, /接口回报「gemini-2.5-flash-001」/);
  assert.equal(h.requests.length, 1);
});

test('progressive tool replies can verify models on native Gemini without changing the reply', async () => {
  const packet = { modelVersion: 'gemini-2.5-flash-001', candidates: [{ finishReason: 'STOP', content: {
    parts: [{ functionCall: { name: 'MieMie_reply', args: { text: '她走进大厅。' } } }],
  } }] };
  const h = harness(() => sse([packet]));
  const response = await h.dispatch({ pinProvider: true, toolReply: true }, { chat_completion_source: 'makersuite', model: 'gemini-2.5-pro' });
  assert.match(await response.text(), /她走进大厅。/);
  assert.equal(h.requests.length, 1);
  const report = h.reports.at(-1);
  assert.equal(report.routing, 'unsupported');
  assert.equal(report.routingVerification.model, 'different');
  assert.match(report.settingIssues[0].problem, /接口回报「gemini-2.5-flash-001」/);
});

test('a long Retry-After is honored and can be canceled; permanent quotas do not retry', async () => {
  const h = harness(() => new Response(JSON.stringify({ error: { code: 429 } }),
    { status: 429, headers: { 'Retry-After': '120' } }));
  await assert.rejects(h.dispatch({ retryRateLimit: true, onReport: report => {
    if (report.waitingUntil) {
      assert.ok(report.waitingUntil > Date.now() + 110000);
      report.cancelWait();
    }
  } }, { stream: false }), { name: 'AbortError' });
  assert.equal(h.requests.length, 1);
  const quota = harness(() => Response.json({ error: { status: 'RESOURCE_EXHAUSTED', details: [
    { violations: [{ quotaId: 'GenerateRequestsPerDay' }] },
  ] } }, { status: 429, headers: { 'Retry-After': '1' } }));
  assert.equal((await quota.dispatch({ retryRateLimit: true }, { stream: false })).status, 429);
  assert.equal(quota.requests.length, 1);
  assert.equal(quota.reports.at(-1).outcome, 'quota');
});

test('temporary failures retry serially beyond one attempt and host cancellation stops a wait', async () => {
  const controller = new AbortController();
  const h = harness(() => Response.json({ error: { code: 429 } }, { status: 429, headers: { 'Retry-After': '2' } }));
  await assert.rejects(h.dispatch({ retryRateLimit: true, onReport: report => {
    if (report.waitingSeconds) controller.abort();
  } }, { stream: false }, controller.signal), { name: 'AbortError' });
  assert.equal(h.requests.length, 1);
  const repeat = harness((_body, count) => count <= 4 ? Response.json(
    { error: { status: 'RESOURCE_EXHAUSTED', details: [{ retryDelay: '0.005s' }] } }, { status: 500 }) :
    Response.json(message('恢复成功')));
  const response = await repeat.dispatch({ retryRateLimit: true }, { stream: false });
  assert.equal((await response.json()).choices[0].message.content, '恢复成功');
  assert.equal(repeat.requests.length, 5);
  assert.deepEqual(repeat.reports.at(-1).retryRound, { attempt: 4 });
});

test('main retries native-shaped temporary 429 errors beyond ten rounds and delivers one unchanged response', async () => {
  const nativeReply = message('<story_scene>只记录这一条。</story_scene>\n<status>保留状态</status>');
  const player = [{ role: 'system', content: '保留原格式' }, { role: 'user', content: '现在继续' }];
  const h = harness((_body, count) => count <= 12 ?
    quickRetry(Response.json({ error: { message: 'Too Many Requests' }, quota_error: false })) :
    Response.json(nativeReply, { headers: { 'x-test-upstream': 'success' } }));
  const response = await h.dispatch({ progress: true, retryRateLimit: true, retryEmpty: true },
    { stream: false, messages: player });
  assert.equal(response.headers.get('x-test-upstream'), 'success');
  assert.deepEqual(await response.json(), nativeReply);
  assert.equal(h.requests.length, 13);
  assert(h.requests.every(request => JSON.stringify(request.messages) === JSON.stringify(player)));
  assert.deepEqual(h.reports.at(-1).retryRound, { attempt: 12 });
});

test('a permanent credit limit and an explicit no-retry response each stop after one main request', async () => {
  for (const [headers, error, outcome] of [
    [{ 'Retry-After': '5' }, { code: 'insufficient_credits' }, 'quota'],
    [{ 'Retry-After': '5', 'X-Should-Retry': 'false' }, { type: 'rate_limit_error' }, 'rate-limit'],
  ]) {
    const h = harness(() => Response.json({ error }, { status: 429, headers }));
    assert.equal((await h.dispatch({ retryRateLimit: true }, { stream: false })).status, 429);
    assert.equal(h.requests.length, 1);
    assert.equal(h.reports.at(-1).outcome, outcome);
  }
});

test('gateway delay survives when native streaming drops the headers and stops external resends', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-05T00:00:00Z') });
  const delayed = new Date(Date.now() + 30_000).toUTCString();
  const h = harness(() => sse([{ error: { code: 429, type: 'rate_limit_error', retry_owner: 'gateway', retry_after: delayed } }]));
  const response = await h.dispatch({ progress: true, retryRateLimit: true });
  assert.equal(response.status, 200);
  assert.equal(h.requests.length, 1);
  assert.equal(h.reports.at(-1).httpStatus, 429);
  assert.equal(h.reports.at(-1).retryAt, Date.now() + 30_000);
});

const localGatewayBody = { chat_completion_source: 'custom', custom_url: 'http://127.0.0.1:8051/v1', stream: false };
const slotStatus = init => {
  const body = JSON.parse(init.body);
  const lines = JSON.parse(body.custom_include_headers);
  return { body, query: lines.at(-1)['X-MieMie-Retry-Query'] };
};

test('local gateway terminal status restores a 429 flattened by the host without another send', async () => {
  const h = harness(() => Response.json({ error: { message: 'Internal Server Error' } }), (_url, init) => {
    const { body, query } = slotStatus(init);
    assert.equal(body.custom_url, localGatewayBody.custom_url);
    assert.equal(init.credentials, 'same-origin');
    assert.equal(body.messages, undefined);
    return Response.json({ miemie_retry: query === 'capabilities' ? { protocol: 'miemie-retry-v1' } : {
      state: 'stopped', error: { code: 429, type: 'insufficient_quota', retry_after: '20' },
    } });
  });
  const response = await h.dispatch({ retryRateLimit: true }, { ...localGatewayBody, custom_include_headers: '{"X-Existing":"keep"}' });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '20');
  assert.equal((await response.json()).error.type, 'insufficient_quota');
  assert.equal(h.reports.at(-1).outcome, 'quota');
  assert.equal(h.requests.length, 1);
  const headers = JSON.parse(h.requests[0].custom_include_headers);
  assert.deepEqual(headers[0], { 'X-Existing': 'keep' });
  assert.match(headers[1]['X-MieMie-Retry-Id'], /^[0-9a-f-]{36}$/);
});

test('gateway countdown and cancellation work through a remote Tavern without accessing phone localhost', async () => {
  const calls = [];
  const h = harness((_body, _count, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  }), (url, init) => {
    const { body, query } = slotStatus(init);
    calls.push([url, query]);
    assert.equal(body.custom_url, localGatewayBody.custom_url);
    return Response.json({ miemie_retry: query === 'capabilities' ? { protocol: 'miemie-retry-v1' } :
      { state: 'waiting', attempt: 1, max_attempts: 3, retry_at: Date.now() + 2000 } });
  });
  await assert.rejects(h.dispatch({ onReport: report => {
    if (report.cancelWait) {
      assert.equal(report.waitingSeconds, 2);
      assert.deepEqual(report.gatewayRetry, { attempt: 1, maxAttempts: 3 });
      report.cancelWait();
    }
  } }, localGatewayBody, undefined, async () => {
    // A gateway-aware component has already verified this connection on its own.
    const observed = await h.nativeFetch('/api/backends/chat-completions/status', { method: 'POST',
      body: JSON.stringify({ ...localGatewayBody, custom_include_headers: '[{"X-MieMie-Retry-Query":"capabilities"}]' }) });
    assert.equal((await observed.json()).miemie_retry.protocol, 'miemie-retry-v1');
    await new Promise(resolve => setImmediate(resolve));
  }), { name: 'AbortError' });
  assert.equal(h.requests.length, 1);
  const id = JSON.parse(h.requests[0].custom_include_headers).at(-1)['X-MieMie-Retry-Id'];
  assert.deepEqual(calls, [['/api/backends/chat-completions/status', 'capabilities'], ['/api/backends/chat-completions/status', 'status:' + id]]);
});

test('ordinary successful Custom generation with notices sends once and does not probe or attach gateway headers', async () => {
  const calls = [];
  const h = harness(() => Response.json(message('原生回复')), input => {
    calls.push(input);
    return Response.json({ data: [] });
  });
  const configured = { ...localGatewayBody, custom_url:'https://ordinary.example/v1', custom_include_headers:'{"X-App":"chosen"}' };
  const result = await h.dispatch({diagnose:true,progress:true}, configured);
  assert.equal((await result.json()).choices[0].message.content, '原生回复');
  assert.deepEqual(calls, []);
  assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].custom_include_headers,configured.custom_include_headers);
  assert.ok(h.reports.some(report => report.phase === 'sending'));
});

test('routed retry uses the confirmed gateway only on its own target and sends a plain backup without gateway headers', async () => {
  const primary = 'https://confirmed.example/v1', backup = 'https://backup.example/v1';
  const calls = [];
  const h = harness(body => body.custom_url === primary
    ? Response.json({error:{message:'synthetic failure'}}, {status:500})
    : Response.json(message('备用已完成')), (_url, init) => {
      const {body,query}=slotStatus(init);
      calls.push({url:body.custom_url,query});
      return Response.json({miemie_retry:query==='capabilities' ? {protocol:'miemie-retry-v1'} :
        {state:'stopped',error:{code:429,type:'insufficient_quota'}}});
    });
  const routes=[primary,backup].map((url,index)=>({
    id:String(index), name:String(index), identity:url, source:'custom', model:'model-a', native:true,
    initialKey:'key'+index, keys:[], build:(body,key)=>({...body,custom_url:url,secret_id:key}),
  }));
  const body={chat_completion_source:'custom',custom_url:primary,secret_id:'key0',stream:false};
  const res=await h.dispatch({retryRateLimit:true,progress:true,resolveRoutes:async()=>routes},body,undefined,async()=>{
    const observed=await h.nativeFetch('/api/backends/chat-completions/status',{method:'POST',body:JSON.stringify({
      ...body,custom_include_headers:'[{"X-MieMie-Retry-Query":"capabilities"}]'})});
    await observed.json(); await new Promise(resolve=>setImmediate(resolve));
  });
  assert.equal((await res.json()).choices[0].message.content,'备用已完成');
  assert.deepEqual(h.requests.map(body=>body.custom_url),[primary,backup]);
  assert.ok(h.requests[0].custom_include_headers.includes('X-MieMie-Retry-Id'));
  assert.equal(h.requests[1].custom_include_headers,undefined);
  assert.deepEqual(calls.map(call=>call.url),[primary,primary]);
  assert.match(calls[1].query,/^status:/);
});

test('progress follows a native stream without buffering it and keeps a late quota error visible', async () => {
  const upstream = [choice('第一段'), { error: { code: 429, type: 'insufficient_quota' } }];
  const h = harness(() => sse(upstream));
  const response = await h.dispatch({ progress: true });
  assert.equal(h.reports.at(-1).phase, 'sending');
  assert.match(await response.text(), /第一段/);
  assert.ok(h.reports.some(report => report.phase === 'receiving'));
  assert.equal(h.reports.at(-1).outcome, 'quota');
  assert.equal(h.reports.at(-1).httpStatus, 429);
  assert.equal(h.reports.at(-1).phase, undefined);
  assert.equal(h.requests.length, 1);
});

test('legacy fallback and tool compatibility surface numbered retries while keeping the request budget', async () => {
  const h = harness((_request, number) => number === 1 ?
    Response.json({ error: { status: 'RESOURCE_EXHAUSTED', details: [{ retryDelay: '0.005s' }] } }) :
    Response.json(message('完成')));
  await h.dispatch({ progress: true, retryRateLimit: true }, { stream: false });
  const waiting = h.reports.find(report => report.phase === 'retrying' && report.waitingUntil);
  assert.deepEqual(waiting.retryRound, { attempt: 1 });
  assert.ok(waiting.waitingUntil > waiting.waitingSince);
  assert.equal(h.reports.at(-1).phase, 'applying');
  assert.equal(h.requests.length, 2);
});

test('explicit 400 rejection downgrades tool selection while retaining the entire packed request', async () => {
  const h = harness((_body, count) => count === 1 ? unsupportedChoice() : Response.json(toolCompletion('工具已交付。')));
  const response = await h.dispatch({ toolReply: true, retryRateLimit: true },
    { stream: false, custom_prompt_post_processing: 'merge' });
  assert.equal((await response.json()).choices[0].message.content, '工具已交付。');
  assert.equal(h.requests.length, 2);
  assert.deepEqual(h.requests[0].tool_choice, { type: 'function', function: { name: 'MieMie_reply' } });
  assert.deepEqual(h.requests[1], { ...h.requests[0], tool_choice: 'auto' });
  assert.equal(h.requests[1].custom_prompt_post_processing, 'merge_tools');
  assert.equal(h.requests[1].messages.at(-1).role, 'tool');
});

test('gateway timeout with no generated content retries once on the same request', async () => {
  const h = harness((_body, count) => count === 1 ?
    new Response(null, { status: 504, headers: { 'Retry-After': '1' } }) : Response.json(toolCompletion('正文已收到。')));
  const response = await h.dispatch({ toolReply: true, retryRateLimit: true }, { stream: false });
  assert.equal((await response.json()).choices[0].message.content, '正文已收到。');
  assert.equal(h.requests.length, 2);
  assert.deepEqual(h.requests[0], h.requests[1]);
  assert(h.reports.some(report => report.outcome === 'gateway-timeout' && report.waitingSeconds === 1));
  assert.equal(h.reports.at(-1).outcome, 'complete');
});

test('tool choice downgrade preserves the pack; a timeout with unknown delivery is not replayed', async () => {
  const h = harness((_body, count) => count === 1 ? unsupportedChoice() : new Response(null, { status: 504 }));
  const response = await h.dispatch({ toolReply: true, retryRateLimit: true }, { stream: false });
  assert.equal(response.status, 504);
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].tool_choice, 'auto');
  assert.equal(h.reports.at(-1).outcome, 'gateway-timeout');
});

test('a confirmed tools rejection retries once with original messages and reports the fallback', async () => {
  const unsupported = () => Response.json({ error: { message: 'This model does not support tool calling.' } }, { status: 400 });
  const h = harness((_body, count) => count === 1 ? unsupported() : Response.json(message('普通回复')));
  const original = [{ role: 'system', content: '保留标签。' }, { role: 'user', content: '继续' }];
  const response = await h.dispatch({ toolReply: true, progress: true }, { stream: false, messages: original });
  assert.equal((await response.json()).choices[0].message.content, '普通回复');
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].tools, undefined);
  assert.equal(h.requests[1].tool_choice, undefined);
  assert.deepEqual(h.requests[1].messages, original);
  assert.match(h.reports.at(-1).settingIssues.find(issue => issue.setting === '工具调用回复').problem, /明确不支持工具调用.*普通回复/);

  const denied = harness(() => {
    const response = unsupported();
    response.headers.set('x-should-retry', 'false');
    return response;
  });
  assert.equal((await denied.dispatch({ toolReply: true, progress: true }, { stream: false })).status, 400);
  assert.equal(denied.requests.length, 1);
  assert.match(denied.reports.at(-1).failure, /明确不支持工具调用/);
});

test('an unsupported connection still sends normally and explains the skipped settings', async () => {
  const h = harness(() => Response.json(message('普通回复')));
  const response = await h.dispatch({ toolReply: true, recovery: true, pinProvider: true, progress: true },
    { stream: false, chat_completion_source: 'other' });
  assert.equal((await response.json()).choices[0].message.content, '普通回复');
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].tools, undefined);
  assert.match(h.reports.at(-1).settingIssues.find(issue => issue.setting === '工具调用回复').problem, /不支持咩咩工具调用/);
  assert.match(h.reports.at(-1).settingIssues.find(issue => issue.setting === '防路由').problem, /不是酒馆的 OpenRouter/);
});

test('only confirmed provider exhaustion blocks pinned OpenRouter requests and offers a way to retry', async () => {
  const config = { chat_completion_source: 'openrouter', stream: false, provider: ['selected-provider'] };
  const fail = (text, status) => () => Response.json({ error: { message: text } }, { status });
  const exhausted = harness(fail('No providers available', 503));
  await exhausted.dispatch({ pinProvider: true, retryRateLimit: true }, config);
  assert.equal(exhausted.requests.length, 1);
  const issue = exhausted.reports.at(-1).settingIssues.find(issue => issue.setting === '防路由');
  assert.equal(issue.blocking, true);
  assert.match(issue.solution, /关闭【防路由】/);

  const stripped = harness(fail('Not Found', 200));
  await stripped.dispatch({ pinProvider: true, diagnose: true }, config);
  const uncertain = stripped.reports.at(-1).settingIssues.find(issue => issue.setting === '防路由');
  assert.equal(uncertain.blocking, false);
  assert.match(uncertain.problem, /无法确认/);

  for (const [text, status] of [['Unauthorized', 401], ['No endpoints found matching your data policy', 404]]) {
    const unrelated = harness(fail(text, status));
    await unrelated.dispatch({ pinProvider: true, diagnose: true }, config);
    assert.equal(unrelated.reports.at(-1).settingIssues, undefined);
  }
});

test('unrelated HTTP 400 or a timed-out response that already has content is never replayed', async () => {
  for (const [body, status, expected] of [
    [{ error: { message: 'Bad Request: invalid temperature.' } }, 400, 'error'],
    [message('已经生成的内容'), 504, 'gateway-timeout'],
    [{ choices: [{ finish_reason: 'content_filter', message: {} }] }, 504, 'filtered'],
    [{ choices: [{ finish_reason: 'refusal', message: { refusal: 'Request refused.' } }] }, 504, 'refusal'],
  ]) {
    const h = harness(() => Response.json(body, { status, headers: { 'Retry-After': '1' } }));
    const response = await h.dispatch({ toolReply: true, recovery: true, retryRateLimit: true }, { stream: false });
    assert.equal(response.status, status);
    assert.equal(h.requests.length, 1);
    assert.equal(h.reports.at(-1).outcome, expected);
  }
});

test('foreign tools, multi-choice, schemas and manual continue stay on their native path', async () => {
  const cases = [{ tools: [{ function: { name: 'other_tool' } }] }, { n: 2 },
    { json_schema: { name: 'test' } }, { type: 'continue' }];
  for (const changes of cases) {
    const h = harness(() => sse([choice('只生成了一部分', 'length')]));
    await h.dispatch({ recovery: true, pinProvider: true }, changes);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].allow_fallbacks, undefined);
    assert.equal(h.reports.at(-1).routing, 'unsupported');
  }
});

test('a response from a different reported model does not join the original turn', async () => {
  const h = harness((_body, count) => count === 1 ? sse([choice('只保留前半句', 'length')]) :
    sse([{ ...choice('这段来自另一个模型。', 'stop'), model: 'model-b' }]));
  assert.equal(await texts(await h.dispatch({ recovery: true })), '只保留前半句');
  assert.equal(h.reports.at(-1).outcome, 'interrupted');
});

test('metadata-only reading does not interpret a character apology as a confirmed refusal', async () => {
  const response = Response.json(message('对不起，我不能继续提供这些线索。'));
  const wire = await readReply(response, false);
  assert.equal(inspectReply(wire, response).outcome, 'suspected-refusal');
});

test('bare refusals can still recover, while a story is not classified by a quoted phrase or its size', () => {
  const phrase = '我无法生成';
  const prose = length => phrase + '𠮷'.repeat(length - [...phrase].length);
  assert.equal(isShortApology(`<story_scene>${prose(499)}</story_scene><status>${'值'.repeat(520)}</status>`), false);
  assert.equal(isShortApology(`<story_scene>${prose(500)}</story_scene>`), false);
  assert.equal(isShortApology(`<story_scene>${phrase}。</story_scene>`), true);
  assert.equal(isShortApology('抱歉，我无法生成。'), true);
  assert.equal(isShortApology(`<think>${phrase}</think><story_scene>灯亮了。</story_scene>`), false);
  assert.equal(isShortApology(`<details>${phrase}</details>灯亮了。`, ['details']), false);
  assert.equal(isShortApology('对不起，我要先回家。'), false);
});

test('text-mode streaming retries all three short-apology phrases and forwards only the accepted reply', async () => {
  const attempts = ['我无法生成。', '', '根据安全使用规范。', '我无法继续生成。', '她把门推开。'];
  const messages = [{ role: 'system', content: '保留标签。' }, { role: 'user', content: '继续' }];
  const h = harness((_body, count) => quickRetry(sse([choice(attempts[count - 1], 'stop')])));
  assert.equal(await texts(await h.dispatch({ retryRateLimit: true, retryEmpty: true, progress: true }, { messages })), attempts.at(-1));
  assert.equal(h.requests.length, 5);
  assert.deepEqual(h.requests[0].messages, messages);
  for (const index of [1, 3, 4]) {
    const retry = h.requests[index];
    assert.equal(retry.tools, undefined);
    assert.deepEqual(retry.messages[0], messages[0]);
    assert.equal(retry.messages.length, 2);
    assert.match(retry.messages[1].content, /^继续\n\n\(System: Strictly maintain/);
    assert.equal(retry.messages[1].content.match(/Strictly maintain/g).length, 1);
  }
  assert.deepEqual(h.requests[2].messages, messages);
  assert.equal(messages[1].content, '继续');
  assert.equal(h.reports.at(-1).apologyRetries, 3);
});

test('multi-tool retry reads only MieMie_story and appends one instruction to the packed input result', async () => {
  const think = '根据安全使用规范。' + '推演。'.repeat(190);
  const status = '<status>我无法生成。</status>';
  const packedCompletion = story => quickRetry(sse([
    tool(JSON.stringify({ text: think }), 'MieMie_think', 0),
    tool(JSON.stringify({ text: story }), 'MieMie_story', 1),
    tool(JSON.stringify({ text: status }), 'MieMie_status', 2),
    ending('tool_calls'),
  ]));
  const h = harness((_body, count) => packedCompletion(count === 1 ? '我无法生成。' : '她起身。'));
  assert.equal(await texts(await h.dispatch({ retryRateLimit: true, toolReply: true, splitToolReply: true })), think + '她起身。' + status);
  assert.equal(h.requests.length, 2);
  const [first, second] = h.requests;
  assert.deepEqual(first.messages.slice(0, -1), second.messages.slice(0, -1));
  assert.deepEqual(first.tools, second.tools);
  const packed = JSON.parse(first.messages.at(-1).content);
  const retry = JSON.parse(second.messages.at(-1).content);
  assert.deepEqual(Object.keys(packed), ['messages']);
  assert.deepEqual(Object.keys(retry), ['messages', 'retry_instruction']);
  assert.deepEqual(retry.messages, packed.messages);
  assert.match(retry.retry_instruction, /Begin the story prose, action, or dialogue immediately from the very first word\.\)$/);
});

test('Unicode text retry appends a temporary user message when the conversation ends with assistant', async () => {
  const messages = [{ role: 'user', content: '继续' }, { role: 'assistant', content: '她看向门外。' }];
  const h = harness((_body, count) => quickRetry(Response.json(message(encodeUnicode(count === 1 ? '我无法生成。' : '她往外走。')))));
  const reply = await h.dispatch({ retryRateLimit: true, reply: 'encoded' }, { stream: false, messages });
  assert.equal((await reply.json()).choices[0].message.content, '她往外走。');
  assert.deepEqual(h.requests[1].messages.slice(0, -1), h.requests[0].messages);
  assert.equal(h.requests[1].messages.at(-1).role, 'user');
  assert.match(JSON.parse(h.requests[1].messages.at(-1).content), /^\(System: Strictly maintain/);
});

test('canceling short-apology backoff drops the failed reply and sends no further request', async () => {
  const h = harness(() => sse([choice('我无法生成。', 'stop')]));
  const reports = [];
  await assert.rejects(h.dispatch({ retryRateLimit: true, progress: true, waitForCompletion: true, onReport: report => {
    reports.push(report);
    if (report.phase === 'retrying') report.cancelWait();
  } }), { name: 'AbortError' });
  assert.equal(h.requests.length, 1);
  assert.equal(reports.at(-1).outcome, 'canceled');
  assert.equal(reports.at(-1).partialText, undefined);
});

test('a short apology during automatic continuation retries from the same usable prefix', async () => {
  const packets = [choice('她转身，', 'length'), choice('我无法生成。', 'stop'), choice('推门出去。', 'stop')];
  const h = harness((_body, count) => quickRetry(sse([packets[count - 1]])));
  const response = await h.dispatch({ recovery: true, waitForCompletion: true, retryRateLimit: true });
  assert.equal(await texts(response), '她转身，推门出去。');
  assert.equal(h.requests.length, 3);
  assert.deepEqual(h.requests[2].messages.slice(0, -1), h.requests[1].messages.slice(0, -1));
  assert.equal(h.requests[2].messages.at(-2).content, '她转身，');
  assert.match(h.requests[2].messages.at(-1).content, /^上一段回复[\s\S]*\(System: Strictly maintain/);
  assert.equal(h.reports.at(-1).continuations, 1);
  assert.equal(h.reports.at(-1).apologyRetries, 1);
});

test('a short apology formed across a continuation restarts the turn from its original context', async () => {
  const packets = [choice('很遗憾，我无法', 'length'), choice('生成这段内容。', 'stop'), choice('她继续往前走。', 'stop')];
  const h = harness((_body, count) => quickRetry(sse([packets[count - 1]])));
  const response = await h.dispatch({ recovery: true, waitForCompletion: true, retryRateLimit: true });
  assert.equal(await texts(response), '她继续往前走。');
  assert.equal(h.requests.length, 3);
  assert.equal(h.requests[2].messages.length, h.requests[0].messages.length);
  assert.match(h.requests[2].messages.at(-1).content, /^继续\n\n\(System: Strictly maintain/);
  assert.equal(h.reports.at(-1).apologyRetries, 1);
});

test('an explicit upstream stop or a disabled retry switch does not trigger short-apology recovery', async () => {
  for (const [finish, enabled, expected] of [['content_filter', true, 'filtered'], ['stop', false, 'complete']]) {
    const h = harness(() => sse([choice('我无法生成。', finish)]));
    await h.dispatch({ retryRateLimit: enabled, recovery: true });
    assert.equal(h.requests.length, 1);
    assert.equal(h.reports.at(-1).outcome, expected);
    assert.equal(h.reports.at(-1).apologyRetries, undefined);
  }
});

test('empty replies retry, then successive truncations append visible new text and settle only when complete', async () => {
  const expected = ['<story_scene>早晨', '起了雾。', '她推开门。</story_scene>'];
  let allowFinal, ready;
  const final = new Promise(resolve => { allowFinal = resolve; });
  const beforeFinal = new Promise(resolve => { ready = resolve; });
  const h = harness(async (_body, count) => {
    if (count === 1) return sse([{ ...ending('stop'), usage: { completion_tokens: 10 } }]);
    if (count === 4) { ready(); await final; }
    return sse([choice(expected[count - 2], count === 4 ? 'stop' : 'length')]);
  });
  let returned = false;
  const pending = h.dispatch({ recovery: true, retryEmpty: true, waitForCompletion: true, affinity: h.engine })
    .then(response => { returned = true; return texts(response); });
  await beforeFinal;
  assert.equal(returned, false);
  assert.equal(h.settled.length, 0);
  allowFinal();
  assert.equal(await pending, expected.join(''));
  assert.equal(h.requests.length, 4);
  assert.equal(h.reports.at(-1).continuations, 2);
  assert.deepEqual(h.settled, [{ text: expected.join(''), intermediate: false }]);
});

test('a repeated continuation becomes a manually recoverable draft instead of a second chat message', async () => {
  const h = harness(() => sse([choice('这句会重复。', 'length')]));
  await assert.rejects(h.dispatch({ recovery: true, waitForCompletion: true }), /接写未产生/);
  assert.equal(h.requests.length, 2);
  assert.equal(h.reports.at(-1).partialText, '这句会重复。');
  assert.equal(h.reports.at(-1).recovered, false);
});

test('finish_reason allows later native usage and [DONE] completes without waiting for socket closure', async () => {
  let upstream, canceled = false;
  const response = new Response(new ReadableStream({
    start(controller) { upstream = controller; },
    cancel() { canceled = true; },
  }));
  const bytes = new TextEncoder();
  let settled = false;
  const pending = readReply(response, true, undefined, { terminalGraceMs: 2 })
    .then(wire => { settled = true; return wire; });
  upstream.enqueue(bytes.encode(event(choice('完成。', 'stop'))));
  await new Promise(resolve => setTimeout(resolve, 15));
  const remainedOpen = !settled;
  if (remainedOpen) upstream.enqueue(bytes.encode(event({ usage: { completion_tokens: 73 } }) + 'data: [DONE]\n\n'));
  const wire = await pending;
  assert.equal(remainedOpen, true);
  assert.equal(canceled, true);
  const detail = inspectReply(wire, response);
  assert.equal(detail.outcome, 'complete');
  assert.equal(detail.metadata.outputTokens, 73);
});

test('usage dashboard observes split stream receipts without requesting additional chunks or changing frames', async () => {
  const packets = [{ type:'message_start', message:{ usage:{ input_tokens:203 } } }, choice('你好', 'stop'),
    { type:'message_delta', usage:{ output_tokens:4 } }];
  const h = harness(() => sse(packets));
  const returned = await h.dispatch({ diagnose:true });
  assert.equal(await returned.text(), await sse(packets).text());
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].stream_options, undefined);
  assert.equal(h.reports.at(-1).inputTokens, 203);
  assert.equal(h.reports.at(-1).outputTokens, 4);
  assert.equal(h.reports.at(-1).totalTokens, undefined);
});

for (const usage of [undefined, { prompt_tokens:75, completion_tokens:7, total_tokens:82 }]) {
  test('continuation receipt is separate from the first call even when usage is ' + (usage ? 'partial or different' : 'missing'), async () => {
    const h = harness((_body, n) => sse(n === 1
      ? [choice('从前有一座山','length'),{usage:{prompt_tokens:40,completion_tokens:6,total_tokens:46}}]
      : [choice('，山里有座庙。','stop'),{usage}]));
    const response = await h.dispatch({recovery:true,diagnose:true});
    assert.equal(await texts(response),'从前有一座山，山里有座庙。');
    assert.equal(h.requests.length,2);
    assert.equal(h.reports.at(-1).inputTokens,usage?.prompt_tokens);
    assert.equal(h.reports.at(-1).outputTokens,usage?.completion_tokens);
    assert.equal(h.reports.at(-1).totalTokens,usage?.total_tokens);
  });
}

test('an open stream waits past observation-only deadlines and honors real cancellation', async () => {
  let canceled = false;
  const signal = new AbortController();
  const response = new Response(new ReadableStream({ cancel() { canceled = true; } }));
  let settled = false;
  const pending = readReply(response, true, undefined, { signal: signal.signal, firstByteMs: 2 })
    .then(wire => { settled = true; return wire; });
  await new Promise(resolve => setTimeout(resolve, 15));
  const remainedOpen = !settled;
  signal.abort();
  await pending;
  assert.equal(remainedOpen, true);
  assert.equal(canceled, true);
});

test('owned tool text is emitted as fragments before upstream ends when recovery is off', async () => {
  let remote;
  const upstream = new Response(new ReadableStream({ start(controller) { remote = controller; } }),
    { headers: { 'content-type': 'text/event-stream' } });
  const bytes = new TextEncoder();
  const h = harness(() => upstream);
  const response = await h.dispatch({ toolReply: true, progress: true });
  const reader = response.body.getReader();
  try {
    remote.enqueue(bytes.encode(event(tool('{"text":"她推开'))));
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /她推开/);
    assert.doesNotMatch(first, /tool_calls|MieMie/);
    remote.enqueue(bytes.encode(event(tool('门。"}')) + event(ending('tool_calls')) + 'data: [DONE]\n\n'));
    remote.close();
    let remainder = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      remainder += new TextDecoder().decode(chunk.value);
    }
    assert.match(remainder, /门。/);
    assert.equal(h.reports.at(-1).toolBuffered, false);
  } finally { await reader.cancel(); }
});

test('native Claude tool replies preserve native request selection and restore plain text', async () => {
  const h = harness(() => Response.json({ content: [{ type: 'tool_use', name: 'MieMie_reply', input: { text: '收到了。' } }],
    stop_reason: 'tool_use', choices: [{ message: { content: '' } }] }));
  const body = await (await h.dispatch({ toolReply: true }, { chat_completion_source: 'claude', stream: false })).json();
  assert.equal(h.requests[0].tool_choice, 'auto');
  assert.equal(body.choices[0].message.content, '收到了。');
  assert.deepEqual(body.content, [{ type: 'text', text: '收到了。' }]);
  assert.equal(body.stop_reason, 'end_turn');
});

test('automatic coexistence keeps external tool definitions and native outputs without replaying them', async () => {
  const external = { type: 'function', function: { name: 'find_lore' } };
  const returnedTool = { id: 'call_external', type: 'function', function: { name: 'find_lore', arguments: '{}' } };
  const ownTool = toolCompletion('她走进了门。').choices[0].message.tool_calls[0];
  const h = harness(() => Response.json({ choices: [{ finish_reason: 'tool_calls', message: {
    content: null, tool_calls: [returnedTool, ownTool],
  } }] }));
  const body = await (await h.dispatch({ toolReply: true },
    { stream: false, tools: [external], tool_choice: 'auto' })).json();
  assert.deepEqual(h.requests[0].tools[0], external);
  assert.equal(h.requests[0].tools[1].function.name, 'MieMie_reply');
  assert.equal(h.requests[0].messages.at(-1).role, 'user');
  assert.equal(h.requests[0].tool_choice, 'auto');
  assert.equal(body.choices[0].message.content, '她走进了门。');
  assert.deepEqual(body.choices[0].message.tool_calls, [returnedTool]);
  assert.equal(body.choices[0].finish_reason, 'tool_calls');
  assert.equal(h.reports.at(-1).settingIssues, undefined);
  assert.equal(h.requests.length, 1);
});

test('tool coexistence keeps the original flow and reports the specific reason when it is incompatible', async () => {
  const tool = { type: 'function', function: { name: 'find_lore' } };
  const forced = { type: 'function', function: { name: 'find_lore' } };
  for (const [config, reason] of [[{ chat_completion_source: 'custom', tool_choice: 'auto' }, /自定义 API/],
    [{ tool_choice: forced }, /已指定本轮的工具选择方式/]]) {
    const h = harness(() => Response.json(message('酒馆原有流程的回复。')));
    const response = await h.dispatch({ toolReply: true, diagnose: true }, { ...config, stream: false, tools: [tool] });
    assert.equal((await response.json()).choices[0].message.content, '酒馆原有流程的回复。');
    assert.deepEqual(h.requests[0].tools, [tool]);
    assert.deepEqual(h.requests[0].tool_choice, config.tool_choice);
    const issue = h.reports.at(-1).settingIssues.find(issue => issue.setting === '工具调用回复');
    assert.match(issue.problem, reason);
    assert.match(issue.solution, /酒馆原有的工具.*支持共用的连接/);
    assert.equal(h.requests.length, 1);
  }
});

test('a rejected mixed tool request reports the incompatibility without replaying the external tools', async () => {
  const h = harness(() => Response.json({ error: { message: 'This model does not support tool calling.' } }, { status: 400 }));
  const response = await h.dispatch({ toolReply: true, recovery: true },
    { stream: false, tools: [{ type: 'function', function: { name: 'find_lore' } }] });
  assert.equal(response.status, 400);
  assert.equal(h.requests.length, 1);
  const issue = h.reports.at(-1).settingIssues.find(issue => issue.setting === '工具调用回复');
  assert.match(issue.problem, /拒绝了带有咩咩和其他工具的请求/);
  assert.match(issue.solution, /关闭【工具调用回复】/);
  assert.equal(issue.blocking, true);
});

test('encoded tool continuations merge decoded text without double-decoding the delivered reply', async () => {
  const first = '"\\u4f60';
  const h = harness((_body, count) => count === 1
    ? sse([tool(JSON.stringify({ text: first })), ending('length')])
    : sse([tool(JSON.stringify({ text: '"\\u597d"' })), ending('tool_calls')]));
  const response = await h.dispatch({ recovery: true, waitForCompletion: true, toolReply: true, reply: 'encoded' });
  assert.equal(await texts(response), '你好');
  assert.equal(h.requests.length, 2);
});

test('progress-only observation preserves native bytes and reports an early EOF', async () => {
  const h = harness(() => sse([choice('正文开头')], false));
  const response = await h.dispatch({ progress: true, diagnose: true });
  assert.equal(await texts(response), '正文开头');
  assert.equal(h.requests.length, 1);
  assert.equal(h.reports.at(-1).outcome, 'interrupted');
});

test('canceling buffered recovery while reading leaves the received prefix in the notification', async () => {
  const reports = [];
  const h = harness(() => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(event(choice('已经收到的开头')))); },
  }), { headers: { 'content-type': 'text/event-stream' } }));
  await assert.rejects(h.dispatch({ progress: true, recovery: true, waitForCompletion: true, onReport: report => {
    reports.push(report);
    if (report.phase === 'receiving') queueMicrotask(report.cancelWait);
  } }), { name: 'AbortError' });
  assert.equal(h.requests.length, 1);
  assert.equal(reports.at(-1).outcome, 'canceled');
  assert.equal(reports.at(-1).partialText, '已经收到的开头');
});

test('tool preview accepts fragmented JSON whitespace before a reply and exposes only its text property', () => {
  const {createToolPreview} = require('../.test-build/reply-tool-stream.js');
  const stream = createToolPreview(['answer']);
  const packet = s => ({choices:[{delta:{tool_calls:[{index:0,function:{name:'answer',arguments:s}}]}}]});
  for (const fragment of [' '.repeat(300),' {','\t'.repeat(150),'"te','xt"', ' \n'.repeat(200), ':', ' '.repeat(300)]) assert.equal(stream(packet(fragment)), '');
  assert.equal(stream(packet('"第一段')), '第一段');
  assert.equal(stream(packet('第二段"}')), '第一段第二段');
  const foreign = createToolPreview(['answer']);
  assert.equal(foreign(packet('{"extra":"不得当作正文","text":"正文"}')), '');
});

test('long unstructured error diagnostics retain capability and routing facts at the end', async () => {
  const prefix = 'Additional upstream diagnostic. '.repeat(180);
  for (const [status, message, flag, expected] of [
    [400, 'tool_choice is not supported', 'forcedToolRejected', true],
    [422, 'This model does not support tools', 'toolsRejected', true],
    [503, 'No providers available', 'routingUnavailable', true],
    [404, 'No endpoints found matching your data policy', 'routingUnavailable', false],
  ]) {
    const response = new Response(prefix + message, { status });
    const wire = await readReply(response, false);
    assert.equal(inspectReply(wire, response)[flag], expected);
  }
});

test('routing compares the whole reported model and request, including a suffix beyond 120 characters', async()=>{
  const common='testmodel'.repeat(88);
  const id='gen-'+('1'.repeat(400));
  const h=harness(()=>Response.json({...message('正文。'),model:common+'b',provider:'test-model',id}));
  const response=await h.dispatch({diagnose:true,pinProvider:true},{stream:false,chat_completion_source:'openrouter',provider:['test-model'],model:common+'a'});
  assert.equal((await response.json()).choices[0].message.content,'正文。');
  const report=h.reports.at(-1);
  assert.equal(report.requestedModel,common+'a');
  assert.equal(report.reportedModel,common+'b');
  assert.equal(report.generationId,id);
  assert.equal(report.routingVerification.model,'different');
  assert.equal(h.requests.length,1);
});

for (const stream of [false,true]) test('passive notification preserves the native stop rejection while awaiting '+(stream?'SSE':'JSON'),async()=>{
  const controller=new AbortController();
  let requested;
  const started=new Promise(resolve=>{requested=resolve;});
  const h=harness((_body,_n,init)=>new Promise((_,reject)=>{
    assert.equal(init.signal,controller.signal);
    init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});
    requested();
  }));
  const pending=h.dispatch({progress:true},{stream},controller.signal);
  await started;
  controller.abort('Clicked stop button');
  await assert.rejects(pending,e=>e===controller.signal.reason);
  assert.equal(h.requests.length,1);
  assert.equal(h.reports.some(event=>event.outcome==='error'),false);
});

test('notification redaction preserves a numeric provider error for the lobby without leaking upstream text', async () => {
  const privateText = 'Authorization: Bearer secret-anon-http-only';
  for(const [status,inner,expected] of [[524,524,524],[502,'PRIVATE-TOKEN',502],[400,429,429],[524,null,524],[200,'524',524],[200,'private-code',undefined]]){
    const h = harness(() => Response.json({error:{message:privateText,code:inner}}, {status}));
    const r=await h.dispatch({ progress:true, retryEmpty:false, retryRateLimit:false }, {stream:false});
    const body=await r.json();
    assert.equal(r.status,status);
    assert.equal(body.error.code,expected);
    assert.doesNotMatch(JSON.stringify(body),/Bearer|secret-anon|PRIVATE-TOKEN|private-code/);
    assert.equal(h.requests.length,1);
  }
  const h=harness(()=>sse([choice('保留正文'),{error:{message:privateText,code:524}}]));
  const frames=await (await h.dispatch({progress:true})).text();
  assert.match(frames,/保留正文/);
  assert.match(frames,/"code":524/);
  assert.doesNotMatch(frames,/Bearer|secret-anon/);
});

for (const retry of [false, true]) for (const stream of [false, true]) {
  test('confirmed gateway must not replace or delay a successful reply with stale status, retry=' + retry + ' stream=' + stream, async () => {
    const body = { ...localGatewayBody, stream, custom_url: 'https://receipt-' + Number(retry) + Number(stream) + '.example/v1' };
    const lookups = [];
    const h = harness(() => stream ? sse([{choices:[{delta:{content:'完整正文'},finish_reason:'stop'}]}]) :
      Response.json(message('完整正文')), (_url, init) => {
      const {query} = slotStatus(init);
      lookups.push(query);
      return Response.json({miemie_retry:query === 'capabilities' ? {protocol:'miemie-retry-v1'} :
        {state:'stopped',error:{code:429,type:'insufficient_quota'}}});
    });
    const result = await h.dispatch({progress:true,retryRateLimit:retry},body,undefined,async()=>{
      const observed = await h.nativeFetch('/api/backends/chat-completions/status',{method:'POST',body:JSON.stringify({
        ...body, custom_include_headers:'[{"X-MieMie-Retry-Query":"capabilities"}]'})});
      await observed.json();
    });
    assert.equal(result.status,200);
    assert.equal(stream ? await texts(result) : (await result.json()).choices[0].message.content,'完整正文');
    assert.deepEqual(lookups,['capabilities']);
    assert.equal(h.requests.length,1);
  });
}

test('notice-only generation does not refresh an expired gateway probe on the send path', async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,12)});
  const body = {...localGatewayBody, custom_url:'https://expired.example/v1'};
  const calls=[];
  const h=harness(()=>Response.json(message('直达')),(_url,init)=>{
    calls.push(slotStatus(init).query);
    return Response.json({miemie_retry:{protocol:'miemie-retry-v1'}});
  });
  const result=await h.dispatch({progress:true},body,undefined,async()=>{
    const observed=await h.nativeFetch('/api/backends/chat-completions/status',{method:'POST',body:JSON.stringify({
      ...body,custom_include_headers:'[{"X-MieMie-Retry-Query":"capabilities"}]'})});
    await observed.json();
    t.mock.timers.tick(180000);
  });
  assert.equal((await result.json()).choices[0].message.content,'直达');
  assert.deepEqual(calls,['capabilities']);
  assert.equal(h.requests[0].custom_include_headers,undefined);
  assert.equal(h.requests.length,1);
});

test('a confirmed gateway cannot turn a native failure into a different error with notifications alone', async () => {
  const body = {...localGatewayBody, custom_url:'https://actual-error.example/v1'};
  const calls=[];
  const h=harness(()=>Response.json({error:{message:'service unavailable'}},{status:503}),(_url,init)=>{
    const {query}=slotStatus(init);
    calls.push(query);
    return Response.json({miemie_retry:query==='capabilities'?{protocol:'miemie-retry-v1'}:
      {state:'stopped',error:{code:429,type:'insufficient_quota'}}});
  });
  const result=await h.dispatch({progress:true},body,undefined,async()=>{
    const observed=await h.nativeFetch('/api/backends/chat-completions/status',{method:'POST',body:JSON.stringify({
      ...body,custom_include_headers:'[{"X-MieMie-Retry-Query":"capabilities"}]'})});
    await observed.json();
  });
  assert.equal(result.status,503);
  assert.equal(h.reports.at(-1).httpStatus,503);
  assert.deepEqual(calls,['capabilities']);
  assert.equal(h.requests.length,1);
});

for (const phase of ['late status','user stop','progress still pending']) {
  test('confirmed retry gateway uses the actual terminal response and request lifetime, '+phase,async()=>{
    const statusStarted=Promise.withResolvers();
    const cancel=new AbortController();
    const calls=[];
    let generationReturned=false, abandonedProgress=false, stopped=false;
    const h=harness(async()=>{
      if(phase==='progress still pending')await statusStarted.promise;
      generationReturned=true;
      return Response.json({error:{message:'Internal Server Error'}});
    },async(_url,init)=>{
      const {query}=slotStatus(init);
      if(query==='capabilities')return Response.json({miemie_retry:{protocol:'miemie-retry-v1'}});
      calls.push(query);
      statusStarted.resolve();
      if (phase==='user stop'||!generationReturned) {
        const progress=!generationReturned;
        return new Promise((_ok,fail)=>{
          init.signal.addEventListener('abort',()=>{
            if(progress)abandonedProgress=true;
            else stopped=true;
            fail(init.signal.reason);
          },{once:true});
        });
      }
      if(phase==='late status'){
        await new Promise(ok=>setTimeout(ok,1450));
        init.signal.throwIfAborted();
      }
      return Response.json({miemie_retry:{state:'stopped',error:{type:'insufficient_quota',code:429,retry_after:'25'}}});
    });
    const result=h.dispatch({retryRateLimit:true},{...localGatewayBody,custom_url:'https://'+phase.replaceAll(' ','-')+'.example/v1'},cancel.signal);
    if(phase==='user stop'){
      await statusStarted.promise;cancel.abort();
      const stoppedByCaller=stopped;
      await assert.rejects(result,{name:'AbortError'});
      assert.equal(stoppedByCaller,true);
    }else{
      const response=await result;
      assert.equal(response.status,429);
      assert.equal(response.headers.get('retry-after'),'25');
      assert.equal((await response.json()).error.type,'insufficient_quota');
      if(phase==='progress still pending')assert(abandonedProgress);
    }
    assert.equal(h.requests.length,1);
    assert.equal(calls.length,phase==='progress still pending'?2:1);
    assert.equal(new Set(calls).size,1);
  });
}

test('user stop during discovery aborts only that probe without caching the channel as unavailable', async () => {
  const started = Promise.withResolvers(), caller = new AbortController();
  let attempts = 0, firstSignal;
  const h = harness(() => Response.json(message('完成')), async (_input, init) => {
    assert.equal(slotStatus(init).query,'capabilities');
    if (++attempts === 1) {
      firstSignal = init.signal;
      started.resolve();
      return new Promise((_ok, fail) => init.signal.addEventListener('abort', () => fail(init.signal.reason), {once:true}));
    }
    return Response.json({miemie_retry:{protocol:'miemie-retry-v1'}});
  });
  const body = {...localGatewayBody,custom_url:'https://discovery-cancel.example/v1'};
  const first = h.dispatch({retryRateLimit:true},body,caller.signal);
  await started.promise;
  caller.abort();
  const aborted = firstSignal.aborted;
  await assert.rejects(first,{name:'AbortError'});
  assert.equal(aborted,true);
  assert.equal(h.requests.length,0);
  assert.equal((await h.dispatch({retryRateLimit:true},body)).status,200);
  assert.equal(attempts,2);
  assert.equal(h.requests.length,1);
});

for (const waitForCompletion of [false, true]) {
  test('continuation removes one long repeated suffix without changing new text, buffered=' + waitForCompletion, async () => {
    const overlap = Array.from({ length: 105 }, (_, i) => '第' + i + '章，窗外的雪又落了下来。\n').join('');
    const first = '<story_scene>清晨，街上还没有人。' + overlap;
    const tail = '她推开了门。\u{1f340}</story_scene>';
    const h = harness((_, n) => sse([choice(n === 1 ? first : overlap + tail, n === 1 ? 'length' : 'stop')]));
    const response = await h.dispatch({ recovery: true, waitForCompletion, affinity: h.engine });
    const recovered = await texts(response);
    assert.equal(h.requests.length, 2);
    assert.equal(recovered.length, (first + tail).length);
    assert.equal(recovered, first + tail);
    assert.equal(h.reports.at(-1).continuations, 1);
    assert.deepEqual(h.settled, [{ text: first + tail, intermediate: false }]);
  });
}
test('continuation resolves repeated anchors and preserves unrelated or ambiguous short text', () => {
  const { joinReply } = require('../.test-build/reply-reliability.js');
  const repeated = '上一章的第一行还在这里。'.repeat(5000);
  const suffix = repeated + '结尾字';
  assert.equal(joinReply('原文' + suffix, suffix + '后续') === '原文' + suffix + '后续', true);
  assert.equal(joinReply('原文' + repeated + '甲', repeated + '乙') === '原文' + repeated + '甲' + repeated + '乙', true);
  assert.equal(joinReply('正说着，再见，', '再见，他轻轻说。'), '正说着，再见，再见，他轻轻说。');
  assert.equal(joinReply('原文' + suffix, suffix), undefined);
});
