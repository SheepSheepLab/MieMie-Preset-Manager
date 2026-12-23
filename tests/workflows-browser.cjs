// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');

const shots = process.env.MIEMIE_WORKFLOW_SHOTS;
async function shot(node, name) {
  if (shots) await node.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled' });
}
async function inset(parent, child) {
  const outer = await parent.boundingBox(), inner = await child.boundingBox();
  assert(outer && inner, 'Both surfaces are visible');
  assert(inner.x > outer.x + 6 && inner.y > outer.y + 6 &&
    inner.x + inner.width < outer.x + outer.width - 6 && inner.y + inner.height < outer.y + outer.height - 6,
    `Child is inset on all sides: ${JSON.stringify({ outer, inner })}`);
}
async function centeredAtNinetyFivePercent(manager, surface) {
  const outer = await manager.boundingBox(), inner = await surface.boundingBox();
  assert(outer && inner);
  assert(Math.abs(inner.width - (outer.width - 2) * .95) < 1 &&
    Math.abs(inner.height - (outer.height - 2) * .95) < 1, 'Both dimensions are 95% of the inner manager window');
  assert(Math.abs(inner.x + inner.width / 2 - outer.x - outer.width / 2) < 1 &&
    Math.abs(inner.y + inner.height / 2 - outer.y - outer.height / 2) < 1, 'The original panel is centered');
}
async function fixedRails(surface, top, body, bottom) {
  const header = await top.boundingBox(), dock = await bottom.boundingBox(), view = await surface.boundingBox();
  assert(header && dock && view && Math.abs(header.y - view.y) < 2);
  assert(dock.x > view.x && dock.x + dock.width < view.x + view.width, 'Capsule fits inside the window');
  assert(Math.abs(dock.x + dock.width / 2 - view.x - view.width / 2) < 2, 'Capsule is centered');
  assert(dock.y + dock.height <= view.y + view.height && dock.y + dock.height >= view.y + view.height - 18,
    'Capsule floats just above the window edge');
  assert(await body.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'Page fits horizontally');
  await body.evaluate(node => { node.scrollTop = node.scrollHeight; });
  assert.deepEqual(await top.boundingBox(), header);
  assert.deepEqual(await bottom.boundingBox(), dock);
  await body.evaluate(node => { node.scrollTop = 0; });
}

function headerPreset(panel) {
  return panel.locator(':scope > .mm-preset-dialog-head .mm-preset-dialog-name').textContent();
}

async function verifyHeaderIcon(panel, entry) {
  const badge = panel.locator(':scope > .mm-preset-dialog-head .mm-tools-icon');
  const markup = svg => svg.evaluate(node => node.outerHTML);
  assert.equal(await badge.locator('img').count(), 0);
  assert.equal(await markup(badge.locator('svg')), await markup(entry.locator('.mm-settings-entry-icon svg')));
}

async function verifyWorkflowTabs(dialog, contentSelector, names, labels) {
  const list = dialog.getByRole('tablist');
  assert.equal(await list.getAttribute('aria-orientation'), 'horizontal');
  assert(await list.evaluate(nav => nav.scrollWidth <= nav.clientWidth + 1), 'Both tools show every tab without scrolling');
  const buttons = await list.getByRole('tab').all();
  assert.deepEqual(await list.getByRole('tab').allTextContents(), labels);
  assert.equal(await list.locator('[role=tab] svg').count(), names.length);
  const dock = dialog.locator(':scope > .mm-floating-dock-wrap .mm-floating-dock');
  const [tabs, content, back, ...bounds] = await Promise.all([
    list.boundingBox(), dialog.locator(contentSelector).boundingBox(),
    dock.getByRole('button', {name:'返回', exact:true}).boundingBox(),
    ...buttons.map(button => button.boundingBox()),
  ]);
  assert.equal(await dock.getByRole('tablist').count(), 1, 'The existing tablist lives in the capsule');
  assert(tabs.x > back.x + back.width && tabs.y >= content.y, 'Tabs occupy the right side of the capsule');
  assert(bounds.every((item, index) => item.y === bounds[0].y &&
    (index === 0 || item.x > bounds[index - 1].x + bounds[index - 1].width)), 'Tabs stay on one horizontal row');
  assert(bounds.every(item => item.width >= 44 && item.height >= 32), 'Every tab has a clear touch target');
  async function selected(index, focused = true) {
    assert.equal(await buttons[index].getAttribute('aria-selected'), 'true');
    if (focused) assert(await buttons[index].evaluate(node => node === document.activeElement));
    const page = dialog.getByRole('tabpanel', { name: names[index], exact: true });
    assert(await page.isVisible());
    assert.equal(await page.getAttribute('id'), await buttons[index].getAttribute('aria-controls'));
    assert.equal(await list.locator('[role=tab][tabindex="0"]').count(), 1);
  }
  await buttons[0].press('ArrowRight'); await selected(1);
  await buttons[1].press('ArrowLeft'); await selected(0);
  await buttons[0].press('End'); await selected(names.length - 1);
  await buttons[names.length - 1].press('Home'); await selected(0);
  for (const index of [...buttons.keys()].slice(1).concat(0)) {
    await buttons[index].scrollIntoViewIfNeeded();
    await buttons[index].click();
    await selected(index, false);
  }
}

async function verifyMotion(layer, action, expected, reducedMotion) {
  await action.click();
  if (reducedMotion !== 'reduce') {
    assert(await layer.evaluate((node, name) => {
      const veil = node.querySelector('.mm-parameter-morph-veil');
      const expectedTime = name === 'opening' ? 360 : 280;
      return node.dataset.parameterMotion === name && veil?.getAnimations().some(animation =>
        animation.effect.getTiming().duration === expectedTime &&
        animation.effect.getTiming().easing.replace(/\s/g, '') === 'cubic-bezier(0.22,0.8,0.22,1)');
    }, expected), 'Workflow uses the shared preset-tools morph');
    await layer.page().waitForFunction(() => !document.querySelector('.mm-workflow-layer').dataset.parameterMotion);
  } else {
    assert.equal(await layer.getAttribute('data-parameter-motion'), null);
  }
}

async function toolChrome(panel) {
  return panel.evaluate(node => {
    const head = node.querySelector(':scope > .mm-preset-dialog-head');
    const title = head.querySelector('h3');
    const badge = head.querySelector('.mm-tools-icon');
    const capsule = node.querySelector(':scope > .mm-floating-dock-wrap > .mm-floating-dock');
    const back = capsule.querySelector('.mm-tool-dialog-actions > button');
    const size = element => [Math.round(element.getBoundingClientRect().width), Math.round(element.getBoundingClientRect().height)];
    const insets = element => {
      const style = getComputedStyle(element);
      return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft];
    };
    return {
      head: insets(head), title: [getComputedStyle(title).fontSize, getComputedStyle(title).lineHeight],
      badge: size(badge), capsule: insets(capsule), backHeight: size(back)[1], arrow: size(back.querySelector('svg')),
    };
  });
}
function cardTone(card) {
  return card.evaluate(async node => {
    await new Promise(requestAnimationFrame);
    await Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => undefined)));
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    function sample(color, background) {
      ctx.clearRect(0, 0, 1, 1);
      if (background) {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, 1, 1);
      }
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map(channel => {
        const x = channel / 255;
        return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
      });
      return .2126 * r + .7152 * g + .0722 * b;
    }
    const box = getComputedStyle(node);
    const label = node.querySelector('.mm-settings-entry-label,.mm-card-title');
    const meta = node.querySelector('.mm-card-meta');
    const background = sample(box.backgroundColor);
    const contrast = element => (sample(getComputedStyle(element).color) + .05) / (background + .05);
    return { background, edge: sample(box.borderColor, box.backgroundColor), label: contrast(label),
      ...(meta ? { meta: contrast(meta) } : {}) };
  });
}

async function verifySettledEntry(card, reducedMotion) {
  await card.locator('canvas').waitFor({ state: 'hidden' });
  const breaths = await card.evaluate(node => node.getAnimations({ subtree: true })
    .filter(animation => animation.animationName === 'mm-pm-workflow-breathe')
    .map(animation => {
      const timing = animation.effect.getTiming();
      return [timing.duration, timing.iterations === Infinity];
    }));
  assert.deepEqual(breaths, reducedMotion === 'reduce' ? [] : [[2800, true], [2800, true]]);
}

async function run() {
  if (shots) await fs.mkdir(shots, { recursive: true });
  const browser = await chromium.launch({ headless: true, channel: 'chromium', args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    for (const { name, width, height, reducedMotion } of [
      { name: 'desktop', width: 1360, height: 820, reducedMotion: 'no-preference' },
      { name: 'narrow', width: 500, height: 760, reducedMotion: 'no-preference' },
      { name: 'mobile', width: 360, height: 740, reducedMotion: 'reduce' },
      { name: 'small-mobile', width: 320, height: 490, reducedMotion: 'no-preference' },
    ]) {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion, hasTouch: name !== 'desktop', offline: true });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', error => errors.push(String(error)));
      const url = pathToFileURL(path.join(__dirname, '../delivery/preview.html'));
      url.searchParams.set('workflows', '1');
      await page.addInitScript(() => {
        window.workflowChargeAnimations = [];
        const observer = new MutationObserver(records => {
          for (const { target, oldValue } of records) {
            if (oldValue === null && target.classList.contains('mm-workflow-entry'))
              window.workflowChargeAnimations.push([target.dataset.workflow, target.dataset.enabled]);
          }
        });
        observer.observe(document, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-charging'] });
      });
      await page.goto(url.href);
      const manager = page.locator('.miemie-pm');
      const layer = manager.locator('.mm-workflow-layer');
      const directorSwitch = manager.getByRole('switch', { name: '自动运行故事导演', exact: true });
      const directorEdit = manager.getByRole('button', { name: '编辑故事导演', exact: true });
      const polisherSwitch = manager.getByRole('switch', { name: '自动运行润色工具', exact: true });
      const polisherEdit = manager.getByRole('button', { name: '编辑润色工具', exact: true });
      await directorSwitch.waitFor();
      assert.equal(await manager.locator('.mm-preset-settings-entries + .mm-workflow-entries').count(), 1);
      assert.equal(await manager.locator('.mm-workflow-entry .mm-settings-entry-icon svg').count(), 2);
      assert.equal(await manager.locator('.mm-workflow-entry :is(img,small,[data-state])').count(), 0);
      assert.equal(await manager.locator('.mm-toggle.mm-workflow-entry-toggle').count(), 2);
      assert.deepEqual(await directorSwitch.evaluate(button => {
        const rail = getComputedStyle(button, '::before'), thumb = getComputedStyle(button, '::after');
        return [rail.height, thumb.width, thumb.height, thumb.borderRadius];
      }), width <= 340 ? ['22px', '16px', '16px', '50%'] : ['24px', '18px', '18px', '50%']);
      const directorCard = manager.locator('.mm-workflow-entry[data-workflow=director]');
      const polisherCard = manager.locator('.mm-workflow-entry[data-workflow=polisher]');
      const inactive = await cardTone(directorCard);
      const inactivePink = await cardTone(polisherCard);
      assert(inactive.label >= 4.5 && inactivePink.label >= 4.5, 'Inactive workflow text remains readable');
      const inactivePrompt = manager.locator('.mm-card[data-attached=true][data-enabled=false]').first();
      const activePrompt = manager.locator('.mm-card[data-attached=true][data-enabled=true]').first();
      const [offPrompt, onPrompt] = await Promise.all([cardTone(inactivePrompt), cardTone(activePrompt)]);
      assert(offPrompt.background < onPrompt.background && offPrompt.edge < onPrompt.edge);
      assert(offPrompt.label >= 4.5 && offPrompt.meta >= 4.5, 'Inactive prompt text remains readable');
      const [navigation, toggle] = await Promise.all([directorEdit.boundingBox(), directorSwitch.boundingBox()]);
      assert(toggle.width >= 44 && toggle.height >= 44 && navigation.x + navigation.width <= toggle.x + .01);
      const [directorBounds, polisherBounds] = await Promise.all([directorCard.boundingBox(), polisherCard.boundingBox()]);
      assert.equal(directorBounds.height, name === 'desktop' ? 52 : 46);
      assert.equal(polisherBounds.height, directorBounds.height);
      assert.equal(polisherBounds.y, directorBounds.y);
      let offHover;
      if (name === 'desktop') {
        await directorEdit.hover();
        offHover = await cardTone(directorCard);
        await directorSwitch.hover();
        assert.deepEqual(await cardTone(directorCard), offHover, 'Both targets highlight the same whole card');
        assert(offHover.edge > inactive.edge && offHover.background > inactive.background);
        assert(await directorCard.locator('button').evaluateAll(buttons =>
          buttons.every(button => getComputedStyle(button).backgroundColor === 'rgba(0, 0, 0, 0)')));
        await inactivePrompt.hover();
        const promptHover = await cardTone(inactivePrompt);
        assert(promptHover.edge < onPrompt.edge && promptHover.background < onPrompt.background);
        await page.mouse.move(0, 0);
      }
      await directorSwitch.press('Space');
      assert.equal(await directorSwitch.getAttribute('aria-checked'), 'true');
      assert.equal(await polisherSwitch.getAttribute('aria-checked'), 'false');
      assert.equal(await layer.isVisible(), false);
      const expectedCharge = reducedMotion === 'reduce' ? [] : [['director', 'true']];
      assert.deepEqual(await page.evaluate(() => window.workflowChargeAnimations), expectedCharge);
      assert.equal(await directorCard.locator('.mm-settings-entry-icon').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(31, 65, 113)');
      await verifySettledEntry(directorCard, reducedMotion);
      await page.mouse.click(0, 0);
      await directorSwitch.evaluate(node => node.blur());
      const active = await cardTone(directorCard);
      assert(active.edge > inactive.edge && active.background > inactive.background);
      if (offHover) assert(active.edge > offHover.edge && active.background > offHover.background);
      await shot(manager, name + '-entries');

      const director = manager.getByRole('dialog', { name: '故事导演', exact: true });
      await verifyMotion(layer, directorEdit, 'opening', reducedMotion);
      await director.waitFor();
      assert.equal(await director.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(14, 21, 34)');
      const directorPreset = await headerPreset(director);
      await verifyHeaderIcon(director, manager.locator('.mm-workflow-entry[data-workflow="director"]'));
      await inset(manager, director);
      await centeredAtNinetyFivePercent(manager, director);
      await fixedRails(director, director.locator(':scope > .mm-preset-dialog-head'), director.locator('.sp-tab-content'),
        director.locator(':scope > .mm-floating-dock-wrap .mm-floating-dock'));
      await verifyWorkflowTabs(director, '.sp-tab-content', ['提示词', '接口与调试'], ['提示词', '接口与调试']);
      await director.locator(':scope > .mm-preset-dialog-head').click({ position: { x: 4, y: 4 } });
      assert.equal(await director.locator('[data-sp-toggle]').count(), 0);
      const promptTab = director.getByRole('tab', { name: '提示词', exact: true });
      assert.equal(await promptTab.getAttribute('aria-selected'), 'true');
      const prompts = director.getByRole('tabpanel', { name: '提示词', exact: true });
      const mainAPI = prompts.getByRole('region', { name: '主 API 提示词', exact: true });
      const sideAPI = prompts.getByRole('region', { name: '副 API 提示词', exact: true });
      assert.deepEqual(await prompts.locator('.sp-prompt-sections > section > h3.sp-page-heading').allTextContents(),
        ['主 API 提示词', '副 API 提示词']);
      assert.deepEqual(await sideAPI.getByRole('heading', { level: 4 }).allTextContents(), ['预设规划', '导演规划', '最高指令']);
      assert.deepEqual(await mainAPI.getByRole('heading', { level: 4 }).allTextContents(), ['执笔要求']);
      assert.equal(await mainAPI.locator('[data-sp-writer-add]').count(), 1);
      assert(await mainAPI.locator('.sp-library-tools').evaluate(header => {
        const title = header.querySelector('h4');
        return header.scrollWidth <= header.clientWidth + 1 &&
          title.getBoundingClientRect().height <= parseFloat(getComputedStyle(title).lineHeight) + .2;
      }));
      assert.equal(await sideAPI.locator('[data-sp-writer-add]').count(), 0);
      assert.equal(await mainAPI.locator('.sp-library-box').count(), 1);
      assert.equal(await sideAPI.locator('.sp-prompt-libraries > .sp-library-box').count(), 3);
      const [mainLayout, sideLayout] = await prompts.evaluate(pane =>
        [...pane.querySelectorAll('.sp-prompt-sections > section')].map(region => {
          const heading = region.querySelector(':scope > h3').getBoundingClientRect();
          const card = region.querySelector('.sp-library-box').getBoundingClientRect();
          return { left: heading.left, height: heading.height, gap: card.top - heading.bottom };
        }));
      assert(Math.abs(mainLayout.left - sideLayout.left) < .1);
      assert(Math.abs(mainLayout.height - sideLayout.height) < .1);
      assert(Math.abs(mainLayout.gap - (width <= 420 ? 12 : 16)) < .1);
      assert(Math.abs(mainLayout.gap - sideLayout.gap) < .1);
      assert.equal(await director.locator('[data-sp-tab-writer]').count(), 0);
      await shot(manager, name + '-director');
      assert.equal(await director.getByRole('button', { name: '悬浮球设置', exact: true }).count(), 0);
      assert.equal(await director.locator('.mm-launcher-settings-layer').count(), 0);
      const directorChrome = await toolChrome(director);
      await director.locator('[data-sp-planning-add]').click();
      const chooser = director.locator('[data-sp-planning-template]');
      await inset(director, chooser);
      await chooser.locator('[data-sp-planning-single]').click();
      const planning = director.locator('[data-sp-planning-editor]');
      await inset(director, planning);
      await planning.locator('[data-sp-planning-name]').fill('浏览器测试规划');
      await planning.locator('textarea').fill('[停点]: 等待玩家回应。');
      await shot(manager, name + '-director-prompt');
      await planning.locator('[data-sp-planning-close]').click();
      await director.getByRole('tab', { name: '接口与调试' }).click();
      await director.getByRole('combobox', { name: '选择 API' }).waitFor();
      await director.getByRole('heading', { name: '导演调试' }).waitFor();
      await verifyMotion(layer, director.getByRole('button', { name: '返回', exact: true }), 'closing', reducedMotion);
      await layer.waitFor({ state: 'hidden' });
      assert.equal(await directorSwitch.getAttribute('aria-checked'), 'true');
      assert.deepEqual(await page.evaluate(() => window.workflowChargeAnimations), expectedCharge, 'Returning home never repeats activation');
      await verifyMotion(layer, directorEdit, 'opening', reducedMotion);
      await director.locator('[data-sp-plannings]').getByText('浏览器测试规划').waitFor();
      await page.keyboard.press('Escape');
      await layer.waitFor({ state: 'hidden' });

      const polisher = manager.getByRole('dialog', { name: '润色工具', exact: true });
      await verifyMotion(layer, polisherEdit, 'opening', reducedMotion);
      await polisher.waitFor();
      assert.equal(await polisher.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(27, 17, 26)');
      const polisherPreset = await headerPreset(polisher);
      await verifyHeaderIcon(polisher, manager.locator('.mm-workflow-entry[data-workflow="polisher"]'));
      assert(await polisher.getByRole('button', { name: '返回', exact: true }).evaluate(button =>
        Boolean(button.getClientRects().length && !button.closest('[inert]') &&
          getComputedStyle(button.closest('section[role=dialog]')).opacity === '1')));
      await inset(manager, polisher);
      await centeredAtNinetyFivePercent(manager, polisher);
      await fixedRails(polisher, polisher.locator(':scope > .mm-preset-dialog-head'), polisher.locator('.mt-tab-content'),
        polisher.locator(':scope > .mm-floating-dock-wrap .mm-floating-dock'));
      await verifyWorkflowTabs(polisher, '.mt-tab-content', ['翻译/润色提示库', '提示词', '接口与调试'],
        ['提示库', '提示词', '接口与调试']);
      assert.equal(await polisher.getByRole('button', { name: /^自动处理/ }).count(), 0);
      assert.equal(await polisher.locator('[data-send-original],[data-translate],[data-restore]').count(), 0);
      assert.equal(await polisher.getByRole('button', { name: '悬浮球设置', exact: true }).count(), 0);
      assert.equal(await polisher.locator('.mm-launcher-settings-layer').count(), 0);
      const polisherChrome = await toolChrome(polisher);
      assert.equal(await polisherSwitch.getAttribute('aria-checked'), 'false');
      await shot(manager, name + '-polisher');
      await polisher.locator('[data-template-new]').click();
      const editor = polisher.locator('[data-template-editor]');
      await inset(polisher, editor);
      await editor.locator('[data-edit-name]').fill('浏览器测试润色');
      await editor.locator('[data-edit-rules]').fill('保留人物的口吻。');
      await editor.getByRole('combobox').click();
      await editor.getByRole('option', { name: '润色模式' }).click();
      await shot(manager, name + '-polisher-prompt');
      await editor.locator('[data-template-save]').click();
      await polisher.getByRole('button', { name: '选用：浏览器测试润色' }).click();
      assert.equal(await polisher.getByRole('button', { name: '选用：浏览器测试润色' }).getAttribute('aria-pressed'), 'true');
      const promptSettings = polisher.getByRole('tabpanel', { name: '提示词', exact: true });
      await polisher.getByRole('tab', { name: '提示词', exact: true }).click();
      assert.deepEqual(await promptSettings.locator('textarea').evaluateAll(areas => areas.map(area =>
        area.getAttributeNames().find(attribute => attribute.startsWith('data-')))),
      ['data-pre-text', 'data-post-text', 'data-protected-tags', 'data-term-text']);
      await promptSettings.locator('[data-pre-text]').fill('保留语气。');
      await promptSettings.locator('[data-pre-role]').selectOption('user');
      await promptSettings.locator('[data-post-text]').fill('只输出结果。');
      await promptSettings.locator('[data-post-role]').selectOption('assistant');
      await promptSettings.locator('[data-protected-tags]').fill('<skip>');
      await promptSettings.locator('[data-term-text]').fill('测试 = 示例');
      await polisher.getByRole('button', { name: '返回', exact: true }).click();
      await layer.waitFor({ state: 'hidden' });
      if (name !== 'desktop') await polisherSwitch.tap();
      else await polisherSwitch.press('Space');
      assert.equal(await polisherSwitch.getAttribute('aria-checked'), 'true');
      if (reducedMotion !== 'reduce') expectedCharge.push(['polisher', 'true']);
      assert.deepEqual(await page.evaluate(() => window.workflowChargeAnimations), expectedCharge);
      assert.equal(await polisherCard.locator('.mm-settings-entry-icon').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(95, 41, 77)');
      await verifySettledEntry(polisherCard, reducedMotion);
      const activePink = await cardTone(polisherCard);
      assert(activePink.edge > inactivePink.edge && activePink.background > inactivePink.background);
      await shot(manager, name + '-both-entries-active');
      await verifyMotion(layer, polisherEdit, 'opening', reducedMotion);
      await polisher.getByRole('button', { name: '选用：浏览器测试润色' }).waitFor();
      assert.equal(await polisher.locator('[data-auto]').count(), 0);
      assert.equal(await polisher.getByRole('button', { name: '选用：浏览器测试润色' }).getAttribute('aria-pressed'), 'true');
      await polisher.getByRole('tab', { name: '提示词', exact: true }).click();
      assert.equal(await promptSettings.locator('[data-pre-text]').inputValue(), '保留语气。');
      assert.equal(await promptSettings.locator('[data-pre-role]').inputValue(), 'user');
      assert.equal(await promptSettings.locator('[data-post-text]').inputValue(), '只输出结果。');
      assert.equal(await promptSettings.locator('[data-post-role]').inputValue(), 'assistant');
      assert.equal(await promptSettings.locator('[data-protected-tags]').inputValue(), '<skip>');
      assert.equal(await promptSettings.locator('[data-term-text]').inputValue(), '测试 = 示例');
      await polisher.getByRole('button', { name: '返回', exact: true }).click();
      await layer.waitFor({ state: 'hidden' });
      assert.equal(await polisherSwitch.getAttribute('aria-checked'), 'true');

      await manager.getByRole('button', { name: '预设工具', exact: true }).click();
      const toolsDialog = manager.locator('.mm-tools-dialog');
      await toolsDialog.waitFor();
      await page.waitForFunction(() => !document.querySelector('.mm-preset-tools-layer').dataset.parameterMotion);
      await inset(manager, toolsDialog);
      await shot(manager, name + '-preset-tools');
      const presetChrome = await toolChrome(toolsDialog);
      const presetName = await headerPreset(toolsDialog);
      assert(presetName, 'Preset Tools identifies the current preset');
      assert.equal(directorPreset, presetName);
      assert.equal(polisherPreset, presetName);
      assert.deepEqual(directorChrome, presetChrome);
      assert.deepEqual(polisherChrome, presetChrome);
      await toolsDialog.getByRole('button', { name: '返回', exact: true }).click();
      await toolsDialog.waitFor({ state: 'hidden' });
      const managerGear = manager.getByRole('button', { name: '悬浮球设置', exact: true });
      await managerGear.click();
      const appearance = manager.locator('.mm-launcher-settings-layer [role=dialog]');
      await appearance.waitFor();
      await appearance.getByRole('button', { name: '返回', exact: true }).click();
      assert.equal(await page.locator(':modal').count(), 0);
      await directorSwitch.press('Space');
      assert.equal(await directorSwitch.getAttribute('aria-checked'), 'false');
      if (reducedMotion !== 'reduce') expectedCharge.push(['director', 'false']);
      assert.deepEqual(await page.evaluate(() => window.workflowChargeAnimations), expectedCharge, 'Turning off reverses the one-shot canvas');
      await directorCard.locator('canvas').waitFor({ state: 'hidden' });
      await page.reload();
      assert.equal(await polisherSwitch.getAttribute('aria-checked'), 'true');
      assert.deepEqual(await page.evaluate(() => window.workflowChargeAnimations), [], 'Stored activation skips the one-shot canvas');
      await verifySettledEntry(polisherCard, reducedMotion);
      if (name === 'desktop') {
        await page.evaluate(() => {
          const save = Storage.prototype.setItem;
          Storage.prototype.setItem = function(key, value) {
            if (key === 'miemie_preset_manager_message_tools_by_preset_v2') throw new Error('Synthetic storage error');
            return save.call(this, key, value);
          };
        });
        await directorSwitch.press('Space');
        await manager.getByText('浏览器无法保存本次更改。', { exact: true }).waitFor();
        assert.equal(await directorSwitch.getAttribute('aria-checked'), 'false', 'A failed local write leaves the switch off');
        assert.equal(await directorCard.getAttribute('data-enabled'), 'false');
        await polisherSwitch.press('Space');
        assert.equal(await polisherSwitch.getAttribute('aria-checked'), 'true', 'A failed local write leaves an enabled switch on');
        assert.equal(await polisherCard.getAttribute('data-enabled'), 'true');
        assert.deepEqual(await page.evaluate(() => window.workflowChargeAnimations), [], 'A failed local write never charges');
      }
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`Original workflow panels passed at ${name} (${width} × ${height})`);
    }
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
