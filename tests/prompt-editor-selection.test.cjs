// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { identifierRange, promptEditorSelection } = require('../.test-build/prompt-editor-selection.js');
const { createController } = require('../.test-build/controller.js');

test('expand the touched identifier only, even inside a wider native selection', () => {
  for (const [line, tokens] of [
    ['::aaaaa_aaaaa_aaaaa', ['aaaaa_aaaaa_aaaaa']],
    ['{{getvar::user_status_01}}',['getvar','user_status_01']],
    ['abc-def.name / test_00045', ['abc','def','name','test_00045']],
    ['汉字😄_one_2_ /【012345】\n<special_status>', ['_one_2_', '012345', 'special_status']],
  ]) for (const word of tokens) {
    const start = line.indexOf(word), end = start + word.length;
    for (let i=start; i<=end; ++i) {
      assert.deepEqual(identifierRange(line,i,start,end),{start,end});
      assert.deepEqual(identifierRange(line,i,0,line.length),{start,end});
    }
  }
  assert.equal(identifierRange('123::abc',4,3,5),undefined);
  assert.equal(identifierRange('abc-def',3,3,4),undefined);
  assert.equal(identifierRange('中🌙文',3,0,4),undefined);
  assert.equal(identifierRange('',0,0,0),undefined);
});

// Replay native event order, including iOS taps without a compatibility click.
// The browser and device suites additionally verify actual hit testing.
function simulate() {
  const frames=new Map(),writes=[];
  let ticket=0, offset=9;
  const host={requestAnimationFrame(fn){frames.set(++ticket,fn);return ticket},cancelAnimationFrame(id){frames.delete(id)}};
  const panel=new EventTarget(),doc=new EventTarget();
  panel.ownerDocument=doc;
  // Use a single EventTarget as the bubbling panel and its active field.
  doc.activeElement=panel;
  doc.caretPositionFromPoint=()=>({offsetNode:panel,offset});
  const set=(start,end=start)=>Object.assign(panel,{selectionStart:start,selectionEnd:end});
  set(0);panel.value='1234567890::aaaaa_aaaaa_aaaaa';
  panel.setSelectionRange=(a,b)=>{writes.push([a,b]);set(a,b)};
  const editor=promptEditorSelection(host,panel,()=>panel);
  const frame=()=>{const entries=[...frames];frames.clear();for(const [,fn] of entries)fn()};
  const emit=(type,time=1,x=80,y=40,next=false) => {
    const e=new Event(type,{cancelable:true});
    Object.defineProperty(e,'timeStamp',{value:time});
    const pt={clientX:x,clientY:y,identifier:8};
    Object.assign(e,pt,{touches:type==='touchstart'?[pt]:next?[{...pt,identifier:9}]:[],changedTouches:[pt]});
    assert.equal(panel.dispatchEvent(e),true);
  };
  return {doc,editor,field:panel,emit,set,writes,frame,flush(){frame();frame();frame()},offset(i){offset=i}};
}
test('one tap uses the pre-keyboard caret once, even after a late native snap and no click',()=>{
  const f=simulate();
  f.emit('touchstart');f.emit('touchend',71);f.set(9);f.frame();f.offset(5);f.set(10);f.flush();
  assert.deepEqual(f.writes,[[9,9]]);
  f.set(6);f.flush();assert.equal(f.field.selectionStart,6);
  f.editor.dispose();
});
test('respect scroll, long press, native selection, focus, composition and subsequent editing',()=>{
  for(const action of ['touchcancel','pointercancel','focusout','contextmenu','keydown','input','beforeinput','compositionstart','reset','dispose','selected','long','moved','unfocused','correct','no-hit']){
    const f=simulate();
    if(action==='no-hit') f.doc.caretPositionFromPoint=()=>({offsetNode:f.doc,offset:0});
    f.emit('touchstart');f.set(10);f.emit('touchend',action==='long'?800:60,action==='moved'?110:80);
    if(action==='selected') f.set(8,13);
    else if(action==='correct') f.set(9);
    else if(action==='unfocused') f.doc.activeElement=null;
    else if(action==='dispose'||action==='reset') f.editor[action]();
    else f.emit(action);
    f.flush();assert.deepEqual(f.writes,[],action);
    f.editor.dispose();
  }
});
test('a second native tap can deliver a word before its touchend and without dblclick',()=>{
  const f=simulate();f.offset(20);
  f.emit('touchstart',10);f.emit('touchend',88,80,40,true);
  f.emit('touchstart',147);f.set(18,23);f.field.dispatchEvent(new Event('selectionchange'));
  f.flush();f.emit('touchend',1300);f.flush();
  assert.deepEqual(f.writes,[[12,29]]);
  f.editor.dispose();
});
test('dragging back to the starting point, zooming and interrupted native gestures never reselect',()=>{
  for (const op of ['drag','zoom','new-focus','read-only','disabled']) {
    const f=simulate();
    f.emit('touchstart',12);
    if(op==='drag')f.emit('touchmove',32,106);
    if(op==='zoom'){
      const e=new Event('touchstart');
      Object.assign(e,{touches:[{identifier:8},{identifier:9}]});
      f.field.dispatchEvent(e);
    }
    f.emit('touchend',104);
    if(op==='read-only') f.field.readOnly=true;
    if(op==='disabled') f.field.disabled=true;
    if(op==='new-focus') f.doc.activeElement=new EventTarget();
    f.set(12);f.flush();
    assert.deepEqual(f.writes,[],op);f.editor.dispose();
  }
});
test('when direct hit testing is unavailable, leave taps native and extend the selected fragment',()=>{
  const f=simulate();delete f.doc.caretPositionFromPoint;
  f.emit('touchstart',10);f.emit('touchend',80);f.set(10);f.flush();
  assert.deepEqual(f.writes,[]);
  f.set(18,23);f.emit('dblclick');f.flush();assert.deepEqual(f.writes,[[12,29]]);
  f.editor.dispose();
});
test('continuous draft input updates local state synchronously without scanning unrelated rows or repeating dirty notifications',async()=>{
  const prompts=Array.from({length:245},(_,i)=>({identifier:'id'+i,name:'条目 '+i,role:'system',content:'原文',injection_trigger:['normal'],future:{preserve:true}}));
  const order=prompts.map(({identifier})=>({identifier,enabled:true}));
  let reads=0,signals=0,visits=0;
  const c=createController({read:async()=>{reads++;return {name:'sample',names:['sample'],activeGroupId:100001,revision:'v1',raw:{prompts,prompt_order:[{character_id:100001,order}]}}}});
  await c.refresh();c.edit('id244');
  const off=c.subscribe(()=>signals++);
  const row=c.state.snapshot.raw.prompts[0];
  Object.defineProperty(row,'identifier',{get(){visits++;return 'id0'},configurable:true,enumerable:true});
  const base='中😄text\n'.repeat(10000);
  for(let i=0;i<64;i++){
    c.draft({content:base+i});assert.equal(c.state.draft.patch.content,base+i);assert(c.state.dirty);
  }
  assert.equal(visits,0);assert.equal(signals,1);assert.equal(reads,1);
  c.draft({content:'原文'});assert(!c.state.dirty);assert.equal(signals,2);
  const values=['normal','continue'];
  c.draft({injection_trigger:values});values.pop();c.draft({name:'新标题'});
  assert.deepEqual(c.state.draft.patch.injection_trigger,['normal','continue']);
  assert.deepEqual(prompts.at(-1).injection_trigger,['normal']);
  await c.saveEdit();assert(c.state.dirty);assert.equal(c.state.pendingRaw.prompts.at(-1).name,'新标题');
  assert.deepEqual(c.state.pendingRaw.prompts.at(-1).future,{preserve:true});
  c.edit('id0');c.draft({content:'修改'});c.cancelEdit();assert(c.state.dirty);
  off();c.dispose();
});
