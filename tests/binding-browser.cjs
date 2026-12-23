const {checkPickerShadows}=require('./helpers/picker-shadows.cjs');
const {choosePreset}=require('./helpers/preset-picker.cjs');
// SPDX-License-Identifier: GPL-3.0-or-later
// Synthetic offline browser review. No ST/Hub real-host acceptance claim.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'evidence','perchat-phase-a');
const url=pathToFileURL(path.join(root,'delivery','preview.html')).href+'?binding=1';
const {hubCode}=require('./helpers/hub-binding-browser.cjs');
const checks=[],screenshots=[],errors=[];fs.mkdirSync(out,{recursive:true});
function pass(label){checks.push(label);}
(async()=>{
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url);await page.locator('.mm-card').first().waitFor();
  const ready=()=>page.waitForFunction(()=>window.__MieMieBindingDemo.binding.state.status==='ready');await ready();
  await page.evaluate(()=>{
   const {binding,controller}=window.__MieMieBindingDemo;
   const reconcile=binding.reconcile.bind(binding), refresh=controller.refresh.bind(controller);
   const observation=window.__explicitPresetRead={releases:null,refreshes:0};
   binding.reconcile=async()=>{await new Promise(resolve=>{observation.releases=resolve;});await reconcile();};
   controller.refresh=(...args)=>{observation.refreshes++;return refresh(...args);};
   observation.restore=()=>{binding.reconcile=reconcile;controller.refresh=refresh;};
  });
  const explicitRead=page.getByRole('button',{name:'重新读取实际状态',exact:true});
  await explicitRead.click();
  await page.waitForFunction(()=>typeof window.__explicitPresetRead.releases==='function');
  assert.equal(await page.locator('.mm-card[data-id="demo-0"]').getByRole('button',{name:'编辑条目',exact:true}).isDisabled(),true);
  assert.equal(await explicitRead.isDisabled(),true);
  await page.evaluate(()=>window.__explicitPresetRead.releases());
  await ready();
  await page.waitForFunction(()=>!document.querySelector('.mm-card[data-id="demo-0"] [aria-label="编辑条目"]').disabled);
  assert.equal(await page.evaluate(()=>window.__explicitPresetRead.refreshes),0);
  await page.evaluate(()=>window.__explicitPresetRead.restore());
  pass('手动重读等当前聊天协调完成才开放编辑，避免把协调延后给保存');
  const shot=async name=>{const filename='binding-'+name+'.png';await page.screenshot({path:path.join(out,filename)});screenshots.push(filename);};
  const select=page.getByRole('combobox',{name:'当前使用预设',exact:true});
  const indicator=()=>page.locator('.mm-default');
  // Hold the final binding receipt between the local choice and the ready event.
  // Only the clock and persistence are synthetic. Use real DOM focus and clicks.
  const receipt=async phase=>page.evaluate(mode=>{
    const {binding,controller}=window.__MieMieBindingDemo;
    const state=controller.state;
    if(mode==='applied'){
      const old=Object.getOwnPropertyDescriptor(binding,'savingSelection');
      const select=controller.select, operation=binding.state.operation, epoch=binding.state.epoch;
      window.__heldPicker={seen:[],restore(){
        controller.select=select;
        if(old)Object.defineProperty(binding,'savingSelection',old);else delete binding.savingSelection;
        Object.assign(binding.state,{status:'ready',operation,epoch});state.busy=false;
      }};
      controller.select=async name=>{window.__heldPicker.seen.push(name);};
      Object.defineProperty(binding,'savingSelection',{value:state.snapshot,configurable:true});
      state.busy=true;binding.state.status='reconciling';
    }else if(mode==='settling')Object.defineProperty(binding,'savingSelection',{value:undefined,configurable:true});
    else if(mode==='switched')binding.state.epoch++;
    else if(mode==='ready'){state.busy=false;binding.state.status='ready';}
    else window.__heldPicker.restore();
    controller.category(state.category);
  },phase);
  const heldOptions=page.getByRole('listbox',{name:'预设选项',exact:true});
  for (const mode of ['completed','picked','switched']){
    await receipt('applied');
    if(mode==='completed')await select.press('ArrowDown');else await select.click();
    assert(await heldOptions.isVisible());
    await receipt('settling');
    assert(await heldOptions.isVisible(),'同聊天的绑定回执不应关闭第二次打开的预设列表');
    if(mode==='completed'){
      assert(await heldOptions.evaluate(box=>box.contains(document.activeElement)));
      await receipt('ready');assert(await heldOptions.isVisible());
      await page.keyboard.press('Escape');
    }else{
      await heldOptions.getByRole('option',{name:'轻量 · 示例预设',exact:true}).click();
      if(mode==='switched')await receipt('switched');
      await receipt('ready');await receipt('ready');
    }
    assert.deepEqual(await page.evaluate(()=>window.__heldPicker.seen),mode==='picked'?['轻量 · 示例预设']:[]);
    await receipt('restore');
  }
  pass('保存回执不收掉重开的预设列表，保留键盘焦点，接续点击一次且不带往其他聊天');
  await select.click();
  const choices=page.getByRole('listbox',{name:'预设选项',exact:true});
  assert(await choices.isVisible());assert.equal(await select.getAttribute('aria-expanded'),'true');
  assert.equal(await choices.locator('select').count(),0);
  assert.equal(await choices.getByRole('option',{name:'星夜 · 示例预设',exact:true}).getAttribute('aria-selected'),'true');
  assert(await choices.evaluate(n=>n.classList.contains('mm-parameter-picker-menu')));
  await choices.screenshot({path:path.join(out,'binding-custom-presets.png')});screenshots.push('binding-custom-presets.png');
  pass('顶部预设使用参数设置同款本地下拉、选中勾选，完全不调用系统选择菜单');
  assert.equal(await checkPickerShadows(page,choices),false);pass('短预设列表无溢出，不显示顶部或底部滚动阴影');
  await select.press('ArrowDown');await page.keyboard.press('End');
  assert.equal(await page.evaluate(()=>document.activeElement.textContent),'轻量 · 示例预设');
  await page.keyboard.press('Escape');assert.equal(await select.getAttribute('aria-expanded'),'false');
  assert(await page.locator('.miemie-pm').isVisible());assert(await select.evaluate(n=>n===document.activeElement));
  pass('方向键/End 导航，Escape 只收起选项并返回焦点，不关闭管理器');
  await select.click();await page.mouse.click(5,5);assert.equal(await select.getAttribute('aria-expanded'),'false');
  pass('点击外部关闭选项，不改变预设');
  await select.press('ArrowDown');await page.keyboard.press('Tab');assert.equal(await select.getAttribute('aria-expanded'),'false');pass('Tab 离开列表后收起，默认按钮仍可独立操作');
  await page.mouse.click(5,5);

  assert.equal(await page.locator('.mm-preset-control select').count(),0);
  assert.equal(await page.locator('.mm-preset-control .mm-default').count(),1);
  assert(await indicator().evaluate(e=>{const s=getComputedStyle(e),frame=e.closest('.mm-preset-control'),f=frame.getBoundingClientRect(),r=e.getBoundingClientRect();return s.backgroundColor!==getComputedStyle(frame).backgroundColor&&s.backgroundColor!=='rgba(0, 0, 0, 0)'&&s.borderTopLeftRadius==='0px'&&s.borderBottomLeftRadius==='0px'&&parseFloat(s.borderTopRightRadius)>0&&Math.abs(r.top-f.top)<=1.1&&Math.abs(r.bottom-f.bottom)<=1.1;}));pass('默认按钮常驻色块，左侧平直、右侧贴合外框且填满高度');
  await page.locator('.mm-preset-control').screenshot({path:path.join(out,'binding-default-segment.png')});screenshots.push('binding-default-segment.png');
  await select.focus();
  assert(await select.evaluate(e=>{const frame=e.closest('.mm-preset-control'),r=e.getBoundingClientRect(),outer=frame.getBoundingClientRect();return Math.abs(r.left-outer.left)<=1.1&&Math.abs(r.right-outer.right)<=1.1&&getComputedStyle(frame).outlineStyle==='none'&&getComputedStyle(e).outlineStyle==='none';}));pass('完整外框宽度自定义选择，不因保留焦点留下常亮边框');
  await shot('preset-full-frame');
  await select.focus();await page.keyboard.press('Tab');assert(await indicator().evaluate(e=>e===document.activeElement));assert(await indicator().evaluate(e=>getComputedStyle(e.closest('.mm-preset-control')).outlineStyle==='solid'));pass('选择框与默认按钮共用外框，键盘分别可达且保留焦点提示');
  assert.equal(await page.locator('.mm-actions > [aria-label="导出完整预设"],.mm-actions > [aria-label="复制当前预设"]').count(),0);
  await page.getByRole('button',{name:'更多预设操作',exact:true}).click();
  for(const name of ['导出完整预设','复制当前预设'])assert(await page.locator('.mm-menu').getByRole('button',{name,exact:true}).isVisible());
  await shot('preset-menu');
  await page.getByRole('button',{name:'更多预设操作',exact:true}).click();pass('导出与复制当前预设只在更多菜单显示');
  assert.equal(await indicator().getAttribute('aria-pressed'),'true');assert(await indicator().locator('svg circle').isVisible());pass('默认预设中心点和 aria-pressed');
  assert((await page.locator('.mm-preset-label').innerText()).includes('此对话'));pass('初始聊天持久绑定徽标');await shot('inherit');
  await page.evaluate(()=>window.__MieMieBindingDemo.chat(null));await ready();await shot('no-chat-default');
  assert((await page.locator('.mm-preset-label').innerText()).includes('无对话'));pass('无对话 Default');
  await page.evaluate(()=>window.__MieMieBindingDemo.chat('one'));await ready();
  await choosePreset(page,'轻量 · 示例预设');await ready();
  assert(await select.evaluate(e=>getComputedStyle(e.closest('.mm-preset-control')).outlineStyle==='none'));pass('选择预设后共享边框立即恢复普通状态');
  await page.locator('.mm-preset-control').screenshot({path:path.join(out,'binding-selector-confirmed.png')});screenshots.push('binding-selector-confirmed.png');
  assert.equal(await indicator().getAttribute('aria-pressed'),'false');assert(!(await indicator().locator('svg circle').isVisible()));
  assert((await page.locator('.mm-preset-label').innerText()).includes('此对话'));pass('Override 空心 Default Indicator');await shot('override');
  await indicator().focus();await page.keyboard.press('Enter');await ready();
  assert.equal(await indicator().getAttribute('aria-pressed'),'true');assert((await page.locator('.mm-preset-label').innerText()).includes('此对话'));pass('键盘 Set Default 保留此对话绑定');await shot('set-default');
  await choosePreset(page,'星夜 · 示例预设');await ready();await page.getByRole('button',{name:'更多预设操作',exact:true}).click();
  assert.equal(await page.locator('.mm-menu').getByRole('button',{name:'此对话跟随默认',exact:true}).count(),0);
  await page.getByRole('button',{name:'更多预设操作',exact:true}).click();await choosePreset(page,'轻量 · 示例预设');await ready();
  assert((await page.locator('.mm-preset-label').innerText()).includes('此对话'));pass('选择默认预设仍为此对话绑定');
  await page.evaluate(()=>window.__MieMieBindingDemo.missing());await ready();
  assert((await page.locator('.mm-preset-label').innerText()).includes('此对话'));assert(await page.evaluate(()=>__MieMieBindingDemo.metadata()[__MieMieBindingDemo.binding.state.chat.key].presetBindingId===__MieMieBindingDemo.global().defaultBindingId));pass('删除回退已持久化为独立绑定');await shot('missing');
  await page.evaluate(()=>window.__MieMieBindingDemo.external());await ready();
  assert.equal(await select.getAttribute('data-value'),'星夜 · 示例预设');pass('原生选择同步当前聊天绑定');await shot('native-reconciled');
  await page.locator('.mm-card[data-id="demo-0"]').getByRole('button',{name:'编辑条目',exact:true}).click();
  await page.getByRole('dialog',{name:'编辑条目',exact:true}).getByLabel('标题',{exact:true}).fill('合成未保存草稿');
  await page.evaluate(()=>window.__MieMieBindingDemo.chat('two'));await ready();
  await page.getByRole('dialog',{name:'编辑条目',exact:true}).waitFor({state:'hidden'});
  assert(await page.evaluate(()=>!__MieMieBindingDemo.controller.state.dirty&&!__MieMieBindingDemo.controller.state.draft));
  assert(!await page.getByText('合成未保存草稿',{exact:true}).count());pass('未保存条目在切到另一段聊天时关闭，草稿未写入');
  await page.locator('.mm-card[data-id="demo-0"]').getByRole('button',{name:'编辑条目',exact:true}).click();
  await page.getByRole('dialog',{name:'编辑条目',exact:true}).getByLabel('标题',{exact:true}).fill('同一聊天保留');
  await page.evaluate(()=>window.__MieMieBindingDemo.chat('two'));
  await page.waitForFunction(()=>window.__MieMieBindingDemo.binding.state.status==='paused-dirty');
  assert((await page.locator('.mm-scroll-footnote').innerText()).includes('草稿已保留'));pass('Dirty 原会话保留与 footer 提示');await shot('dirty-editor');
  await page.getByRole('dialog',{name:'编辑条目',exact:true}).getByRole('button',{name:'保存',exact:true}).click();
  assert.equal(await page.evaluate(()=>__MieMieBindingDemo.binding.state.status),'paused-dirty');await shot('dirty-paused');
  for(const size of [{width:320,height:640},{width:390,height:844},{width:1280,height:900}]){
   await page.setViewportSize(size);
   // The movable launcher intentionally stays on top, even above a dialog.
   const orb=page.locator('[data-miemie-preset-manager-standalone]');
   // Wait for the resize event to place the existing orb before aiming a real pointer at it.
   await orb.hover({trial:true});
   const pos=await orb.boundingBox();
   assert(pos && pos.x>=0 && pos.y>=0 && pos.x+pos.width<=size.width && pos.y+pos.height<=size.height,JSON.stringify({size,pos}));
   if(pos){
    await page.mouse.move(pos.x+pos.width/2,pos.y+pos.height/2);await page.mouse.down();
    await page.mouse.move(size.width-36,55,{steps:10});await page.mouse.up();
    assert((await orb.boundingBox()).y+pos.height<150);
   }
   await page.getByRole('button',{name:'关闭预设管理',exact:true}).click();
   const leave=page.getByRole('dialog',{name:'关闭预设管理',exact:true});
   await leave.getByRole('button',{name:'暂时收起',exact:true}).waitFor();
   await shot('leave-'+size.width);
   const layout=await leave.evaluate(box=>{
    const dock=box.querySelector('.mm-floating-dock'),d=dock.getBoundingClientRect(),frame=box.getBoundingClientRect();
    return {inside:d.left>=frame.left&&d.right<=frame.right,center:Math.abs(d.left+d.right-frame.left-frame.right)/2,
     actions:[...dock.querySelectorAll('button')].map(b=>{
      const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      const face=getComputedStyle(b,'::before');
      return {text:b.innerText,hit:b.contains(hit),w:r.width,h:r.height,inside:r.left>=d.left+2&&r.right<=d.right-2&&r.top+parseFloat(face.top)>=d.top+2&&r.bottom-parseFloat(face.bottom)<=d.bottom-2};
     })};
   });
   assert(layout.inside&&layout.center<=1,JSON.stringify(layout));
   assert.deepEqual(layout.actions.map(a=>a.text),['否','暂时收起','是']);
   for(const a of layout.actions)assert(a.hit&&a.w>=75.9&&a.h>=43.9&&a.inside,JSON.stringify(layout));
   await leave.getByRole('button',{name:'否',exact:true}).click();
   assert(await page.evaluate(()=>window.__MieMieBindingDemo.controller.state.dirty));
   pass('暂时收起与原有关闭入口均可触达 '+size.width);
  }
  await page.getByRole('button',{name:'重新读取实际状态',exact:true}).click();
  await page.getByRole('dialog',{name:'重新读取实际状态',exact:true}).getByRole('button',{name:'重新读取',exact:true}).click();await ready();pass('Dirty 重读确认后只协调最新聊天');
  // An external chat switch may arrive while an old, unsubmitted dialog owns the focus.
  for(const title of ['关闭预设管理','重新读取实际状态']){
   await page.locator('.mm-card[data-id="demo-0"]').getByRole('button',{name:'编辑条目',exact:true}).click();
   const edit=page.getByRole('dialog',{name:'编辑条目',exact:true});
   await edit.getByLabel('标题',{exact:true}).fill('过期的确认框');
   await edit.getByRole('button',{name:'保存',exact:true}).click();
   await page.getByRole('button',{name:title,exact:true}).click();
   const prompt=page.getByRole('dialog',{name:title,exact:true});
   await prompt.waitFor();
   await page.evaluate(()=>__MieMieBindingDemo.chat('two'));
   await page.waitForFunction(()=>__MieMieBindingDemo.binding.state.status==='paused-dirty');
   assert(await prompt.isVisible());
   await page.evaluate(()=>__MieMieBindingDemo.chat('one'));await ready();
   assert(!await prompt.isVisible(),'真实切聊应移除上一个对话的确认框 '+title);
   assert(await page.evaluate(()=>!__MieMieBindingDemo.controller.state.dirty));
   await select.click();assert.equal(await select.getAttribute('aria-expanded'),'true');await select.press('Escape');
   await page.evaluate(()=>__MieMieBindingDemo.chat('two'));await ready();
   assert(!await page.getByText('过期的确认框',{exact:true}).count());
   pass('切聊不残留旧确认框 '+title);
  }
  await page.evaluate(()=>{
    const {binding}=window.__MieMieBindingDemo;
    const state=window.__lateRead={release:null,calls:0};
    const previous=binding.adapter.readForReload,reconcile=binding.reconcile;
    binding.adapter.readForReload=scope=>new Promise((resolve,reject)=>{
      state.release=()=>{state.aborted=scope.signal.aborted;reject(new Error('旧聊天的读取错误'));};
    });
    binding.reconcile=(...args)=>{state.calls++;return reconcile(...args);};
    state.restore=()=>{binding.adapter.readForReload=previous;binding.reconcile=reconcile;};
  });
  await explicitRead.click();
  await page.waitForFunction(()=>typeof window.__lateRead.release==='function');
  assert(await explicitRead.isDisabled());
  await page.evaluate(()=>__MieMieBindingDemo.chat('one'));await ready();
  assert(!await explicitRead.isDisabled(),'旧聊天的重读仍然锁住新聊天');
  await select.click();assert.equal(await select.getAttribute('aria-expanded'),'true');
  // After CHAT_LOADED ST may still move focus to its composer on the next tick.
  await page.evaluate(()=>{
    const composer=document.createElement('textarea');composer.id='send_textarea';
    composer.style='position:fixed;left:0;bottom:0;height:28px;width:60px;z-index:2147483647;';
    document.body.append(composer);composer.click();composer.focus();
  });
  assert.equal(await select.getAttribute('aria-expanded'),'true','原生迟到的自动聚焦收起了玩家刚打开的预设列表');
  assert(await select.evaluate(e=>document.activeElement===e));
  await page.keyboard.press('Escape');assert.equal(await select.getAttribute('aria-expanded'),'false');assert(await select.isVisible());
  await select.click();await page.locator('#send_textarea').click();
  assert.equal(await select.getAttribute('aria-expanded'),'false');
  assert(await page.locator('#send_textarea').evaluate(e=>document.activeElement===e));
  await page.locator('#send_textarea').evaluate(e=>e.remove());
  pass('切聊天后迟到的原生输入框聚焦不关列表，玩家主动点输入框仍然可以');
  await page.evaluate(()=>window.__lateRead.release());
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.deepEqual(await page.evaluate(()=>{
    const {aborted,calls,restore}=window.__lateRead;restore();
    return {aborted,calls,error:window.__MieMieBindingDemo.controller.state.error};
  }),{aborted:true,calls:0,error:''});
  await page.evaluate(()=>__MieMieBindingDemo.chat('two'));await ready();
  pass('重读中真实换聊立即释放界面，旧任务不能再次重读或写回错误');
  for(const size of [{width:600,height:840},{width:390,height:844},{width:320,height:640},{width:600,height:360}]){
   await page.setViewportSize(size);await page.waitForTimeout(60);
   const layout=await page.evaluate(()=>{const panel=document.querySelector('.miemie-pm'),toolbar=document.querySelector('.mm-toolbar');
    const p=panel.getBoundingClientRect();return{overflow:toolbar.scrollWidth>toolbar.clientWidth+1,controls:[...toolbar.querySelectorAll('button,select')].filter(e=>!e.closest('[hidden]')).map(e=>{const r=e.getBoundingClientRect();return{name:e.getAttribute('aria-label'),presetControl:e.closest('.mm-preset-control')!==null,w:r.width,h:r.height,left:r.left,right:r.right,top:r.top,bottom:r.bottom,inside:r.left>=p.left&&r.right<=p.right+1};})};});
   assert.equal(layout.overflow,false,JSON.stringify(layout));for(const control of layout.controls){assert(control.inside,JSON.stringify(control));assert(control.w>=43.9&&control.h>=43.9,JSON.stringify(control));}
   assert(await indicator().evaluate(e=>{const outer=e.closest('.mm-preset-control').getBoundingClientRect(),r=e.getBoundingClientRect();return r.left>=outer.left&&r.right<=outer.right&&r.top>=outer.top&&r.bottom<=outer.bottom;}),'Default remains inside the unified preset border');
   for(let i=0;i<layout.controls.length;i++)for(let j=i+1;j<layout.controls.length;j++){const a=layout.controls[i],b=layout.controls[j];if(a.presetControl&&b.presetControl)continue;assert(!(Math.min(a.right,b.right)>Math.max(a.left,b.left)+1&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+1),JSON.stringify({overlap:[a,b]}));}
   assert(await select.evaluate(e=>{const frame=e.closest('.mm-preset-control'),button=frame.querySelector('.mm-default'),r=e.getBoundingClientRect(),outer=frame.getBoundingClientRect(),b=button.getBoundingClientRect();const hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);return Math.abs(r.right-outer.right)<=1.1&&parseFloat(getComputedStyle(e).paddingRight)>=b.width+12&&(hit===button||button.contains(hit))&&e.contains(document.elementFromPoint(b.left-16,b.top+b.height/2));}),'Full-width selector retains distinct reachable selection and default hit regions');
   await indicator().focus();assert(await indicator().evaluate(e=>e===document.activeElement));pass(`响应式 ${size.width}×${size.height}: 无溢出/重叠，44px，焦点`);
   if(size.width===390||size.width===320)await shot('mobile-'+size.width);
  }

  await page.evaluate(async()=>{const c=__MieMieBindingDemo.controller;for(let i=0;i<16;i++)await c.importText(`长名称测试-${i}-`+'非常长的预设名称'.repeat(9)+'.json',JSON.stringify(c.state.snapshot.raw));});await ready();
  await select.click();
  assert(await choices.evaluate(n=>{const r=n.getBoundingClientRect(),p=n.closest('.miemie-pm').getBoundingClientRect();return n.scrollHeight>n.clientHeight&&r.left>=p.left&&r.right<=p.right&&r.bottom<=p.bottom&&n.scrollWidth<=n.clientWidth+1;}));
  await select.press('Home');await page.keyboard.press('Enter');await ready();assert.equal(await select.getAttribute('data-value'),'星夜 · 示例预设');assert.equal(await select.getAttribute('aria-expanded'),'false');
  await choosePreset(page,'轻量 · 示例预设');await ready();
  pass('320px 窄屏长名称/多预设可滚动，无横向溢出，键盘选择后收起');
  const sourceNames=await page.evaluate(()=>__MieMieBindingDemo.controller.state.snapshot.names);
  const middle=sourceNames.find(name=>name.startsWith('长名称测试-7-'));
  for(const size of [{width:1280,height:900},{width:390,height:844}]){
    await page.setViewportSize(size);await choosePreset(page,middle);await ready();await select.click();
    await page.waitForFunction(()=>document.querySelector('.mm-preset-options').getAnimations().every(a=>a.playState==='finished'));
    assert.deepEqual(await choices.getByRole('option').evaluateAll(nodes=>nodes.map(n=>n.dataset.value)),sourceNames);
    const geometry=await choices.evaluate(n=>{const c=n.querySelector('[aria-selected=true]');return {menu:n.getBoundingClientRect().toJSON(),panel:n.closest('.miemie-pm').getBoundingClientRect().toJSON(),selected:c.getBoundingClientRect().toJSON(),anchor:n.closest('.mm-preset-control').querySelector('[role=combobox]').getBoundingClientRect().toJSON(),offset:c.offsetTop,scroll:n.scrollTop,height:n.scrollHeight,client:n.clientHeight,parent:c.offsetParent.className};});
    assert(await choices.evaluate(n=>{
      const r=n.getBoundingClientRect(),p=n.closest('.miemie-pm').getBoundingClientRect(),c=n.querySelector('[aria-selected=true]').getBoundingClientRect();
      const a=n.closest('.mm-preset-control').querySelector('[role=combobox]').getBoundingClientRect();
      return r.top>=p.top&&r.bottom<=p.bottom&&r.top<a.top&&Math.abs((c.top+c.height/2)-(a.top+a.height/2))<=2&&c.top>r.top+8&&c.bottom<r.bottom-8;
    }),JSON.stringify(geometry));
    assert.equal(await checkPickerShadows(page,choices),true);assert(await choices.evaluate(n=>n.getBoundingClientRect().height>3.5*44));pass(`${size.width}: 预设阴影随滚动更新，布局和选中锚点不变，保留原列表高度`);
    await choices.screenshot({path:path.join(out,`binding-selected-anchor-${size.width}.png`)});screenshots.push(`binding-selected-anchor-${size.width}.png`);
    await select.press('Escape');
    for(const name of [sourceNames[0],sourceNames.at(-1)]){
      await choosePreset(page,name);await ready();await select.click();
      await page.waitForFunction(()=>document.querySelector('.mm-preset-options').getAnimations().every(a=>a.playState==='finished'));
      assert(await choices.evaluate(n=>{const r=n.getBoundingClientRect(),p=n.closest('.miemie-pm').getBoundingClientRect(),c=n.querySelector('[aria-selected=true]').getBoundingClientRect();return r.top>=p.top&&r.bottom<=p.bottom&&c.top>=r.top&&c.bottom<=r.bottom;}));
      await select.press('Escape');
    }
    pass(`${size.width}: 原顺序不变，选中行贴合选择框，上下展开；首尾自动限制边界且可见`);
  }
  await choosePreset(page,'轻量 · 示例预设');await ready();
  await page.setViewportSize({width:1280,height:900});
  await page.getByRole('button',{name:'关闭预设管理',exact:true}).click();await page.locator('.miemie-pm').waitFor({state:'hidden'});
  await page.evaluate(()=>__MieMieBindingDemo.chat('one'));await ready();
  assert.equal(await page.evaluate(()=>__MieMieBindingDemo.binding.state.chat.filename),'one');pass('Panel closed: binding remains active');
  await page.addScriptTag({content:hubCode()});
  await page.evaluate(async()=>{
    window.presentationTest=__MieMieBindingDemo;window.pinnedHub=createPinnedHub();window.__MieMieHub=pinnedHub.hub;
    dispatchEvent(new CustomEvent('miemie:hub-ready'));await __MieMieBindingDemo.source.settled();
    window.bindingRefs={controller:__MieMieBindingDemo.controller,binding:__MieMieBindingDemo.binding,panel:__MieMieBindingDemo.view.panel};
    await pinnedHub.honeycomb();
  });
  await page.locator('.miemie-pm').waitFor({state:'visible'});
  await select.click();
  assert.equal(await select.getAttribute('aria-expanded'),'true');
  // Hub captures Escape on the document and calls the registered Back action.
  await page.evaluate(()=>window.__MieMieBindingDemo.view.requestBack());
  await page.waitForFunction(()=>document.querySelector('.mm-preset-picker')?.getAttribute('aria-expanded')==='false');
  await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{}))));
  assert(await page.locator('.miemie-pm').isVisible(),'Hub 返回只收起选择器，不应退出整个管理器');
  assert.equal(await page.evaluate(()=>pinnedHub.counts().closeCount),0);
  assert(await select.evaluate(e=>document.activeElement===e));
  pass('Hub 分发返回键时优先关闭选单，焦点回到原控件');
  await page.locator('.mm-card[data-id="demo-0"]').getByRole('button',{name:'编辑条目',exact:true}).click();
  await page.getByRole('dialog',{name:'编辑条目',exact:true}).getByLabel('标题',{exact:true}).fill('Hub 合成草稿');
  await page.evaluate(()=>__MieMieBindingDemo.chat('one'));
  await page.waitForFunction(()=>__MieMieBindingDemo.binding.state.status==='paused-dirty');
  await page.evaluate(()=>pinnedHub.surface.close('panel:miemie.preset-manager'));
  await page.evaluate(()=>pinnedHub.honeycomb());
  assert.equal(await page.getByRole('dialog',{name:'编辑条目',exact:true}).getByLabel('标题',{exact:true}).inputValue(),'Hub 合成草稿');pass('Hub formal close/reopen preserves single dirty session');
  await page.evaluate(async()=>{await pinnedHub.dispose();delete window.__MieMieHub;dispatchEvent(new CustomEvent('miemie:hub-disposed',{detail:pinnedHub.hub}));await __MieMieBindingDemo.source.settled();});
  assert.equal(await page.evaluate(()=>__MieMieBindingDemo.binding.state.status),'paused-dirty');
  assert.equal(await page.locator('[data-miemie-preset-manager-standalone]').count(),1);
  await page.evaluate(async()=>{window.pinnedHub=createPinnedHub();window.__MieMieHub=pinnedHub.hub;dispatchEvent(new CustomEvent('miemie:hub-ready'));dispatchEvent(new CustomEvent('miemie:hub-ready'));await __MieMieBindingDemo.source.settled();await pinnedHub.honeycomb();});
  assert(await page.evaluate(()=>bindingRefs.controller===__MieMieBindingDemo.controller&&bindingRefs.binding===__MieMieBindingDemo.binding&&bindingRefs.panel===__MieMieBindingDemo.view.panel));
  assert.equal(await page.locator('.miemie-pm').count(),1);assert.equal(await page.locator('[data-miemie-preset-manager-standalone]').count(),0);
  assert.deepEqual(await page.evaluate(()=>pinnedHub.counts()),{factoryCount:1,attachCount:1,closeCount:0,paused:true});
  assert.equal(await page.getByRole('dialog',{name:'编辑条目',exact:true}).getByLabel('标题',{exact:true}).inputValue(),'Hub 合成草稿');pass('Hub dispose/ready/repeated-ready: binding and draft survive, one instance');
  await page.getByRole('dialog',{name:'编辑条目',exact:true}).getByRole('button',{name:'取消',exact:true}).click();await ready();
  await page.evaluate(()=>{
    const {controller,view}=__MieMieBindingDemo;
    const cancel=controller.cancelOpen;
    window.closedPanelStates=[];
    controller.cancelOpen=()=>{closedPanelStates.push(view.panel.hidden);cancel();};
    view.panel.hidden=true;
    view.panel.hidden=false;
  });
  assert.deepEqual(await page.evaluate(()=>closedPanelStates),[]);
  await page.getByRole('button',{name:'关闭预设管理',exact:true}).click();
  await page.waitForFunction(()=>pinnedHub.surface.state==='menu');assert.equal(await page.evaluate(()=>pinnedHub.counts().closeCount),1);assert.equal(await page.evaluate(()=>pinnedHub.counts().paused),false);pass('Hub UI closes through closePanel and restores Launcher');
  assert.deepEqual(await page.evaluate(()=>closedPanelStates),[true]);
  pass('Only the completed Hub close tells the controller the manager is closed');
  await page.evaluate(()=>__MieMieBindingDemo.chat('one'));await ready();assert.equal(await page.evaluate(()=>__MieMieBindingDemo.binding.state.chat.filename),'one');
  await page.evaluate(async()=>{await pinnedHub.dispose();delete window.__MieMieHub;dispatchEvent(new CustomEvent('miemie:hub-disposed',{detail:pinnedHub.hub}));await __MieMieBindingDemo.source.settled();});
  assert.equal(await page.locator('.miemie-pm').count(),1);assert.equal(await page.locator('[data-miemie-preset-manager-standalone]').count(),1);pass('Standalone 单面板与正式 PNG');
  assert.deepEqual(errors,[]);pass('零页面错误');
  const report={kind:'offline synthetic binding preview',realHost:false,passed:checks.length,pageErrors:errors,checks,screenshots};
  fs.writeFileSync(path.join(out,'binding-browser-results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
