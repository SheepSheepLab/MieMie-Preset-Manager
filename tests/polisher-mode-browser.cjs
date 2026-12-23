// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

const delivery = path.resolve(__dirname, '../delivery');
const previewOrigin = 'https://preview.test';

async function verifyMode(browserType, touch) {
  const browser = await browserType.launch();
  try {
    const page = await browser.newPage({
      viewport: touch ? { width: 390, height: 540 } : { width: 1280, height: 740 },
      isMobile: touch,
      hasTouch: touch,
    });
    page.setDefaultTimeout(5000);
    const press = locator => touch ? locator.tap() : locator.click();
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== previewOrigin || !['/preview.html', '/preview.js'].includes(url.pathname)) return route.abort();
      return route.fulfill({ path: path.join(delivery, url.pathname) });
    });
    await page.goto(`${previewOrigin}/preview.html?workflows=1`);
    await press(page.getByRole('button', { name: '编辑润色工具', exact: true }));
    const polisher = page.getByRole('dialog', { name: '润色工具', exact: true });
    await press(polisher.getByRole('button', { name: '新建条目' }));
    const editor = polisher.locator('[data-template-editor]');
    const combo = editor.getByRole('combobox');
    const target = editor.getByLabel('目标语言');
    const title = '处理模式回归';
    await editor.getByLabel('名称').fill(title);
    await target.fill('简体中文');

    await press(combo);
    await press(target);
    await editor.getByRole('listbox').waitFor({ state: 'hidden' });
    assert.equal(await combo.getAttribute('aria-expanded'), 'false', 'Outside press dismisses the list');
    assert.match(await combo.innerText(), /翻译模式/, 'Dismissal leaves the selection unchanged');

    if (!touch) {
      await combo.press('ArrowDown');
      await combo.press('End');
      await combo.press('Enter');
      assert.match(await combo.innerText(), /润色模式/, 'Keyboard selection commits the highlighted mode');
      await combo.press('ArrowDown');
      await combo.press('Home');
      await combo.press('Enter');
      assert.match(await combo.innerText(), /翻译模式/);
    }

    await press(combo);
    await press(editor.getByRole('option', { name: '润色模式' }));
    await editor.getByRole('listbox').waitFor({ state: 'hidden' });
    assert.match(await combo.innerText(), /润色模式/, `${browserType.name()} commits the pressed option`);
    assert.equal(await combo.getAttribute('aria-expanded'), 'false');
    assert.equal(await combo.evaluate(node => node.ownerDocument.activeElement === node), true);
    await editor.getByLabel('提示词', { exact: true }).fill('保留人物口吻。');
    await press(editor.getByRole('button', { name: '保存' }));
    await editor.waitFor({ state: 'hidden' });

    await page.reload();
    await press(page.getByRole('button', { name: '编辑润色工具', exact: true }));
    const edit = polisher.getByRole('button', { name: `编辑：${title}`, exact: true });
    await press(edit);
    assert.match(await combo.innerText(), /润色模式/, 'The saved mode is shown when the template is reopened');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      press(editor.getByRole('button', { name: '导出提示词' })),
    ]);
    const exported = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
    assert.deepEqual(exported, {
      format: 'meeme-prompt', version: 1, mode: 'polish', name: title,
      target: '简体中文', rules: '保留人物口吻。',
    });

    const remove = editor.getByRole('button', { name: '删除条目' });
    await press(remove);
    assert.match(await editor.getByRole('status').innerText(), /再点一次/);
    await press(remove);
    await editor.waitFor({ state: 'hidden' });
    assert.equal(await edit.count(), 0);
    console.log(`${browserType.name()} ${touch ? 'touch' : 'mouse and keyboard'}: mode selection, persistence, export, and deletion passed`);
  } finally {
    await browser.close();
  }
}

(async () => {
  await verifyMode(webkit, true);
  await verifyMode(chromium, false);
})().catch(error => { console.error(error); process.exitCode = 1; });
