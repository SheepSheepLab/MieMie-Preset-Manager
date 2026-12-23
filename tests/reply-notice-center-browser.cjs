// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium, webkit } = require(process.env.MIEMIE_PLAYWRIGHT || 'playwright');

const compiled = process.env.MIEMIE_PRESET_NOTICE_FIXTURE || path.resolve(__dirname, '../.test-build');
const hub = process.env.MIEMIE_HUB_SOURCE || path.resolve(__dirname, '../../hub-2027.1.0-notice-candidate');
const sources = fs.readdirSync(compiled).filter(file => file.endsWith('.js')).map(file => {
  const name = './' + file.replace(/\.js$/, '');
  return `modules[${JSON.stringify(name)}] = (exports, require) => { ${fs.readFileSync(path.join(compiled, file), 'utf8')}\n };`;
});
const fixture = `
  import {createNotificationCenter} from '/hub/notification-center.js';
  import {createNotificationView} from '/hub/notification-view.js';
  const modules = {}, cache = {};
  ${sources.join('\n')}
  function load(name) {
    if (!cache[name]) { const exports = cache[name] = {}; modules[name](exports, load); }
    return cache[name];
  }
  const {mountReplyNotice} = load('./reply-notice');
  const center = createNotificationCenter();
  const notificationView = createNotificationView({host:document, foregroundShell:document.getElementById('sheld'), center});
  const simultaneousViews = [];
  center.subscribe(() => simultaneousViews.push([...document.querySelectorAll('.mm-notice-apps .mm-notice-custom')]
    .filter(card => card.shadowRoot?.querySelector('.mm-reply-dashboard')).length));
  let active = false, director = false, valid = false, sendOriginal = false, displayedOriginal = false, swapPending = false;
  let scope = 'chat-a', report, owner, enabled = true;
  const features = {toolReply:{mode:'多工具',observable:true}, autoRetry:{}, lowThinking:{observable:true},
    pinProvider:{}, affinity:{}, status:{}, worldReport:{}, tagIsolation:{}, input:{mode:'Unicode 转义'}, reply:{mode:'Unicode 转义'}};
  let epochs = {};
  const allFeatures = {...features};
  let staleReport, staleAction;
  const listeners = new Set(), changed = () => { for (const listener of listeners) listener(); };
  window.calls = {send:0, redo:0, cancel:0, swap:0};
  const notice = mountReplyNotice(document, {
    lastReply: () => report,
    noticeScope: () => scope,
    notificationEnabled: () => enabled,
    noticeConfiguration: () => ({main:{source:'openrouter'}, polisher:{enabled:active}, director:{enabled:director}, features, epochs}),
    onReplyChange: listen => { listeners.add(listen); return () => listeners.delete(listen); },
    noticeActions: () => active ? {
      active, mode:'translate', sendOriginal, displayedOriginal, canViewOriginal:valid && !swapPending,
      setSendOriginal(next) { sendOriginal = next; window.calls.send++; changed(); return true; },
      redo:valid ? async () => { window.calls.redo++; } : undefined,
      swap:valid && !swapPending ? async () => {
        swapPending = true; changed();
        await new Promise(resolve => setTimeout(resolve, 25));
        displayedOriginal = !displayedOriginal; swapPending = false; window.calls.swap++; changed();
      } : undefined,
    } : {},
  }, ${JSON.stringify('data:image/png;base64,' + fs.readFileSync(path.resolve(__dirname, '../assets/preset-manager-icon.png')).toString('base64'))});
  window.fixture = {
    connect() { owner = center.registerSource({id:'miemie.preset-manager', label:'咩咩预设管理', accent:'#E8BB70'}); notice.setHubNoticeSource(owner); },
    detach() { notice.setHubNoticeSource(null); owner.dispose(); },
    disconnect() { owner.dispose(); notificationView.destroy(); center.dispose(); notice.setHubNoticeSource(null); },
    enable(on) { enabled = on; changed(); },
    activate(value, result = false) { if (active !== value) epochs = {...epochs,polisher:(epochs.polisher || 0) + 1}; active = value; valid = result; changed(); },
    director(value) { if (director !== value) epochs = {...epochs,director:(epochs.director || 0) + 1}; director = value; changed(); },
    toggle(key, value) { features[key] = value ? allFeatures[key] : undefined; epochs = {...epochs,[key]:(epochs[key] || 0) + 1}; changed(); },
    toolMode(mode) { allFeatures.toolReply.mode = mode; changed(); },
    store() { staleReport = report; staleAction = owner && center.getSnapshot().groups[0].entries.find(entry => entry.actions.length)?.actions.find(action => action.label === '发送原文'); },
    useStale() { staleAction?.run(); report = staleReport; changed(); },
    settleOld(result) { report = {...staleReport, ...result, noticeFinal:true, phase:undefined, cancelWait:undefined}; changed(); },
    scopeOnly() { scope = 'chat-c'; report = undefined; changed(); },
    resetReport() { report = undefined; changed(); },
    changeScope() { scope = 'chat-b'; valid = false; report = undefined; changed(); },
    show(input) { report = {...input, noticeEpochs:epochs, cancelWait:input.phase ? () => window.calls.cancel++ : undefined}; changed(); },
    snapshot: () => center.getSnapshot(),
    history: () => Object.keys(localStorage).filter(key => key.startsWith('miemie_preset_manager_reply_notice_v2:')).map(key => JSON.parse(localStorage.getItem(key))),
    maximumViews: () => Math.max(0, ...simultaneousViews),
    dispose() { notice.dispose(); },
  };
  window.fixture.connect();
`;

async function openFixture(page) {
    await page.route('https://notification.test/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/fixture.js') return route.fulfill({contentType:'text/javascript', body:fixture});
      if (url.pathname.startsWith('/hub/')) return route.fulfill({contentType:'text/javascript', path:path.join(hub, 'src', path.basename(url.pathname))});
      if (url.pathname === '/notifications.css') return route.fulfill({contentType:'text/css', path:path.join(hub, 'assets/notification-center.css')});
      return route.fulfill({contentType:'text/html; charset=utf-8', body:`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/notifications.css"><style>:root{--topBarBlockSize:43px;--bottomFormBlockSize:44px}body{margin:0;color:#eee5fb;background:#14101c;font:14px system-ui}#top-settings-holder{height:43px;background:#221a31;padding-inline:20px;display:flex;align-items:center}#sheld{position:fixed;inset:43px 0 0;max-width:800px;margin:auto;padding:32px 16px}#chat p{padding:24px 20px;border:1px solid #58466966;border-radius:10px;background:#221a31}</style><header id="top-settings-holder">咩咩 · 本地验收</header><main id="sheld"><div id="chat"><p>本地验收聊天 · 合成内容</p><p>窗外的雨停了，门口的路灯逐渐明亮。</p></div></main><script type="module" src="/fixture.js"></script>`});
    });
    await page.goto('https://notification.test/');
    await page.waitForFunction(() => !!window.fixture);
}

async function reviewPresetChips(engine, width) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({viewport:{width, height:720}, hasTouch:width < 500, reducedMotion:'reduce'});
    await openFixture(page);
    const panel = page.locator('.mm-notice-panel');
    await page.getByRole('button', {name:'打开通知中心'}).click();
    const section = panel.locator('.mm-reply-preset-tools');
    const ids = ['affinity','status','worldReport','tagIsolation','toolReply','autoRetry','lowThinking','pinProvider','input','reply'];

    async function singleLineChips(tools, count) {
      await tools.waitFor();
      const shapes = await tools.locator('[data-feature]').evaluateAll(chips => chips.map(chip => {
        const bounds = chip.getBoundingClientRect();
        const range = chip.ownerDocument.createRange();
        const walker = chip.ownerDocument.createTreeWalker(chip, NodeFilter.SHOW_TEXT);
        const lines = [];
        while (walker.nextNode()) {
          if (!walker.currentNode.textContent.trim()) continue;
          range.selectNodeContents(walker.currentNode);
          lines.push(...range.getClientRects());
        }
        return {id:chip.dataset.feature, height:bounds.height,
          fits:lines.length > 0 && lines.every(line => line.left >= bounds.left - 1 && line.right <= bounds.right + 1) &&
            Math.max(...lines.map(line => line.top)) < Math.min(...lines.map(line => line.bottom))};
      }));
      assert.equal(shapes.length, count);
      assert(shapes.every(chip => chip.fits && Math.abs(chip.height - shapes[0].height) < 1), JSON.stringify({width, shapes}));
      assert(await tools.evaluate(el => el.scrollWidth <= el.clientWidth + 1), `tools overflow horizontally at ${width}px`);
    }

    await page.evaluate(ids => ids.forEach(id => window.fixture.toggle(id, false)), ids);
    for (const [index, id] of ids.entries()) {
      await page.evaluate(id => window.fixture.toggle(id, true), id);
      await singleLineChips(section, index + 1);
    }
    for (const mode of ['单', '多']) {
      await page.evaluate(mode => window.fixture.toolMode(mode + '工具'), mode);
      const chip = section.locator('[data-feature=toolReply]');
      assert.match(await chip.innerText(), new RegExp('工具调用回复-' + mode + (width > 500 ? '工具$' : '(?:工具)?$')));
      assert.match(await chip.getAttribute('aria-label'), new RegExp('工具调用回复-' + mode + '工具'));
    }

    async function verifyNarrowPair(tools) {
      if (width !== 320) return;
      const [call, retry] = await Promise.all(['toolReply','autoRetry'].map(id => tools.locator('[data-feature=' + id + ']').boundingBox()));
      assert(call && retry && Math.abs(call.y - retry.y) < 1 && retry.x >= call.x + call.width);
    }
    await verifyNarrowPair(section);
    if (process.env.MIEMIE_NOTICE_SHOTS) await section.screenshot({path:path.join(process.env.MIEMIE_NOTICE_SHOTS, `hub-tools-${width}.png`)});

    await page.evaluate(() => window.fixture.show({notificationId:91, attempts:1, outcome:'rate-limit', phase:'retrying',
      retryReason:'rate-limit', retryRound:{attempt:2,maxAttempts:3}, turnStartedAt:Date.now(), waitingForTool:true,
      thinkingTokens:0, routing:'applied', routingVerification:{provider:'different'},
      settingIssues:[{setting:'世界运行报告引擎', blocking:false}]}));
    await singleLineChips(section, ids.length);
    const warning = section.getByText('世界运行报告引擎未能确认本轮变动，反复出现时可恢复该引擎的默认提示词。', {exact:true});
    await warning.waitFor();
    assert(await warning.evaluate(problem => !problem.closest('[data-feature]')));

    await page.evaluate(() => {
      window.fixture.director(true);
      window.fixture.show({notificationId:92, attempts:0, outcome:'unknown', phase:'retrying', workflowStage:'director',
        directorAttempts:127, workflowRetryReason:'tool-choice', turnStartedAt:Date.now()});
    });
    await singleLineChips(section, ids.length);
    assert.match(await section.locator('[data-feature=autoRetry]').innerText(), /重试 127 次/);
    assert.match(await section.innerText(), /接口不接受强制选择工具/);

    await page.evaluate(() => { window.fixture.activate(true); window.fixture.disconnect(); });
    const capsule = page.getByRole('region', {name:'咩咩预设管理通知'});
    await capsule.getByRole('button', {name:/查看本轮状态/}).click();
    const standalone = capsule.locator('.mm-reply-preset-tools');
    await singleLineChips(standalone, ids.length);
    await page.evaluate(() => window.fixture.resetReport());
    const trigger = capsule.getByRole('button', {name:/查看本轮状态/});
    if ((await trigger.getAttribute('aria-expanded')) === 'false') await trigger.click();
    await verifyNarrowPair(standalone);
    if (process.env.MIEMIE_NOTICE_SHOTS) await standalone.screenshot({path:path.join(process.env.MIEMIE_NOTICE_SHOTS, `standalone-tools-${width}.png`)});
    console.log(`Single-line preset tools and readable warning details verified in ${engine.name()} at ${width}px.`);
  } finally { await browser.close(); }
}

async function review(engine, width) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({viewport:{width, height:width > 500 ? 850 : 690}, hasTouch:width < 500, reducedMotion:'reduce'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await openFixture(page);
    const panel = page.locator('.mm-notice-panel');
    await page.getByRole('button', {name:'打开通知中心'}).click();
    await panel.waitFor();
    assert.doesNotMatch(await panel.textContent(), /预设任务与原文记录|查看记录/);
    const card = panel.getByRole('region', {name:'预设工具状态'});
    await card.getByText('主 API', {exact:true}).waitFor();
    assert.equal(await card.locator('[data-channel=polisher]').count(), 0);
    assert.equal(await card.locator('[data-channel=director]').count(), 0);
    assert.equal(await card.locator('[data-feature]').count(), 10);
    assert.equal(await panel.getByRole('heading', {name:'咩咩预设管理', exact:true}).count(), 1);
    assert.equal(await card.evaluate(el => getComputedStyle(el).borderLeftWidth), '0px');
    const columns = await card.locator('[data-channel=main]').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    assert.equal(columns, width > 500 ? 3 : 2);
    assert.equal(await card.getByRole('switch', {name:'发送原文'}).count(), 0);

    await page.evaluate(() => window.fixture.activate(true));
    const toggle = card.getByRole('switch', {name:'发送原文'});
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-checked'), 'true');
    assert.equal(await page.evaluate(() => window.calls.send), 1);
    const redo = card.getByRole('button', {name:'翻译最后回复'});
    const original = card.getByRole('button', {name:'查看原文'});
    assert.equal(await redo.isDisabled(), true);
    assert.equal(await original.isDisabled(), true);
    await card.getByText('当前轮次无可用结果').waitFor();

    await page.evaluate(() => window.fixture.activate(true, true));
    await redo.click();
    await original.click();
    const processed = card.getByRole('button', {name:'查看处理结果'});
    await processed.waitFor();
    assert.equal(await page.getByRole('dialog', {name:'本轮原文与处理结果'}).count(), 0);
    assert.equal(await panel.isVisible(), true);
    assert.equal(await page.evaluate(() => window.calls.redo), 1);
    assert.equal(await page.evaluate(() => window.calls.swap), 1);
    assert.equal(await processed.evaluate(node => node.getRootNode().activeElement === node), true);
    await processed.click();
    await original.waitFor();
    assert.equal(await page.evaluate(() => window.calls.swap), 2);
    await page.evaluate(() => {
      const old = window.fixture.snapshot().groups[0].entries[0].actions.find(action => action.label === '发送原文');
      window.fixture.changeScope();
      old.run();
    });
    assert.equal(await original.isDisabled(), true);
    assert.equal(await page.evaluate(() => window.calls.send), 1);

    await page.evaluate(() => window.fixture.director(true));
    await page.evaluate(() => window.fixture.show({notificationId:11, outcome:'unknown', attempts:2, phase:'retrying',
      workflowStage:'director', directorAttempts:2, turnStartedAt:Date.now() - 2000, workflowStartedAt:Date.now() - 1600, waitingSince:Date.now(),
      waitingUntil:Date.now() + 12000, retryReason:'rate-limit', workflowRetryReason:'rate-limit',
      retryRound:{attempt:2,maxAttempts:3}, requestedModel:'gpt-4o', thinkingTokens:0,
      directorAPI:{source:'openrouter', requestedModel:'google/gemini-2.5-pro', reportedModel:'gemini-2.5-pro', routing:'applied', httpStatus:429},
      failure:'https://private.invalid/secret', partialText:'私密流式标记'}));
    assert.equal(await card.count(), 1);
    await card.getByText('请求 OpenRouter · google/gemini-2.5-pro', {exact:true}).waitFor();
    await card.locator('[data-channel=director] .mm-reply-channel-problem').getByText(/HTTP 429.*自动重试/).waitFor();
    assert.match(await card.locator('[data-feature=lowThinking]').textContent(), /0\s*tokens/);
    await page.evaluate(() => window.fixture.toggle('autoRetry', false));
    assert.equal(await card.locator('[data-feature=autoRetry]').count(), 0);
    assert.doesNotMatch(await panel.textContent(), /第 2 次重试|等待重试|重试 2\/3/);
    await page.evaluate(() => window.fixture.toggle('lowThinking', false));
    assert.equal(await card.locator('[data-feature=lowThinking]').count(), 0);
    await page.waitForTimeout(550);
    assert.doesNotMatch(await card.textContent(), /tokens|低思考/);
    await page.evaluate(() => window.fixture.toggle('lowThinking', true));
    assert.match(await card.locator('[data-feature=lowThinking]').getAttribute('aria-label'), /仅启用/);
    assert.equal(await card.getByRole('heading', {name:'预设工具', exact:true}).count(), 1);
    for (const feature of ['好感度引擎','状态栏引擎','世界运行报告引擎','标签隔离'])
      assert.equal(await card.locator('.mm-reply-preset-tools').getByText(feature, {exact:true}).count(), 1);
    for (const key of ['toolReply','pinProvider','affinity','status','worldReport','tagIsolation','input','reply']) {
      await page.evaluate(key => window.fixture.toggle(key, false), key);
      assert.equal(await card.locator('[data-feature=' + key + ']').count(), 0);
      await page.evaluate(key => window.fixture.toggle(key, true), key);
    }
    const scroll = panel.locator('.mm-notice-apps .mm-notice-scroll');
    const stats = await scroll.evaluate(el => ({height:el.clientHeight, full:el.scrollHeight, scroll:getComputedStyle(el).overflowY}));
    assert(stats.height <= 320 && stats.full > stats.height && stats.scroll === 'auto', JSON.stringify(stats));
    await scroll.evaluate(container => { container.scrollTop = 0; });
    if (process.env.MIEMIE_NOTICE_SHOTS) await page.screenshot({path:path.join(process.env.MIEMIE_NOTICE_SHOTS, `hub-notice-top-${width}.png`)});
    const cancel = card.getByRole('button', {name:'取消本轮请求'});
    assert.equal(await panel.locator('.mm-notice-fixed-tasks').count(), 0);
    assert.equal(await panel.getByRole('progressbar').count(), 0);
    assert.equal(await panel.getByRole('button', {name:'取消本轮请求'}).count(), 1);
    await cancel.scrollIntoViewIfNeeded();
    await cancel.click();
    assert.equal(await page.evaluate(() => window.calls.cancel), 1);
    assert.equal(await panel.getByText(/private\.invalid|私密流式标记/).count(), 0);
    if (process.env.MIEMIE_NOTICE_SHOTS) await page.screenshot({path:path.join(process.env.MIEMIE_NOTICE_SHOTS, `hub-notice-${width}.png`)});
    await page.evaluate(() => {
      window.fixture.toggle('autoRetry', true);
      window.fixture.show({notificationId:11, outcome:'complete', attempts:1,
        noticeFinal:true, workflowStage:'polisher', workflowResult:'error', polisherAttempts:1, mainElapsedMs:2000,
        turnStartedAt:Date.now() - 2400, turnFinishedAt:Date.now(), workflowStartedAt:Date.now() - 400,
        requestedModel:'gpt-4o', source:'custom', httpStatus:200, polisherAPI:{source:'openrouter',httpStatus:401},
        toolBuffered:true, conversationStates:{affinity:true, status:true, worldReport:true},
        failure:'https://private.invalid/secret'});
    });
    assert.equal(await card.count(), 1, 'the terminal result does not inherit the live expanded card');
    await card.getByText('处理失败', {exact:true}).waitFor();
    await card.locator('[data-channel=main]').getByText('HTTP 200', {exact:true}).waitFor();
    await card.locator('[data-channel=polisher]').getByText('HTTP 401', {exact:true}).waitFor();
    await card.locator('[data-feature=autoRetry]').getByText('主 API · 重试 0 次', {exact:true}).waitFor();
    const applied = card.locator('[data-feature][data-status=applied]').filter({hasNotText: '重试 0 次'});
    assert.equal(await applied.count(), 4);
    assert.doesNotMatch((await applied.allTextContents()).join(' '), /已应用/);
    assert.doesNotMatch(await applied.evaluateAll(chips => chips.map(chip => chip.getAttribute('aria-label')).join(' ')), /已应用/);
    const result = panel.locator('.mm-notice-temporary');
    await result.waitFor();
    await result.getByText('润色失败', {exact:true}).waitFor();
    assert.equal(await result.getByRole('switch').count(), 0);
    assert.equal(await panel.getByRole('button', {name:'取消本轮请求'}).count(), 0);
    assert.equal(await page.evaluate(() => window.fixture.maximumViews()), 1,
      'one source never renders both a live task card and a panel');

    await page.evaluate(() => {window.fixture.store(); window.fixture.activate(false);});
    assert.equal(await card.locator('[data-channel=polisher]').count(), 0);
    assert.equal(await result.count(), 0, 'closing a workflow removes its existing result row');
    assert.equal(await panel.getByRole('switch', {name:'发送原文'}).count(), 0);
    await page.evaluate(() => {window.fixture.activate(true); window.fixture.useStale();});
    assert.equal(await page.evaluate(() => window.calls.send), 1);
    assert.equal(await card.getByText('处理失败', {exact:true}).count(), 0);
    assert.equal(await result.count(), 0);
    await page.evaluate(() => {
      window.fixture.toggle('autoRetry', true);
      window.fixture.show({notificationId:12, outcome:'rate-limit', attempts:0, phase:'retrying',
        workflowStage:'director', directorAttempts:3, workflowRetryReason:'rate-limit', turnStartedAt:Date.now()});
      window.fixture.store();
      window.fixture.toggle('autoRetry', false);
      window.fixture.settleOld({workflowStage:undefined, directorCompleted:true, attempts:1, outcome:'complete', httpStatus:200});
    });
    assert.equal(await result.count(), 0, 'an auxiliary recovery arriving after retry is switched off creates no notice');
    await page.evaluate(() => window.fixture.toggle('autoRetry', true));
    assert.equal(await result.count(), 0, 're-enabling retry does not replay an older recovery');
    assert.doesNotMatch(await panel.textContent(), /本轮回复已恢复|临时限流/);
    await page.evaluate(() => window.fixture.director(false));
    assert.equal(await card.locator('[data-channel=director]').count(), 0);
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.fixture.show({notificationId:13, outcome:'unknown', attempts:1, phase:'sending',
      turnStartedAt:Date.now(), estimateMs:12000, requestedModel:'fixture-main'}));
    const compactTask = page.locator('.mm-notice-progress:not([hidden]) .mm-notice-compact').first();
    const compactTime = compactTask.locator('.mm-reply-reading-time');
    await compactTime.waitFor();
    assert.equal((await compactTask.boundingBox()).height, 52);
    assert.match(await compactTime.textContent(), /^预计剩余 \d+ 秒$/);
    const initial = await compactTime.textContent();
    await compactTime.evaluate(el => {
      window.initialReadingNode = el;
      window.initialReadingContainer = el.parentElement.parentElement;
    });
    await page.waitForFunction(initial => window.initialReadingNode.textContent !== initial, initial);
    assert(await compactTime.evaluate(el => el === window.initialReadingNode && el.parentElement.parentElement === window.initialReadingContainer));
    if (process.env.MIEMIE_NOTICE_SHOTS) await page.screenshot({path:path.join(process.env.MIEMIE_NOTICE_SHOTS, `hub-compact-${width}.png`)});
    await page.evaluate(() => window.fixture.show({notificationId:13, outcome:'rate-limit', attempts:1, phase:'retrying',
      turnStartedAt:Date.now()-2000, waitingUntil:Date.now()+10000, retryRound:{attempt:1,maxAttempts:3},
      requestedModel:'fixture-main'}));
    assert.match(await compactTime.textContent(), /^\d+ 秒后重试$/);
    assert(await compactTime.evaluate(el => el === window.initialReadingNode));
    if (process.env.MIEMIE_NOTICE_SHOTS) await page.screenshot({path:path.join(process.env.MIEMIE_NOTICE_SHOTS, `hub-retry-${width}.png`)});
    await page.evaluate(() => window.fixture.show({notificationId:13, outcome:'unknown', attempts:1, phase:'sending',
      turnStartedAt:Date.now()-14000, estimateMs:12000, requestedModel:'fixture-main'}));
    assert.match(await compactTime.textContent(), /^已等待 \d+ 秒$/);
    await page.locator('.mm-notice-progress:not([hidden]) button').first().click();
    await panel.waitFor();
    assert.equal(await panel.getByRole('progressbar').count(), 0);
    assert.match(await card.locator('[data-feature=autoRetry]').getAttribute('aria-label'), /仅启用/);
    await page.evaluate(() => window.fixture.show({notificationId:13, outcome:'complete', attempts:1,
      noticeFinal:true, turnStartedAt:Date.now()-1000, turnFinishedAt:Date.now(), requestedModel:'fixture-main', httpStatus:200}));
    await card.locator('[data-channel=main]').getByText('已完成', {exact:true}).waitFor();
    await card.locator('[data-feature=autoRetry]').getByText('重试 0 次', {exact:true}).waitFor();
    assert.equal(await panel.getByRole('progressbar').count(), 0);
    assert.equal(await card.count(), 1);
    assert.equal(await result.count(), 0, 'an ordinary completion adds no temporary result');
    assert.equal(await page.evaluate(() => window.fixture.maximumViews()), 1);
    await page.evaluate(() => window.fixture.show({notificationId:14, outcome:'error', attempts:1, noticeFinal:true, httpStatus:503}));
    assert.equal(await result.count(), 1);
    const recordedIssue = result.locator('.mm-reply-problem-record p');
    await card.locator('[data-channel=main] .mm-reply-channel-problem').getByText(/HTTP 503/).waitFor();
    await recordedIssue.waitFor({state:'attached'});
    assert.equal(await recordedIssue.isVisible(), false, 'the same request has one expanded explanation');
    await page.evaluate(() => window.fixture.scopeOnly());
    await card.locator('[data-channel=main]').getByText('待机', {exact:true}).waitFor();
    assert.equal(await card.getByText('HTTP 503').count(), 0);
    await recordedIssue.waitFor();
    assert.match(await recordedIssue.textContent(), /HTTP 503/, 'older entries keep the full explanation');
    await page.evaluate(() => window.fixture.disconnect());
    const capsule = page.getByRole('region', {name:'咩咩预设管理通知'});
    await capsule.waitFor();
    assert.equal(await panel.count(), 0);
    assert.equal(await page.locator('.mm-turn-notice').count(), 0);
    const rect = await capsule.boundingBox();
    assert(Math.abs(rect.x + rect.width / 2 - width / 2) < 1 && rect.y >= 43 && rect.y < 60, JSON.stringify(rect));
    const standaloneStatus = capsule.getByRole('button', {name:/查看本轮状态/});
    const standaloneToggle = capsule.getByRole('switch', {name:'发送原文'});
    const standaloneRedo = capsule.getByRole('button', {name:'翻译最后回复'});
    const standaloneOriginal = capsule.getByRole('button', {name:'查看原文'});
    assert.equal(await standaloneStatus.getAttribute('aria-expanded'), 'false');
    assert.equal(await standaloneToggle.isVisible(), true, 'the switch is directly available before opening diagnostics');
    assert.equal(await standaloneRedo.isDisabled(), true);
    assert.equal(await standaloneOriginal.isDisabled(), true);
    if (width <= 390) {
      for (const button of [standaloneToggle, standaloneRedo, standaloneOriginal]) {
        const box = await button.boundingBox();
        assert(box && box.width >= 44 && box.height >= 44, JSON.stringify(box));
      }
    }
    const sendCalls = await page.evaluate(() => window.calls.send);
    const before = await standaloneToggle.getAttribute('aria-checked');
    await standaloneToggle.click();
    assert.notEqual(await standaloneToggle.getAttribute('aria-checked'), before);
    assert.equal(await page.evaluate(() => window.calls.send), sendCalls + 1);
    await page.evaluate(() => window.fixture.activate(true, true));
    const redoCalls = await page.evaluate(() => window.calls.redo);
    await standaloneRedo.click();
    assert.equal(await page.evaluate(() => window.calls.redo), redoCalls + 1);
    await standaloneOriginal.click();
    const standaloneProcessed = capsule.getByRole('button', {name:'查看处理结果'});
    await standaloneProcessed.waitFor();
    assert.equal(await page.getByRole('dialog', {name:'本轮原文与处理结果'}).count(), 0);
    assert.equal(await standaloneStatus.getAttribute('aria-expanded'), 'false');
    assert.equal(await standaloneProcessed.evaluate(node => document.activeElement === node), true);
    await standaloneProcessed.click();
    assert.equal(await standaloneOriginal.evaluate(node => document.activeElement === node), true);
    await standaloneOriginal.evaluate(el => {window.standaloneOriginalNode = el;});
    await standaloneStatus.click();
    await capsule.getByText('主 API', {exact:true}).waitFor();
    for (const button of [standaloneToggle, standaloneRedo, standaloneOriginal, standaloneStatus])
      assert.equal(await button.count(), 1);
    assert.equal(await standaloneOriginal.evaluate(el => el === window.standaloneOriginalNode), true);
    assert.equal(await capsule.locator('.mm-reply-capsule-details .mm-reply-controls').count(), 0);
    assert((await capsule.boundingBox()).height <= 320);
    if (process.env.MIEMIE_NOTICE_SHOTS) await page.screenshot({path:path.join(process.env.MIEMIE_NOTICE_SHOTS, `standalone-notice-${width}.png`)});
    await page.evaluate(() => window.fixture.activate(false));
    await capsule.waitFor({state:'detached'});
    await page.evaluate(() => window.fixture.dispose());
    assert.deepEqual(errors, []);
    console.log(`Notification group, scroll, direct body switching and fallback passed in ${engine.name()} at ${width}px.`);
  } finally { await browser.close(); }
}

async function reviewMotion(engine, width, reducedMotion, standalone) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({viewport:{width,height:700}, reducedMotion});
    await openFixture(page);
    if (standalone) await page.evaluate(() => window.fixture.detach());
    const capsule = standalone ? page.locator('.mm-reply-standalone-anchor') : page.locator('.mm-notice-progress-list > .mm-notice-compact[data-preset-task]');
    const reading = capsule.locator('.mm-reply-reading[data-progress]');
    const track = reading.locator('.mm-reply-progress');
    const fill = reading.locator('.mm-reply-fill');
    const time = reading.locator('.mm-reply-reading-time');
    const title = reading.locator('.mm-reply-reading-title');
    const running = id => ({notificationId:id, outcome:'unknown', attempts:1, phase:'sending', turnStartedAt:Date.now() - 1000, estimateMs:15000});
    const run = id => page.evaluate(report => window.fixture.show(report), running(id));
    const end = (id, outcome, facts = {}) => page.evaluate(report => {
      const started = performance.now();
      window.fixture.show(report);
      return started;
    }, {
      notificationId:id, noticeFinal:true, outcome, attempts:1, turnFinishedAt:Date.now(), ...facts,
    });
    const removed = async (started, approvedMs) => {
      const mark = await page.waitForFunction(standalone => {
        const visible = standalone ? document.querySelector('.mm-reply-standalone-anchor .mm-reply-reading[data-progress]') :
          window.fixture.snapshot().tasks.length;
        return visible ? false : performance.now();
      }, standalone);
      const elapsed = await mark.jsonValue() - started;
      assert(elapsed >= approvedMs - 45 && elapsed <= approvedMs + 95,
        `task removal after ${Math.round(elapsed)}ms, expected ${approvedMs}ms before owner exit`);
    };
    const snapshot = () => page.evaluate(() => {
      const {tasks, groups, unread} = window.fixture.snapshot();
      return { tasks:tasks.map(task => task.id), notices:groups.flatMap(group => group.entries).filter(entry => entry.kind === 'temporary').map(entry => entry.title),
        history:window.fixture.history().map(item => item.title), unread };
    });
    const rect = async element => element.boundingBox();
    await run(41);
    await track.waitFor();
    const icon = reading.locator('.mm-reply-reading-icon');
    const iconHash = crypto.createHash('sha256').update(Buffer.from((await icon.getAttribute('src')).split(',')[1], 'base64')).digest('hex');
    assert.equal(iconHash, crypto.createHash('sha256').update(fs.readFileSync(path.resolve(__dirname, '../assets/preset-manager-icon.png'))).digest('hex'));
    const [outer, avatar, heading, rail, meta] = await Promise.all([reading, icon, title, track, time].map(rect));
    assert(Math.abs(outer.height - 52) < .5);
    assert(Math.abs(avatar.width - 32) < .5, 'progress uses the approved 32px product icon');
    assert(Math.abs(rail.height - 3) < .5);
    assert(Math.abs(rail.x - heading.x) <= .5 && rail.x >= avatar.x + avatar.width + 7);
    assert(rail.y > heading.y && heading.x + heading.width <= meta.x);
    if (standalone) assert.equal(await capsule.evaluate(node => getComputedStyle(node).borderLeftWidth), '0px');

    await page.evaluate(() => window.fixture.show({notificationId:41,outcome:'rate-limit',attempts:1,phase:'retrying',
      httpStatus:429, turnStartedAt:Date.now() - 2000, waitingUntil:Date.now() + 10000, retryReason:'rate-limit', retryRound:{attempt:1,maxAttempts:3}}));
    assert.match(await time.textContent(), /^\d+ 秒后重试$/);
    assert.equal(await reading.getAttribute('data-failed'), null);
    assert.deepEqual((await snapshot()).history, []);
    const successStart = await end(41, 'complete');
    await page.waitForFunction(standalone => {
      const reading = standalone ? document.querySelector('.mm-reply-reading[data-complete]') :
        document.querySelector('.mm-notice-compact[data-preset-task] .mm-notice-custom')?.shadowRoot?.querySelector('.mm-reply-reading[data-complete]');
      const fill = reading?.querySelector('.mm-reply-fill');
      return fill && Math.abs(fill.getBoundingClientRect().width - fill.parentElement.getBoundingClientRect().width) < 1;
    }, standalone);
    const check = reading.locator('.mm-reply-reading-check');
    await check.waitFor({state:'visible'});
    const success = await reading.evaluate(node => ({
      animations:node.getAnimations({subtree:true}).map(animation => [animation.animationName,animation.effect.getTiming().duration,animation.effect.getTiming().iterations]),
      opacity:Number(getComputedStyle(node).opacity),
      fill:getComputedStyle(node.querySelector('.mm-reply-fill')).backgroundColor,
    }));
    if (reducedMotion === 'reduce') assert.equal(success.animations.some(([name]) => /sweep|fill/.test(name ?? '')), false);
    else assert(success.animations.some(([name,duration,iterations]) => /sweep/.test(name ?? '') && duration === 640 && iterations === 1));
    assert.equal(success.fill, 'rgb(52, 211, 153)');
    assert.equal(success.opacity, 1);
    assert.deepEqual((await snapshot()).notices, []);
    await removed(successStart, reducedMotion === 'reduce' ? (standalone ? 1140 : 1020) : (standalone ? 1500 : 1280));
    await reading.waitFor({state:'hidden'});

    await run(42);
    await track.waitFor();
    const [beforeCancel, cancelStart] = await fill.evaluate(el => {
      const width = el.getBoundingClientRect().width;
      const started = performance.now();
      window.fixture.show({notificationId:42,outcome:'canceled',attempts:1,noticeFinal:true});
      return [width, started];
    });
    assert.equal(await reading.getAttribute('data-canceled'), '');
    assert(Math.abs(await fill.evaluate(el => el.getBoundingClientRect().width) - beforeCancel) < 1);
    assert.equal(await title.textContent(), '主请求中');
    assert(!/取消/.test(await reading.textContent()));
    assert.deepEqual((await snapshot()).history, []);
    assert.equal((await snapshot()).unread, 0);
    await removed(cancelStart, reducedMotion === 'reduce' ? (standalone ? 260 : 140) : (standalone ? 440 : 220));
    await reading.waitFor({state:'hidden'});

    await run(43);
    await track.waitFor();
    const beforeFailure = await fill.evaluate(el => {
      const width = el.getBoundingClientRect().width;
      window.fixture.show({notificationId:43,outcome:'error',attempts:1,noticeFinal:true,httpStatus:500});
      return width;
    });
    assert.equal(await reading.getAttribute('data-failed'), '');
    assert(Math.abs(await fill.evaluate(el => el.getBoundingClientRect().width) - beforeFailure) < 1);
    const reason = reading.getByText('接口返回 HTTP 500', {exact:true});
    await reason.waitFor();
    await page.waitForFunction(({standalone}) => {
      const reading = standalone ? document.querySelector('.mm-reply-reading[data-failed]') :
        document.querySelector('.mm-notice-compact[data-preset-task] .mm-notice-custom')?.shadowRoot?.querySelector('.mm-reply-reading[data-failed]');
      return reading && getComputedStyle(reading.querySelector('.mm-reply-fill')).backgroundColor === 'rgb(236, 99, 143)';
    }, {standalone});
    await reading.waitFor({state:'hidden'});
    assert.deepEqual((await snapshot()).history, ['主请求失败']);
    if (!standalone) assert.deepEqual((await snapshot()).notices, ['主请求失败']);

    await run(44);
    await end(44, 'canceled');
    await run(45);
    await capsule.locator('.mm-reply-reading[data-progress]:not([data-terminal])').waitFor();
    await page.waitForTimeout(500);
    if (!standalone) assert.deepEqual((await snapshot()).tasks, ['reply-45']);
    await capsule.locator('.mm-reply-reading[data-progress]:not([data-terminal])').waitFor();
    await end(45, 'complete');
    await page.evaluate(() => window.fixture.scopeOnly());
    assert.deepEqual((await snapshot()).tasks, []);
    await run(46);
    await end(46, 'complete');
    await page.evaluate(() => window.fixture.enable(false));
    await reading.waitFor({state:'hidden'});
    assert.deepEqual((await snapshot()).tasks, []);
    await page.evaluate(() => window.fixture.enable(true));
    assert.equal(await capsule.locator('.mm-reply-reading[data-progress]:not([data-terminal])').count(), 0);
    await run(47);
    await end(47, 'complete');
    await page.evaluate(standalone => standalone ? window.fixture.connect() : window.fixture.detach(), standalone);
    assert.deepEqual((await snapshot()).tasks, []);
    assert.equal(await page.locator('.mm-reply-standalone-anchor .mm-reply-reading[data-complete]').count(), 0);

    const previous = (await snapshot()).history.length;
    await run(48);
    await end(48, 'error', {httpStatus:401});
    await page.evaluate(standalone => standalone ? window.fixture.detach() : window.fixture.connect(), standalone);
    assert.deepEqual((await snapshot()).tasks, []);
    await page.waitForTimeout(700);
    assert.equal((await snapshot()).history.length, previous + 1);
    if (standalone) {
      const local = page.locator('.mm-reply-standalone-anchor');
      assert.equal(await local.locator('.mm-reply-reading[data-progress]').count(), 0);
      await local.locator('.mm-reply-reading-summary').getByText(/HTTP 401/).waitFor();
    } else assert.deepEqual((await snapshot()).notices, ['主请求失败']);

    await run(49);
    await end(49, 'canceled');
    await page.evaluate(() => window.fixture.dispose());
    assert.deepEqual((await snapshot()).tasks, []);
    assert.equal(await page.locator('.mm-reply-standalone-anchor').count(), 0);
    console.log(`Progress layout and terminal effects passed in ${engine.name()} at ${width}px (${reducedMotion}, ${standalone ? 'standalone' : 'Hub'}).`);
  } finally { await browser.close(); }
}

async function reviewErrorToast(engine, width) {
  const browser = await engine.launch();
  try {
    const mobile = width < 500;
    const page = await browser.newPage({viewport:{width,height:620}, isMobile:mobile, hasTouch:mobile});
    await openFixture(page);
    await page.addStyleTag({content:`#toast-container{position:fixed;top:43px;left:50%;transform:translateX(-50%);width:300px;z-index:999999}
      .toast-error{box-sizing:border-box;width:100%;height:80px;padding:8px 14px;background:#a83c36;color:white}`});
    const capsule = page.locator('.mm-reply-standalone-anchor');
    const reading = capsule.locator('.mm-reply-reading');
    const toast = page.locator('#toast-container > .toast-error');
    const showToast = () => page.evaluate(() => {
      const stack = document.createElement('div');
      stack.id = 'toast-container';
      stack.className = 'toast-top-center';
      stack.innerHTML = '<div class="toast toast-error">SillyTavern API Error<br>上游返回无效参数（HTTP 500）。</div>';
      stack.firstElementChild.addEventListener('click', () => stack.remove());
      document.body.append(stack);
    });
    await page.evaluate(() => {
      window.fixture.detach();
      window.fixture.show({notificationId:81, attempts:1, outcome:'unknown', phase:'sending', turnStartedAt:Date.now()});
    });
    await capsule.waitFor();
    const original = await capsule.boundingBox();
    await showToast();
    const native = await toast.boundingBox();
    assert.deepEqual(await capsule.boundingBox(), original, 'running progress stays at its original anchor');
    await page.evaluate(() => window.fixture.show({notificationId:81, attempts:1, outcome:'error', noticeFinal:true,
      httpStatus:500, turnFinishedAt:Date.now()}));
    const separated = async () => {
      const both = await page.evaluate(() => {
        const notice = document.querySelector('.mm-reply-standalone-anchor');
        const toast = document.querySelector('#toast-container > .toast-error');
        return [notice.getBoundingClientRect().top, toast.getBoundingClientRect().bottom];
      });
      assert(both[0] >= both[1] + 7, `Preset top ${both[0]} covers native error ending at ${both[1]}`);
      assert.deepEqual(await toast.boundingBox(), native, 'Preset does not reposition the native toast');
    };
    await reading.getByText('主请求失败', {exact:true}).waitFor();
    if (process.env.MIEMIE_NOTICE_SHOTS) await page.screenshot({path:path.join(process.env.MIEMIE_NOTICE_SHOTS, `standalone-error-toast-terminal-${width}.png`)});
    await separated();
    await reading.locator('.mm-reply-reading-summary').filter({hasText:/HTTP 500/}).waitFor();
    if (process.env.MIEMIE_NOTICE_SHOTS) await page.screenshot({path:path.join(process.env.MIEMIE_NOTICE_SHOTS, `standalone-error-toast-preview-${width}.png`)});
    await separated();
    if (mobile) await toast.tap();
    else await toast.click();
    await toast.waitFor({state:'detached'});
    await page.waitForFunction(y => document.querySelector('.mm-reply-standalone-anchor').getBoundingClientRect().top === y, original.y);
    if (process.env.MIEMIE_NOTICE_SHOTS) await page.screenshot({path:path.join(process.env.MIEMIE_NOTICE_SHOTS, `standalone-error-toast-cleared-${width}.png`)});
    await showToast();
    await page.waitForFunction(bottom => document.querySelector('.mm-reply-standalone-anchor').getBoundingClientRect().top > bottom, native.y + native.height);
    await page.evaluate(() => window.fixture.show({notificationId:82, attempts:1, outcome:'unknown', phase:'sending', turnStartedAt:Date.now()}));
    await page.waitForFunction(y => document.querySelector('.mm-reply-standalone-anchor').getBoundingClientRect().top === y, original.y);
    await page.evaluate(() => window.fixture.show({notificationId:83, attempts:0, outcome:'unknown', noticeFinal:true}));
    await reading.locator('.mm-reply-reading-summary').filter({hasText:/HTTP 500/}).waitFor();
    assert.equal((await capsule.boundingBox()).y, original.y, 'an older failure does not reserve space for the current native toast');
    assert.deepEqual(await toast.boundingBox(), native);
    console.log(`The native error and standalone failure are simultaneously visible in ${engine.name()} at ${width}px, including the result preview and toast removal.`);
  } finally { await browser.close(); }
}

(async () => {
  if (!process.env.MIEMIE_NOTICE_MOTION_ONLY && !process.env.MIEMIE_NOTICE_TOAST_ONLY) {
    await reviewPresetChips(chromium, 1440);
    await reviewPresetChips(webkit, 320);
    await reviewPresetChips(webkit, 375);
    await reviewPresetChips(webkit, 390);
  }
  if (process.env.MIEMIE_NOTICE_CHIPS_ONLY) return;
  await reviewErrorToast(chromium, 1280);
  await reviewErrorToast(webkit, 320);
  if (process.env.MIEMIE_NOTICE_TOAST_ONLY) return;
  await reviewMotion(chromium, 1440, 'no-preference', false);
  await reviewMotion(webkit, 320, 'no-preference', true);
  await reviewMotion(webkit, 390, 'reduce', false);
  await reviewMotion(webkit, 320, 'reduce', true);
  if (process.env.MIEMIE_NOTICE_MOTION_ONLY) return;
  await review(chromium, 1440);
  await review(webkit, 390);
  await review(webkit, 320);
})().catch(error => { console.error(error); process.exitCode = 1; });
