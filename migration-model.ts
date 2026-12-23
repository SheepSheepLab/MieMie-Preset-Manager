// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import type { NativePrompt, RawPreset, Snapshot, SourcePreset } from './contracts';
import { categoriesFor, clone, copyable, editable, group, patchPrompt, validatePreset, definitions, writablePrompts, replaceGroupOrder } from './model';

export type MigrationPosition = { kind: 'top' | 'bottom' } | { kind: 'category'; name: string };
export function sourcePrompt(source: SourcePreset, id: string): NativePrompt {
  const matches=definitions(source.raw).filter(p=>p.identifier===id);
  if(matches.length>1)throw Error('来源有多个相同编号，无法确定要迁移的条目。');
  const prompt=matches[0];
  if (!prompt) throw Error('来源条目已不存在，请重新加载来源。');

  if (prompt.marker) throw Error('Marker 正文由酒馆提供，不能作为普通提示词迁移。');
  return prompt;
}
export function matchingPrompts(raw: RawPreset, source: NativePrompt): NativePrompt[] {
  return definitions(raw).filter(p=>typeof source.name==='string'&&source.name.trim()
    ? p.name===source.name : p.identifier===source.identifier);
}
export function contentEditable(prompt: NativePrompt): boolean { return editable(prompt) && prompt.marker !== true; }
export function replaceContent(raw: RawPreset, id: string, content: string): RawPreset {
  const prompt = definitions(raw).find(p => p.identifier === id);
  if (!prompt || !contentEditable(prompt)) throw Error('该目标正文受原生保护，不能覆盖。');
  if (content === (prompt.content ?? '')) return raw; // Preserve absent content on no-op.
  return patchPrompt(raw, id, { content });
}
export function insertionCategories(raw: RawPreset, groupId: string | number): Array<{ name: string; count: number; available: boolean }> {
  const cats = categoriesFor(definitions(raw)), order = group(raw, groupId).order;
  return [...new Set(cats.values())].filter(name => !['全部', '未分类'].includes(name)).map(name => ({
    name, count: order.filter(e => cats.get(e?.identifier) === name).length,
    available: order.some(e => cats.get(e?.identifier) === name),
  }));
}
const nativeFields = new Set(['identifier','name','role','content','system_prompt','marker','injection_position',
  'injection_depth','injection_order','injection_trigger','forbid_overrides']);
const referenceLike = /(?:id|ref|link|target|source|prompt|script|code)/i;
/** Conservative proof for unknown data: no text, reference-like keys or executable identity semantics. */
function inertUnknown(value: unknown): boolean {
  if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return true;
  if (Array.isArray(value)) return value.every(inertUnknown);
  return !!value && typeof value === 'object' && Object.entries(value).every(([key, child]) =>
    !referenceLike.test(key) && inertUnknown(child));
}
/** Shared insertion eligibility; batch preflight never clones the target per row. */
export function insertionSource(source: SourcePreset, id: string) {
  const prompt = sourcePrompt(source, id);
  if (!copyable(prompt)) throw Error('仅普通自定义 Prompt 可新增迁移；内建与受保护条目不能生成新身份。');
  const refs=group(source.raw,source.activeGroupId).order.filter(e=>e?.identifier===id);
  if(refs.length>1)throw Error('来源有多个相同编号的排序引用，请先明确要复制的位置。');
  const reference=refs[0];
  return {prompt,reference};
}
export function insertPrompt(raw: RawPreset, groupId: string | number, source: SourcePreset,
  id: string, newId: string, position: MigrationPosition): RawPreset {
  return applyMigrationPlans(raw,groupId,source,[{sourceId:id,kind:'insert',position}],()=>newId);
}

import type { PromptPatch } from './contracts';
import { EDITOR_KEYS } from './prompt-editor-fields';
export type EditorDelta = { patch: PromptPatch; unset: Array<keyof PromptPatch> };
export type MigrationPlan = { sourceId: string; kind:'replace'; targetId:string; delta:EditorDelta; mode:string }
  | { sourceId:string; kind:'insert'; position:MigrationPosition };
export function fullOverrideReason(source: NativePrompt, target: NativePrompt): string {
  if (!copyable(target) || !editable(target)) return '内建、Marker 或受保护目标不能覆盖全部属性；可单独核对正文模式。';
  for (const [key,value] of Object.entries(source)) {
    if (!nativeFields.has(key) && (referenceLike.test(key) || !inertUnknown(value)))
      return `来源字段 ${key} 的第三方语义无法确认，不能声称安全覆盖全部属性；目标未知字段始终保留。`;
  }
  if (source.forbid_overrides === true && !['main','jailbreak'].includes(target.identifier))
    return '来源禁止角色卡覆盖属性不适用于此目标，无法完整覆盖。';
  return '';
}
export function editorDelta(original: NativePrompt, edited: NativePrompt): EditorDelta {
  const patch: PromptPatch={}, unset: Array<keyof PromptPatch>=[];
  for (const key of EDITOR_KEYS) {
    if (Object.is(original[key],edited[key]) || (typeof original[key]==='object' && typeof edited[key]==='object' && JSON.stringify(original[key])===JSON.stringify(edited[key]))) continue;
    if (edited[key]===undefined) unset.push(key);
    else (patch as Record<string,unknown>)[key]=typeof edited[key]==='object'?clone(edited[key]):edited[key];
  }
  return {patch,unset};
}
export function applyEditorDelta(raw: RawPreset, id: string, delta: EditorDelta): RawPreset {
  const original=definitions(raw).find(p=>p.identifier===id);
  if (!original || !contentEditable(original)) throw Error('目标属性受原生保护。');
  if (!Object.keys(delta.patch).length && !delta.unset.length) return raw;
  let next=patchPrompt(raw,id,delta.patch);
  for (const key of delta.unset) {
    if (!EDITOR_KEYS.includes(key) || (key==='forbid_overrides'&&!['main','jailbreak'].includes(id))) throw Error('该属性不可安全取消设置。');
    delete next.prompts.find(p=>p?.identifier===id)![key];
  }
  validatePreset(next);return next;
}
export function fullOverride(source: NativePrompt, target: NativePrompt): NativePrompt {
  const reason=fullOverrideReason(source,target);if(reason)throw Error(reason);
  const next=clone(target);
  for(const key of EDITOR_KEYS) {
    if(key==='forbid_overrides'&&!['main','jailbreak'].includes(target.identifier))continue;
    if(source[key]===undefined)delete next[key];else (next as Record<string,unknown>)[key]=clone(source[key]);
  }
  // The same official patch validation proves business fields; target identity/unknowns stay authoritative.
  return applyEditorDelta({prompts:[target],prompt_order:[]},target.identifier,editorDelta(target,next)).prompts[0];
}
/** Pure plan evaluator. Only returns a final tree; failures cannot partially stage or write. */
export function applyMigrationPlans(raw: RawPreset, groupId:string|number, source:SourcePreset, plans:MigrationPlan[], newId:()=>string):RawPreset {
  const sourceIds=new Set<string>(), targets=new Set<string>(), original=definitions(raw);
  const ids=new Set(original.map(p=>p.identifier)), names=new Set(original.map(p=>p.name));
  const active=group(raw,groupId), order=active.order;
  const slots=new Map<number,typeof order>(), additions:NativePrompt[]=[];
  const positions=new Map<string,number>();
  if(plans.some(plan=>plan.kind==='insert'&&plan.position.kind==='category')){
    const cats=categoriesFor(original);
    order.forEach((ref,index)=>{const name=cats.get(ref?.identifier);if(name)positions.set(name,index+1);});
  }
  let next=raw;
  for(const plan of plans){
    if(sourceIds.has(plan.sourceId))throw Error('批次重复来源，请重新核对。');
    sourceIds.add(plan.sourceId);
    if(plan.kind==='replace'){
      sourcePrompt(source,plan.sourceId);
      if(targets.has(plan.targetId))throw Error('多个来源指向同一目标，请重新选择或主动跳过。');
      targets.add(plan.targetId);
      next=applyEditorDelta(next,plan.targetId,plan.delta);
      continue;
    }
    const {prompt,reference}=insertionSource(source,plan.sourceId);
    // Two independently selected definitions may share a title. Their IDs and
    // explicit destination determine identity. Existing targets still need a choice.
    if(typeof prompt.name==='string'&&prompt.name.trim()?names.has(prompt.name):ids.has(prompt.identifier))
      throw Error('新增标题已有目标，必须明确选择同名处理，不能隐式新增。');
    const at=plan.position;
    const index=at.kind==='top'?0:at.kind==='bottom'?order.length:
      at.kind==='category'&&!['全部','未分类'].includes(at.name)?positions.get(at.name):undefined;
    if(index===undefined)throw Error('该分类没有当前已挂接条目，请选择顶部或底部。');
    const id=newId();
    if(!id?.trim()||ids.has(id))throw Error('批次新 identifier 冲突。');
    ids.add(id);
    additions.push({...clone(prompt),identifier:id});
    const batch=slots.get(index)??[];
    batch.push(reference?{...clone(reference),identifier:id}:{identifier:id,enabled:true});
    slots.set(index,batch);
  }
  if(additions.length){
    const editedNames=new Set(definitions(next).map(p=>p.name));
    if(additions.some(p=>typeof p.name==='string'&&p.name.trim()&&editedNames.has(p.name)))
      throw Error('本批次目标标题与新增条目冲突，请重新选择或主动跳过。');
    const updated:typeof order=[];
    for(let index=0;index<=order.length;index++){
      for(const item of slots.get(index)??[])updated.push(item);
      if(index<order.length)updated.push(order[index]);
    }
    next={...replaceGroupOrder(next,active,updated),prompts:[...writablePrompts(next),...additions]};
  }
  validatePreset(next);
  return next;
}

// The source is read-only. A preview depends on the chosen definitions and
// (only for insertion) their references, never on unrelated runtime parameters.
export type MigrationUse={id:string;insert:boolean};
export function sameMigrationSource(before:SourcePreset,after:SourcePreset,uses:readonly MigrationUse[]){
  if(before.name!==after.name)return false;
  const signatures=(source:SourcePreset)=>{
    const ids=new Set(uses.map(item=>item.id)), inserts=new Set(uses.filter(item=>item.insert).map(item=>item.id));
    const rows=new Map<string,unknown[]>();
    for(const item of definitions(source.raw))if(ids.has(item.identifier)){
      if(rows.has(item.identifier))return undefined;
      rows.set(item.identifier,[inserts.has(item.identifier)?item:
        [item.name,item.marker,item.system_prompt,...EDITOR_KEYS.map(key=>item[key])]]);
    }
    if(inserts.size)for(const ref of group(source.raw,source.activeGroupId).order)
      if(inserts.has(ref?.identifier))rows.get(ref.identifier)?.push(ref);
    return rows;
  };
  const old=signatures(before),fresh=signatures(after);
  return !!old&&!!fresh&&uses.every(({id})=>old.has(id)&&fresh.has(id)&&JSON.stringify(old.get(id))===JSON.stringify(fresh.get(id)));
}

// Compare only the chosen editor fields and the set of matching destinations.
// A top/bottom/category position is resolved again on the staged table.
// The write path independently protects the complete persisted target.
export function sameMigrationTarget(before:Snapshot,after:Pick<Snapshot,'raw'|'name'|'activeGroupId'>,
  replacements:readonly string[],inserts:readonly NativePrompt[]){
  const ids=new Set(replacements), titles=new Set<string>();
  for(const p of inserts){
    if(typeof p.name==='string'&&p.name.trim())titles.add(p.name);
    else ids.add(p.identifier);
  }
  const relevant=(raw:RawPreset)=>definitions(raw).filter(p=>ids.has(p.identifier)||titles.has(p.name!))
    .map(p=>[p.identifier,p.name,p.marker,p.system_prompt,...EDITOR_KEYS.map(key=>p[key])]);
  return JSON.stringify(relevant(before.raw))===JSON.stringify(relevant(after.raw));
}
