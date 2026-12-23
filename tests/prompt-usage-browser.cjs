// SPDX-License-Identifier: GPL-3.0-or-later
// Local production view checks. No SillyTavern account or model is needed.
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

const url = pathToFileURL(path.resolve(__dirname,'../delivery/preview.html')).href+'?workflows=1&binding=1';
async function assemblyCharts(browser) {
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
  page.setDefaultTimeout(6500);
  const errors=[], requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:\/\//,r=>{requests.push(r.request().url());return r.abort()});
  // Use the standalone preview with a native-style event source. Transition
  // between different breakdowns of the same total without closing the dialog.
  await page.addInitScript(()=>{
    const listeners=new Map(), manager={tokenUsage:39333,messages:{getCollection:()=>[]},
      tokenHandler:{getCounts:()=>({})}, serviceSettings:{prompts:[{identifier:'main'},{identifier:'demo-0'}]}};
    const ctx={mainApi:'openai',chatId:'meter-test',chatCompletionSettings:{preset_settings_openai:'星夜 · 示例预设'},
      eventTypes:{GENERATION_AFTER_COMMANDS:'start',GENERATE_AFTER_DATA:'done'},
      eventSource:{on:(key,fn)=>listeners.set(key,fn),removeListener:key=>listeners.delete(key)}};
    window.SillyTavern={getContext:()=>ctx};
    window.TavernHelper={builtin:{promptManager:manager}};
    window.previewAssembly=(total,counts)=>{
      manager.tokenUsage=total;
      manager.tokenHandler.getCounts=()=>counts;
      listeners.get('start')('normal',{},true);
      listeners.get('done')({prompt:[]},true);
    };
  });
  await page.goto(url.split('?')[0]);
  const bar=page.locator('.mm-usage-entry .mm-usage-bar-part'), dial=page.locator('.mm-usage-dialog .mm-usage-dial');
  const ledger=page.locator('.mm-usage-key-value').nth(2);
  const weights=()=>bar.evaluateAll(parts=>parts.map(el=>Number(el.style.flexGrow)));
  await page.locator('.mm-usage-entry').click();
  await dial.waitFor();
  assert.equal(await ledger.innerText(),'39,333');
  assert.deepEqual(await weights(),[11,1]);
  assert.equal(await dial.locator('.mm-usage-unit').innerText(),'启用率');
  assert.ok(await dial.locator('g circle').count()>0);
  await page.evaluate(()=>window.previewAssembly(39333,{main:19001,'demo-0':-1,chatHistory:16000,worldInfoBefore:3333,charDescription:1000}));
  await page.locator('.mm-usage-cap').first().waitFor();
  assert.deepEqual(await weights(),[19000,16000,3333,1000]);
  assert.equal(await dial.locator('.mm-usage-unit').innerText(),'总 Token');
  assert.equal(await page.locator('.mm-usage-cap').count(),5);
  for(const total of [39333,0]) {
    await page.evaluate(n=>window.previewAssembly(n,n?{chatHistory:n+1}:{}),total);
    await page.locator('.mm-usage-standby').waitFor();
    await page.waitForFunction(n=>document.querySelectorAll('.mm-usage-key-value')[2]?.textContent===n,total.toLocaleString('zh-CN'));
    assert.deepEqual(await weights(),[11,1]);
    assert.equal(await dial.locator('.mm-usage-unit').innerText(),'启用率');
    assert.equal(await page.locator('.mm-usage-cap').count(),0);
    assert.ok(await dial.locator('g circle').count()>0);
  }
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  await page.close();
}
async function run(browser, width, height, reduced) {
  const page = await browser.newPage({viewport:{width,height}, hasTouch:width<1000,
    reducedMotion:reduced?'reduce':'no-preference'});
  const errors=[], requests=[];
  page.setDefaultTimeout(6500);
  page.on('pageerror', e=>errors.push(e.message));
  await page.route(/^https?:\/\//, r=>{requests.push(r.request().url());return r.abort()});
  await page.goto(url);
  const stats=page.locator('.mm-usage-entry'), panel=page.locator('.miemie-pm:visible');
  await stats.waitFor();
  // Move the draggable launcher out of the controls in this fixture, as a player can.
  const orb=await page.locator('[data-miemie-preset-manager-standalone]').boundingBox();
  if(orb){
    await page.mouse.move(orb.x+orb.width/2,orb.y+orb.height/2);
    await page.mouse.down();await page.mouse.move(18,18,{steps:10});await page.mouse.up();
  }
  const number=async()=>[
    await stats.locator('.mm-usage-hero-meta .mm-usage-value').innerText(),
    (await stats.locator('.mm-usage-hero-value').innerText()).replace(/\n/g,''),
    await stats.locator('.mm-usage-total .mm-usage-value').innerText(),
  ];
  const before=await number();
  assert.equal(before[0],'11 / 12');
  assert.match(before[1],/^≈\d/);assert.equal(before[2],'待组装');
  const placement=await stats.evaluate(s=>{
    const prev=s.previousElementSibling, next=s.nextElementSibling;
    return prev.innerText.includes('故事导演') && !!next.querySelector('article') &&
      !s.closest('.mm-list')&&!s.draggable&&!s.hasAttribute('data-id');
  });
  assert.ok(placement);
  const tab=page.locator('.mm-tab').filter({hasText:'写作'}).first();
  await tab.click();assert.deepEqual(await number(),before);
  const entry=page.locator('[data-id="demo-0"]');
  const toggle=entry.locator('.mm-toggle');
  await toggle.click();const switched=await number();
  assert.equal(switched[0],'10 / 12');assert.notEqual(switched[1],before[1]);
  await toggle.click();assert.deepEqual(await number(),before);
  await page.locator('.mm-tab').filter({hasText:'全部'}).click();
  await entry.getByRole('button',{name:'编辑条目',exact:true}).click();
  const editor=page.locator('.mm-editor-char-count:visible');
  await editor.waitFor();
  const body='星'.repeat(71)+'\n天行者。';
  await page.locator('textarea[aria-label="内容"]:visible').fill(body);
  assert.equal(await editor.innerText(),'76 字');
  await page.locator('.mm-modal-layer:visible').getByRole('button',{name:'保存',exact:true}).click();
  await editor.waitFor({state:'hidden'});
  assert.equal(await entry.locator('.mm-card-meta').innerText(),'系统 · 76 字');
  assert.ok(!await panel.locator('.mm-card-meta').filter({hasText:'Token'}).count());
  const after=await number();assert.notEqual(after[1],before[1]);
  const detail=page.locator('.mm-usage-dialog');
  const painted=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))));
  const show=async()=>{
    await stats.click();await detail.waitFor();
    await page.waitForFunction(()=>!document.querySelector('.mm-usage-layer').dataset.parameterMotion);
  };
  await show();
  const fillMotion=()=>detail.locator('.mm-usage-fill').first().evaluate(el=>getComputedStyle(el).animationName);
  assert.equal(await fillMotion(),reduced?'none':'mm-usage-grow');
  const rest=await detail.locator('.mm-usage-ring').getAttribute('stroke-dashoffset');
  assert.ok(Math.abs(Number(rest)-70*Math.PI/12)<.001,'only the enabled items fill the ring');
  const check=await detail.evaluate(d=>{
    const parent=d.closest('.miemie-pm').getBoundingClientRect(), rect=d.getBoundingClientRect();
    const dock=d.querySelector('.mm-floating-dock').getBoundingClientRect();
    return {x:rect.width/parent.width,y:rect.height/parent.height,
      off:Math.abs(rect.x+rect.width/2-dock.x-dock.width/2),overflow:d.scrollWidth-d.clientWidth,
      surface:getComputedStyle(d).backgroundColor,
      origin:getComputedStyle(document.querySelector('.mm-usage-entry')).getPropertyValue('--mm-panel').trim(),
      anim:getComputedStyle(d.querySelector('.mm-usage-ring')).animationName};
  });
  assert.ok(Math.abs(check.x-.95)<.01&&Math.abs(check.y-.95)<.01&&check.off<1&&check.overflow===0,JSON.stringify(check));
  assert.equal(check.surface,'rgb(18, 15, 33)');
  assert.equal(check.origin,'#efebf9');
  assert.equal(check.anim,reduced?'none':'mm-usage-signal');
  assert.deepEqual((await detail.locator('.mm-usage-key-value').allTextContents()).slice(0,3),after);
  assert.deepEqual(await detail.getByRole('tab').allTextContents(),['预设条目','世界书','缓存分析','安全分析','上下文日志']);
  const icons=await detail.locator('.mm-floating-dock button svg path').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('d')));
  assert.deepEqual(icons, ['m10 5-7 7 7 7M3 12h18','M3 3h12l6 6v12H3zM15 3v6h6M7 12h10M7 16h8',
    'M3 4h4v16H3zM9 4h4v16H9zM15 5l3.6-1L22 19l-3.6 1z',
    'M3 6a9 3.5 0 1 0 18 0a9 3.5 0 1 0-18 0M3 6v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0',
    'M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5Z','M8.5 11.8l2.4 2.4 4.8-5.1',
    'M4 7a9 9 0 1 1-.7 8M4 3v5h5M12 7v5l3 2']);
  assert.equal(await detail.locator('.mm-usage-books .mm-usage-hit').count(),0);
  const book=detail.getByRole('tab',{name:'世界书'}), prompts=detail.getByRole('tab',{name:'预设条目'});
  await book.click();await prompts.click();await painted();
  assert.equal(await fillMotion(),'none','returning to the same list must not restart the fill');
  const filters=detail.locator('.mm-usage-filter');
  assert.deepEqual(await filters.allTextContents(),['已启用 10','动态 1','未启用 1']);
  assert.equal(await prompts.getAttribute('aria-selected'),'true');
  const line=detail.locator('.mm-usage-prompts .mm-usage-hit').filter({hasText:'写作-正文'});
  assert.equal(await line.locator('.mm-usage-hit-chars').innerText(),'76 字');
  assert.equal(await line.locator('.mm-usage-operator').innerText(),'≈');
  assert.match(await line.locator('.mm-usage-hit-tokens').innerText(),/^\d+ Token$/);
  const promptRows=detail.locator('.mm-usage-prompts .mm-usage-hit');
  assert.equal(await promptRows.count(),10);
  assert.equal(await promptRows.first().locator('.mm-usage-hit-chars').innerText(),'76 字');
  await detail.locator('.mm-usage-prompts .mm-usage-sort').click();
  assert.equal(await detail.locator('.mm-usage-prompts .mm-usage-sort').innerText(),'原顺序');
  await filters.nth(1).click();assert.equal(await promptRows.count(),1);
  await promptRows.first().locator('.mm-usage-waiting').waitFor();
  await painted();
  assert.equal(await promptRows.first().locator('.mm-usage-waiting').innerText(),'动态插槽 · 等待酒馆组装');
  const first=await promptRows.first().boundingBox(), dock=await detail.locator('.mm-floating-dock').boundingBox();
  assert.ok(first.y+first.height<=dock.y+1,JSON.stringify({first,dock}));
  await filters.nth(2).click();await painted();assert.equal(await promptRows.count(),1);
  assert.equal(await promptRows.first().locator('.mm-usage-share').innerText(),'未启用');
  await filters.first().click();assert.equal(await promptRows.count(),10);
  assert.equal(await fillMotion(),'none','rebuilding the list must not restart the fill');
  await prompts.press('ArrowRight');assert.equal(await book.getAttribute('aria-selected'),'true');
  assert.equal(await detail.locator('.mm-usage-books .mm-usage-hit').count(),0);
  await book.press('ArrowLeft');assert.equal(await prompts.getAttribute('aria-selected'),'true');
  await book.click();assert.equal(await book.getAttribute('aria-selected'),'true');
  await page.keyboard.press('Escape');await detail.waitFor({state:'hidden'});
  assert.ok(await stats.evaluate(e=>e===document.activeElement));
  await show();assert.equal(await prompts.getAttribute('aria-selected'),'true');
  assert.equal(await fillMotion(),reduced?'none':'mm-usage-grow','a new visit gets its own entrance');
  const back=detail.getByRole('button',{name:'返回',exact:true});
  if (!reduced && width>=390) {
    const face=await back.evaluate(button=>{
      button.click();
      const layer=button.closest('.mm-usage-layer');
      const shell=layer.querySelector('.mm-parameter-morph-shell');
      const face=shell.querySelector('.mm-usage-return');
      const motion=layer.getAnimations({subtree:true});
      const points=[80,150,265].map(time=>{
        for(const a of motion){a.pause();a.currentTime=time}
        const r=face.getBoundingClientRect(),s=shell.getBoundingClientRect();
        return {alpha:Number(getComputedStyle(face.parentElement).opacity),
          delta:Math.hypot(r.x+r.width/2-s.x-s.width/2,r.y+r.height/2-s.y-s.height/2)};
      });
      const content=face.textContent===document.querySelector('.mm-usage-entry').textContent;
      const ids=[...document.querySelectorAll('.miemie-pm linearGradient[id]')].map(g=>g.id);
      for(const a of motion)a.finish();
      return {points,content,inert:shell.inert,unique:ids.length===new Set(ids).size};
    });
    assert.ok(face.content && face.inert && face.unique && face.points.every(p=>p.delta<.15));
    const [a,b,c]=face.points.map(p=>p.alpha);
    assert.ok(a>0 && a<b && b<c && c>.99);
  } else await back.click();
  await detail.waitFor({state:'hidden'});
  assert.equal(await panel.locator('.mm-usage-return,.mm-parameter-morph-shell').count(),0);
  assert.deepEqual(await number(),after);
  assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
  console.log(browser.browserType().name(),width,height,reduced?'reduced':'motion','PASS');
  await page.close();
}
(async()=>{
 for (const engine of [chromium,webkit]) {
   const browser=await engine.launch({headless:true});
   try {
     await assemblyCharts(browser);
     for (const [w,h,reduced] of [[390,844,false],[844,390,true],[320,568,false],[1280,902,false]]) {
       await run(browser,w,h,reduced);
     }
   } finally {await browser.close()}
 }
})().catch(e=>{console.error(e);process.exitCode=1});
