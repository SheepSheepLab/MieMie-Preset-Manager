// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { chromium, expect } = require('playwright/test');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{width: 1280, height: 900}, {width: 402, height: 708}, {width: 341, height: 720}, {width: 320, height: 720}]) {
      const page = await browser.newPage({ viewport, hasTouch: viewport.width < 500, reducedMotion: 'reduce' });
      await page.goto(pathToFileURL(path.resolve(__dirname, '../delivery/preview.html')).href + '?workflows');
      const manager = page.locator('.miemie-pm');
      const home = manager.locator('.mm-frame');
      const dock = home.locator('.mm-floating-dock');
      await home.locator('.mm-card').first().waitFor();
      assert.equal(await dock.count(), 1, 'the home page owns one action capsule');
      const headerLayout = await home.locator('.mm-brandline').evaluate(header => {
        const setting = header.querySelector('.mm-launcher-settings-button');
        const bounds = setting.getBoundingClientRect();
        const centerY = rect => rect.y + rect.height / 2;
        const viewBox = setting.querySelector('svg').getBoundingClientRect();
        const ring = setting.querySelector('path').getBBox();
        const teeth = setting.querySelector('path:last-child').getBBox();
        return {
          rowCenter: centerY(bounds) - header.getBoundingClientRect().top,
          toolbarClearance: header.nextElementSibling.getBoundingClientRect().top - bounds.bottom,
          boxOffset: [viewBox.x + viewBox.width / 2 - bounds.x - bounds.width / 2, centerY(viewBox) - centerY(bounds)],
          glyphOffset: [teeth.x + teeth.width / 2 - ring.x - ring.width / 2, centerY(teeth) - centerY(ring)],
        };
      });
      assert.ok(headerLayout.glyphOffset.every(offset => Math.abs(offset) < .02), 'gear teeth share the center of the inner ring');
      assert.deepEqual(headerLayout.boxOffset, [0, 0], 'gear viewport is centered in the round setting button');
      assert.equal(headerLayout.rowCenter, 26, 'header content sits three CSS pixels lower');
      assert.ok(headerLayout.toolbarClearance >= 0, 'the setting hit target stays above the toolbar');
      const actions = dock.locator('button');
      assert.deepEqual(await actions.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))),
        ['关闭预设管理', '新增条目', '保存修改', '重新读取实际状态']);
      const geometry = await home.evaluate(node => {
        const frame = node.getBoundingClientRect();
        const list = node.querySelector('.mm-scroll').getBoundingClientRect();
        const capsule = node.querySelector('.mm-floating-dock').getBoundingClientRect();
        const primary = node.querySelector('.mm-floating-dock .mm-dock-primary');
        const primaryRect = primary.getBoundingClientRect();
        const primaryFill = getComputedStyle(primary, '::before');
        return {
          bottomGap: frame.bottom - list.bottom, overlays: list.bottom > capsule.bottom,
          capsuleHeight: capsule.height, capsuleGap: frame.bottom - capsule.bottom,
          primaryHitHeight: primaryRect.height, primaryVisualHeight: primaryRect.height - parseFloat(primaryFill.top) - parseFloat(primaryFill.bottom),
        };
      });
      assert.ok(geometry.overlays && geometry.bottomGap < 3, 'content reaches the frame bottom and scrolls behind the capsule');
      assert.equal(geometry.capsuleHeight, 46, 'Gemini reference outer height');
      assert.equal(geometry.capsuleGap, 11, 'reference placement above the window edge');
      assert.equal(geometry.primaryVisualHeight, 36, 'reference visible primary pill');
      assert.equal(geometry.primaryHitHeight, 44, 'preserve the touch target height');
      const homeFaces = await dock.evaluate(shell => {
        const bounds = shell.getBoundingClientRect();
        const faces = [...shell.querySelectorAll('.mm-dock-fixed > button')].map(node => {
          const box = node.getBoundingClientRect();
          const face = getComputedStyle(node, '::before');
          return { left: box.left + parseFloat(face.left), right: box.right - parseFloat(face.right) };
        });
        return {
          edges: [faces[0].left - bounds.left, bounds.right - faces[3].right],
          gaps: [faces[1].left - faces[0].right, faces[3].left - faces[2].right],
        };
      });
      assert.deepEqual(homeFaces.edges, [5, 5], 'outer text and icon faces align with both capsule edges');
      assert.deepEqual(homeFaces.gaps, [8, 8], 'text and icon groups have the same visible gap');
      const iconBoxes = await dock.locator('button.mm-icon').evaluateAll(nodes => nodes.map(node => {
        const face = getComputedStyle(node, '::before');
        const width = node.getBoundingClientRect().width;
        return { width, face: width - parseFloat(face.left) - parseFloat(face.right) };
      }));
      assert.equal(iconBoxes.length, 2);
      for (const icon of iconBoxes) {
        assert.equal(icon.face, 36, 'Gemini icon-only button visual width');
        assert.equal(icon.width, 44, 'preserve the full icon touch target');
      }
      await expect(dock).toHaveCSS('backdrop-filter', /url\(.*mm-obsidian-lens/);
      assert.equal(await home.locator('.mm-category-row button:not(.mm-tab):not(.mm-entry-search button)').count(), 0,
        'only the entry search and group tabs belong in this row, all session actions stay in the dock');
      assert.deepEqual(await home.locator('.mm-category-row .mm-entry-search button').evaluateAll(nodes =>
        nodes.map(node => [node.getAttribute('aria-label'),node.hidden])), [['搜索条目',false],['关闭搜索',true]]);
      if (viewport.width < 500) {
        const entryAxes = await home.locator('.mm-parameter-entry,.mm-workflow-entry-edit').evaluateAll(entries => entries.map(entry => {
          const icon = entry.querySelector('.mm-settings-entry-icon').getBoundingClientRect();
          const label = entry.querySelector('.mm-settings-entry-label');
          return {
            iconCenter: icon.x + icon.width / 2,
            labelStart: label.getBoundingClientRect().x,
            labelClips: label.scrollWidth > label.clientWidth,
          };
        }));
        assert.equal(entryAxes.length, 4);
        assert.deepEqual(entryAxes.slice(0, 2), entryAxes.slice(2), 'compact home rows align icons and labels by column');
        assert.ok(entryAxes.every(entry => !entry.labelClips), 'compact home labels are fully visible');
      }
      await home.locator('.mm-card').first().getByRole('button', {name:'编辑条目'}).click();
      const editor = manager.getByRole('dialog', {name:'编辑条目', exact:true});
      const editorDock = editor.locator('.mm-floating-dock');
      const text = editor.getByRole('tab', {name:'正文', exact:true});
      const advanced = editor.getByRole('tab', {name:'高级设置'});
      await expect(text).toHaveAttribute('aria-selected', 'true');
      assert.equal(await editorDock.getByRole('tab').count(), 2);
      assert.equal(await editorDock.getByRole('button', {name:'取消', exact:true}).count(), 1);
      const editorLayout = await editorDock.evaluate(dock => {
        const surface = dock.getBoundingClientRect();
        const actions = dock.querySelector('.mm-dock-fixed').getBoundingClientRect();
        const rail = dock.querySelector('.mm-dock-tab-rail').getBoundingClientRect();
        const tabs = dock.querySelector('.mm-dock-tabs');
        const controls = [...dock.querySelector('.mm-dock-fixed').children].map(control => control.getBoundingClientRect());
        return {
          separate: actions.left >= surface.left && actions.right <= rail.left && rail.right <= surface.right,
          accessible: controls.every(control => control.left >= actions.left && control.right <= actions.right),
          wideActions: controls.every(control => control.width >= 75.5),
          tabsFit: tabs.scrollWidth <= tabs.clientWidth + 2,
        };
      });
      assert.ok(editorLayout.separate && editorLayout.accessible && editorLayout.wideActions, JSON.stringify(editorLayout));
      if (viewport.width >= 402) assert.ok(editorLayout.tabsFit, 'both editor tabs fit the standard width');
      if (viewport.width === 320) {
        assert.equal(editorLayout.tabsFit, false, 'only the right tab rail should scroll at the narrowest width');
        await text.press('ArrowRight');
        await expect(advanced).toBeFocused();
        assert.ok(await editorDock.locator('.mm-dock-tabs').evaluate(tabs => tabs.scrollLeft > 0));
      } else await advanced.click();
      await expect(advanced).toHaveAttribute('aria-selected', 'true');
      await expect(editor.getByRole('heading', {name:'触发条件', exact:true})).toBeVisible();
      await text.click();
      await expect(editor.getByLabel('内容', {exact:true})).toBeVisible();
      await editorDock.getByRole('button', {name:'取消', exact:true}).click();
      await home.getByRole('button', {name:'预设工具', exact:true}).click();
      const tools = manager.getByRole('dialog', {name:'预设工具', exact:true});
      const engines = tools.getByRole('region', {name:'对话状态'});
      assert.equal(await engines.getByRole('switch').count(), 3);
      assert.equal(await engines.getByRole('button', { name:/编辑.*提示词/ }).count(), 2);
      assert.equal(await tools.locator('.mm-floating-dock').count(), 1);
      const returnInsets = await tools.locator('.mm-floating-dock').evaluate(dock => {
        const dockRect = dock.getBoundingClientRect();
        const action = dock.querySelector('.mm-dock-back');
        const rect = action.getBoundingClientRect();
        const face = getComputedStyle(action, '::before');
        return [
          rect.top + parseFloat(face.top) - dockRect.top,
          dockRect.bottom - rect.bottom + parseFloat(face.bottom),
          rect.left + parseFloat(face.left) - dockRect.left,
          dockRect.right - rect.right + parseFloat(face.right),
        ];
      });
      assert.deepEqual(returnInsets, [5, 5, 5, 5], 'the single return face has the same inset on all sides');
      const inset = await engines.evaluate(section => {
        const box = section.getBoundingClientRect(), row = section.querySelector('.mm-engine-row').getBoundingClientRect();
        return Math.min(row.left - box.left, box.right - row.right);
      });
      assert.ok(inset >= 11, 'engine rows have the reference card inset');
      await tools.getByRole('button', {name:'返回', exact:true}).click();

      async function inspectChildCapsule(surface, labels) {
        const capsule = surface.locator('.mm-floating-dock');
        await expect(capsule).toBeVisible();
        const result = await capsule.evaluate(shell => {
          const rim = shell.getBoundingClientRect();
          const faces = [...shell.querySelectorAll('.mm-dock-fixed > button')].map(node => {
            const box = node.getBoundingClientRect();
            const style = getComputedStyle(node);
            const face = getComputedStyle(node, '::before');
            return {
              label: node.textContent,
              hit: [box.width, box.height],
              top: box.top + parseFloat(face.top) - rim.top,
              bottom: rim.bottom - box.bottom + parseFloat(face.bottom),
              left: box.left + parseFloat(face.left) - rim.left,
              right: rim.right - box.right + parseFloat(face.right),
              buttonBackground: style.backgroundColor,
              buttonBorder: style.borderTopWidth,
              paintsFace: face.backgroundImage !== 'none' || face.backgroundColor !== 'rgba(0, 0, 0, 0)',
            };
          });
          return faces;
        });
        assert.deepEqual(result.map(face => face.label), labels);
        assert.deepEqual([result[0].left, result.at(-1).right], [5, 5]);
        for (const face of result) {
          assert.ok(face.hit[0] >= 76 && face.hit[1] >= 44, 'secondary editor keeps its full tap target');
          assert.deepEqual([face.top, face.bottom], [5, 5], 'secondary editor face follows the shared vertical inset');
          assert.equal(face.buttonBackground, 'rgba(0, 0, 0, 0)', 'legacy button background does not cover the face inset');
          assert.equal(face.buttonBorder, '0px', 'legacy button border does not cover the face inset');
          assert.ok(face.paintsFace, 'secondary editor action paints its shared face');
        }
      }
      const workflowTabs = scope => scope.locator('.mm-dock-tabs');
      async function inspectEditorTextArea(surface) {
        const geometry = await surface.evaluate(node => {
          const rect = node.getBoundingClientRect();
          const textarea = node.querySelector('textarea');
          const editor = textarea.getBoundingClientRect();
          const dock = node.querySelector('.mm-floating-dock').getBoundingClientRect();
          const style = getComputedStyle(textarea);
          return {
            outerBottomGap: rect.bottom - editor.bottom,
            underDock: editor.bottom > dock.bottom,
            lastLineClearance: editor.bottom - parseFloat(style.paddingBottom) - dock.top,
          };
        });
        assert.ok(geometry.outerBottomGap <= 8 && geometry.underDock,
          'textarea should reach the bottom behind the floating capsule: '+JSON.stringify(geometry));
        assert.ok(geometry.lastLineClearance < 0,
          'scrolled last line must remain clear of the capsule: '+JSON.stringify(geometry));
        const field=surface.locator('textarea');
        const original=await field.inputValue();
        const long=Array.from({length:120},(_,i)=>'段落 '+i).join('\n');
        await field.fill(long);
        await field.press('Control+End');
        await field.press('End');
        await page.keyboard.insertText(' 末尾');
        assert.equal(await field.inputValue(),long+' 末尾');
        const reachedEnd=await field.evaluate(area=>{
          area.scrollTop=area.scrollHeight;
          return area.scrollTop>0 && area.scrollHeight-area.clientHeight-area.scrollTop<2;
        });
        assert.ok(reachedEnd,'long text scrolls all the way to its editable last line');
        await field.fill(original);
      }
      async function inspectWorkflow(name) {
        await home.getByRole('button', {name:'编辑' + name, exact:true}).click();
        const workflow = manager.getByRole('dialog', {name, exact:true});
        const tabs = workflowTabs(workflow);
        await expect(tabs).toBeVisible();
        const result = await tabs.evaluate(rail => Array.from(rail.querySelectorAll('button')).slice(0, 2).map(control => {
          const style = getComputedStyle(control);
          const face = getComputedStyle(control, '::before');
          return {
            controlBackground: style.backgroundColor,
            rounding: style.borderTopLeftRadius,
            visualBackground: face.backgroundColor,
            visualBorder: face.borderTopColor,
            height: control.getBoundingClientRect().height,
            selected: control.getAttribute('aria-selected') === 'true',
          };
        }));
        if (name === '故事导演') {
          await workflow.getByRole('button', {name:'新建导演规划', exact:true}).click();
          const template = manager.getByRole('dialog', {name:'选择导演规划模板', exact:true});
          await inspectChildCapsule(template, ['取消']);
          await template.getByRole('button', {name:'取消', exact:true}).click();
          await workflow.getByRole('button', {name:'新建主 API 提示词', exact:true}).click();
          const writer = manager.locator('[data-sp-writer-editor][open]');
          await inspectChildCapsule(writer, ['完成']);
          await inspectEditorTextArea(writer);
          await writer.getByRole('button', {name:'完成', exact:true}).click();
        } else {
          await workflow.getByRole('button', {name:'新建条目', exact:true}).click();
          const prompt = manager.locator('[data-template-editor][open] > form');
          await inspectChildCapsule(prompt, ['返回', '保存']);
          await inspectEditorTextArea(prompt);
          await prompt.getByRole('button', {name:'返回', exact:true}).click();
        }
        await workflow.getByRole('button', {name:'返回', exact:true}).click();
        await expect(workflow).toBeHidden();
        return result;
      }
      const director = await inspectWorkflow('故事导演');
      const polisher = await inspectWorkflow('润色工具');
      assert.deepEqual(polisher, director, 'both workflows share the same active and inactive tab treatments');
      assert.equal(polisher[1].controlBackground, 'rgba(0, 0, 0, 0)');
      assert.equal(polisher[1].visualBackground, 'rgba(0, 0, 0, 0)');
      assert.notEqual(polisher[0].visualBackground, polisher[1].visualBackground);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
