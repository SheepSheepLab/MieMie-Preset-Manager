// SPDX-License-Identifier: GPL-3.0-or-later
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const {nativeHost}=require('./helpers/st-native-host.cjs');
const baselines=require('./fixtures/st-native-contracts.json').baselines;
for(const version of ['1.18.0','1.19.0'])test(`Entry ${version}: missing binding capability releases previously initialized Adapter`,async t=>{
 const f=await nativeHost(baselines.find(b=>b.version===version));t.after(()=>f.cleanup());
 let error='';const frameListeners=new Map();
 const toasts=[];
 f.host.toastr={error(message){toasts.push(message);}};
 f.host.document={createElement(){return {style:{},append(){}};},documentElement:{append(node){error=node.textContent;}}};
 f.host.addEventListener=()=>{};f.host.removeEventListener=()=>{};
 const frame={parent:f.host,addEventListener(key,fn){frameListeners.set(key,fn);},removeEventListener(key){frameListeners.delete(key);}};
 const filename=path.resolve(__dirname,'../.test-build/index.js');
 const sandbox=vm.createContext({window:frame,$:fn=>fn(),require:createRequire(filename),exports:{},console,Error});
 vm.runInContext(fs.readFileSync(filename,'utf8'),sandbox,{filename});
 for(let i=0;i<1000&&!error;i++)await new Promise(r=>setImmediate(r));
 assert.deepEqual(toasts,[]);assert.match(error,/缺少安全绑定/);assert.equal(frameListeners.size,0);
 assert.equal(f.events.count('before'),0);assert.equal(f.events.count('changed'),0);
 assert.equal(f.host.__MieMiePresetManagerSource,undefined);
});

for(const initial of ['loading','interactive','complete']) test('Entry can start without iframe jQuery at '+initial,()=>{
 const filename=path.resolve(__dirname,'../.test-build/index.js');
 const doc=new EventTarget(), frame=new EventTarget();
 Object.assign(doc,{readyState:initial});
 let hits=0;
 Object.assign(frame,{document:doc,parent:{get __MieMiePresetManagerSource(){hits++;return {disposed:false};}}});
 const sandbox=vm.createContext({window:frame,document:doc,require:createRequire(filename),exports:{},console,Error});
 vm.runInContext(fs.readFileSync(filename,'utf8'),sandbox,{filename});
 const before=hits;
 if(initial==='loading')assert.equal(before,0);else assert.ok(before>0);
 doc.dispatchEvent(new Event('DOMContentLoaded'));
 const started=hits;
 assert.ok(started>0);
 if(initial!=='loading')assert.equal(started,before);
 doc.dispatchEvent(new Event('DOMContentLoaded'));
 assert.equal(hits,started);
});
test('Entry unloaded before ready must not mount a late instance without iframe jQuery',()=>{
 const filename=path.resolve(__dirname,'../.test-build/index.js');
 const doc=new EventTarget(), frame=new EventTarget();
 Object.assign(doc,{readyState:'loading'});
 let hits=0;
 Object.assign(frame,{document:doc,parent:{get __MieMiePresetManagerSource(){hits++;return {disposed:false};}}});
 const sandbox=vm.createContext({window:frame,document:doc,require:createRequire(filename),exports:{},console,Error});
 vm.runInContext(fs.readFileSync(filename,'utf8'),sandbox,{filename});
 frame.dispatchEvent(new Event('pagehide'));
 doc.dispatchEvent(new Event('DOMContentLoaded'));
 assert.equal(hits,0);
});
