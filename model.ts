// Copyright (C) 2026 louisSSR
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

import type { NativePrompt, RawPreset, OrderGroup, PromptPatch, Row } from './contracts';

export const MARKER_EDITABLE = new Set(['charDescription', 'charPersonality', 'scenario', 'personaDescription', 'worldInfoBefore', 'worldInfoAfter']);
const MARKER_TOGGLEABLE = new Set([...MARKER_EDITABLE, 'main', 'chatHistory', 'dialogueExamples']);
export const PROTECTED_IDS = new Set(['main', 'nsfw', 'jailbreak', 'enhanceDefinitions', 'worldInfoBefore', 'personaDescription', 'charDescription', 'charPersonality', 'scenario', 'worldInfoAfter', 'dialogueExamples', 'chatHistory']);
export const TRIGGERS = ['normal', 'continue', 'impersonate', 'swipe', 'regenerate', 'quiet'];
export const clone = <T>(value: T): T => structuredClone(value);
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Validation never normalizes, strips, repairs or assigns defaults to source data. */
export function validatePreset(value: unknown, source: 'json' | 'native-cache' = 'json'): asserts value is RawPreset {
  if (!record(value)) throw Error('预设需要是 JSON 对象。');
  // The saved object and the native runtime projection have different lifetimes.
  // Missing lists, repeated IDs, orphan references and plugin fields survive an
  // export unchanged. Only the specific write needs a resolvable target.
  // JSON.parse accepts overflowing exponents as Infinity; exporting those would silently produce null.
  const active = new Set<object>();
  const complete = new Set<object>();
  const stack: Array<{ value: unknown; exit?: true }> = [{ value }];
  while (stack.length) {
    const { value: item, exit } = stack.pop()!;
    // ST keeps optional keys with an undefined value after a native Save As.
    // Only the native cache passes through the host's JSON projection next.
    if (item === undefined && source === 'native-cache') continue;
    if (typeof item === 'number' && !Number.isFinite(item)) throw Error('预设含有不能无损导出的非有限数值。');
    if (typeof item === 'object' && item !== null) {
      if (exit) { active.delete(item); complete.add(item); continue; }
      if (complete.has(item)) continue;
      if (active.has(item)) throw Error('预设含有循环引用，无法无损保存。');
      active.add(item); stack.push({value:item,exit:true});
      for (const child of Object.values(item)) stack.push({value:child});
    } else if (item !== null && !['string', 'number', 'boolean'].includes(typeof item)) throw Error('预设含有非 JSON 数据，无法无损保存。');
  }
}

export function parsePresetJSON(text: string): unknown {
  try { return JSON.parse(text.replace(/^\uFEFF/, '')) as unknown; }
  catch { throw Error('JSON 无法解析，请检查文件是否完整。'); }
}

export function parsePreset(text: string): RawPreset {
  const value = parsePresetJSON(text);
  validatePreset(value);
  return value;
}

/** Read-only view. Never export this projection in place of the source. */
export function definitions(raw: RawPreset): NativePrompt[] {
  return Array.isArray(raw.prompts)
    ? raw.prompts.filter(p => record(p) && typeof p.identifier === 'string' && !!p.identifier.trim()) : [];
}

export function writablePrompts(raw: RawPreset): NativePrompt[] {
  if (raw.prompts == null) return [];
  if (!Array.isArray(raw.prompts)) throw Error('原条目列表不能安全追加，已保留原字段。');
  return raw.prompts;
}

function nativeGroup(raw: RawPreset, id: string | number) {
  // PromptManager.getPromptOrderForCharacter uses the first matching group.
  return Array.isArray(raw.prompt_order) ? raw.prompt_order.find(g => record(g) && String(g.character_id) === String(id)) : undefined;
}
export function group(raw: RawPreset, id: string | number): OrderGroup {
  const found = nativeGroup(raw, id);
  return found && Array.isArray(found.order) ? found : { character_id:id, order:[] };
}

export function replaceGroupOrder(raw: RawPreset, active: OrderGroup, order: OrderGroup['order']): RawPreset {
  if (raw.prompt_order != null && !Array.isArray(raw.prompt_order)) throw Error('当前发送顺序不能安全写入，原字段已保留。');
  const groups = raw.prompt_order ?? [], found = nativeGroup(raw,active.character_id);
  if (found && found.order != null && !Array.isArray(found.order)) throw Error('当前分组的排序字段不能安全修改。');
  const next = groups.slice(), updated = { ...(found ?? active), order };
  if (found) next[groups.indexOf(found)] = updated;
  else next.push(updated);
  return { ...raw, prompt_order:next };
}

const emojiPrefix = /^(?:[#*0-9]\uFE0F?\u20E3|(?![#*0-9])\p{Emoji})/u;

function prefix(name: string): string | null {
  const clean = name.trim().replace(/^(?:[\s★☆●○◆◇✦✧•·※_~]|[#*▪▫](?!\uFE0F|\u20E3))+/u, '');
  const bracket = clean.match(/^[【\[「『]([^】\]」』]+)[】\]」』]\s*\S/u);
  const match = bracket ?? clean.match(/^(.+?)(?:::|[:：—–|/\-])\s*\S/u);
  const category = match?.[1].trim();
  return category && emojiPrefix.test(category) ? category : null;
}

export function categoriesFor(prompts: NativePrompt[]): Map<string, string> {
  const result=new Map<string,string>();
  if (Array.isArray(prompts)) for (const p of prompts) {
    if (typeof p?.identifier === 'string' && !result.has(p.identifier))
      result.set(p.identifier, typeof p.name === 'string' && prefix(p.name) || '未分类');
  }
  return result;
}

/** MPM convenience policy: a new ID cannot preserve native Marker identity. */
export const copyable = (p: NativePrompt): boolean => p.system_prompt === false && !p.marker && !PROTECTED_IDS.has(p.identifier);
/** Pinned ST detach eligibility; removing a reference never removes its definition. */
export const detachable = (p: NativePrompt): boolean => p.system_prompt === false;
/** Owner-approved destructive policy, independent of native detach eligibility. */
export const deletable = (p: NativePrompt): boolean => p.system_prompt === false && !p.marker && !PROTECTED_IDS.has(p.identifier);
export const editable = (p: NativePrompt): boolean => !p.marker || MARKER_EDITABLE.has(p.identifier);
export function rowsFor(raw: RawPreset, groupId: string | number, cats = categoriesFor(raw.prompts)): Row[] {
  const active = group(raw, groupId).order;
  const byId = new Map<string, NativePrompt>(), repeated = new Set<string>();
  for (const p of definitions(raw)) {
    if (byId.has(p.identifier)) repeated.add(p.identifier);
    else byId.set(p.identifier,p);
  }
  const attached = new Set<string>(), repeatedRefs = new Set<string>();
  for (const e of active) if (byId.has(e?.identifier)) {
    if (attached.has(e.identifier)) repeatedRefs.add(e.identifier);
    attached.add(e.identifier);
  }
  const rows: Row[]=[];
  const add=(p: NativePrompt, linked: boolean, enabled: boolean)=>{
    const unique=!repeated.has(p.identifier), oneRef=!repeatedRefs.has(p.identifier);
    rows.push({prompt:p,enabled,attached:linked,category:cats.get(p.identifier)||'未分类',
      editable:unique && editable(p), copyable:unique && copyable(p) && oneRef,
      detachable:unique && oneRef && linked && detachable(p),deletable:unique && deletable(p),
      toggleable:unique && oneRef && (!p.marker || MARKER_TOGGLEABLE.has(p.identifier)),
      ...(!unique || !oneRef ? { ambiguity: !unique ? '同一编号有多份定义，按酒馆显示第一份' : '同一编号被多次引用，保留原顺序' } : {})});
    byId.delete(p.identifier);
  };
  for (const e of active) {
    const p=byId.get(e?.identifier);
    if (p) add(p,true,!!e.enabled);
  }
  for (const p of byId.values()) add(p,false,false);
  return rows;
}

export function uniqueName(base: string, names: string[], copy = false): string {
  const seed = (copy ? `${base} copy` : base).trim();
  if (!seed) throw Error('名称不能为空。');
  const used = new Set(names.map(s => s.normalize('NFC').toLocaleLowerCase()));
  if (!used.has(seed.normalize('NFC').toLocaleLowerCase())) return seed;
  let n = 2;
  while (used.has(`${seed} ${n}`.normalize('NFC').toLocaleLowerCase())) n++;
  return `${seed} ${n}`;
}

export function editorValue(key: string, value: unknown) {
  if (key === 'injection_trigger') return Array.isArray(value) && value.every(item=>typeof item==='string');
  if (key === 'forbid_overrides') return typeof value==='boolean';
  if (['injection_depth','injection_order','injection_position'].includes(key)) return typeof value==='number';
  return typeof value==='string';
}

export function prompt(raw: RawPreset, id: string): NativePrompt {
  const matches=definitions(raw).filter(p => p.identifier===id);
  if(matches.length>1)throw Error('该编号对应多个条目，无法确定编辑目标，已保留原内容。');
  const p=matches[0];
  if (!p) throw Error('该条目已被移除，请重新读取。');
  return p;
}
// ST indexes depth by whole message positions but sorts order numerically.
export function validInjectionNumber(key: 'injection_depth' | 'injection_order', value: unknown): value is number {
  return typeof value === 'number' && (key === 'injection_depth'
    ? Number.isSafeInteger(value) && value >= 0
    : Math.abs(value) <= Number.MAX_SAFE_INTEGER);
}

export function patchPrompt(raw: RawPreset, id: string, patch: PromptPatch): RawPreset {
  const p = clone(prompt(raw, id));
  const next = { ...raw, prompts: raw.prompts.map(item => item?.identifier === id ? p : item) };
  if (!editable(p)) throw Error('该 Marker 的属性由酒馆管理，不能编辑。');
  for (const [key, value] of Object.entries(patch)) {
    if (!['name', 'role', 'content', 'injection_position', 'injection_depth', 'injection_order', 'injection_trigger', 'forbid_overrides'].includes(key)) throw Error('不支持修改此属性。');
    if (p[key] === value || (p[key] !== null && value !== null && typeof p[key] === 'object' && typeof value === 'object'
      && JSON.stringify(p[key]) === JSON.stringify(value))) continue;
    if (key === 'name' && typeof value !== 'string') throw Error('条目标题需要是文本。');
    if (!editorValue(key,value)) throw Error('此项输入格式不符合酒馆编辑控件的要求，原字段仍保留。');
    if (key === 'content' && p.marker) throw Error('Marker 的内容由酒馆提供，不能修改。');
    if (key === 'forbid_overrides' && !['main', 'jailbreak'].includes(id)) throw Error('禁止角色卡覆盖仅适用于 Main Prompt 和 Post-History Instructions。');
    if (key === 'role' && !['system', 'user', 'assistant'].includes(String(value))) throw Error('请选择有效的身份；未来未知身份可保持原值。');
    if (key === 'injection_position' && value !== 0 && value !== 1) throw Error('插入位置只能为 Relative 或 In-Chat。');
    if ((key === 'injection_depth' || key === 'injection_order') && !validInjectionNumber(key, value))
      throw Error(key === 'injection_depth' ? '深度需要填写非负安全整数。' : '顺序需要填写有效数字，数值过大会丢失精度。');
    p[key] = clone(value);
  }
  validatePreset(next);
  return next;
}

function requireOneReference(active: OrderGroup, id: string) {
  if (active.order.filter(e => e?.identifier === id).length > 1) throw Error('该条目被多次引用，无法确定要改动的位置。');
}

export function addPrompt(raw: RawPreset, groupId: string | number, id: string): RawPreset {
  const active = group(raw, groupId);
  if(!id.trim()||definitions(raw).some(p=>p.identifier===id))throw Error('新条目编号与已有条目冲突。');
  const next = replaceGroupOrder(raw, active, [...active.order, { identifier: id, enabled: true }]);
  next.prompts = [...writablePrompts(raw), { identifier: id, name: uniqueName('新条目', definitions(raw).map(p => typeof p.name === 'string' ? p.name : '')), role: 'system', content: '', system_prompt: false, marker: false, injection_position: 0, injection_depth: 4, injection_order: 100, injection_trigger: [], forbid_overrides: false }];
  validatePreset(next); return next;
}

export function copyPrompt(raw: RawPreset, groupId: string | number, id: string, newId: string): RawPreset {
  const original = prompt(raw, id), active = group(raw, groupId);
  requireOneReference(active,id);
  if(!newId.trim()||definitions(raw).some(p=>p.identifier===newId))throw Error('新条目编号与已有条目冲突。');
  if (!copyable(original)) throw Error('内建 Prompt 与 Marker 不按普通条目复制。');
  const duplicate = { ...clone(original), identifier: newId, name: uniqueName(typeof original.name==='string' && original.name || '未命名', definitions(raw).map(p => typeof p.name === 'string' ? p.name : ''), true) };
  const prompts = raw.prompts.slice();
  prompts.splice(prompts.indexOf(original) + 1, 0, duplicate);
  const position = active.order.findIndex(p => p?.identifier === id);
  let next = { ...raw, prompts };
  if (position >= 0) {
    const order = active.order.slice();
    order.splice(position + 1, 0, { ...clone(order[position]), identifier: newId });
    next = replaceGroupOrder(next, active, order);
  }
  validatePreset(next); return next;
}

export function togglePrompt(raw: RawPreset, groupId: string | number, id: string): RawPreset {
  const p = prompt(raw, id);
  if (p.marker && !MARKER_TOGGLEABLE.has(id)) throw Error('该 Marker 的开关由酒馆管理，不能直接修改。');
  const active = group(raw, groupId);
  requireOneReference(active,id);
  const index = active.order.findIndex(entry => entry?.identifier === id);
  if (index === -1) throw Error('请先将条目重新挂接到发送列表。');
  const order = active.order.slice();
  order[index] = { ...order[index], enabled: !order[index].enabled };
  return replaceGroupOrder(raw, active, order);
}

export function detachPrompt(raw: RawPreset, groupId: string | number, id: string): RawPreset {
  validatePreset(raw);
  if (!detachable(prompt(raw, id))) throw Error('该条目不能移出当前发送顺序，可通过原生允许的开关关闭。');
  const g = group(raw, groupId);
  requireOneReference(g,id);
  if (!g.order.some(e => e?.identifier === id)) throw Error('条目不在当前发送顺序中。');
  return replaceGroupOrder(raw, g, g.order.filter(e => e?.identifier !== id));
}
export function attachPrompt(raw: RawPreset, groupId: string | number, id: string): RawPreset {
  const g = group(raw, groupId);
  prompt(raw, id);
  if (g.order.some(e => e?.identifier === id)) throw Error('条目已经在发送列表中。');
  return replaceGroupOrder(raw, g, [...g.order, { identifier: id, enabled: true }]);
}
export function deletePrompt(raw: RawPreset, id: string, groupId: string | number): RawPreset {
  if (!deletable(prompt(raw, id))) throw Error('内建身份与 Marker 受咩咩安全策略保护，不能永久删除。');
  if (group(raw, groupId).order.some(e => e?.identifier === id)) throw Error('请先解锁条目，再确认删除。');
  const next = {
    ...raw,
    prompts: raw.prompts.filter(p => p?.identifier !== id),
    ...(Array.isArray(raw.prompt_order) ? { prompt_order: raw.prompt_order.map(g => Array.isArray(g?.order) && g.order.some(e => e?.identifier === id)
      ? { ...g, order: g.order.filter(e => e?.identifier !== id) } : g) } : {}),
  };
  validatePreset(next); return next;
}

/** Filtered sorting permutes the original visible slots; hidden entries never move. */
export function movePrompt(raw: RawPreset, groupId: string | number, id: string, beforeId: string | null, visibleIds: string[]): RawPreset {
  const g = group(raw, groupId), visible = new Set(visibleIds);
  requireOneReference(g,id);
  if (beforeId !== null) requireOneReference(g,beforeId);
  const slots: number[] = [];
  const items = g.order.filter((e, i) => { if (!visible.has(e?.identifier)) return false; slots.push(i); return true; });
  const index = items.findIndex(e => e?.identifier === id);
  if (index < 0 || (beforeId !== null && !items.some(e => e.identifier === beforeId))) throw Error('拖动目标已改变，请重新操作。');
  if (id === beforeId) return raw;
  const [item] = items.splice(index, 1);
  items.splice(beforeId === null ? items.length : items.findIndex(e => e.identifier === beforeId), 0, item);
  const order=g.order.slice();
  slots.forEach((slot, i) => { order[slot] = items[i]; });
  return replaceGroupOrder(raw,g,order);
}
