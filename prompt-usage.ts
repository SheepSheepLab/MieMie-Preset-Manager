// SPDX-License-Identifier: GPL-3.0-or-later
import type { Row } from './contracts';

export type Reading = { value: number; estimate?: boolean };
type Listener = (...args: unknown[]) => void;
interface Context {
  mainApi?: string;
  chatId?: string;
  groupId?: string;
  characters?: Record<string, { avatar?: string; data?: { extensions?: { world?: string } } }>;
  characterId?: string | number;
  chatMetadata?: { world_info?: string };
  powerUserSettings?: { persona_description_lorebook?: string };
  chatCompletionSettings?: { preset_settings_openai?: string };
  getPresetManager?(api: string): { getSelectedPresetName?(): string };
  getTokenizerModel?(): string;
  eventSource?: { on(key: string, handler: Listener): void; removeListener(key: string, handler: Listener): void };
  eventTypes?: Record<string, string>;
}
type Message = { identifier?: string; content?: unknown; tokens?: number; role?: string; getCollection?(): Message[] };
interface PromptManager {
  tokenUsage?: number;
  tokenHandler?: { getCounts(): Record<string, number> };
  messages?: { getCollection(): Message[] };
  serviceSettings?: { prompts?: { identifier?: string; marker?: boolean }[] };
  overriddenPrompts?: string[];
}
interface UsageHost {
  SillyTavern?: { getContext(): Context };
  TavernHelper?: {
    builtin?: { promptManager?: PromptManager };
    getGlobalWorldbookNames?(): string[];
    getCharWorldbookNames?(which: 'current'): { primary?: string; additional?: string[] };
  };
}
export type BookHit = { title: string; length: number; tokens: Reading };
export type Books = Map<string, { source: string; hits: BookHit[] }>;
type Turn = { key: string; entries?: unknown[] };
export interface Assembly {
  origin: '预览' | '本轮' | '最近';
  total: number;
  counts: Map<string, number>;
  bodies: Map<string, { content?: unknown; role?: string }>;
  presetTokens: number;
  dynamicLengths?(): Map<string, number>;
}
const dynamicIds = new Set(['dialogueExamples', 'chatHistory', 'worldInfoBefore', 'worldInfoAfter',
  'personaDescription', 'charDescription', 'charPersonality', 'scenario']);
const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const optional = <T>(read: () => T) => { try { return read(); } catch { return undefined; } };

// Match textarea.value.length in the existing entry editor, including CRLF.
export function bodyLength(text: string) {
  let length = text.length;
  for (let i = text.indexOf('\r\n'); i !== -1; i = text.indexOf('\r\n', i + 2)) length--;
  return length;
}

// Same local fallback as SillyTavern 1.18 scripts/tokenizers.js guesstimate().
// Its public token-count API may make a request, even for an individual entry.
const encoder = new TextEncoder();
const bytesPerToken = 3.35;
export function estimateBody(text: string): Reading {
  if (!text) return { value: 0 };
  return { value: Math.ceil(encoder.encode(text).length / bytesPerToken), estimate: true };
}

type CachedBody = { text: string; length: number; estimate?: Reading };
export type BodyCache = Map<string, CachedBody>;
function readText(cached: CachedBody, id: string, role: string | undefined, assembly?: Assembly) {
  const count = assembly?.counts.get(id);
  const body = assembly?.bodies.get(id);
  if (cached.text && count != null && count > 0 && body?.content === cached.text && body.role === (role || 'system')) return { value: count };
  return cached.estimate ??= estimateBody(cached.text);
}

export function usageFor(rows: Row[], assembly: Assembly | undefined, cache: BodyCache, breakdown: boolean | 'active' = false) {
  let active = 0, tokens = 0, chars = 0, estimate = false;
  const lengths = new Map<string, number | undefined>();
  const readings = breakdown ? new Map<string, Reading>() : undefined;
  for (const { prompt, attached, enabled } of rows) {
    const id = prompt.identifier, on = attached && enabled;
    if (on) active++;
    const dynamic = prompt.marker || dynamicIds.has(id);
    if (dynamic || (prompt.content != null && typeof prompt.content !== 'string')) {
      lengths.set(id, undefined);
      continue;
    }
    const text = prompt.content ?? '';
    let cached = cache.get(id);
    if (cached?.text !== text) {
      cached = { text, length: bodyLength(text) };
      cache.set(id, cached);
    }
    lengths.set(id, cached.length);
    if (!on && breakdown !== true) continue;
    const reading = readText(cached, id, prompt.role, assembly);
    readings?.set(id, reading);
    if (on) {
      chars += cached.length;
      tokens += reading.value;
      estimate ||= !!reading.estimate;
    }
  }
  for (const id of cache.keys()) if (lengths.get(id) == null) cache.delete(id);
  const inactiveReading = (prompt: Row['prompt']) => {
    const entry = cache.get(prompt.identifier);
    return entry && readText(entry, prompt.identifier, prompt.role, assembly);
  };
  return { active, count: rows.length, preset: { value: tokens, estimate }, chars, lengths, readings, assembly, inactiveReading };
}

// Count text only if the dynamic tab is opened. Never flatten, clone or keep
// chat history alive. Media URLs, tool arguments and file bytes are not text.
function dynamicReader(ref: WeakRef<NonNullable<PromptManager['messages']>>) {
  let cached: Map<string, number> | undefined;
  function lengthOf(item: Message): number {
    if (typeof item.content === 'string') return bodyLength(item.content);
    if (Array.isArray(item.content)) return item.content.reduce((sum, part) =>
      sum + (typeof part?.text === 'string' ? bodyLength(part.text) : 0), 0);
    return item.getCollection?.().reduce((sum, child) => sum + lengthOf(child), 0) ?? 0;
  }
  return () => {
    if (cached) return cached;
    cached = new Map<string, number>();
    for (const group of ref.deref()?.getCollection() ?? []) {
      const id = group?.identifier;
      if (!id || !dynamicIds.has(id) || !group.getCollection) continue;
      const length = optional(() => lengthOf(group));
      if (length != null) cached.set(id, length);
    }
    return cached;
  };
}

// Keep the five shares in the same native assembly, independent of drafts.
// Absolute injections belong to chatHistory. Examples, overrides, extension
// prompts and control messages stay in the remainder.
export function composition({ counts, total, presetTokens }: Assembly) {
  const sum = (...ids: string[]) => ids.reduce((n, id) => n + (counts.get(id) ?? 0), 0);
  const history = sum('chatHistory'), worlds = sum('worldInfoBefore', 'worldInfoAfter');
  const persona = sum('personaDescription', 'charDescription', 'charPersonality', 'scenario');
  const other = total - presetTokens - history - worlds - persona;
  const parts = [presetTokens, history, worlds, persona, other];
  if (!total || !parts.every(valid)) return;
  let measured = 0;
  for (const n of counts.values()) measured += n;
  return measured === total ? parts : undefined;
}

// Use the same per-identifier counts as the native prompt inspector.
function readAssembly(pm: PromptManager | undefined, origin: Assembly['origin']): Assembly | undefined {
  if (!pm?.messages || !valid(pm.tokenUsage) || !pm.tokenHandler) return;
  const counts = new Map<string, number>(), bodies: Assembly['bodies'] = new Map();
  // SillyTavern subtracts message overhead even for very short tokenizations.
  // Its total includes those signed adjustments. Apply them before grouping.
  for (const [id, n] of Object.entries(pm.tokenHandler.getCounts())) if (Number.isFinite(n) && n !== 0) counts.set(id, n);
  const prompts = pm.serviceSettings?.prompts;
  const ids = Array.isArray(prompts) ? new Set(prompts.filter(p => p && !p.marker).map(p => p.identifier)) : undefined;
  const overrides = new Set(Array.isArray(pm.overriddenPrompts) ? pm.overriddenPrompts : []);
  const own = new Map<string, number>();
  for (const item of pm.messages.getCollection()) {
    const id = item?.identifier;
    if (!id) continue;
    if (!counts.has(id)) counts.set(id, 0);
    if (dynamicIds.has(id) || !item.getCollection || overrides.has(id) || (ids && !ids.has(id))) continue;
    const group = item.getCollection();
    const message = group.find(m => m.identifier === id) ?? (group.length === 1 && !group[0]?.identifier ? group[0] : undefined);
    if (!message) { own.set(id, 0); continue; }
    // Native 'main' may contain extension messages in addition to the user's own prompt.
    if (group.length > 1) {
      own.set(id, valid(message.tokens) ? Math.min(message.tokens, counts.get(id)!) : 0);
    } else if (typeof message.content === 'string') {
      bodies.set(id, { content: message.content, role: message.role });
    }
  }
  let presetTokens = 0;
  for (const [id, value] of counts) {
    if (dynamicIds.has(id) || overrides.has(id) || !(ids ? ids.has(id) : bodies.has(id) || own.has(id))) continue;
    presetTokens += own.get(id) ?? value;
  }
  return { origin, total: pm.tokenUsage, counts, bodies, presetTokens,
    dynamicLengths: typeof WeakRef === 'function' ? dynamicReader(new WeakRef(pm.messages)) : undefined };
}

function booksInUse(host: UsageHost, ctx: Context): Books {
  const books: Books = new Map();
  function add(name: unknown, source: string) {
    if (typeof name === 'string' && name && !books.has(name)) books.set(name, { source, hits: [] });
  }
  const character = ctx.characterId == null ? undefined : ctx.characters?.[ctx.characterId];
  if (character) {
    const selected = optional(() => host.TavernHelper?.getCharWorldbookNames?.('current'));
    add(selected?.primary || character.data?.extensions?.world, '角色');
    for (const name of selected?.additional ?? []) add(name, '角色');
  }
  add(ctx.chatMetadata?.world_info, '聊天');
  add(ctx.powerUserSettings?.persona_description_lorebook, '人设');
  for (const name of optional(() => host.TavernHelper?.getGlobalWorldbookNames?.()) ?? []) add(name, '全局');
  return books;
}

function addHits(books: Books, entries: unknown[]) {
  const seen = new Map<string, Set<string>>();
  for (const candidate of entries) {
    if (!candidate || typeof candidate !== 'object') continue;
    const { world, uid, comment, key, content } = candidate as Record<string, unknown>;
    if (typeof world !== 'string' || !world) continue;
    if (!books.has(world)) books.set(world, { source: '本轮', hits: [] });
    const book = books.get(world)!;
    if (uid != null) {
      if (!seen.has(world)) seen.set(world, new Set());
      if (seen.get(world)!.has(String(uid))) continue;
      seen.get(world)!.add(String(uid));
    }
    const title = (typeof comment === 'string' && comment.trim()) ||
      (Array.isArray(key) && key.find(k => typeof k === 'string' && k.trim())) || '条目 ' + (uid ?? book.hits.length + 1);
    const text = typeof content === 'string' ? content : '';
    book.hits.push({ title, length: bodyLength(text), tokens: estimateBody(text) });
  }
}

function identity(ctx?: Context) {
  if (!ctx?.chatId || ctx.mainApi !== 'openai') return;
  const preset = ctx.getPresetManager?.('openai')?.getSelectedPresetName?.() || ctx.chatCompletionSettings?.preset_settings_openai;
  if (!preset) return;
  const actor = ctx.groupId || (ctx.characterId == null ? undefined : ctx.characters?.[ctx.characterId]?.avatar ?? ctx.characterId);
  return { preset, key: JSON.stringify([ctx.groupId, actor, ctx.chatId, preset, ctx.getTokenizerModel?.()]) };
}

// Observe only. No requests, writes, prompt mutation or async listeners on the
// generation path. Real activations and native preview counts have different lives.
export function observePromptUsage(host: UsageHost, changed: () => void) {
  const context = () => host.SillyTavern?.getContext();
  const initial = optional(context), source = initial?.eventSource, listeners: [string, Listener][] = [];
  let scope = optional(() => identity(initial));
  let turn: Turn | undefined, preview: Turn | undefined, actual: Books | undefined, disposed = false;
  const snapshot = (origin: Assembly['origin']) => optional(() => readAssembly(host.TavernHelper?.builtin?.promptManager, origin));
  let assembly = scope ? snapshot('最近') : undefined;
  const reset = (next: typeof scope) => {
    scope = next;
    turn = preview = actual = assembly = undefined;
  };
  function current(ctx?: Context) {
    const next = identity(ctx);
    if (next?.key !== scope?.key) reset(next);
    return next;
  }
  function on(name: string, action: Listener) {
    const event = initial?.eventTypes?.[name];
    if (!event || !source) return;
    const safe: Listener = (...args) => { if (!disposed) optional(() => action(...args)); };
    optional(() => {
      source.on(event, safe);
      listeners.push([event, safe]);
    });
  }
  on('CHAT_CHANGED', () => { current(context()); changed(); });
  on('OAI_PRESET_CHANGED_AFTER', () => { reset(identity(context())); changed(); });
  on('WORLDINFO_SETTINGS_UPDATED', changed);
  on('GENERATION_AFTER_COMMANDS', (type, _options, dry) => {
    const target = current(context());
    const start = target && { key: target.key };
    if (dry === true) preview = start;
    else turn = ['normal', 'regenerate', 'swipe', 'continue', 'impersonate'].includes(String(type)) ? start : undefined;
  });
  on('WORLD_INFO_ACTIVATED', entries => {
    if (turn && Array.isArray(entries) && identity(context())?.key === turn.key) turn.entries = entries;
  });
  on('GENERATE_AFTER_DATA', (data, dry) => {
    const pending = dry ? preview : turn;
    if (dry) preview = undefined;
    else turn = undefined;
    if (!pending || !Array.isArray((data as { prompt?: unknown })?.prompt)) return;
    const ctx = context();
    if (!ctx || pending.key !== current(ctx)?.key) return;
    assembly = snapshot(dry ? '预览' : '本轮');
    if (!dry && initial?.eventTypes?.WORLD_INFO_ACTIVATED) {
      actual = optional(() => booksInUse(host, ctx)) ?? new Map();
      addHits(actual, pending.entries ?? []);
    }
    changed();
  });
  for (const event of ['GENERATION_STOPPED', 'GENERATION_ENDED']) on(event, () => { turn = undefined; });
  return {
    read(name: string) {
      const ctx = optional(context);
      const same = optional(() => current(ctx))?.preset === name;
      return { assembly: same ? assembly : undefined, actual: same ? actual : undefined,
        configured: () => ctx && (same || !ctx.chatId) ? optional(() => booksInUse(host, ctx)) : undefined };
    },
    dispose() {
      disposed = true;
      reset(undefined);
      for (const [key, fn] of listeners) optional(() => source?.removeListener(key, fn));
    },
  };
}
