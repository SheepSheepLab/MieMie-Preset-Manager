// SPDX-License-Identifier: GPL-3.0-or-later
// Exercise the shipped view. Pausing the actual animations avoids timing guesses
// about the last rendered frame on a busy browser or a 120 Hz display.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium, webkit } = require('playwright');
const url = pathToFileURL(path.resolve(__dirname, '../delivery/preview.html')).href + '?workflows=1';
const out = process.env.MIEMIE_WORKFLOW_SHOTS;
if (out) fs.mkdirSync(out, { recursive: true });

async function exercise(browser, engine, width) {
  const page = await browser.newPage({ viewport: { width, height: 820 }, hasTouch: width < 600 });
  await page.route(/^https?:/, route => route.abort());
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(url);
  const layer = page.locator('.mm-workflow-layer');
  const back = layer.getByRole('button', { name: '返回', exact: true });
  const settled = () => page.waitForFunction(() => !document.querySelector('.mm-workflow-layer[data-parameter-motion]'));
  for (const kind of ['director', 'polisher']) {
    const card = page.locator('.mm-workflow-entry[data-workflow=' + kind + ']');
    const edit = card.locator('.mm-workflow-entry-edit');
    const toggle = card.getByRole('switch');
    for (const enabled of [false, true, false]) {
      if (await toggle.isChecked() !== enabled) await toggle.click();
      await card.evaluate(async node => {
        while (node.hasAttribute('data-charging')) await new Promise(requestAnimationFrame);
        await Promise.all(node.getAnimations().map(a => a.finished.catch(() => {})));
      });
      await edit.click();
      await back.waitFor();
      await settled();
      await layer.evaluate(root => {
        root.addEventListener('click', () => {
          for (const a of root.getAnimations({ subtree: true })) {
            a.pause();
            a.currentTime = 0;
          }
        }, { once: true });
      });
      await back.click();
      const trace = [];
      for (const t of [0, 110, 185, 240, 279.99]) {
        const sample = await layer.evaluate((root, ms) => {
          for (const a of root.getAnimations({ subtree: true })) a.currentTime = ms;
          const shell = root.querySelector('.mm-parameter-morph-shell');
          const entry = document.querySelector('.mm-workflow-entry[data-workflow=' + root.dataset.workflow + ']');
          if (!shell || !entry) throw Error(JSON.stringify({
            ms, phase: root.dataset.parameterMotion, hidden: root.hidden,
            entry: entry?.getBoundingClientRect(), scroll: entry?.closest('.mm-scroll')?.getBoundingClientRect(),
            animations: root.getAnimations({ subtree: true }).map(a => [a.playState, a.currentTime]),
          }));
          const css = getComputedStyle(shell), dest = getComputedStyle(entry);
          const bounds = el => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height]; };
          // Browsers interpolate "none" as a single fully transparent shadow.
          const colors = style => [style.backgroundColor, style.borderTopColor,
            /^rgba\(0, 0, 0, 0\) [^,]+$/.test(style.boxShadow) ? 'none' : style.boxShadow];
          return { ms, paint: colors(css), dest: colors(dest), opacity: +css.opacity, visible: dest.visibility,
            bounds: bounds(shell), target: bounds(entry), inert: shell.inert, phase: root.dataset.parameterMotion };
        }, t);
        trace.push(sample);
        if (out && width === 390 && t !== 0) await page.screenshot({
          path: path.join(out, [engine, width, kind, +enabled, t].join('-') + '.png'),
        });
      }
      const last = trace.at(-1);
      console.log(JSON.stringify({ engine, width, kind, enabled, trace }));
      assert.equal(last.phase, 'closing');
      assert(last.inert && last.bounds.every((v, i) => Math.abs(v - last.target[i]) < 1));
      assert.notEqual(trace[0].paint[0], last.dest[0]);
      assert.deepEqual(last.paint, last.dest, 'retraction must reach the real entry colors before cleanup');
      assert.equal(last.visible, 'visible');
      assert(trace[0].opacity === 1 && trace[3].opacity < 1 && last.opacity < .01, 'reveal the real icon, label and switch gradually');
      await layer.evaluate(root => { for (const a of root.getAnimations({ subtree: true })) a.finish(); });
      await layer.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('.mm-parameter-morph-shell,.mm-parameter-morph-veil').count(), 0);
      assert.equal(await toggle.isChecked(), enabled);
      assert(await edit.evaluate(el => el === document.activeElement));
    }
  }
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({ headless: true });
    try {
      for (const width of [390, 1280, 320]) await exercise(browser, engine.name(), width);
    } finally { await browser.close(); }
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
