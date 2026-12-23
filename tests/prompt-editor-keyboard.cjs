// SPDX-License-Identifier: GPL-3.0-or-later
// Playwright has no iOS software keyboard. Keep the layout viewport fixed
// and replay VisualViewport metrics while interacting with the actual editor.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium, webkit } = require('playwright');
const delivery = process.env.MPM_PREVIEW || path.join(__dirname, '..', 'delivery');
const out = process.env.MPM_SHOTS;
if (out) fs.mkdirSync(out, { recursive: true });
const lines = Array.from({length:64}, (_,i) => '第' + (i + 1) + '行   风吹动了小船。');
const text = lines.join('\n');
const sizes = [[390,744,368], [320,568,263], [844,390,182], [430,852,430]];
async function run(browser, engine, [width, height, visible]) {
  const ctx = await browser.newContext({ viewport:{width,height}, isMobile:true, hasTouch:true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error=>errors.push(error.message));
  await page.addInitScript(({width,height})=>{
    const v = Object.assign(new EventTarget(), {width,height,offsetTop:0,offsetLeft:0,scale:1});
    Object.defineProperty(window, 'visualViewport', { configurable:true, value:v });
    window.shiftKeyboard = async ({height,top}) => {
      v.height = height;
      v.offsetTop = top;
      v.dispatchEvent(new Event('resize'));
      v.dispatchEvent(new Event('scroll'));
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    };
  }, {width,height});
  const change = (height,top=0) => page.evaluate(p=>window.shiftKeyboard(p), {height,top});
  const snap = async (name,h=visible) => {
    if (out) await page.screenshot({ path:path.join(out,engine+'-'+width+'-'+name+'.png'), clip:{x:0,y:0,width,height:h} });
  };
  await page.goto(pathToFileURL(path.join(delivery,'preview.html')).href);
  const row = page.locator('.mm-card[data-id="demo-0"]');
  await row.getByRole('button',{name:'编辑条目',exact:true}).tap();
  const editor = page.getByRole('dialog',{name:'编辑条目',exact:true});
  const title = editor.getByLabel('标题',{exact:true});
  const content = editor.getByLabel('内容',{exact:true});
  const save = editor.getByRole('button',{name:'保存',exact:true});
  const geometry = () => editor.evaluate(box=>{
    const find=s=>box.querySelector(s), vv=window.visualViewport;
    const t=find('textarea'), name=find('input[type=text]'), dock=find('.mm-floating-dock');
    const rect=el=>{const r=el.getBoundingClientRect();return {top:r.top-vv.offsetTop,bottom:r.bottom-vv.offsetTop,h:r.height,w:r.width}};
    const tb=rect(t), db=rect(dock);
    return {shell:rect(box),panel:rect(box.closest('.miemie-pm')),title:rect(name),field:tb,dock:db,
      active:document.activeElement===t?'body':document.activeElement===name?'title':'none',
      textTop:t.scrollTop,hiddenBelow:t.scrollHeight-t.scrollTop-t.clientHeight,fieldH:t.clientHeight,
      textBottom:tb.top+t.clientTop+t.clientHeight-parseFloat(getComputedStyle(t).paddingBottom),
      selected:[t.selectionStart,t.selectionEnd],sheet:find('.mm-editor-sheet')?.scrollTop || 0,
      titleFont:parseFloat(getComputedStyle(name).fontSize),bodyFont:parseFloat(getComputedStyle(t).fontSize)};
  });
  const baseline=await geometry();
  assert.equal(baseline.active,'none');
  await snap('read',height);
  const verify = (g,active) => {
    const detail = JSON.stringify(g);
    assert.equal(g.active,active,detail);
    for (const k of ['w','h']) assert(Math.abs(baseline.shell[k]-g.shell[k])<1.5,detail);
    assert(g.title.h>0 && g.titleFont>=16 && g.bodyFont>=16,detail);
    for (const k of ['w','h']) assert(Math.abs(g.field[k]-baseline.field[k])<=1,detail);
    if (active==='title') assert(g.title.top>=0 && g.title.bottom<=visible+1 && g.title.h>=32,detail);
    else {
      assert(g.field.top>=0 && g.textBottom-g.field.top>=48,detail);
      assert(g.textBottom<=visible+1 && visible-g.textBottom<14,detail);
    }
    assert(Math.abs(g.dock.top-baseline.dock.top)<=1 && Math.abs(g.dock.bottom-baseline.dock.bottom)<=1,detail);
    assert(g.dock.top>visible,detail);
    if (active==='title' || visible>=baseline.field.top+68) {
      assert(Math.abs(g.title.top-baseline.title.top)<1.5,detail);
      assert(Math.abs(g.field.top-baseline.field.top)<=1 && g.sheet===0,detail);
    }
    assert(g.field.bottom>visible,detail);
  };
  await title.tap();
  await change(visible);
  const named=await geometry();
  console.log(engine,width,'read/title',JSON.stringify([baseline,named]));
  await snap('title');
  verify(named,'title');
  await title.fill('手机端 · 只改标题也能直接输入');
  await change(height);
  // A short draft fits in the resting frame, but its last line would be
  // behind the keyboard. Tapping the first line must not move any text.
  const count=Math.ceil((visible-baseline.field.top)/24)+2;
  const short=lines.slice(0,count).join('\n');
  await content.fill(short);
  await content.evaluate(t=>{t.setSelectionRange(1,1);t.scrollTop=0;});
  await change(visible);
  const first=await geometry();
  verify(first,'body');
  assert.equal(first.textTop,0);
  await snap('first');
  await change(height);
  await content.evaluate(t=>{t.setSelectionRange(t.textLength,t.textLength);t.scrollTop=0;});
  await change(visible);
  const shortEnd=await geometry();
  verify(shortEnd,'body');
  assert(shortEnd.textTop>0 && shortEnd.hiddenBelow<=2,JSON.stringify(shortEnd));
  await snap('short-end');
  if (visible>=baseline.field.top+68) {
    await title.tap();
    await change(visible);
    const atTitle=await geometry();
    verify(atTitle,'title');
    assert.equal(atTitle.textTop,shortEnd.textTop);
  }
  await change(height);
  assert.equal((await geometry()).textTop,0);
  if (width===390) {
    // iOS Safari: tapping the last line pans by 225px. Client rects stay
    // screen-relative, but visualViewport later counts the covered toolbar.
    const panel=page.locator('.miemie-pm');
    await content.evaluate(t=>{t.focus();t.setSelectionRange(t.textLength,t.textLength);t.scrollTop=0;});
    await panel.evaluate(p=>p.style.translate='0 -225px');
    const range=async()=>content.evaluate(t=>{
      const r=t.getBoundingClientRect();
      return {y:r.top,h:r.height,scroll:t.scrollTop,clear:r.top+t.clientTop+t.clientHeight-parseFloat(getComputedStyle(t).paddingBottom),
        below:t.scrollHeight-t.scrollTop-t.clientHeight};
    });
    await change(338,225);
    const open=await range();
    assert(Math.abs(open.y-baseline.field.top)<=1 && open.h===baseline.field.h,JSON.stringify(open));
    assert(open.scroll>0 && open.below<=2 && open.clear<=338 && open.clear>324,JSON.stringify(open));
    await change(438,225);
    assert.deepEqual(await range(),open);
    await page.keyboard.press('Enter');
    await change(438,225);
    const next=await range();
    assert(next.scroll>open.scroll && next.below<=2 && next.clear===open.clear,JSON.stringify(next));
    assert.equal(await content.inputValue(),short+'\n');
    await snap('ios-pan',338);
    await panel.evaluate(p=>p.style.removeProperty('translate'));
    await change(height);
    assert.deepEqual((await geometry()).field,baseline.field);
    console.log('Safari pan',engine,JSON.stringify({open,next}));

    // The Hub sidebar subtracts the fixed origin from its viewport placement.
    // In iOS Safari the keyboard pan already moves that origin by -offsetTop.
    // Replay a low tap and subsequent changes while dragging a selection.
    const saved=await panel.evaluate(p=>{
      const original={css:p.style.cssText,mode:p.dataset.presentation};
      p.dataset.presentation='hub';
      p.style.setProperty('width',p.style.width,'important');
      return original;
    });
    await content.fill(text);
    const screenTops=()=>editor.evaluate(box=>[box.closest('.miemie-pm'),box.querySelector('input[type=text]'),
      box.querySelector('textarea'),box.querySelector('.mm-floating-dock')].map(el=>el.getBoundingClientRect().top));
    const fixed=await screenTops();
    for(const pan of [229,313,128,0,285,340]) {
      await panel.evaluate((p,{pan,top})=>{
        p.style.translate='0 -'+pan+'px';
        // The launcher places the panel synchronously on viewport scroll,
        // before the editor reconciles its own layout in the next frame.
        visualViewport.addEventListener('scroll',()=>{
          p.style.setProperty('top',(top+2*pan)+'px','important');
        },{once:true});
      },{pan,top:fixed[0]});
      const end=pan===229 ? text.length : Math.round(text.length*pan/340);
      await content.evaluate((t,n)=>t.setSelectionRange(n===t.textLength? n:0,n),end);
      await change(338,pan);
      const g=await geometry();
      assert.deepEqual(await screenTops(),fixed,'sidebar pan '+pan);
      assert.equal(g.sheet,0);
      assert.equal(g.selected[1],end);
      assert.equal(await content.inputValue(),text);
    }
    // The window can scroll before the next VisualViewport event. A drag
    // must not leave the editor displaced until the user lifts their finger.
    await panel.evaluate(async(p,top)=>{
      p.style.translate='0 -182px';
      p.style.setProperty('top',(top+340+182)+'px','important');
      await new Promise(resolve=>requestAnimationFrame(resolve));
    },fixed[0]);
    assert.deepEqual(await screenTops(),fixed,'sidebar scroll between viewport events');
    // Dismissing the IME restores the fixed origin first. The launcher can
    // keep its previous top until a later visual viewport resize.
    await panel.evaluate(p=>{
      p.style.removeProperty('translate');
      window.dispatchEvent(new Event('scroll'));
    });
    assert.deepEqual(await screenTops(),fixed,'keyboard dismissal before resize');
    await change(height);
    await panel.evaluate((p,original)=>{
      p.style.cssText=original.css;
      if(original.mode===undefined) delete p.dataset.presentation;
      else p.dataset.presentation=original.mode;
    },saved);
    assert.deepEqual((await geometry()).field,baseline.field);
    console.log('Sidebar keyboard pan',engine);
  }
  await content.fill(text);
  await content.evaluate(t=>{t.setSelectionRange(t.value.length,t.value.length);t.scrollTop=t.scrollHeight});
  await change(visible);
  const end=await geometry();
  console.log(engine,width,'last',JSON.stringify(end));
  await snap('end');
  verify(end,'body');
  assert(end.hiddenBelow<=2,JSON.stringify(end));
  assert.deepEqual(end.selected,[text.length,text.length]);
  await page.keyboard.insertText('新的末尾');
  assert.equal(await content.inputValue(),text+'新的末尾');
  await change(visible,12);
  const appended = await geometry();
  verify(appended,'body');
  assert(appended.hiddenBelow<=2,JSON.stringify(appended));
  // The player may scroll up to read while the insertion point stays at
  // the bottom. A viewport pan by itself must not pull them back.
  await content.evaluate(t=>{t.scrollTop=72});
  await change(visible,0);
  assert.equal((await geometry()).textTop,72);
  await change(height);
  await content.evaluate(t=>t.blur());
  // The tap is in the lower part of a scrolled, multiline prompt, not its end.
  const selected = await content.evaluate(t=>{
    t.focus();
    const line=31, caret=t.value.indexOf('第32行');
    t.setSelectionRange(caret,caret);
    t.scrollTop = line*24 - (t.clientHeight - parseFloat(getComputedStyle(t).paddingBottom)-42);
    return caret;
  });
  for (const fraction of [.3,.7,1]) await change(Math.round(height-(height-visible)*fraction));
  const mid=await geometry();
  console.log(engine,width,'mid',JSON.stringify(mid));
  verify(mid,'body');
  assert.deepEqual(mid.selected,[selected,selected]);
  assert(mid.textTop<=31*24+8 && 31*24+8+24<=mid.textTop+visible-mid.field.top+1,JSON.stringify(mid));
  await snap('mid');
  // WebKit can skip native scrolling on a multiline insert in the middle.
  await page.keyboard.insertText('新行一\n新行二\n');
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  const inserted=await geometry();
  verify(inserted,'body');
  assert(inserted.textTop<=33*24+8 && 33*24+8+24<=inserted.textTop+visible-inserted.field.top+1,JSON.stringify(inserted));
  assert.equal(await content.inputValue(),text.slice(0,selected)+'新行一\n新行二\n'+text.slice(selected)+'新的末尾');
  await content.fill(text+'新的末尾');
  await change(height);
  await content.evaluate((t,pos)=>{
    t.setSelectionRange(pos-6,pos+4,'backward');
    t.scrollTop=pos;
  },selected);
  await change(visible,16);
  const selection=await geometry();
  verify(selection,'body');
  assert.deepEqual(selection.selected,[selected-6,selected+4]);
  assert(selection.textTop<=30*24+8 && 30*24+8+24<=selection.textTop+visible-selection.field.top+1,JSON.stringify(selection));
  await change(visible);
  if (width===390 || width===430) {
    await title.tap();
    await change(visible);
    verify(await geometry(),'title');
    await content.tap({position:{x:20,y:20}});
    await change(visible);
    verify(await geometry(),'body');
  }
  await change(height);
  assert.deepEqual((await geometry()).shell,baseline.shell);
  await content.evaluate(t=>t.blur());
  await title.tap();
  await change(visible);
  verify(await geometry(),'title');
  await change(height);
  assert.deepEqual((await geometry()).dock,baseline.dock);
  await editor.getByRole('tab',{name:'高级设置'}).tap();
  await editor.getByRole('tab',{name:'正文'}).tap();
  assert.equal(await title.inputValue(),'手机端 · 只改标题也能直接输入');
  assert.equal(await content.inputValue(),text+'新的末尾');
  await content.tap();
  await change(visible);
  verify(await geometry(),'body');
  await change(height);
  assert.deepEqual((await geometry()).dock,baseline.dock);
  await save.tap();
  await editor.waitFor({state:'hidden'});
  assert.equal(await page.locator('.miemie-pm').evaluate(n=>n.style.getPropertyValue('--mm-writing-height')),'');
  assert.equal(await row.locator('.mm-card-title').textContent(),'手机端 · 只改标题也能直接输入');
  await row.getByRole('button',{name:'编辑条目',exact:true}).tap();
  assert.equal(await content.inputValue(),text+'新的末尾');
  await title.tap();
  await change(visible);
  verify(await geometry(),'title');
  await change(height);
  await editor.getByRole('button',{name:'取消',exact:true}).tap();
  await editor.waitFor({state:'hidden'});
  assert.deepEqual(errors,[]);
  await ctx.close();
  console.log('PASS',engine,width,height,visible);
}
// With interactive-widget=resizes-content the window and the visual viewport
// both resize. Keep native event order and reopen without blurring the input.
async function resizeContent(browser) {
  const width=393,height=780,visible=366;
  const page=await browser.newPage({viewport:{width,height},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
  try {
    await page.goto(pathToFileURL(path.join(delivery,'preview.html')).href);
    await page.locator('.mm-card[data-id="demo-0"]').getByRole('button',{name:'编辑条目',exact:true}).tap();
    const editor=page.getByRole('dialog',{name:'编辑条目',exact:true});
    const title=editor.getByLabel('标题',{exact:true}), body=editor.getByLabel('内容',{exact:true});
    const dock=editor.locator('.mm-floating-dock'),rest=await dock.boundingBox();
    const restingBody=await body.boundingBox();
    for(const input of [title,body,body,title]) {
      if(input===body) await body.fill(text);
      else await title.tap();
      for(const h of [visible,height]) {
        await page.setViewportSize({width,height:h});
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
        assert.deepEqual(await dock.boundingBox(),rest);
        assert.deepEqual(await body.boundingBox(),restingBody);
        if (input===title) {
          const bounds=await title.boundingBox();
          assert(bounds.y>=0 && bounds.y+bounds.height<=h+1,JSON.stringify(bounds));
        } else {
          const bottom=await body.evaluate(t=>t.getBoundingClientRect().top+t.clientTop+t.clientHeight-parseFloat(getComputedStyle(t).paddingBottom));
          assert(bottom<=h+1 && (h===height || bottom>h-14),String(bottom));
        }
      }
    }
    console.log('PASS chromium layout resize + reopen');
  } finally { await page.close(); }
}
(async()=>{
  for(const engine of [webkit,chromium]){
    const b=await engine.launch({headless:true});
    try {
      for (const size of sizes) await run(b,engine.name(),size);
      if (engine===chromium) await resizeContent(b);
    }
    finally{await b.close();}
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
