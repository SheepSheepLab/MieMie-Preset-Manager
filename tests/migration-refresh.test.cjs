// SPDX-License-Identifier: GPL-3.0-or-later
const test=require('node:test'),assert=require('node:assert/strict');
const {setup,replacement,insertion,p}=require('./helpers/migration-fixture.cjs');
for(const notify of [true,false])test('迁移核对保留未涉及的原生变化及个人草稿直到真实保存 '+(notify?'被动更新':'确认时发现'),async()=>{
 const f=await setup(['s1']);f.m.bridge();f.m.right('已编辑');
 const t=f.records.get('Target');
 t.temperature=.33;t.extensions.newer={version:2};
 t.prompts[0].unknown={other:'preserved'};t.prompts[1].content='新内容';
 if(notify)await f.c.refresh();
 assert.equal(f.c.state.conflict,false);
 assert.equal(f.m.state.rightPrompt.content,'已编辑');
 assert.equal(await f.m.confirm(),true,f.m.state.error);
 f.m.close();
 const merged=structuredClone(t);merged.prompts[0].content='已编辑';
 assert.deepEqual(f.c.state.pendingRaw,merged);
 await f.c.saveChanges();
 assert.equal(f.writes,1);assert.deepEqual(f.records.get('Target'),merged);
});
test('多项迁移期间连续 15 次被动变更不影响已确认的替换与插入',async()=>{
 const f=await setup(['s1','s3']);f.m.bridge();await insertion(f,'s3');await replacement(f,'s1','去做');
 for(let turn=0;turn<15;turn++){f.records.get('Target').rootUnknown=100+turn;await f.c.refresh();}
 assert.equal(f.c.state.conflict,false);assert(f.m.valid());
 assert(await f.m.confirmBatch());assert.equal(f.c.state.pendingRaw.rootUnknown,114);
 assert.equal(f.c.state.pendingRaw.prompts[0].content,'去做');assert.equal(f.c.state.pendingRaw.prompts.at(-1).name,'New-one');
});
for(const cause of ['目标正文','同名插入','更换预设'])test('迁移核对仍保护真实冲突，保留原有草稿 '+cause,async()=>{
 const f=await setup(['s1','s3']);f.m.bridge();await insertion(f,'s3');await replacement(f,'s1','已改');
 const t=f.records.get('Target');
 if(cause==='目标正文')t.prompts[0].content='其他编辑';
 else if(cause==='同名插入')t.prompts.push(p('new','New-one'));
 else f.setCurrent('Other');
 await f.c.refresh();assert(f.c.state.conflict);assert.equal(await f.m.confirmBatch(),false);
 assert.equal(f.m.state.batch.find(row=>row.sourceId==='s1').right.content,'已改');assert.equal(f.writes,0);
});
