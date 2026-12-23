// SPDX-License-Identifier: GPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const flush = () => new Promise(resolve => setImmediate(resolve));
globalThis.__MIEMIE_PRESET_DOWNLOAD_ORIGIN__ = 'https://mirror.example';
const { fetchCatalog, fetchCatalogFile, fetchReleases } = require('../.test-build/preset-catalog.js');
delete globalThis.__MIEMIE_PRESET_DOWNLOAD_ORIGIN__;
const file = Buffer.from('{"name":"文件内容不修改","unknown":[1,2,3]}');
const item = {name:'test', size:file.length, filename:'test.json', path:'test.json', tag:'test',
  sha256:createHash('sha256').update(file).digest('hex')};
const entries = {schemaVersion:1,presets:[],regex:[]};
const catalog = {schemaVersion:1,releases:[],catalog:entries};
for(const type of ['file','list'])for(const mode of ['slow-only','cancel','origin','simultaneous','fast']) {
  test(type+' slow download route '+mode, async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const calls=[], pending=[];
    const host={crypto,fetch(url,{signal,credentials}){
      const i=calls.length;
      assert.equal(credentials,'omit');
      calls.push({url,signal});
      if(i===1 && mode==='slow-only')throw TypeError('origin unavailable');
      return new Promise(resolve=>{
        const ok=()=>resolve(type==='file'?new Response(file):Response.json(i?entries:catalog));
        pending.push(ok);
        if(mode==='fast')ok();
      });
    }};
    const ctl=new AbortController();
    const task=type==='list'?fetchCatalog(host,ctl.signal):fetchCatalogFile(host,item,ctl.signal,()=>{},true);
    await flush();assert.equal(calls.length,1);assert.match(calls[0].url,/^https:\/\/mirror.example\//);
    t.mock.timers.tick(2501);await flush();
    if(mode!=='fast'){
      assert.equal(calls.length,2);
      t.mock.timers.tick(250000);await flush();assert.equal(calls[0].signal.aborted,false);
      if(mode==='cancel'){
        ctl.abort();await assert.rejects(task,/已取消/);
        assert.ok(calls.every(c=>c.signal.aborted));return;
      }
      if(mode==='origin')pending[1]();
      else if(mode==='simultaneous'){pending[0]();pending[1]();}
      else pending[0]();
    }else assert.equal(calls.length,1);
    const result=await task;
    if(type==='list'){assert.deepEqual(result.items,[]);assert.equal(calls[result.mirrored?0:1].signal.aborted,false);}
    else assert.deepEqual(Buffer.from(result),file);
    assert.equal(calls.filter(c=>!c.signal.aborted).length,1);
  });
}
test('release dates find the selected item beyond ten pages and stop at the actual target',async()=>{
  let count=0;
  const host={fetch:async url=>{
    const page=Number(new URL(url).searchParams.get('page')||1);
    assert.equal(page,++count);
    return Response.json(Array.from({length:100},(_,i)=>({id:(page-1)*100+i+1,tag_name:'v'+page+'-'+i})));
  }};
  const result=await fetchReleases(host,new AbortController().signal,[1,101,1111]);
  assert.equal(count,12);assert.ok(result.some(e=>e.id===1111));
});

for (const [kind, received, reason] of [
  ['tampered',Buffer.alloc(file.length,0x2a),/校验失败/],
  ['short',file.subarray(1),/大小与下载目录不一致/],
  ['extra',Buffer.concat([file,Buffer.from([32])]),/大小与下载目录不一致/],
]) test('catalog integrity rejects '+kind+' data before any import',async()=>{
  const requests=[];
  const host={crypto,fetch:async(url,opts)=>{
    requests.push(url);
    assert.equal(opts.credentials,'omit');
    return new Response(received);
  }};
  await assert.rejects(fetchCatalogFile(host,item,new AbortController().signal,()=>{},true),reason);
  assert.equal(requests.length,1,'do not retry inconsistent bytes as a transient outage');
});
