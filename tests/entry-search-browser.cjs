// SPDX-License-Identifier: GPL-3.0-or-later
// In-memory preset host. No player settings, real saves, or model requests.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium, webkit } = require('playwright');
const out = process.env.SEARCH_EVIDENCE || path.resolve(__dirname, '../evidence/entry-search');
const url = pathToFileURL(path.resolve(__dirname, '../delivery/preview.html')).href + '?binding=1&workflows';
fs.mkdirSync(out, { recursive: true });

async function check(browser, width, engine) {
  const mobile = width < 600, reduce = width === 320;
  const page = await browser.newPage({ viewport: { width, height: mobile ? 780 : 900 }, hasTouch: mobile,
    isMobile: mobile, reducedMotion: reduce ? 'reduce' : 'no-preference' });
  const errors = [], requests = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', req => { if (/^https?:/.test(req.url())) requests.push(req.url()); });
  const click = node => mobile ? node.tap() : node.click();
  const home = page.locator('.miemie-pm .mm-frame'), scroll = home.locator('.mm-scroll');
  const button = home.getByRole('button', { name: '搜索条目', exact: true });
  const input = home.locator('.mm-entry-query'), close = home.locator('.mm-entry-clear');
  const assertOpen = async value => {
    assert.equal(await input.isVisible(), true, 'search stays open until explicitly closed');
    assert.equal(await input.inputValue(), value);
    assert.equal(await close.isVisible(), true, 'close is available even when the field is empty');
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
  };
  const group = name => home.locator('.mm-categorybar').getByRole('button', { name, exact: true });
  const ids = () => scroll.locator('.mm-card').evaluateAll(nodes => nodes.map(n => n.dataset.id));
  const shot = label => page.screenshot({ path: path.join(out, `${engine}-${width}-${label}.png`) });
  const settled = () => home.locator('.mm-entry-search').evaluate(async el => {
    await Promise.all(el.getAnimations().map(a => a.finished.catch(() => {})));
  });
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.__MieMieBindingDemo?.binding.state.status === 'ready');
    await page.evaluate(async () => {
      const c = window.__MieMieBindingDemo.controller, r = structuredClone(c.state.snapshot.raw);
      r.prompts.find(p => p.identifier === 'demo-0').content = '{{addvar::Story_Think_Ini::文字}}';
      r.prompts.find(p => p.identifier === 'demo-2').name = '✍️写作-STORY_THINK_INI';
      r.prompts.find(p => p.identifier === 'demo-4').content = '注释 story_think_ini';
      r.prompts.push({ identifier: 'spare', name: '备用', content: '正文 story_think_ini', role: 'system', system_prompt: false });
      await c.importText('Entry search.json', JSON.stringify(r));
    });
    await scroll.locator('[data-id=spare]').waitFor();
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    assert.equal(await input.isVisible(), false);
    const before = await ids(), first = await group('全部').boundingBox();
    const oldScroll = await scroll.evaluate(el => { el.scrollTop = 102; return el.scrollTop; });
    await page.evaluate(() => {
      window.originalCards = [...document.querySelectorAll('.mm-scroll .mm-card')];
      const c = window.__MieMieBindingDemo.controller;
      window.rowReads = 0;
      const read = c.rows;
      c.rows = (...args) => { window.rowReads++; return read(...args); };
    });
    await shot('closed');
    await click(button);
    await settled();
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await assertOpen('');
    const closeBox = await close.boundingBox();
    assert.ok(closeBox.width >= 44 && closeBox.height >= 44);
    await shot('open-blank');
    const after = await group('全部').boundingBox();
    assert.ok(after.x > first.x + 60 && Math.abs(first.y - after.y) <= 1);
    assert.ok(await home.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(await home.locator('.mm-categorybar').evaluate(el => el.scrollWidth > el.clientWidth && el.clientWidth > 44));
    await input.fill('  StOrY_ThInK_InI  ');
    await assertOpen('  StOrY_ThInK_InI  ');
    assert.deepEqual(await close.boundingBox(), closeBox, 'typing never moves the close control');
    assert.deepEqual(await ids(), ['demo-0', 'demo-2', 'demo-4', 'spare']);
    assert.equal(await scroll.locator('.mm-entry-matches').innerText(), '找到 4 个条目');
    await shot('matches');
    await input.fill('{{addvar::');
    assert.deepEqual(await ids(), ['demo-0']);
    await input.fill('.*[');
    assert.deepEqual(await ids(), []);
    assert.equal(await scroll.locator('.mm-entry-matches').innerText(), '未找到匹配的条目');
    const footer = await scroll.locator('.mm-scroll-footnote').boundingBox();
    assert.ok(footer.y + footer.height < (await home.locator('.mm-floating-dock').boundingBox()).y);
    await shot('empty');
    await input.evaluate(el => {
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      el.value = '';
      el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    });
    assert.equal(await input.isVisible(), true);
    await input.evaluate(el => {
      el.value = '文字';
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    assert.deepEqual(await ids(), ['demo-0']);
    await input.press('Backspace');
    await assertOpen('文');
    await input.press('Backspace');
    await settled();
    await assertOpen('');
    assert.ok(await input.evaluate(el => document.activeElement === el));
    assert.deepEqual(await group('全部').boundingBox(), after, 'deleting text does not move the groups');
    assert.deepEqual(await ids(), before);
    assert.ok(Math.abs(await scroll.evaluate(el => el.scrollTop) - oldScroll) <= 2);
    assert.equal(await page.evaluate(() => window.rowReads), 0);
    assert.ok(await page.evaluate(() => window.originalCards.every(n => n.isConnected)));
    assert.equal(await page.evaluate(() => window.__MieMieBindingDemo.controller.state.dirty), false);
    await page.keyboard.type('unmatched');
    assert.deepEqual(await ids(), []);
    await input.selectText();
    await input.press('Delete');
    await assertOpen('');
    assert.deepEqual(await ids(), before);
    await input.press('Enter');
    await assertOpen('');
    await click(group('✍️写作'));
    await assertOpen('');
    await click(group('全部'));
    await click(button);
    await assertOpen('');
    assert.ok(await input.evaluate(el => document.activeElement === el));
    await input.press('Escape');
    await assertOpen('');
    await click(close);
    await settled();
    assert.equal(await input.isVisible(), false);
    assert.equal(await close.isVisible(), false);
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    await click(button);
    await settled();
    await input.pressSequentially('story_think_ini');
    await input.press('x');
    assert.deepEqual(await ids(), []);
    await input.press('Backspace');
    assert.deepEqual(await ids(), ['demo-0', 'demo-2', 'demo-4', 'spare']);
    await click(button);
    assert.equal(await input.inputValue(), 'story_think_ini');
    assert.equal(await page.evaluate(() => window.__MieMieBindingDemo.view.requestBack('escape')), true);
    await assertOpen('story_think_ini');
    assert.ok(await input.evaluate(el => document.activeElement !== el));
    await click(button);
    await input.press('Enter');
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
    await click(group('✍️写作'));
    assert.deepEqual(await ids(), ['demo-0', 'demo-2']);
    await click(group('全部'));
    assert.deepEqual(await ids(), ['demo-0', 'demo-2', 'demo-4', 'spare']);
    await click(home.getByRole('button', { name: '关闭预设管理', exact: true }));
    await home.waitFor({ state: 'hidden' });
    await click(page.locator('[data-miemie-preset-manager-standalone]'));
    await home.waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('.miemie-pm').inert &&
      !document.querySelector('.miemie-pm [aria-busy=true]') &&
      document.querySelector('.miemie-pm').dataset.surfaceState !== 'opening');
    assert.equal(await input.inputValue(), 'story_think_ini');
    assert.deepEqual(await ids(), ['demo-0', 'demo-2', 'demo-4', 'spare']);
    const card = scroll.locator('.mm-card[data-id=demo-0]');
    if (mobile) {
      await card.press('Alt+ArrowDown');
    } else {
      const from = await scroll.locator('.mm-card[data-id=demo-2]').boundingBox();
      const to = await card.boundingBox();
      await page.mouse.move(from.x + 22, from.y + 18);
      await page.mouse.down();
      await page.mouse.move(to.x + 22, to.y + 3, { steps: 8 });
      await page.locator('.miemie-pm.mm-drag-active').waitFor();
      await page.mouse.up();
    }
    assert.equal(await page.evaluate(() => window.__MieMieBindingDemo.controller.state.dirty), true,
      'the reorder was staged locally');
    assert.deepEqual(await ids(), ['demo-2', 'demo-0', 'demo-4', 'spare']);
    await click(close);
    await settled();
    const reordered = before.map(id => id === 'demo-0' ? 'demo-2' : id === 'demo-2' ? 'demo-0' : id);
    assert.deepEqual(await ids(), reordered, 'hidden slots remain untouched');
    await click(button);
    await settled();
    await input.fill('文字');
    await click(card.getByRole('button', { name: '编辑条目', exact: true }));
    const editor = page.getByRole('dialog', { name: '编辑条目', exact: true });
    await editor.getByLabel('内容', { exact: true }).fill('新草稿');
    await click(editor.getByRole('button', { name: '保存', exact: true }));
    await editor.waitFor({ state: 'hidden' });
    assert.equal(await input.inputValue(), '文字');
    assert.deepEqual(await ids(), []);
    await input.fill('新草稿');
    assert.deepEqual(await ids(), ['demo-0']);
    await input.press('Escape');
    await settled();
    assert.equal(await home.isVisible(), true);
    await assertOpen('新草稿');
    assert.deepEqual(await ids(), ['demo-0']);
    await click(close);
    await settled();
    assert.equal(await input.isVisible(), false);
    assert.equal(await input.inputValue(), '');
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(await ids(), reordered);
    await click(button);
    await settled();
    await assertOpen('');
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log(engine, width, 'PASS');
  } catch (e) {
    await shot('failed').catch(() => {});
    console.error(engine, width, errors, await page.evaluate(() => {
      const s = window.__MieMieBindingDemo?.controller?.state;
      return { active: document.activeElement?.className, busy: s?.busy, error: s?.error, category: s?.category,
        ids: [...document.querySelectorAll('.mm-scroll .mm-card')].map(n => n.dataset.id) };
    }));
    throw e;
  } finally { await page.close(); }
}

(async () => {
  for (const engine of [webkit, chromium]) {
    const browser = await engine.launch();
    try {
      for (const width of [390, 1280, 320]) await check(browser, width, engine.name());
    } finally { await browser.close(); }
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
