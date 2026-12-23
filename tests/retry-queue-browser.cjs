// SPDX-License-Identifier: GPL-3.0-or-later
// Real DOM, synthetic deferred probes. No API calls and no user settings.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const playwright = require('playwright');
async function verify(engine,width,height){
  const browser=await playwright[engine].launch({headless:true,...(engine==='chromium'?{channel:'chromium'}:{})});
  try {
    const page=await browser.newPage({viewport:{width,height},hasTouch:width<600,offline:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addScriptTag({content:'var exports={};'+readFileSync(require.resolve('../.test-build/retry-settings-view.js'),'utf8')});
    await page.evaluate(async ()=>{
      let profileIds=['B','C'];
      window.calls=[];
      const editor=window.editor=exports.createRetryChoiceEditor({
        doc:document,settings:()=>({profileIds}),save:ids=>{profileIds=ids},isCurrent:()=>true,
        catalog:async()=>({current:{id:'A',name:'站点 A'},profiles:['A','B','C'].map(id=>({id,name:'站点 '+id})),
          prepareTest:(id='A')=>signal=>new Promise(resolve=>{
            const call={id,signal,resolve}; calls.push(call);
            if(id!=='A') signal.addEventListener('abort',()=>resolve({ok:false,summary:'已中断'}));
          })})
      });
      document.body.append(editor.content,editor.button);await editor.load();
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    const status=page.getByRole('status');
    const choice=id=>page.locator('.mm-retry-choice').filter({hasText:'站点 '+id});
    const sent=()=>page.evaluate(()=>calls.map(v=>[v.id,v.signal.aborted]));
    const finish=i=>page.evaluate(i=>calls[i].resolve({ok:true,summary:'完成'+i}),i);
    await button('链接测试').click();
    await choice('B').click();await choice('B').click();
    await finish(0);
    assert.deepEqual(await sent(),[['A',false],['C',false]]);
    await choice('C').click();
    await button('链接测试').waitFor();
    assert.match(await status.textContent(),/1 条通过，0 条失败，2 条已取消/);
    await button('链接测试').click();await button('取消测试').click();
    await button('链接测试').click();await finish(2);
    assert.equal(await page.locator('.mm-retry-current .mm-retry-result').textContent(),'正在测试…');
    await finish(3);await finish(4);
    assert.deepEqual(await sent(),[['A',false],['C',true],['A',true],['A',false],['B',false]]);
    assert.match(await status.textContent(),/2 条通过，0 条失败/);
    await button('链接测试').click();
    await page.evaluate(()=>editor.dispose());await finish(5);
    assert.deepEqual((await sent()).slice(5),[['A',true]]);
    assert.deepEqual(errors,[]);
    console.log(engine,width,'queued deselect, reselect, active cancel, restart with late reply, close passed');
  } finally {await browser.close()}
}
(async()=>{await verify('chromium',1140,780);await verify('webkit',390,844)})().catch(e=>{console.error(e);process.exitCode=1});
