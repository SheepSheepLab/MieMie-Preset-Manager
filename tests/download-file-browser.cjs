// SPDX-License-Identifier: GPL-3.0-or-later
// Local preview; the two public sites are intercepted with synthetic content.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const { createHash } = require('node:crypto');
const playwright = require('playwright');

const version = '2027.1.0';
const web = 'https://github.com/SheepSheepLab/MieMie-Presets/releases';
const files = new Map();
function fixture(kind, id) {
  const tag = 'miemie-preset' + (kind === 'regex' ? '-regex' : '') + '-v' + version;
  const file = kind + '.json';
  // File-only mode must not demand a runnable preset or a bindable regex.
  const bytes = Buffer.from(JSON.stringify({vendor:'untouched', [kind]:'9'.repeat(66000)}));
  files.set(file, bytes);
  return { id: kind === 'regex' ? 'miemie.preset.regex' : 'miemie.preset', version,
    release:{id, tag, url:web + '/tag/' + tag},
    variants:[{id:'standard', name:kind === 'regex' ? '文件正则' : '文件预设', size:bytes.length,
      path:(kind==='regex'?'regex':'presets')+'/ver'+version+'/'+file,sha256:createHash('sha256').update(bytes).digest('hex'),
      asset:{name:file, downloadUrl:web+'/download/'+tag+'/'+file}}] };
}
const catalog = {schemaVersion:1, presets:[fixture('preset',1)],regex:[fixture('regex',2)]};
async function scenario(engine, mobile) {
  const browser=await playwright[engine].launch({headless:true});
  try {
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1280,height:860},
      isMobile:mobile,hasTouch:mobile,acceptDownloads:true});
    page.setDefaultTimeout(10000);
    const errors=[], calls=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route(/^https?:/, async route=>{
      const req=route.request(),url=new URL(req.url()),last=url.pathname.split('/').at(-1);
      calls.push([req.method(),url.hostname,last]);
      const data=last==='catalog.json'?JSON.stringify(catalog):last==='releases'?'[]':files.get(last);
      if(req.method()!=='GET'||!data){errors.push(req.method()+' '+last);return route.abort();}
      await route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:data});
    });
    const button=(parent,name)=>parent.getByRole('button',{name,exact:true});
    await page.goto(pathToFileURL(resolve(__dirname,'../delivery/preview.html')).href);
    const card=page.locator('.mm-card[data-id="demo-0"]');
    await button(card,'编辑条目').click();
    const editor=page.getByRole('dialog',{name:'编辑条目',exact:true});
    const draft='保留我的未保存正文';
    await editor.getByLabel('内容',{exact:true}).fill(draft);
    await button(editor,'保存').click();
    await editor.waitFor({state:'hidden'});
    assert.ok(await button(page,'保存修改').isEnabled());
    await button(page,'更多预设操作').click();
    await button(page,'预设下载').click();
    const rows=page.locator('.mm-download-row');
    const detail=page.locator('.mm-download-confirm-layer');
    for(const [kind,who] of [['preset','文件预设'],['regex','文件正则']]){
      const row=rows.filter({hasText:who});
      await row.locator('.mm-download-row-action').click();
      if (kind==='preset') {
        assert.ok(await detail.getByLabel('仅下载文件').isChecked());
        assert.ok(await detail.getByLabel('导入并应用').isDisabled());
      }
      const btn=button(detail,'下载文件');
      await btn.waitFor();
      const dims=await detail.locator('.mm-download-dialog').evaluate(e=>[e.clientWidth,e.scrollWidth]);
      assert.ok(dims[1]<=dims[0]+1);
      const [dl]=await Promise.all([page.waitForEvent('download'),btn.click()]);
      assert.equal(dl.suggestedFilename(),kind+'.json');
      assert.deepEqual(readFileSync(await dl.path()),files.get(kind+'.json'));
      await row.locator('[aria-label^="重新下载"]').waitFor();
    }
    await button(page.locator('.mm-download-layer'),'返回').click();
    await button(card,'编辑条目').click();
    assert.equal(await editor.getByLabel('内容',{exact:true}).inputValue(),draft);
    assert.equal(calls.filter(c=>c[2]==='preset.json').length,1);
    assert.equal(calls.filter(c=>c[2]==='regex.json').length,1);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({engine,mobile,calls,bytes:[...files.values()].map(x=>x.length),draftPreserved:true}));
  } finally {await browser.close();}
}
(async()=>{for(const engine of ['chromium','webkit'])for(const mobile of [true,false])await scenario(engine,mobile);})().catch(e=>{console.error(e);process.exitCode=1;});
