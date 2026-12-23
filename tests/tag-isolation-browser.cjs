// SPDX-License-Identifier: GPL-3.0-or-later
// Exercises the actual settings UI. The local preview does not change a live chat.
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

async function checkTags(pm, snap = async () => {}, checkSaved = async () => {}) {
  const tools = pm.locator('.mm-tools-dialog'), editor = pm.locator('.mm-tool-editor-dialog');
  await pm.getByRole('button', { name: '预设工具', exact: true }).click();
  const edit = tools.getByRole('button', { name: '编辑隔离标签' });
  await edit.waitFor();
  await tools.page().waitForFunction(()=>!document.querySelector('.mm-preset-tools-layer').dataset.parameterMotion);
  await edit.evaluate(e => e.scrollIntoView({ block: 'center' }));
  assert.equal(await tools.locator('.mm-tool-edit-row').count(), 0);
  const rows = await tools.locator('.mm-engine-row:has(.mm-engine-edit)').evaluateAll(rows => rows.map(row => {
    const r = s => row.querySelector(s).getBoundingClientRect();
    const b = r('.mm-engine-edit'), s = r('[role=switch] > span');
    return { name: row.querySelector('h5').textContent, w:b.width, h:b.height, right:s.right,
      gap:s.left - b.right, dy:b.top+b.height/2-s.top-s.height/2 };
  }));
  assert.deepEqual(rows.map(r=>r.name), ['标签隔离', '状态栏引擎', '世界运行报告引擎']);
  for (const row of rows) {
    assert.ok(row.w === row.h && row.w === rows[1].w && Math.abs(row.dy) < .1, JSON.stringify(rows));
    assert.ok(row.gap === rows[1].gap && row.right === rows[1].right, JSON.stringify(rows));
  }
  const master = tools.getByRole('switch', { name:'标签隔离' });
  const switches = tools.locator('.mm-tool-feature > div > [role=switch], .mm-engine-list [role=switch]');
  const offStyles = () => switches.evaluateAll(nodes => nodes.map(node => {
    const track = node.firstElementChild, rect = track.getBoundingClientRect();
    const bar = getComputedStyle(track), knob = getComputedStyle(track, '::after');
    const hit = node.getBoundingClientRect();
    return { state: node.getAttribute('aria-checked'), right: rect.right, w: rect.width, h: rect.height,
      hitW: hit.width, hitH: hit.height, background: bar.backgroundColor, image: bar.backgroundImage,
      border: bar.border, shade: bar.boxShadow, knob: knob.backgroundColor, knobWidth: knob.width, knobHeight: knob.height };
  }));
  const initial = await offStyles();
  assert.equal(initial.length, 8);
  assert.equal(initial[0].state, 'false');
  assert.ok(initial[0].hitW >= 44 && initial[0].hitH >= 44);
  for (const sw of initial) assert.deepEqual(sw, initial[0]);
  if (await master.evaluate(() => matchMedia('(hover:none)').matches && navigator.maxTouchPoints > 0)) {
    for (const name of ['标签隔离', '好感度引擎', '状态栏引擎', '世界运行报告引擎']) {
      const sw = tools.getByRole('switch', { name, exact:true });
      await sw.evaluate(node => node.scrollIntoView({ block:'center' }));
      await sw.tap();
      assert.equal(await sw.getAttribute('aria-checked'), 'true');
      await sw.tap();
      assert.equal(await sw.getAttribute('aria-checked'), 'false');
      // Chromium can still be painting the pressed frame when tap() resolves.
      // Check the released button, including any emulated :hover left by touch.
      await sw.page().waitForFunction(node => !node.matches(':active'), await sw.elementHandle());
      await sw.evaluate(async node => Promise.all(node.getAnimations({ subtree:true }).map(a => a.finished)));
      assert.equal(await sw.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
      assert.deepEqual(await offStyles(), initial);
    }
    await edit.evaluate(node => node.scrollIntoView({ block:'center' }));
  }
  await master.click();
  assert.equal(await master.getAttribute('aria-checked'),'true');
  await snap('tags-row', tools);
  const save = editor.getByRole('button', { name:'保存', exact:true });
  const back = editor.getByRole('button', { name:'返回', exact:true });
  const chips = editor.locator('.mm-tag-chip');
  const dim = editor.locator('.mm-tag-chip[aria-pressed=false]');
  const open = async () => { await edit.click();await editor.waitFor();await chips.first().waitFor(); };
  const leave = async button => { await button.click();await editor.waitFor({state:'hidden'}); };
  await open();
  assert.equal(await chips.count(),15);
  assert.ok(await editor.locator('.mm-tag-list').evaluate(e=>e.scrollHeight<=e.clientHeight && e.scrollWidth<=e.clientWidth));
  assert.equal(await editor.locator('.mm-tag-chip[aria-pressed=true]').count(),15);
  assert.ok(await save.isDisabled());
  const first = chips.first();
  const color = () => first.evaluate(e => [e,e.firstChild].map(n=>getComputedStyle(n).backgroundColor+' '+getComputedStyle(n).color));
  const before = await color();
  await first.click();assert.equal(await dim.count(),1);assert.ok(await save.isEnabled());
  await first.press('Space');assert.equal(await dim.count(),0);assert.ok(await save.isDisabled());
  await first.press('Enter');await leave(back);
  await open();assert.equal(await dim.count(),0);
  await first.click();await chips.nth(3).click();
  await editor.page().waitForFunction(()=>document.querySelector('.mm-tag-chip').getAnimations().length===0);
  const after = await color();
  assert.ok(before[0]!==after[0] && before[1]!==after[1]);
  await snap('tags-dim', editor);
  await leave(save);await checkSaved(true);await open();assert.equal(await dim.count(),2);
  const custom = editor.getByLabel('额外标签');
  await custom.fill('.*');assert.ok(await save.isDisabled());
  await custom.fill('<quest_log>\n任务');await leave(save);
  await master.click();assert.equal(await master.getAttribute('aria-checked'),'false');
  await master.click();await open();assert.equal(await dim.count(),2);assert.equal(await custom.inputValue(),'quest_log\n任务');
  const disabled = await dim.all();
  for (const chip of disabled.reverse()) await chip.click();
  assert.equal(await dim.count(),0);
  await custom.fill('');await leave(save);await checkSaved(false);
  await tools.locator('.mm-dock-back').click();await tools.waitFor({state:'hidden'});
  return rows;
}
module.exports = checkTags;

if(require.main === module) (async()=>{
  const { chromium, webkit } = require('playwright');
  const url = pathToFileURL(path.resolve(__dirname,'../delivery/preview.html')).href+'?workflows=1&binding=1';
  for (const engine of [chromium,webkit]) {
    const browser = await engine.launch({headless:true});
    try {
      for (const [width,height] of [[390,844],[320,568],[844,390],[1280,902]]) {
        const p = await browser.newPage({ viewport:{width,height}, hasTouch:width < 1000,
          reducedMotion:width===844?'reduce':'no-preference' });
        p.setDefaultTimeout(4800);
        const errors=[];
        p.on('pageerror', e=>errors.push(e.message));
        await p.route(/^https?:/, r=>{errors.push(r.request().url());return r.abort()});
        await p.goto(url);
        const pm = p.locator('.miemie-pm:visible');
        await pm.waitFor();
        const orb = await p.locator('[data-miemie-preset-manager-standalone]').boundingBox();
        if(orb){
          await p.mouse.move(orb.x+orb.width/2,orb.y+orb.height/2);
          await p.mouse.down();await p.mouse.move(16,16,{steps:8});await p.mouse.up();
        }
        const image = process.env.MM_SHOTS && path.resolve(process.env.MM_SHOTS, engine.name()+'-'+width+'-');
        const rows = await checkTags(pm, image ? async(name,el)=>{
          await p.mouse.move(2,2);await p.waitForTimeout(410);await el.screenshot({path:image+name+'.png'});
        } : undefined).catch(async e=>{if (image) await p.screenshot({path:image+'error.png'});throw e});
        assert.deepEqual(errors,[]);
        console.log(engine.name(),width,height,JSON.stringify(rows),'PASS');
        await p.close();
      }
    } finally {await browser.close();}
  }
})().catch(e=>{console.error(e);process.exitCode=1});
