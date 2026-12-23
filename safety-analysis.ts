// SPDX-License-Identifier: GPL-3.0-or-later
// One observer per actual send. It never owns the Request, Response, reader,
// transport decision or chat. Only these projected fields leave the observer.
import type { InputUsage } from './context-log-store';

type Data = Record<string, unknown>;
const object = (v: unknown): Data | undefined => v && typeof v === 'object' && !Array.isArray(v) ? v as Data : undefined;
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const symbol = (v: unknown) => typeof v === 'string' && /^[a-zA-Z][\w.-]*$/.test(v) && !secret.test(v) ? v : undefined;
const secret = /(?:^|[ /:])(?:sk-|AIza|ya29\.|Bearer\b|Basic\b|eyJ[\w-]*\.|gh[pousr]_|xox[baprs]-)|(?:api[_-]?key|access[_-]?token|password|secret)[\s:=]/i;
export function modelLabel(v: unknown) {
  return typeof v === 'string' && v.trim() && !secret.test(v) && !/[?#&=%@\\\x00-\x1f]|:\/\//.test(v) ? v.trim() : undefined;
}
export interface SafetyStart {
  source: string; stream: boolean; express?: boolean; convertedHost?: boolean;
  started: number; signal?: AbortSignal | null;
}
export interface SafetyRating {
  category: string;
  probability?: string; probabilityScore?: number;
  severity?: string; severityScore?: number; blocked?: boolean;
}
interface Scored {
  safetyRatings?: SafetyRating[];
  // Only changes need a timeline. Ordinals are decoded response events, not network chunks.
  changes?: {frame:number; values:SafetyRating}[];
}
export interface SafetyCandidate extends Scored {
  index: number;
  finishReason?: string; finish_reason?: string; native_finish_reason?: string;
  refusal?: true; text?: true; tools?: true;
  first?: number; speed?: number;
}
const counters = ['promptTokenCount','candidatesTokenCount','thoughtsTokenCount','cachedContentTokenCount',
  'toolUsePromptTokenCount','totalTokenCount'] as const;
type NativeUsage = Partial<Record<typeof counters[number],number>>;
interface CompatUsage {
  prompt_tokens?: number; completion_tokens?: number; total_tokens?: number;
  prompt_tokens_details?: {cached_tokens:number}; completion_tokens_details?: {reasoning_tokens:number};
}
export type Ending = 'complete'|'incomplete'|'connection'|'aborted'|'stopped'|'unobserved';
export interface SafetyRecord {
  source: string; stream: boolean; express?: true; convertedHost?: true;
  http?: number; elapsed?: number; ending?: Ending;
  modelVersion?: string; model?: string;
  promptFeedback?: Scored & {blockReason?:string};
  candidates?: SafetyCandidate[];
  usageMetadata?: NativeUsage;
  usage?: CompatUsage;
  error?: true; errorCode?: number|string; hostBlock?: string; moderated?: true;
}
export type SendReceipt = ((usage: InputUsage) => void) & { safety?: SafetyObserver };
export interface SafetyObserver {
  header(status: number): void;
  received(issue?:'connection'|'incomplete'): void;
  frame(packet: Data): void;
  end(cause: Ending, usage?: InputUsage): void;
}
export function safetyStart(body: Data, source: string, host: Window, started: number, signal?: AbortSignal|null): SafetyStart {
  return {source, stream: Boolean(body.stream), started, signal, express: source === 'vertexai' && body.vertexai_auth_mode === 'express',
    convertedHost: '__TAURITAVERN_HOST__' in host};
}
export const nativeGoogle = (source: string) => source === 'vertexai' || source === 'makersuite';
export function safetyHeader(start: SafetyStart): SafetyRecord {
  return {source: symbol(start.source) ?? '', stream: start.stream, ...(start.express && {express:true}),
    ...(start.convertedHost && {convertedHost:true})};
}
function ratings(target: Scored, values: unknown, frame: number) {
  for (const raw of list(values)) {
    const item = object(raw), category = symbol(item?.category);
    if (!item || !category || !category.startsWith('HARM_CATEGORY_')) continue;
    const data: SafetyRating = {category};
    for (const k of ['probability','severity'] as const) {
      const code = symbol(item[k]);
      if (code) data[k] = code;
    }
    for (const k of ['probabilityScore','severityScore'] as const) {
      const n = item[k];
      if (typeof n === 'number' && n >= 0 && n <= 1) data[k] = n;
    }
    if (typeof item.blocked === 'boolean') data.blocked = item.blocked;
    const all = target.safetyRatings ??= [];
    const index = all.findIndex(r => r.category === category);
    const prev = all[index];
    if (prev && (Object.keys(data) as (keyof SafetyRating)[]).every(k => prev[k] === data[k])) continue;
    (target.changes ??= []).push({frame, values:data});
    if (prev) all[index] = {...prev,...data};
    else all.push(data);
  }
}
export const wasBlocked = (item?: Scored, category?: string) =>
  Boolean(item?.changes?.some(({values:r}) => r.blocked === true && (!category || category === r.category)) ||
    item?.safetyRatings?.some(r => r.blocked === true && (!category || category === r.category)));
function tokens(out: SafetyRecord, packet: Data) {
  const native = object(packet.usageMetadata), compat = object(packet.usage);
  if (native) for (const key of counters) {
    const n = native[key];
    if (count(n)) (out.usageMetadata ??= {})[key] = n;
  }
  if (!compat) return;
  for (const key of ['prompt_tokens','completion_tokens','total_tokens'] as const) {
    const n = compat[key];
    if (count(n)) (out.usage ??= {})[key] = n;
  }
  const cache = object(compat.prompt_tokens_details)?.cached_tokens;
  const reasoning = object(compat.completion_tokens_details)?.reasoning_tokens;
  if (count(cache)) (out.usage ??= {}).prompt_tokens_details = {cached_tokens:cache};
  if (count(reasoning)) (out.usage ??= {}).completion_tokens_details = {reasoning_tokens:reasoning};
}
function errors(out: SafetyRecord, packet: Data) {
  if (packet.moderation_blocked === true) out.moderated = true;
  if (!packet.error && packet.type !== 'error') return;
  out.error = true;
  const err = object(packet.error);
  const code = err?.code ?? (packet.type === 'error' ? packet.code : undefined);
  if (count(code)) out.errorCode = code;
  else if (typeof code === 'string' && (/^\d{3}$/.test(code) || symbol(code))) out.errorCode = code;
  // ST 1.18 / 1.19 replace non-streaming Google prompt feedback with this exact envelope.
  // Keep the enum as host evidence only. Never retain or search generated text.
  if (nativeGoogle(out.source) && !out.stream && typeof err?.message === 'string') {
    const match = /^Google (?:Vertex AI|AI Studio) API returned no candidate\nPrompt was blocked due to : ([A-Z][A-Z_0-9]*)$/.exec(err.message);
    if (match) out.hostBlock = match[1];
  }
}

interface Meter { frame?: number; first?: number; last?: number; following: number; uncertain?: boolean }
function textLength(v: unknown, measure: boolean) {
  if (typeof v !== 'string' || !v) return 0;
  if (!measure) return v.trim() ? 1 : 0;
  // Most text has one UTF-16 unit per code point. Find the first
  // surrogate pair natively before walking any remaining units.
  const first = v.search(/[\ud800-\udbff][\udc00-\udfff]/);
  if (first === -1) return v.length;
  let size = v.length-1;
  for (let i=first+2; i+1<v.length; ++i) {
    const a = v.charCodeAt(i);
    if (a >= 0xd800 && a <= 0xdbff && (v.charCodeAt(i+1)&0xfc00) === 0xdc00) { --size; ++i; }
  }
  return size;
}
function visible(row: Data, candidate: SafetyCandidate, google: boolean, meter: Meter) {
  const msg = object(google ? row.content : row.delta ?? row.message);
  const measure = meter.first != null;
  const refusal = msg?.refusal;
  if (typeof refusal === 'string' && refusal.trim() || refusal === true) candidate.refusal = true;
  if (msg?.function_call || list(msg?.tool_calls).length) candidate.tools = true;
  let size = 0;
  const parts = google ? msg?.parts : msg?.content;
  if (!google && typeof parts === 'string') size = textLength(parts,measure);
  else for (const item of list(parts)) {
    const part = object(item);
    if (part?.functionCall) candidate.tools = true;
    if (part?.type === 'refusal') candidate.refusal = true;
    if (part && !part.thought && (google || part.type === 'text' || part.type === 'output_text')) size += textLength(part.text,measure);
  }
  if (!google && !size) size = textLength(row.text,measure);
  if (!google && size && !row.delta && row.message) meter.uncertain = true;
  return size;
}

// The observer receives the original decoded packets before reply repair or rerouting.
// No text, reasoning, URL, headers, error strings, or tool arguments are retained.
export function observeSafety(start: SafetyStart, save: (record: SafetyRecord, usage?:InputUsage) => void,
  now = () => performance.now()): SafetyObserver {
  const out = safetyHeader(start);
  const seen = new Map<number,{item:SafetyCandidate; meter:Meter}>();
  let finished = false, frame = 0;
  const elapsed = () => Math.max(0,now() - start.started);
  function take(value: unknown, position: number, google: boolean, time: number) {
    const row = object(value);
    if (!row || row.index != null && !count(row.index)) return;
    const index = count(row.index) ? row.index : position;
    let state = seen.get(index);
    if (!state) {
      const item: SafetyCandidate = {index};
      state = {item,meter:{following:0}};
      seen.set(index,state);
      (out.candidates ??= []).push(item);
    }
    const {item,meter} = state;
    for (const key of ['finishReason','finish_reason','native_finish_reason'] as const) {
      const code = symbol(row[key]);
      if (code) item[key] = code;
    }
    if (row.safetyRatings) ratings(item,row.safetyRatings,frame);
    if (meter.frame === frame) return;
    const size = visible(row,item,google,meter);
    if (!size) return;
    meter.frame = frame;
    item.text = true;
    if (!out.stream) return;
    if (meter.first == null) meter.first = item.first = time;
    else meter.following += size;
    meter.last = time;
  }
  function accept(packet: Data) {
    if (finished) return;
    ++frame;
    const t = elapsed();
    if (packet.modelVersion || packet.model_version) out.modelVersion = modelLabel(packet.modelVersion ?? packet.model_version) ?? out.modelVersion;
    if (packet.model) out.model = modelLabel(packet.model) ?? out.model;
    const feedback = object(packet.promptFeedback);
    if (feedback) {
      const prompt = out.promptFeedback ??= {};
      const code = symbol(feedback.blockReason);
      if (code) prompt.blockReason = code;
      ratings(prompt,feedback.safetyRatings,frame);
    }
    if (packet.usage || packet.usageMetadata) tokens(out,packet);
    errors(out,packet);
    // Some relays return both representations of a delta. Count it only once.
    const native = list(packet.candidates);
    native.forEach((row,i) => take(row,i,true,t));
    list(packet.choices).forEach((row,i) => take(row,i,false,t));
  }
  function end(cause: Ending, usage?: InputUsage) {
    if (finished) return;
    finished = true;
    start.signal?.removeEventListener('abort',aborted);
    out.ending ??= cause;
    out.elapsed ??= elapsed();
    for (const {item,meter:m} of seen.values()) {
      if (m.first != null && m.last != null && m.last > m.first && !m.uncertain && m.following)
        item.speed = 1000*m.following/(m.last-m.first);
    }
    out.candidates?.sort((a,b)=>a.index-b.index);
    save(out,usage);
  }
  const aborted = () => { try { end('aborted'); } catch { /* Observation is optional. */ } };
  const observer: SafetyObserver = {
    received(issue) {
      if (finished) return;
      out.elapsed ??= elapsed();
      if (issue) out.ending ??= issue;
    },
    header(status) { if (!finished && status) out.http = status; },
    frame(packet) { try { accept(packet); } catch { /* A malformed field cannot interrupt streaming. */ } },
    end(cause,usage) { try { end(cause,usage); } catch { /* Never reject the native response. */ } },
  };
  if (start.signal?.aborted) aborted();
  else start.signal?.addEventListener('abort',aborted,{once:true});
  return observer;
}
