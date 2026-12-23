// SPDX-License-Identifier: GPL-3.0-or-later
// A scrollable host exposes gesture leaks even without an iOS keyboard.
// Chromium sends actual touch input. WebKit's desktop runner uses a wheel.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium, webkit } = require('playwright');
const delivery = process.env.MPM_PREVIEW || path.join(__dirname, '..', 'delivery');

async function check(engine, browser) {
  const page = await browser.newPage({ viewport:{width:390,height:744},
    isMobile:engine === chromium, hasTouch:true, reducedMotion:'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), {width:390,height:744,offsetTop:0,offsetLeft:0,scale:1});
    Object.defineProperty(window,'visualViewport',{value:viewport});
  });
  await page.goto(pathToFileURL(path.join(delivery,'preview.html')).href);
  await page.addStyleTag({content:'body {height:2000px}'});
  await page.locator('.mm-card[data-id="demo-0"]').getByRole('button',{name:'编辑条目',exact:true}).tap();
  const editor = page.getByRole('dialog',{name:'编辑条目',exact:true});
  const text = editor.getByLabel('内容',{exact:true});
  const touch = engine === chromium ? await page.context().newCDPSession(page) : null;
  const settle = () => page.evaluate(() => new Promise(done =>
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
  const keyboard = async height => {
    await page.evaluate(h => {
      visualViewport.height = h;
      visualViewport.dispatchEvent(new Event('resize'));
    },height);
    await settle();
  };
  const drag = async (y,dy) => {
    const x = 183;
    if (touch) {
      const send = (type,cy) => touch.send('Input.dispatchTouchEvent',{
        type, touchPoints:cy === undefined ? [] : [{x,y:cy}]
      });
      await send('touchStart',y);
      for (let i=1; i<=8; i++) await send('touchMove',y+dy*i/8);
      await page.waitForTimeout(120); // Release without a fling.
      await send('touchEnd');
    } else {
      await page.mouse.move(x,y);
      await page.mouse.wheel(0,-dy);
    }
    await page.waitForTimeout(150);
  };
  const read = () => text.evaluate(t => {
    const box = t.closest('.mm-editor-dialog');
    const top = selector => box.querySelector(selector).getBoundingClientRect().top;
    return {page:scrollY, sheet:box.querySelector('.mm-editor-sheet').scrollTop,
      title:top('input[type=text]'), frame:top('textarea'), dock:top('.mm-floating-dock'),
      text:t.scrollTop, max:t.scrollHeight-t.clientHeight, selected:[t.selectionStart,t.selectionEnd]};
  });
  await text.tap({position:{x:26,y:22}});
  await keyboard(370);
  await page.evaluate(() => scrollTo(0,300));
  await settle();
  const {title,frame,dock} = await read();
  assert(dock > 370 && frame < 210);
  for (const phase of ['short','selected','long','bottom','top','header','empty']) {
    if (phase==='short') await text.fill('第一行\n第二行\n第三行');
    if (phase==='selected') await text.evaluate(t => t.select());
    if (phase==='long') await text.fill('内容随手指滑动\n'.repeat(60));
    if (phase==='empty') await text.fill('');
    await settle();
    if (['long','top','bottom'].includes(phase))
      await text.evaluate((t,end) => { t.scrollTop=end ? t.scrollHeight : 0; },phase==='bottom');
    await settle();
    const before = await read();
    if (phase==='selected') assert.deepEqual(before.selected,[0,11]);
    if (phase==='header') await drag(58,95);
    else if (phase==='top') await drag(210,100);
    else await drag(335,-100);
    const after = await read();
    const {text:offset, ...fixed} = after;
    assert.deepEqual(fixed,{page:300,sheet:0,title,frame,dock,max:before.max,selected:before.selected},phase);
    if (phase==='long') assert(offset>0 && offset<after.max,phase);
    else assert.equal(offset,before.text,phase);
    console.log('PASS',engine.name(),phase,'page',after.page,'text',before.text,offset);
  }
  await keyboard(744);
  assert.equal(await editor.locator('[data-writing-fit]').count(),0);
  assert(await text.evaluate(t => t.dispatchEvent(new WheelEvent('wheel',{deltaY:70,bubbles:true,cancelable:true}))));
  assert.deepEqual(errors,[]);
}
(async () => {
  for (const engine of [chromium,webkit]) {
    const browser = await engine.launch();
    try { await check(engine,browser); }
    finally { await browser.close(); }
  }
})().catch(error => { console.error(error); process.exitCode=1; });
