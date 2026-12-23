// SPDX-License-Identifier: GPL-3.0-or-later
const test=require('node:test'),assert=require('node:assert/strict');
const m=require('../.test-build/model.js'),migration=require('../.test-build/migration-model.js');
const prompt=(identifier,name)=>({identifier,name,content:'unchanged',system_prompt:false,marker:false,role:'system',future:{keep:true}});
const raw=()=>({prompts:[prompt('a','【📕文风】细腻描写'),prompt('b','普通标题'),prompt('u','【📎未挂接】备用')],prompt_order:[{character_id:1,order:[{identifier:'a',enabled:false},{identifier:'b',enabled:true}]}]});
test('single valid title immediately forms category without mutating input',()=>{const r=raw(),before=structuredClone(r);assert.equal(m.categoriesFor(r.prompts).get('a'),'📕文风');assert.deepEqual(r,before);});
test('multiple entries and mixed syntax retain common category',()=>assert.deepEqual([...m.categoriesFor([prompt('a','【📕文风】甲'),prompt('b','📕文风：乙')]).values()],['📕文风','📕文风']));
test('only emoji prefixes form groups across supported title formats', () => {
  const unclassified = [
    '普通标题', 'Post-History Instructions', 'post-history', '【文风】正文',
    '文风_正文', '写作📕-正文', '2027-版本', '#2-正文', '★文风-正文', '📕文风_正文',
    '📕【文风】正文', '【📕文风】',
  ];
  for (const name of unclassified) assert.equal(m.categoriesFor([prompt('a', name)]).get('a'), '未分类', name);
  const grouped = ['【📕文风】正文', '[📕文风]正文', '「📕文风」正文', '『📕文风』正文', '★【📕文风】正文',
    ...['::', ':', '：', '—', '–', '|', '/', '-'].map(separator => '📕文风' + separator + '正文')];
  for (const name of grouped) assert.equal(m.categoriesFor([prompt('a', name)]).get('a'), '📕文风', name);
  for (const prefix of ['🧷卡原生思维链', '🧑‍💻界面', '🇨🇳语言', '1️⃣步骤', '#️⃣章节', '▫️说明']) {
    assert.equal(m.categoriesFor([prompt('a', prefix + '-正文')]).get('a'), prefix);
  }
});
test('long emoji categories preserve both their full title and migration destination', () => {
  for (const tag of ['📕' + '文'.repeat(24), '🇨🇳' + '语言'.repeat(96), '🧑‍💻' + '界面'.repeat(512)]) {
    for (const name of [tag + ':正文', '【' + tag + '】正文', tag + '   - 正文']) {
      const r = raw();
      r.prompts[0].name = name;
      const before = structuredClone(r);
      assert.equal(m.categoriesFor(r.prompts).get('a'), tag);
      assert.equal(migration.insertionCategories(r,1)[0].name, tag);
      assert.deepEqual(r, before);
    }
  }
});
test('deleting another definition leaves singleton category intact',()=>{const r=raw();r.prompts.push(prompt('c','📕文风:其他'));const next=m.deletePrompt(r,'c',1);assert.equal(m.categoriesFor(next.prompts).get('a'),'📕文风');assert(!next.prompts.some(p=>p.identifier==='c'));});
test('title editing recalculates category and preserves content and unknown fields',()=>{const r=raw(),next=m.patchPrompt(r,'a',{name:'普通名字'});assert.equal(m.categoriesFor(next.prompts).get('a'),'未分类');assert.deepEqual(next.prompts[0],{...r.prompts[0],name:'普通名字'});assert.equal(m.categoriesFor(m.patchPrompt(next,'a',{name:'【🧩新类】正文'}).prompts).get('a'),'🧩新类');});
test('existing copy operation retains singleton category and native fields/order',()=>{const r=raw(),next=m.copyPrompt(r,1,'a','copy');assert.deepEqual(next.prompts.find(p=>p.identifier==='copy'),{...r.prompts[0],identifier:'copy',name:'【📕文风】细腻描写 copy'});assert.equal(m.categoriesFor(next.prompts).get('copy'),'📕文风');assert.deepEqual(next.prompt_order[0].order.map(x=>x.identifier),['a','copy','b']);assert.equal(next.prompt_order[0].order[1].enabled,false);});
test('disabled and unattached singletons remain classified in rows',()=>{const rows=m.rowsFor(raw(),1);assert.equal(rows.find(r=>r.prompt.identifier==='a').category,'📕文风');assert.equal(rows.find(r=>r.prompt.identifier==='a').enabled,false);assert.equal(rows.find(r=>r.prompt.identifier==='u').category,'📎未挂接');assert.equal(rows.find(r=>r.prompt.identifier==='u').attached,false);});
test('singleton category insertion still requires active order anchor',()=>{const r=raw();assert.deepEqual(migration.insertionCategories(r,1),[{name:'📕文风',count:1,available:true},{name:'📎未挂接',count:0,available:false}]);const s={name:'Source',raw:{prompts:[prompt('s','新增')],prompt_order:[{character_id:1,order:[{identifier:'s',enabled:true}]}]},activeGroupId:1,fingerprint:'fixture'};assert.throws(()=>migration.insertPrompt(r,1,s,'s','new',{kind:'category',name:'📎未挂接'}),/没有/);const next=migration.insertPrompt(r,1,s,'s','new',{kind:'category',name:'📕文风'});assert.deepEqual(next.prompt_order[0].order.map(x=>x.identifier),['a','new','b']);assert.deepEqual(r,raw());});
