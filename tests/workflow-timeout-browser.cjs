// SPDX-License-Identifier: GPL-3.0-or-later
const assert=require('node:assert/strict');
const {check,panels,ok,storage}=require('./helpers/workflow-browser.cjs');
check('chromium',390,async({page,open,load})=>{
  for(const [kind,title] of panels){
    await page.evaluate(({storage,kind})=>{
      const data=JSON.parse(localStorage.getItem(storage));
      data.connections[kind]={profileId:'profile-7',timeout:1,timeoutExplicit:true,timeoutSeconds:1,base:'https://legacy.invalid'};
      localStorage.setItem(storage,JSON.stringify(data));
    },{storage,kind});
    await load();
    const {modal,pick,probe,status,close,saved,choose}=await open(kind,title);
    assert.equal(await pick.innerText(),'规划与翻译 7');
    assert.doesNotMatch(await modal.innerText(),/等待上限|处理等待|超时（秒）/);
    const i=await probe();
    await page.waitForTimeout(1350);
    assert.equal(await page.evaluate(i=>calls[i].signal.aborted,i),false);
    await page.evaluate(({i,ok})=>calls[i].finish(ok),{i,ok});
    await status('连接成功');
    await choose(8);
    assert.deepEqual(await saved(),{profileId:'profile-8'});
    await close();
    console.log(kind,'legacy one-second timer ignored; late response succeeds');
  }
}).catch(e=>{console.error(e);process.exitCode=1;});
