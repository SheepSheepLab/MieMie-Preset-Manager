// SPDX-License-Identifier: GPL-3.0-or-later
// Serve only the built preview and synthetic tavern modules. Never use player credentials.
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const playwright = require('playwright');
const storage = 'miemie_preset_manager_workflows_v1';
const origin = 'http://fixture.invalid';
const ok = {choices:[{message:{content:'OK'},finish_reason:'stop'}]};
const panels = [['director','故事导演'],['polisher','润色工具']];
async function check(engine, width, fn) {
  const browser = await playwright[engine].launch({headless:true,...(engine==='chromium'?{channel:'chromium'}:{})});
  const errors = [];
  try {
    const page = await browser.newPage({reducedMotion:'reduce',viewport:{width,height:860}});
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>{
      const u = new URL(r.request().url());
      if(u.origin!==origin){errors.push(u.origin);return r.abort();}
      if(['/preview.html','/preview.js'].includes(u.pathname))
        return r.fulfill({path:resolve(__dirname,'../../delivery',u.pathname.slice(1))});
      if(u.pathname==='/scripts/secrets.js')return r.fulfill({contentType:'application/javascript',body:
        'export const SECRET_KEYS={CUSTOM:"custom"},secret_state={custom:Array.from({length:14},(_,i)=>({id:"reference-"+i,active:i===3}))};'});
      if(u.pathname==='/scripts/openai.js')return r.fulfill({contentType:'application/javascript',body:'export const proxies=[];'});
      return r.abort();
    });
    await page.addInitScript(key=>{
      if(!localStorage.getItem(key)){
        const old={base:'https://old.invalid/v1',model:'old-model',maxTokens:700,timeout:1,timeoutExplicit:true};
        localStorage.setItem(key,JSON.stringify({connections:{director:old,polisher:old}}));
      }
      window.calls=[];
      const original=window.fetch;
      window.fetch=(url,init)=>{
        if(url!=='/api/backends/chat-completions/generate')return original(url,init);
        return new Promise(resolve=>calls.push({signal:init.signal,body:JSON.parse(init.body),
          auth:new Headers(init.headers).has('authorization'),
          finish:(value,status=200)=>resolve(new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}}))}));
      };
    }, storage);
    async function load(){
      await page.goto(origin+'/preview.html?workflows=1');
      await page.locator('.miemie-pm').waitFor();
      await page.evaluate(()=>{
        const prior=SillyTavern.getContext;
        const profiles=[{id:'text',mode:'tc',name:'文本补全'},...Array.from({length:14},(_,n)=>({
          id:'profile-'+n,mode:'cc',name:'规划与翻译 '+(n===4?3:n),model:'chat-'+n,api:'custom',
          'api-url':'https://saved-'+n+'.invalid/v1','secret-id':'reference-'+n,
        }))];
        const connectionManager={profiles,selectedProfile:'profile-3'};
        const listeners=new Map();
        const eventSource={
          on(k,f){if(!listeners.has(k))listeners.set(k,new Set());listeners.get(k).add(f);},
          removeListener(k,f){listeners.get(k)?.delete(f);}
        };
        window.listenerCount=()=>Math.max(0,...Array.from(listeners.values(),s=>s.size));
        window.selectMain=id=>{
          connectionManager.selectedProfile=id;
          listeners.get('loaded')?.forEach(f=>f(profiles.find(p=>p.id===id)?.name||'None'));
        };
        window.editProfile=(id,name)=>{
          const p=profiles.find(p=>p.id===id),old={...p};
          if(name===null) {
            profiles.splice(profiles.indexOf(p),1);
            listeners.get('deleted')?.forEach(f=>f(old));
          } else {
            p.name=name;
            listeners.get('updated')?.forEach(f=>f(old,p));
          }
        };
        const settings={chat_completion_source:'custom',openai_max_tokens:420};
        SillyTavern.getContext=()=>({...prior(),extensionSettings:{connectionManager},chatCompletionSettings:settings,
          eventSource,eventTypes:{CONNECTION_PROFILE_LOADED:'loaded',CONNECTION_PROFILE_UPDATED:'updated',CONNECTION_PROFILE_DELETED:'deleted'},CONNECT_API_MAP:{custom:{selected:'openai',source:'custom'}},
          getRequestHeaders:()=>({'Content-Type':'application/json'})});
      });
    }
    async function open(kind,title){
      const root=page.locator('.miemie-pm');
      await root.getByRole('button',{name:'编辑'+title,exact:true}).click();
      const modal=root.getByRole('dialog',{name:title,exact:true});
      await modal.getByRole('tab',{name:'接口与调试',exact:true}).click();
      const pick=modal.getByRole('combobox',{name:'选择 API'});
      await pick.waitFor();
      assert.equal(await modal.locator('.mm-api-manual,.mm-api-params,[data-sp-tokens],[data-tokens],[data-sp-timeout],[data-timeout],input[type=password]').count(),0);
      assert.equal(await modal.getByRole('button',{name:/手动配置|生成参数|保存接口|保存参数/}).count(),0);
      const list=modal.getByRole('listbox',{name:'选择 API选项'});
      const status=text=>modal.locator('.mm-api-result').filter({hasText:text}).waitFor();
      const saved=()=>page.evaluate(({storage,kind})=>JSON.parse(localStorage.getItem(storage)).connections[kind],{storage,kind});
      const choose=async n=>{await pick.click();await list.locator('[data-value="profile-'+n+'"]').click();};
      const close=async()=>{
        await modal.getByRole('button',{name:'返回',exact:true}).click();
        await modal.waitFor({state:'hidden'});
        assert.equal(await page.evaluate(()=>listenerCount()),0);
      };
      const test=modal.locator('.mm-api-test');
      const probe=async()=>{
        const count=await page.evaluate(()=>calls.length);
        await test.click();
        await page.waitForFunction(n=>calls.length===n+1,count);
        return count;
      };
      return {modal,pick,list,test,status,saved,close,choose,probe};
    }
    await load();await fn({page,open,load});
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
}
module.exports={check,storage,ok,panels};
