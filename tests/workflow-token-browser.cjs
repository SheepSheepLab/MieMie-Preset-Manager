// SPDX-License-Identifier: GPL-3.0-or-later
const assert=require('node:assert/strict');
const {check,panels,storage,ok}=require('./helpers/workflow-browser.cjs');
check('chromium',1040,async({page,open,load})=>{
  for(const [kind,title] of panels){
    const sizes=kind==='director'?[511,131073]:[255,65537];
    for(const value of [...sizes,2000001,Number.MAX_SAFE_INTEGER,'',0,1.5,'9007199254740992']){
      await page.evaluate(({storage,kind,value})=>{
        const data=JSON.parse(localStorage.getItem(storage));
        data.connections[kind]={profileId:'profile-2',maxTokens:value,model:'old-model'};
        localStorage.setItem(storage,JSON.stringify(data));
      },{storage,kind,value});
      await load();
      const {modal,pick,choose,probe,saved,close,status}=await open(kind,title);
      assert.doesNotMatch(await modal.innerText(),/最大输出|生成参数|保存参数/);
      assert.equal(await pick.innerText(),'规划与翻译 2');
      await page.evaluate(v=>SillyTavern.getContext().chatCompletionSettings.openai_max_tokens=v,value);
      await choose(6);assert.deepEqual(await saved(),{profileId:'profile-6'});
      const i=await probe();
      assert.equal(await page.evaluate(i=>calls[i].body.max_tokens,i),16,'probe budget stays independent');
      assert.equal(await page.evaluate(()=>SillyTavern.getContext().chatCompletionSettings.openai_max_tokens),value);
      await page.evaluate(({i,ok})=>calls[i].finish(ok),{i,ok});
      await status('连接成功');await close();
    }
    console.log(kind,'no duplicate output fields, no override of active preset, independent short probes OK');
  }
}).catch(e=>{console.error(e);process.exitCode=1;});
