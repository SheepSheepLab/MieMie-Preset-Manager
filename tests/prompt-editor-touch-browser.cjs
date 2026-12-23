// SPDX-License-Identifier: GPL-3.0-or-later
// Use browser input at measured glyph boundaries, with no caret injection.
// Software keyboard, selection handles and iOS native word snapping need XCUITest.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium,webkit} = require('playwright');
const fixture = [
  '1234567890【】', '::aaaaa_aaaaa_aaaaa', '山川湖海雨雪风花春秋冬天',
  '{{getvar::user_status_01}}','abc-def.name', '<special_status>', '😀_item1_测试'
].join('\n');
const wait = page => page.evaluate(()=>new Promise(resolve=>
  requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
const selected = t => t.evaluate(input=>[input.selectionStart,input.selectionEnd]);
const point = (t,i,ratio=0) => t.evaluate((input,{i,ratio})=>{
  const mirror=document.createElement('div'), style=getComputedStyle(input);
  mirror.style.cssText='position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;box-sizing:border-box';
  for(const name of ['font','line-height','font-kerning','letter-spacing','word-spacing','tab-size','white-space',
    'overflow-wrap','word-break','padding','text-indent','text-transform','text-align'])
    mirror.style.setProperty(name,style.getPropertyValue(name));
  mirror.style.width=input.clientWidth+'px';
  mirror.textContent=input.value;
  document.body.append(mirror);
  const r=new Range();
  r.setStart(mirror.firstChild,i);r.setEnd(mirror.firstChild,i+1);
  const cr=r.getBoundingClientRect(), box=input.getBoundingClientRect();
  mirror.remove();
  return [box.left+input.clientLeft+cr.left+ratio*cr.width-input.scrollLeft,
    box.top+input.clientTop+cr.top+cr.height/2-input.scrollTop];
},{i,ratio});

async function check(browser,name,touch){
  const page=await browser.newPage({hasTouch:touch,isMobile:touch,viewport:touch?{width:390,height:762}:{width:1280,height:850}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const dir=process.env.MPM_PREVIEW||path.join(__dirname,'../delivery');
  await page.goto(pathToFileURL(path.join(dir,'preview.html')).href+'?binding=1&workflows=1');
  const card=page.locator('.mm-card[data-id="demo-0"]');
  await card.getByRole('button',{name:'编辑条目',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'编辑条目',exact:true});
  const t=editor.getByLabel('内容',{exact:true}),title=editor.getByLabel('标题',{exact:true});
  await t.fill(fixture);
  await editor.getByRole('button',{name:'保存',exact:true}).click();
  await card.getByRole('button',{name:'编辑条目',exact:true}).click();
  assert.equal(await t.inputValue(),fixture);
  await title.click();await wait(page);
  const tap=async(i,twice=false)=>{
    const [x,y]=await point(t,i,twice?.36:0);
    if(!touch) {
      if(twice)await page.mouse.dblclick(x,y);else await page.mouse.click(x,y);
    } else {
      await page.touchscreen.tap(x,y);
      if(twice)await page.touchscreen.tap(x,y);
    }
    await wait(page);
    return selected(t);
  };
  for(const i of [9,5,11,fixture.indexOf('花'),fixture.indexOf('sta'),fixture.indexOf('def')+1]){
    const got=await tap(i);
    assert.deepEqual(got,[i,i],name+' '+JSON.stringify({touch,i,got}));
  }
  await tap(9);
  await page.keyboard.insertText('你');
  assert.equal(await t.inputValue(),fixture.replace('90','9你0'));
  const changed=await t.inputValue();
  // Native WebKit coalesces two insertText calls across a selection change.
  // Verify both edits independently, including the native undo/redo history.
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await t.inputValue(),fixture);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  assert.equal(await t.inputValue(),changed);
  await editor.getByRole('button',{name:'保存',exact:true}).click();
  await card.getByRole('button',{name:'编辑条目',exact:true}).click();
  assert.equal(await t.inputValue(),changed);
  await wait(page);
  for(const [id,at] of [['aaaaa_aaaaa_aaaaa',8],['user_status_01',6],['abc',1],['def',1],['name',2],['special_status',8],['_item1_',2]]){
    const left=changed.indexOf(id),got=await tap(left+at,true);
    assert.deepEqual(got,[left,left+id.length],name+' '+JSON.stringify({touch,id,got}));
  }
  await tap(changed.indexOf('status_01')+2,true);
  await page.keyboard.insertText('new_name');
  const expected=changed.replace('user_status_01','new_name');
  assert.equal(await t.inputValue(),expected);
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await t.inputValue(),changed);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  assert.equal(await t.inputValue(),expected);
  await editor.getByRole('button',{name:'保存',exact:true}).click();
  await card.getByRole('button',{name:'编辑条目',exact:true}).click();
  assert.equal(await t.inputValue(),expected);
  // A real return splits WebKit's internal text. Offsets well after
  // that split must still refer to the entire control, even after paste.
  await wait(page);
  const seam=expected.indexOf('::');
  await tap(seam);
  await page.keyboard.press('Enter');
  const inserted='中🌙英\n测试123\n';
  await page.keyboard.insertText(inserted);
  const multi=expected.slice(0,seam)+'\n'+inserted+expected.slice(seam);
  assert.equal(await t.inputValue(),multi);
  for(const i of [multi.indexOf('雨'), multi.indexOf('def')+1,multi.indexOf('new_name')+2]){
    assert.deepEqual(await tap(i),[i,i],name+' return and multiline insert '+i);
  }
  if (touch && name==='webkit'){
    // Exercise the older range-only WebKit API on the same text.
    await page.evaluate(()=>Object.defineProperty(document,'caretPositionFromPoint',{configurable:true,value:undefined}));
    try{
      const start=multi.indexOf('new_name');
      assert.deepEqual(await tap(multi.indexOf('花')),[multi.indexOf('花'),multi.indexOf('花')]);
      assert.deepEqual(await tap(start+6,true),[start,start+8]);
    }finally{await page.evaluate(()=>delete document.caretPositionFromPoint)}
  }
  const line='{{getvar::user_status_01}} '+'长文🌙 abc '.repeat(8);
  for(const tail of ['','\n']){
    const long=Array(96).fill(line).join('\n')+tail;
    await t.fill(long);
    await t.evaluate(t=>{t.scrollTop=t.scrollHeight});
    await wait(page);
    const hit=long.lastIndexOf('user_status_01');
    assert.deepEqual(await tap(hit+6),[hit+6,hit+6],name+' scrolled text');
    // A single tap immediately followed by two at the same word is a
    // native triple tap (select paragraph). Exercise independent gestures.
    await page.waitForTimeout(650);
    assert.deepEqual(await tap(hit+7,true),[hit,hit+14],name+' scrolled word');
    assert.equal(await t.inputValue(),long);
  }
  await editor.getByRole('button',{name:'取消',exact:true}).click();
  assert.deepEqual(errors,[]);
  console.log('PASS',name,touch?'touch':'mouse','tap, select, replace, undo, redo, save and reopen');
  await page.close();
}

(async()=>{
  for(const engine of [chromium,webkit]){
    const b=await engine.launch({headless:true});
    try{for(const touch of [true,false])await check(b,engine.name(),touch)}
    finally{await b.close()}
  }
})().catch(e=>{console.error(e);process.exitCode=1});
