// SPDX-License-Identifier: GPL-3.0-or-later
// Use the real editor controls. Replay mobile viewport changes; no real IME.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const btn = (ui, name) => ui.getByRole('button',{name,exact:true});
const text = Array.from({length:72},(_,i)=>'第'+(i+1)+'行 · 风吹亮了沿岸的灯。').join('\n');
async function checkEditors(pm, {height,visible,shift,snap=async()=>{},label='',comparison=false}) {
  const page = pm.page();
  const pause = () => page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  async function exercise(dialog, title, body, key, other) {
    const draft=key==='tags'?Array.from({length:72},(_,i)=>'quest_'+i).join('\n'):text;
    const suffix=key==='tags'?'_end':'末句。';
    const state = el => el.evaluate(input=>{
      const v = visualViewport, box = input.closest('.mm-capsule-surface');
      const bounds = el => {
        const r=el.getBoundingClientRect();
        return [r.top-v.offsetTop,r.bottom-v.offsetTop,r.width,r.left];
      };
      return {dialog:bounds(box), dock:bounds(box.querySelector(':scope > .mm-floating-dock-wrap .mm-floating-dock')),
        field:bounds(input),font:parseFloat(getComputedStyle(input).fontSize),active:document.activeElement===input,
        textBottom:bounds(input)[0]+input.clientTop+input.clientHeight-parseFloat(getComputedStyle(input).paddingBottom),
        below:input.scrollHeight-input.scrollTop-input.clientHeight, selection:[input.selectionStart,input.selectionEnd]};
    });
    await dialog.waitFor();
    await pause();
    await dialog.evaluate(el=>Promise.all(el.getAnimations({subtree:true})
      .filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));
    const base = await state(body);
    const check = async (el, phase) => {
      const g = await state(el), msg = JSON.stringify({label,key,phase,base,g});
      console.log(label,key,phase,JSON.stringify(g));
      for (const name of ['dialog','dock'])
        assert(g[name].every((n,i)=>Math.abs(n-base[name][i])<=1.5),msg);
      if (phase!=='rest') {
        assert(g.active && g.dock[0]>visible && g.font>=16,msg);
        assert(g.field[0]>=0 && g.field[1]-g.field[0]>=32,msg);
        if (el===body) {
          assert(Math.abs(g.field[2]-base.field[2])<=1 && Math.abs((g.field[1]-g.field[0])-(base.field[1]-base.field[0]))<=1,msg);
          assert(g.textBottom<=visible+1 && g.textBottom-g.field[0]>=32,msg);
          if (['planning','requirement','writer','polisher','status','report'].includes(key) &&
            base.field[0]+68<=visible) assert(Math.abs(g.field[0]-base.field[0])<=1,msg);
        } else assert(g.field[1]<=visible+1,msg);
      }
      return g;
    };
    if (title) {
      await title.tap();
      await shift(visible);
      await snap(key+'-title',visible);
      await check(title,'title');
      await title.fill('新标题·验收');
      if (other) {
        await other.tap();
        await pause();
        await check(other,'language');
        await other.fill('简体中文');
      }
      await shift(height);
      await check(title,'rest');
    }
    await body.tap({position:{x:18,y:16}});
    await body.fill(draft);
    await body.evaluate(t=>{t.setSelectionRange(t.value.length,t.value.length); t.scrollTop=t.scrollHeight;});
    for (const fraction of [.35,.7,1]) await shift(Math.round(height-(height-visible)*fraction));
    await snap(key+'-end',visible);
    const end = await check(body,'end');
    assert(end.below<=2,JSON.stringify(end));
    assert.deepEqual(end.selection,[draft.length,draft.length]);
    if (key==='tags') {
      await page.keyboard.insertText('!');
      assert.equal(await body.getAttribute('aria-invalid'),'true');
      await check(body,'invalid tag');
      await page.keyboard.press('Backspace');
      assert.equal(await body.getAttribute('aria-invalid'),'false');
    }
    await page.keyboard.insertText(suffix);
    await shift(visible,16);
    assert((await check(body,'pan')).below<=2);
    await shift(visible);
    assert.equal(await body.inputValue(),draft+suffix);
    if (title) {
      await title.tap();
      await pause();
      await check(title,'back to title');
      assert.equal(await title.inputValue(),'新标题·验收');
      await body.tap({position:{x:18,y:16}});
      await pause();
      await check(body,'back to text');
    }
    await shift(height);
    await check(body,'rest');
    assert.equal(await pm.locator('[data-writing]').count(),0);
    console.log('PASS',label,key);
  }
  const director=pm.getByRole('dialog',{name:'故事导演',exact:true});
  await btn(pm,'编辑故事导演').tap();
  for (const kind of ['planning','requirement','writer']) {
    await director.locator('[data-sp-'+kind+'-add]').tap();
    if (kind==='planning') await director.locator('[data-sp-planning-single]').tap();
    const dialog = director.locator('[data-sp-'+kind+'-editor]');
    await exercise(dialog,dialog.locator('input'),dialog.locator('textarea'),kind);
    await dialog.locator('[data-sp-'+kind+'-close]').tap();
    await dialog.waitFor({state:'hidden'});
  }
  await btn(director,'返回').tap();
  await director.waitFor({state:'hidden'});
  await btn(pm,'编辑润色工具').tap();
  const polish=pm.getByRole('dialog',{name:'润色工具',exact:true});
  await polish.locator('[data-template-new]').tap();
  const dialog=polish.locator('[data-template-editor]');
  await exercise(dialog,dialog.locator('[data-edit-name]'),dialog.locator('[data-edit-rules]'),'polisher',dialog.locator('[data-edit-target]'));
  await dialog.locator('[data-template-close]').tap();
  await dialog.waitFor({state:'hidden'});
  await polish.getByRole('tab',{name:'提示词',exact:true}).tap();
  const prompts=polish.getByRole('tabpanel',{name:'提示词',exact:true});
  for (const key of ['pre-text','post-text','protected-tags','term-text']) {
    await exercise(prompts,null,prompts.locator('[data-'+key+']'),key);
  }
  await btn(polish,'返回').tap();
  await polish.waitFor({state:'hidden'});
  await btn(pm,'预设工具').tap();
  const tools=pm.locator('.mm-tools-dialog'), tool=pm.locator('.mm-tool-editor-dialog');
  for (const [name,key] of [['状态栏提示词','status'],['世界运行报告提示词','report'],['隔离标签','tags']]) {
    await btn(tools,'编辑'+name).tap();
    await exercise(tool,null,tool.locator('textarea'),key);
    await btn(tool,'返回').tap();
    await tool.waitFor({state:'hidden'});
  }
  await btn(tools,'返回').tap();
  await tools.waitFor({state:'hidden'});
  await btn(pm,'预设参数设置').tap();
  const params=pm.locator('.mm-parameters-dialog');
  const number=params.locator('input[type=number]:visible').last();
  await number.tap();
  const dock=params.locator('.mm-floating-dock');
  const initial=await dock.boundingBox();
  await shift(visible);
  assert.deepEqual(await dock.boundingBox(),initial);
  const rect=await number.boundingBox();
  assert(rect.y>=0 && rect.y+rect.height<=visible+1, JSON.stringify(rect));
  await shift(height);
  await btn(params,'取消').tap();
  await params.waitFor({state:'hidden'});
  console.log('PASS',label,'parameters');
  if (comparison) {
    await page.goto(pathToFileURL(path.join(__dirname,'../delivery/preview.html')).href+'?binding=1');
    await page.waitForFunction(()=>__MieMieBindingDemo.binding.state.status==='ready');
    await page.evaluate(async()=>{
      const c=__MieMieBindingDemo.controller,target=structuredClone(c.state.snapshot.raw),source=structuredClone(target);
      source.prompts.find(p=>p.identifier==='demo-0').content='小船驶过灯塔。';
      await c.importText('Source.json',JSON.stringify(source));
      await c.importText('Target.json',JSON.stringify(target));
    });
    await btn(pm,'更多预设操作').tap();
    await btn(pm,'预设条目迁移').tap();
    const parent=page.locator('dialog.mm-migration-dialog:not(.mm-migration-child):not(.mm-migration-preview)');
    await parent.getByRole('combobox',{name:'来源预设（已保存）'}).tap();
    await parent.getByRole('option',{name:'Source',exact:true}).tap();
    await parent.locator('[aria-label=来源条目] [data-id=demo-0] .mm-migration-card-main').tap();
    await btn(parent,'迁移条目').tap();
    const child=page.locator('.mm-migration-child:not(.mm-migration-batch)');
    for (const [side,key] of [['来源','source'],['目标','target']]) {
      await exercise(child,child.getByLabel(side+'标题',{exact:true}),child.getByLabel(side+'正文',{exact:true}),key);
    }
  }
}
module.exports=checkEditors;

async function run() {
  const {webkit,chromium}=require('playwright');
  const dir=process.env.MPM_SHOTS;
  if(dir) fs.mkdirSync(dir,{recursive:true});
  const url=pathToFileURL(path.join(__dirname,'../delivery/preview.html')).href+'?workflows=1';
  for (const engine of [webkit,chromium]) {
    const browser=await engine.launch();
    try {
      for (const [width,height,visible] of [[390,744,368],[320,568,263],[844,390,182],[430,852,430]]) {
        const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
        page.setDefaultTimeout(5000);
        const errors=[],label=engine.name()+'-'+width;
        page.on('pageerror',e=>errors.push(e.message));
        await page.addInitScript(({width,height})=>{
          const v=Object.assign(new EventTarget(),{width,height,offsetTop:0,offsetLeft:0,scale:1});
          Object.defineProperty(window,'visualViewport',{configurable:true,value:v});
        },{width,height});
        const shift = async (height,offsetTop=0) => {
          await page.evaluate(data=>{
            Object.assign(visualViewport,data);
            for (const type of ['resize','scroll']) visualViewport.dispatchEvent(new Event(type));
            return new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          },{height,offsetTop});
        };
        const snap = async (key,h) => {
          if(dir) await page.screenshot({path:path.join(dir,label+'-'+key+'.png'),clip:{x:0,y:0,width,height:h}});
        };
        await page.goto(url);
        await checkEditors(page.locator('.miemie-pm'),{height,visible,shift,snap,label,comparison:true});
        assert.deepEqual(errors,[]);
        await page.close();
      }
    } finally { await browser.close(); }
  }
}
if(require.main===module) run().catch(e=>{console.error(e);process.exitCode=1;});
