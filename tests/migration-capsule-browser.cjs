// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

async function checkCapsule(dialog, labels) {
  await dialog.waitFor();
  const metrics = await dialog.evaluate(view => {
    const body = view.querySelector('.mm-migration-body');
    const capsule = view.querySelector('.mm-floating-dock');
    if (!capsule) return null;
    const bounds = view.getBoundingClientRect();
    const bar = capsule.getBoundingClientRect();
    return {
      labels: [...capsule.querySelectorAll('button')].map(button => button.textContent),
      bodyBottom: bounds.bottom - body.getBoundingClientRect().bottom,
      capsuleInside: bar.left >= bounds.left && bar.right <= bounds.right && bar.bottom < bounds.bottom,
      overContent: bar.top < body.getBoundingClientRect().bottom,
      verticalFlow: getComputedStyle(capsule.parentElement).position,
    };
  });
  assert.ok(metrics, 'Every migration surface must have an action capsule.');
  assert.deepEqual(metrics.labels, labels);
  assert.ok(metrics.bodyBottom < 3 && metrics.overContent && metrics.capsuleInside, 'The action capsule floats over content that extends to the bottom.');
  assert.equal(metrics.verticalFlow, 'absolute');
}

async function checkLastControl(scroll, capsule) {
  const capsuleTop = (await capsule.boundingBox()).y;
  const last = scroll.locator('.mm-migration-view').last();
  await scroll.evaluate(node => node.scrollTop = node.scrollHeight);
  await last.click({ trial: true });
  assert.ok((await last.boundingBox()).y < capsuleTop);
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chromium', headless: true });
  try {
    const preview = process.env.MIGRATION_CAPSULE_PREVIEW || path.join(__dirname, '../delivery/preview.html');
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce', hasTouch: width < 400 });
      await page.goto(pathToFileURL(preview).href + '?binding=1');
      await page.waitForFunction(() => __MieMieBindingDemo.binding.state.status === 'ready');
      await page.evaluate(async () => {
        const controller = __MieMieBindingDemo.controller;
        const target = structuredClone(controller.state.snapshot.raw);
        const source = structuredClone(target);
        source.prompts.find(prompt => prompt.identifier === 'demo-0').content = 'Migration capsule comparison';
        source.prompts.push({ identifier: 'capsule-unique', name: 'Capsule unique source', content: 'Synthetic text', role: 'system', system_prompt: false, marker: false });
        source.prompt_order[1].order.push({ identifier: 'capsule-unique', enabled: true });
        await controller.importText('Capsule Source.json', JSON.stringify(source));
        await controller.importText('Capsule Target.json', JSON.stringify(target));
      });
      await page.getByRole('button', { name: '更多预设操作', exact: true }).click();
      await page.getByRole('button', { name: '预设条目迁移', exact: true }).click();
      const root = page.locator('dialog.mm-migration-dialog:not(.mm-migration-child):not(.mm-migration-preview)');
      await checkCapsule(root, ['返回预设管理']);
      await root.getByRole('combobox', { name: '来源预设（已保存）' }).click();
      await root.getByRole('option', { name: 'Capsule Source', exact: true }).click();
      const sourceRows = root.locator('[aria-label="来源条目"]');
      await sourceRows.locator('[data-id="demo-0"] .mm-migration-view').click();
      const readOnly = page.getByRole('dialog', { name: '查看条目内容', exact: true });
      await checkCapsule(readOnly, ['返回迁移']);
      assert.equal(await readOnly.locator('textarea').getAttribute('readonly'), '');
      await readOnly.getByRole('button', { name: '返回迁移', exact: true }).click();
      await checkLastControl(root.locator('[aria-label="目标条目"]'), root.locator('.mm-floating-dock'));
      await sourceRows.locator('[data-id="demo-0"] .mm-migration-card-main').click();
      await root.getByRole('button', { name: '迁移条目', exact: true }).click();
      const compare = page.getByRole('dialog', { name: '对比与合并', exact: true });
      await checkCapsule(compare, ['取消', '确定']);
      await compare.getByRole('button', { name: '取消', exact: true }).click();
      await sourceRows.locator('[data-id="capsule-unique"] .mm-migration-card-main').click();
      await root.getByRole('button', { name: '迁移条目', exact: true }).click();
      const insert = page.getByRole('dialog', { name: '统一选择插入位置', exact: true });
      await checkCapsule(insert, ['返回', '确认位置']);
      await insert.getByRole('button', { name: '插入底部', exact: true }).click();
      await insert.getByRole('button', { name: '确认位置', exact: true }).click();
      const batch = page.getByRole('dialog', { name: '批量迁移确认', exact: true });
      await checkCapsule(batch, ['取消本批次', '确认迁移']);
      await batch.getByRole('button', { name: '取消本批次', exact: true }).click();
      await root.getByRole('button', { name: '返回预设管理', exact: true }).click();
      await root.waitFor({ state: 'detached' });
      await page.close();
      console.log(`${width}px: floating migration, read-only, compare, position and batch actions; last target row reachable`);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
