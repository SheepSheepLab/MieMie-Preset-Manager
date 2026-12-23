// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const ts = require('typescript');

// Hash the original renderer's complete displacement and specular RGBA buffers,
// including invisible pixels that a PNG decode may lose during premultiplication.
const originals = [
  [6, 11, '9d63ad28e22f9d5ce4318173ce68ceb237c5dab0e5a441be27d2b6a86480b317'],
  [41, 41, 'a29eabade460e3da3cbab568e881755770688a361492ec130763fe70f97daf76'],
  [47, 46, '4bc1b2287ff792a2b0166bfbe833933a5e2e87c9faedb8bbb0b762eb557ccc1d'],
  [95, 45, '9138bfdb66143890aa9ef7754e65cb2f6a05166dd0a956b9f68a4ce6ae9af09f'],
  [86, 46, '77b49beccf626f7b0920ab48daca891585b6c8530a6d192767de3b4c04d8d1b1'],
  [346, 46, '5546e9222618673afa5995f4289fdf3e933d0274db0b4060d7a294bb3465adcf'],
  [540, 46, '884bd86746742d9ff6fd75f0027dfbefd791012873ddaaf5d64e0568e9888e8f'],
];

async function run() {
  const source = readFileSync(path.join(__dirname, '..', 'capsule-optics.ts'), 'utf8');
  const script = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: 'window.exports = {};\n' + script });
    await page.evaluate(() => {
      window.maps = [];
      const original = CanvasRenderingContext2D.prototype.putImageData;
      CanvasRenderingContext2D.prototype.putImageData = function(image, ...args) {
        window.maps.push(image.data);
        return original.call(this, image, ...args);
      };
      window.dock = window.exports.createObsidianCapsule(document);
      window.dock.style.display = 'block';
    });
    for (const [width, height, digest] of originals) {
      await page.evaluate(({ width, height }) => {
        window.maps.length = 0;
        window.dock.style.width = width + 'px';
        window.dock.style.height = height + 'px';
        document.body.append(window.dock);
      }, { width, height });
      await page.waitForFunction(() => window.maps.length === 2);
      const pixels = await page.evaluate(() => window.maps.map(data => Array.from(data)));
      const hash = createHash('sha256');
      for (const rgba of pixels) hash.update(Buffer.from(rgba));
      assert.equal(hash.digest('hex'), digest, width + '×' + height);
    }
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // The formerly registered class survives the old Tavern Helper iframe in Chromium.
    const legacyFrame = await page.evaluateHandle(() => {
      const frame = document.createElement('iframe');
      document.body.append(frame);
      frame.contentWindow.eval("parent.customElements.define('miemie-preset-glass-dock', class extends parent.HTMLElement {})");
      return frame;
    });
    await legacyFrame.evaluate(frame => frame.remove());
    for (let generation = 0; generation < 3; generation++) {
      await page.evaluate(source => {
        const frame = document.createElement('iframe');
        document.body.append(frame);
        frame.contentWindow.eval('window.exports = {};\n' + source);
        const api = frame.contentWindow.exports;
        const dock = api.createObsidianCapsule(document);
        dock.id = 'hot-dock';
        dock.style.cssText = 'display:block;width:125px;height:46px';
        document.body.append(dock);
        window.hot = { frame, api, dock };
      }, script);
      await page.waitForFunction(() => document.querySelector('#hot-dock feImage')?.getAttribute('href')?.startsWith('data:image/png'));
      await page.evaluate(() => {
        const { frame, api, dock } = window.hot;
        api.disposeObsidianCapsules(document);
        frame.remove();dock.remove();delete window.hot;
      });
    }
    assert.deepEqual(errors, []);
    console.log('3 script iframe replacements paint the real SVG lens despite stale parent custom-element registration.');
    console.log('7 capsule sizes match the original displacement and specular maps byte for byte.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
