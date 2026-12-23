// SPDX-License-Identifier: GPL-3.0-or-later
// Synthetic host events, production Preset Tools and Native presentation.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const webpack = require('webpack');
const { chromium, webkit } = require(process.env.MIEMIE_PLAYWRIGHT || 'playwright');

const root = path.resolve(__dirname, '..');
const shots = process.env.MIEMIE_NOTICE_SHOTS;
const fixtureOrigin = 'https://preset-notice.test';
const obsolete = '.mm-turn-inline, .mm-turn-detail-view, [aria-label="本轮详情"]';

async function bundle() {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'miemie-preset-notice-ui-'));
  await new Promise((resolve, reject) => webpack({
    mode: 'development', devtool: false, context: root, entry: path.join(__dirname, 'helpers/reply-notice-browser-harness.ts'),
    output: { path: workspace, filename: 'fixture.js' },
    resolve: { extensions: ['.ts', '.js'] },
    module: {rules: [
      {test: /\.png$/, type: 'asset/inline'},
      {test: /\.ts$/, use: {loader: require.resolve('ts-loader'), options: {
        transpileOnly: true, configFile: path.join(root, 'tsconfig.json'), compilerOptions: {noEmit: false},
      }}},
    ]},
    performance: {hints: false},
  }, (error, stats) => error || stats.hasErrors() ?
    reject(error ?? new Error(stats.toString({all: false, errors: true}))) : resolve()));
  return path.join(workspace, 'fixture.js');
}

const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{margin:0;background:#15101c;color:#ede6f8;font:14px system-ui}
#top-settings-holder{height:43px;background:#2b2037;display:flex;align-items:center;padding-inline:20px}
#sheld{max-width:800px;margin:24px auto;padding:0 12px}
#chat p{background:#261933;border-radius:12px;padding:16px}
#send_form{position:fixed;left:12px;right:12px;bottom:12px;display:flex;gap:8px}
#send_form input{flex:1;min-width:0;font:16px system-ui}
</style>
<header id="top-settings-holder">酒馆 · 本地测试</header><main id="sheld"><div id="chat"><p>合成聊天内容</p></div></main>
<div id="send_form"><input aria-label="聊天输入"><button type="button" id="send_but">发送</button></div>
<script src="/fixture.js"></script></html>`;

async function verify(engine, width, height, fixturePath) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({viewport:{width, height}, hasTouch:width < 500, reducedMotion:'reduce'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(fixtureOrigin + '/**', route => new URL(route.request().url()).pathname === '/fixture.js' ?
      route.fulfill({path:fixturePath,contentType:'text/javascript'}) : route.fulfill({body:html,contentType:'text/html; charset=utf-8'}));
    await page.goto(fixtureOrigin);
    await page.waitForFunction(() => window.noticeFixture && window.reorderTest.controller.state.snapshot);
    await page.evaluate(async () => { await window.presentationTest.source.settled(); window.reorderTest.view.close(); });
    const orb = page.locator('[data-miemie-preset-manager-standalone]');
    const panel = page.locator('.miemie-pm');
    const notice = page.locator('.mm-reply-standalone-anchor');
    const compact = notice.getByRole('button', {name:/查看本轮状态/});
    const reading = compact.locator('.mm-reply-reading-time');
    const expanded = notice.locator('.mm-reply-capsule-details');
    assert.equal(await notice.count(), 0);
    const send = async () => {
      await page.getByLabel('聊天输入').fill('合成发送');
      await page.getByRole('button', {name:'发送',exact:true}).click();
      await compact.waitFor();
    };
    await send();
    assert.match(await reading.textContent(), /^预计剩余 \d+ 秒$/);
    const initial = await reading.textContent();
    const notificationId = await page.evaluate(() => {
      window.compactRef = document.querySelector('#mm-reply-status');
      window.readingRef = window.compactRef.querySelector('.mm-reply-reading-time');
      return noticeFixture.last().notificationId;
    });
    const sourceRect = await compact.boundingBox();
    assert.equal(sourceRect.height, 52);
    assert(sourceRect.x >= 12 && sourceRect.x + sourceRect.width <= width - 12);
    assert.equal(sourceRect.y, 43);
    const initialBottom = await page.evaluate(() => document.documentElement.style.getPropertyValue('--mm-notif-bottom'));
    await orb.click();
    await page.waitForFunction(() => document.querySelector('.miemie-pm').dataset.surfaceState === 'open');
    const manager = await panel.boundingBox();
    assert(manager.y >= 7, JSON.stringify({manager,sourceRect}));
    assert(manager.y + manager.height <= height - 7, JSON.stringify({manager,height}));
    assert.equal(await panel.locator(obsolete).count(), 0);
    assert.equal(await page.locator('[data-miemie-window-shield]:popover-open').count(), 1);
    assert.equal(await notice.evaluate(el => el.matches(':popover-open')), true);
    const close = panel.getByRole('button', {name:'关闭预设管理',exact:true});
    const exposeCompact = async () => {
      const hit = await compact.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return {notice: el.contains(top), preset: Boolean(top?.closest('.miemie-pm'))};
      });
      if (hit.notice) return true;
      assert.equal(hit.preset, true, 'the fixed preset window covers the compact notice where they overlap');
      await close.click();
      await panel.waitFor({state:'hidden'});
      return false;
    };
    const closeRect = await close.boundingBox();
    assert(closeRect.height >= 44 && closeRect.y >= manager.y && closeRect.y + closeRect.height <= height);
    if (height < 400) {
      const frame = panel.locator('.mm-frame');
      await frame.evaluate(el => { el.scrollTop = el.scrollHeight; });
      assert.deepEqual(await close.boundingBox(), closeRect, 'the same close target remains reachable after scrolling');
    }
    const managerFocus = panel.locator('.mm-preset-picker');
    await managerFocus.focus();
    await page.waitForFunction(initial => window.readingRef.textContent !== initial, initial);
    assert.equal(await managerFocus.evaluate(el => document.activeElement === el), true, 'clock ticks preserve manager focus');
    assert.equal(await compact.evaluate(el => el === window.compactRef && el.querySelector('.mm-reply-reading-time') === window.readingRef), true);
    if (shots) await page.screenshot({ path: path.join(shots, `native-compact-${width}.png`) });
    const managerByNotice = await exposeCompact();
    await compact.click();
    await expanded.waitFor();
    await expanded.getByText('主 API',{exact:true}).waitFor();
    assert.equal(await expanded.getByRole('switch').count(), 0, 'polisher off');
    assert.equal(await page.locator(obsolete).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--mm-notif-bottom')), initialBottom);
    if (managerByNotice) assert.deepEqual(await panel.boundingBox(), manager, 'expanded notice overlays without resizing the manager');
    if (shots) await page.screenshot({ path: path.join(shots, `native-expanded-${width}.png`) });
    await page.keyboard.press('Escape');
    await expanded.waitFor({state:'hidden'});
    assert.equal(await compact.evaluate(el => document.activeElement === el), true);
    if (managerByNotice) await close.click();
    await panel.waitFor({state:'hidden'});
    await compact.waitFor();
    assert.equal(await page.evaluate(() => noticeFixture.last().notificationId), notificationId);
    assert.equal(await compact.evaluate(el => el === window.compactRef && el.querySelector('.mm-reply-reading-time') === window.readingRef), true);
    await compact.click();
    await expanded.getByRole('button', {name:'取消本轮请求'}).click();
    await notice.waitFor({state:'detached'});
    assert.equal(await page.evaluate(() => noticeFixture.last().outcome), 'canceled');
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--mm-notif-bottom')), '');

    await send();
    await page.evaluate(() => noticeFixture.complete());
    await compact.locator('.mm-reply-reading[data-complete]').waitFor();
    await notice.waitFor({state:'detached'});
    assert.equal(await page.evaluate(() => noticeFixture.last().outcome), 'complete');
    await send();
    await page.evaluate(() => noticeFixture.loadOldNoticeSetting());
    await notice.waitFor({state:'visible'});
    assert.equal(await page.evaluate(() => noticeFixture.last().phase), 'sending');
    await page.evaluate(() => noticeFixture.stop());
    await notice.waitFor({state:'detached'});
    await send();
    const shortcutsTurn = await page.evaluate(() => noticeFixture.last().notificationId);
    await orb.click();
    await page.waitForFunction(() => document.querySelector('.miemie-pm').dataset.surfaceState === 'open');
    const beforeShortcuts = await panel.boundingBox();
    assert.equal(await page.evaluate(() => noticeFixture.polisher(true)), true);
    const shortcuts = notice.locator('.mm-reply-capsule-shortcuts');
    await shortcuts.waitFor();
    const disabled = [
      shortcuts.getByRole('switch', {name:'发送原文'}),
      shortcuts.getByRole('button', {name:'重做最后回复'}),
      shortcuts.getByRole('button', {name:'查看原文'}),
    ];
    for (const action of disabled) {
      assert.equal(await action.isVisible(), true);
      assert.equal(await action.isDisabled(), true);
    }
    const compactShell = notice.locator('.mm-reply-capsule-compact');
    const shortcutsRect = await compactShell.boundingBox();
    assert(shortcutsRect.height > 96);
    const shortcutsBottom = shortcutsRect.y + shortcutsRect.height;
    await page.waitForFunction(bottom => Number.parseFloat(document.documentElement.style.getPropertyValue('--mm-notif-bottom')) === bottom, shortcutsBottom);
    assert.deepEqual(await panel.boundingBox(), beforeShortcuts, 'compact shortcuts preserve the native preset window geometry');
    const availableClose = await close.boundingBox();
    assert(availableClose.height >= 44 && availableClose.y + availableClose.height <= height);
    assert.equal(await page.evaluate(() => noticeFixture.last().notificationId), shortcutsTurn);
    if (shots) await page.screenshot({ path: path.join(shots, `native-shortcuts-${width}.png`) });
    const managerByShortcuts = await exposeCompact();
    await compact.click();
    await expanded.waitFor();
    assert.equal(await expanded.locator('.mm-reply-controls').count(), 0);
    assert.equal(await shortcuts.locator('button').count(), 3);
    assert.equal(await page.evaluate(() => Number.parseFloat(document.documentElement.style.getPropertyValue('--mm-notif-bottom'))), shortcutsBottom);
    if (managerByShortcuts) assert.deepEqual(await panel.boundingBox(), beforeShortcuts);
    assert((await notice.boundingBox()).height <= 320);
    if (shots) await page.screenshot({ path: path.join(shots, `native-shortcuts-expanded-${width}.png`) });
    if (height < 400) {
      const apps = expanded.locator('.mm-reply-capsule-apps');
      assert(await apps.evaluate(node => { node.scrollTop = node.scrollHeight; return node.scrollTop; }) > 0);
      await page.keyboard.press('Escape');
      await expanded.waitFor({state:'hidden'});
      await compact.click();
      await expanded.waitFor();
      assert.equal(await apps.evaluate(node => node.scrollTop), 0);
    }
    assert.equal(await page.evaluate(() => noticeFixture.polisher(false)), true);
    assert.equal(await notice.locator('.mm-reply-controls').count(), 0);
    await page.waitForFunction(bottom => Number.parseFloat(document.documentElement.style.getPropertyValue('--mm-notif-bottom')) === bottom, sourceRect.y + sourceRect.height);
    if (managerByShortcuts) assert.deepEqual(await panel.boundingBox(), beforeShortcuts);
    await page.keyboard.press('Escape');
    if (managerByShortcuts) await close.click();
    await page.evaluate(() => noticeFixture.stop());
    await notice.waitFor({state:'detached'});
    await page.evaluate(() => noticeFixture.dispose());
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({browser:engine.name(), viewport:[width,height], id:notificationId,
      compact:sourceRect, manager, close:closeRect, liveTimer:true, preserveFocus:true, actualClick:true}));
  } finally { await browser.close(); }
}

(async () => {
  const fixturePath = await bundle();
  await verify(chromium,1440,900,fixturePath);
  await verify(webkit,390,700,fixturePath);
  await verify(webkit,320,332,fixturePath);
})().catch(error => { console.error(error); process.exitCode = 1; });
