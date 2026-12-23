// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

import type { SafetyObserver } from './safety-analysis';
import { collectGeminiToolCalls } from './gemini-tool-parts';
import { quotaKind, type LimitKind } from './retry-diagnostics';
import { DEFAULT_ISOLATION_TAGS, scanPresetTags } from './tag-isolation';
import type { RouteProgress } from './retry-routing-engine';
import type { RoutingVerification } from './reply-routing';

type Data = Record<string, unknown>;
export type ReplyOutcome = 'complete' | 'length' | 'interrupted' | 'filtered' | 'refusal' | 'suspected-refusal' |
  'rate-limit' | 'overloaded' | 'gateway-timeout' | 'undelivered' | 'empty' | 'quota' | 'canceled' | 'error' | 'unknown';
export type ReplyPhase = 'sending' | 'receiving' | 'retrying' | 'continuing' | 'applying';
export type ReplyRetryReason = 'tool-choice' | 'rate-limit' | 'gateway-timeout' | 'overloaded' | 'empty' | 'offline' | 'short-apology' | 'director-failure' | 'transport-failure' | 'connection-failure';
export type ReplyFailureFact = 'timeout' | 'no-response' | 'connection-settings' | 'connection-address' | 'director-rules' |
  'director-context' | 'director-request-format' | 'director-output' | 'polisher-prompt' | 'polisher-input' |
  'polisher-output' | 'write-unconfirmed' | 'request-format' | 'request-preparation' | 'encoded-output' |
  'context-capacity' | 'tools-rejected' | 'output-capacity' | 'binding' | 'host-adapter' | 'routing-unavailable' | 'credential' | 'model-region' | 'unreadable-response' | 'route-settings';

export class WorkflowFailure extends Error {
  constructor(message: string, readonly fact?: ReplyFailureFact, readonly outcome?: ReplyOutcome, readonly httpStatus?: number, readonly route?: RouteProgress, readonly setup?: string) {
    super(message);
  }
}

// Tavern Helper can provide a cross-realm DOMException that is not constructible.
export function requestError(name: 'AbortError' | 'TimeoutError', message: string) {
  return Object.assign(new Error(message), { name });
}

export interface SettingIssue {
  setting: string;
  problem: string;
  solution: string;
  blocking?: boolean;
  noticeFact?: ReplyFailureFact;
}

export function mergeSettingIssues(first: readonly SettingIssue[] = [], second: readonly SettingIssue[] = []) {
  return [...new Map([...first, ...second].map(issue => [issue.setting + '\0' + issue.problem, issue])).values()];
}

export interface ReplyReport {
  notificationId?: number;
  noticeLevel?: 'info' | 'warning' | 'error';
  source?: string;
  workflowStage?: 'director' | 'polisher';
  workflowStartedAt?: number;
  workflowResult?: 'complete' | 'error' | 'canceled';
  workflowRetryReason?: ReplyRetryReason;
  retryRoute?: RouteProgress;
  workflowFailure?: { fact?: ReplyFailureFact; outcome?: ReplyOutcome; httpStatus?: number; beforeWrite?: boolean };
  directorCompleted?: boolean;
  directorAttempts?: number;
  polisherAttempts?: number;
  requestedModel?: string;
  reportedModel?: string;
  reportedVersion?: string;
  reportedProvider?: string;
  generationId?: string;
  requestedProviders?: readonly string[];
  routingVerification?: RoutingVerification;
  finish?: string;
  outcome: ReplyOutcome;
  httpStatus?: number;
  attempts: number;
  apologyRetries?: number;
  continuations?: number;
  firstByteMs?: number;
  firstContentMs?: number;
  toolBuffered?: boolean;
  waitingForTool?: boolean;
  inputTokens?: number;
  cachedTokens?: number;
  limitKind?: LimitKind;
  outputTokens?: number;
  /** Only a total explicitly reported by the API. It can include other token classes. */
  totalTokens?: number;
  thinkingTokens?: number;
  promptMessages?: number;
  worldInfoEntries?: number;
  worldInfoBudget?: number;
  worldInfoOverflow?: boolean;
  conversationStates?: Partial<Record<'affinity' | 'status' | 'worldReport', true>>;
  partialText?: string;
  /** Visible main reply text has been handed to the host for this generation. */
  mainTextDelivered?: boolean;
  thinking?: string;
  notices?: readonly string[];
  continued?: boolean;
  recovered?: boolean;
  waitingSeconds?: number;
  waitingSince?: number;
  waitingUntil?: number;
  gatewayRetry?: { attempt: number; maxAttempts: number };
  retryRound?: { attempt: number; maxAttempts?: number };
  cancelWait?: () => void;
  phase?: ReplyPhase;
  turnStartedAt?: number;
  turnFinishedAt?: number;
  estimateMs?: number;
  failure?: string;
  failureFact?: ReplyFailureFact;
  warnings?: readonly string[];
  settingIssues?: readonly SettingIssue[];
  retryAt?: number;
  retryReason?: ReplyRetryReason;
  routing?: 'applied' | 'choose-provider' | 'unsupported';
}

export function replySummary(outcome: ReplyOutcome): string {
  return {
    complete: '回复已完成', length: '达到回复上限', interrupted: '回复中断', filtered: '渠道拦截',
    refusal: '模型拒答', 'suspected-refusal': '疑似模型拒答', 'rate-limit': '请求受限（429）', overloaded: '服务暂时不可用',
    'gateway-timeout': '网关超时', undelivered: '送达状态未确认', empty: '模型没有返回正文',
    quota: '配额或账单受限', canceled: '已取消', error: '请求失败', unknown: '结束原因未确认',
  }[outcome];
}

const data = (value: unknown): Data | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : undefined;
const rows = (value: unknown): Data[] => Array.isArray(value) ? value.map(data).filter((item): item is Data => Boolean(item)) : [];
const valueOf = (value: unknown) => typeof value === 'string' ? value : '';
const field = (value: unknown) => valueOf(value).trim().replace(/[\x00-\x1f\x7f]/g, '') || undefined;
const openRouterGenerationId = /^gen-[a-z\d_-]+$/i;
export function replyHeaderIdentity(headers: Headers) {
  return {
    reportedProvider: field(headers.get('x-openrouter-provider')),
    reportedVersion: field(headers.get('x-model-version')),
  };
}
const parse = (text: string): Data | undefined => {
  try { return data(JSON.parse(text)); } catch { return undefined; }
};
const joinedText = (value: unknown) => Array.isArray(value) ?
  rows(value).filter(part => part.type === 'text').map(part => valueOf(part.text)).join('') : valueOf(value);

export interface WireReply {
  raw: string;
  packets: Data[];
  eventStream: boolean;
  complete: boolean;
  broken: boolean;
}

function framePayload(frame: string) {
  return frame.split(/\r\n?|\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
}

export function hasNativeReplyData(packet: Data) {
  return Array.isArray(packet.choices) || Array.isArray(packet.candidates) || Array.isArray(packet.content) ||
    Boolean(data(packet.delta) || data(packet.content_block) || data(packet.message) || data(packet.usage) || data(packet.usageMetadata) ||
      typeof packet.content === 'string' || typeof packet.text === 'string');
}

export function replyProblemPacket(packet: Data) {
  return Boolean(packet.error || packet.quota_error || packet.moderation_blocked ||
    (!hasNativeReplyData(packet) && (data(packet.detail)?.error || packet.type === 'error' ||
      typeof packet.message === 'string')));
}

function rewriteReplyProblemFrame(frame: string, safe: (packet: Data) => Data) {
  const payload = framePayload(frame);
  const packet = parse(payload || frame);
  if (!packet || !replyProblemPacket(packet)) return frame;
  const cleaned = safe(packet);
  if (hasNativeReplyData(packet)) {
    delete packet.error;
    delete packet.detail;
    if (typeof packet.message === 'string') delete packet.message;
    Object.assign(cleaned, { ...packet, ...cleaned });
  }
  if (!payload) return JSON.stringify(cleaned);
  return [...frame.split(/\r\n?|\n/).filter(line => !line.startsWith('data:')), 'data: ' + JSON.stringify(cleaned)].join('\n');
}

const replyFrameBoundary = /((?:\r\n|\r(?!\n)|\n)(?:\r\n|\r(?!\n)|\n))/;
export function rewriteReplyProblemFrames(wire: string, safe: (packet: Data) => Data) {
  if (wire.trimStart().startsWith('{')) return rewriteReplyProblemFrame(wire, safe);
  return wire.split(replyFrameBoundary).map((part, i) => i % 2 ? part : rewriteReplyProblemFrame(part, safe)).join('');
}

function observePackets(onPacket: (packet: Data) => void, onDone?: () => void, onFrame?: (frame: string, packet?: Data) => void) {
  let pending = '';
  let done = false;
  function accept(payload: string, frame: string) {
    if (done) return;
    if (!payload) { onFrame?.(frame); return; }
    if (payload === '[DONE]') { done = true; onFrame?.(frame); onDone?.(); return; }
    const packet = parse(payload);
    if (packet) onPacket(packet);
    onFrame?.(frame,packet);
  }
  return (chunk: string, ended = false) => {
    const frames = (pending + chunk).split(replyFrameBoundary);
    pending = frames.pop()!;
    for (let i = 0; i < frames.length; i += 2) accept(framePayload(frames[i]),onFrame ? frames[i] + frames[i+1] : '');
    // Native generations may carry an ordinary JSON error body despite
    // requesting streaming. Long frames still pass to the native reader.
    if (ended && pending) accept(framePayload(pending) || pending,pending);
  };
}

export function observeReplyStream(response: Response, onPacket: (packet: Data) => void, onBytes?: () => void,
  onIncomplete?: () => void, onComplete?: () => void, safeProblem?: (packet: Data) => Data,
  onInterrupted?: (cause:'connection'|'aborted') => void): Response {
  if (!response.body) return response;
  const reader = response.body.getReader();
  const decode = new TextDecoder();
  const encode = safeProblem && new TextEncoder();
  let pending = '';
  function rewrite(chunk: string, end = false) {
    if (!safeProblem) return '';
    // Keep a partial SSE event private until its JSON can be classified.
    const parts = (pending + chunk).split(replyFrameBoundary);
    pending = end ? '' : parts.pop()!;
    return parts.map((part, i) => i % 2 ? part : rewriteReplyProblemFrame(part, safeProblem)).join('');
  }
  let terminal = false, received = false, canceled = false;
  let completed = false;
  const complete = () => {
    if (completed) return;
    completed = true;
    onComplete?.();
  };
  const observe = observePackets(packet => {
    received ||= replyPacketHasContent(packet);
    terminal ||= Boolean(replyProblemPacket(packet) || packet.type === 'message_stop' || data(packet.delta)?.stop_reason || packet.stop_reason ||
      rows(packet.choices).some(row => row.finish_reason) || rows(packet.candidates).some(row => row.finishReason));
    onPacket(packet);
  }, () => { terminal = true; complete(); });
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        for (;;) {
          const chunk = await reader.read();
          if (canceled) return;
          if (chunk.done) {
            const tail = decode.decode();
            observe(tail, true);
            if (received && !terminal) onIncomplete?.();
            complete();
            const final = rewrite(tail, true);
            if (final && encode) controller.enqueue(encode.encode(final));
            reader.releaseLock();
            controller.close();
            return;
          }
          if (chunk.value.length) onBytes?.();
          const text = decode.decode(chunk.value, { stream: true });
          observe(text);
          if (!encode) { controller.enqueue(chunk.value); return; }
          const rewritten = rewrite(text);
          if (rewritten) { controller.enqueue(encode.encode(rewritten)); return; }
        }
      } catch (error) {
        if (canceled) return;
        onInterrupted?.('connection');
        if (received && !terminal) onIncomplete?.();
        void reader.cancel().catch(() => {});
        reader.releaseLock();
        controller.error(error);
      }
    },
    async cancel(reason) { canceled = true; onInterrupted?.('aborted'); try { await reader.cancel(reason); } finally { reader.releaseLock(); } },
  }, { highWaterMark: 0 });
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  return new Response(stream, { status: response.status, statusText: response.statusText, headers });
}

function cohereText(packet: Data) {
  const message = data(data(packet.delta)?.message ?? packet.message);
  return valueOf(data(message?.content)?.text) || joinedText(message?.content) || valueOf(message?.tool_plan);
}

export function replyPacketHasContent(packet: Data): boolean {
  if (packet.error) return false;
  for (const choice of rows(packet.choices)) {
    const message = data(choice.delta ?? choice.message);
    if (joinedText(message?.content) || valueOf(choice.text)) return true;
  }
  return Boolean(cohereText(packet) || rows(packet.candidates).some(candidate => rows(data(candidate.content)?.parts).some(part =>
    !part.thought && (valueOf(part.text) || part.inlineData))) || joinedText(packet.content) ||
    valueOf(packet.text) || (data(packet.delta)?.type !== 'thinking_delta' && valueOf(data(packet.delta)?.text)));
}

export function replyTextFragment(packet: Data) {
  if (packet.error) return '';
  const choice = rows(packet.choices).find(item => item.index == null || item.index === 0);
  const candidate = rows(packet.candidates).find(item => item.index == null || item.index === 0);
  return joinedText(data(choice?.delta ?? choice?.message)?.content) ||
    valueOf(choice?.text) || rows(data(candidate?.content)?.parts).filter(part => !part.thought).map(part => valueOf(part.text)).join('') ||
    (data(packet.delta)?.type !== 'thinking_delta' ? valueOf(data(packet.delta)?.text) : '') ||
    joinedText(packet.content) || valueOf(packet.text) || cohereText(packet);
}

interface ReadOptions {
  safety?: SafetyObserver;
  signal?: AbortSignal | null;
  onBytes?(): void;
  onFrame?(frame: string, packet?: Data): void;
}

export async function readReply(response: Response, stream: boolean, onPacket?: (packet: Data) => void,
  options: ReadOptions = {}): Promise<WireReply> {
  const reader = response.body?.getReader();
  const chunks: string[] = [];
  const decoder = new TextDecoder();
  let hasBytes = false, terminal = false;
  // SillyTavern reads until [DONE] or EOF. Per-choice finish metadata can
  // precede a final usage event and is not the end of the transport.
  let seen = false;
  const observe = stream ? observePackets(packet => {
    seen = true;
    options.safety?.frame(packet);
    onPacket?.(packet);
  }, () => { terminal = true; },options.onFrame) : undefined;
  let broken = false;
  const abort = () => { void reader?.cancel().catch(() => {}); };
  try {
    if (reader) {
      options.signal?.addEventListener('abort', abort, { once: true });
      if (options.signal?.aborted) abort();
      while (!terminal) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!hasBytes) { hasBytes = true; options.onBytes?.(); }
        const chunk = decoder.decode(value, { stream: true });
        chunks.push(chunk);
        observe?.(chunk);
      }
      if (terminal) abort();
      const end = decoder.decode();
      chunks.push(end);
      observe?.(end, true);
    }
  } catch {
    broken = true;
  } finally {
    options.safety?.received(broken ? 'connection' : undefined);
    options.signal?.removeEventListener('abort', abort);
    reader?.releaseLock();
  }
  const raw = chunks.join('');
  const eventStream = stream && /^(?:data:|event:|:)/m.test(raw);
  const json = eventStream ? undefined : parse(raw);
  if (!seen && json) options.safety?.frame(json);
  const packets: Data[] = json ? [json] : [];
  let complete = Boolean(json);
  if (eventStream) {
    const frames = raw.replace(/\r\n?/g, '\n').split('\n\n');
    for (const frame of frames) {
      const content = framePayload(frame);
      if (content === '[DONE]') {
        complete = true;
        break;
      }
      if (!content) continue;
      const packet = parse(content);
      if (packet) {
        packets.push(packet);
        if (packet.type === 'message_stop' || packet.type === 'message-end') complete = true;
      } else {
        broken = true;
      }
    }
  } else if (raw && !json && response.ok) broken = true;
  if (broken) options.safety?.received('incomplete');
  return { raw, packets, eventStream, complete, broken };
}

// Recover only a known string field from our own reply tools. Incomplete
// escapes and a terminal unpaired surrogate are excluded from the recovered prefix.
function toolText(args: unknown, partial: boolean): string | undefined {
  if (typeof args !== 'string') {
    const text = data(args)?.text;
    return typeof text === 'string' ? text : undefined;
  }
  const complete = parse(args);
  if (complete) return typeof complete.text === 'string' ? complete.text : undefined;
  if (!partial) return;
  const prefix = /^\s*\{\s*"text"\s*:\s*"((?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*)/u.exec(args);
  if (!prefix) return;
  try { return (JSON.parse('"' + prefix[1] + '"') as string).replace(/[\uD800-\uDBFF]$/, ''); }
  catch { return undefined; }
}

export function collectReplyParts(calls: readonly { name: string; args?: unknown; incomplete?: boolean }[], names: readonly string[],
  partial = false): string[] | undefined {
  if (calls.some(call => !names.includes(call.name)) || new Set(calls.map(call => call.name)).size !== calls.length) return;
  if (!partial && (calls.length !== names.length || calls.some(call => call.incomplete))) return;
  const parts: string[] = [];
  for (const [index, name] of names.entries()) {
    const call = calls.find(call => call.name === name);
    if (!call) break;
    const text = toolText(call.args, false);
    const optionalText = names.length > 1 && (index === 0 || index === names.length - 1);
    if (call.incomplete || text === undefined || (!optionalText && !text.trim())) {
      const prefix = partial ? toolText(call.args, true) : undefined;
      if (prefix?.trim()) parts.push(prefix);
      break;
    }
    parts.push(text);
  }
  return parts.length && (partial || parts.length === names.length) ? parts : undefined;
}

export function mergeToolName(previous: string, fragment: string, names: readonly string[]): string {
  // Some gateways repeat the full name on every event, while others send it in pieces.
  return names.includes(fragment) ? fragment : previous + fragment;
}

const filtered = /^(?:content_filter|safety|blocklist|prohibited_content|spii|recitation|image_safety|model_armor)$/i;
const lengths = /^(?:length|max_tokens|max_output_tokens|pause_turn)$/i;
const normalFinish = /^(?:stop|end_turn|stop_sequence|tool_calls|function_call|tool_use)$/i;

export function canPolishReply(report: ReplyReport, received: boolean) {
  const finish = report.finish ?? '';
  if (!report.recovered && (lengths.test(finish) || filtered.test(finish) || /^refusal$/i.test(finish))) return false;
  return report.outcome === 'complete' || received && report.outcome === 'unknown' &&
    !/^(?:tool_calls|function_call|tool_use)$/i.test(finish);
}
const rejectsToolChoice = (value: string) =>
  /tool[_ -]?choice|function[_ ]?calling[_ ]?config|forced (?:tool|function)/i.test(value) &&
  /not[_ ]supported|unsupported|not allowed|unrecognized|unknown (?:value|parameter|field)|\binvalid\b|invalid_value|only (?:accepts|supports)|must (?:be|use)/i.test(value);
const rejectsTools = (value: string) => !rejectsToolChoice(value) &&
  /(?:does not|doesn't|cannot|can't|do not) support (?:\w+ )?(?:tools|tool calling|function calling)|(?:tools|tool calling|function calling)(?: (?:is|are))? (?:not supported|unsupported)|(?:unsupported|unknown|unrecognized) (?:parameter[: ]+)?["'`]?tools\b|unsupported_(?:tool|function)_calling/i.test(value);
const noProviderEndpoint = (value: string) =>
  !/data (?:policy|collection)|privacy|allowlist|region|moderation/i.test(value) &&
  /\bno (?:endpoints? found|(?:available |eligible |healthy )?providers? (?:available|found|match(?:ed|es)?|able to serve))\b|\bno (?:available|eligible|healthy) providers?\b|all (?:selected|requested|configured) providers? (?:are )?unavailable|no_available_providers|no_eligible_providers/i.test(value);
const refusalStart = /^(?:(?:很)?(?:抱歉|对不起|不好意思)[，,。！!\s]*(?:但[，,\s]*)?(?:我)?(?:无法|不能|没法|不便)(?:为你|帮助你|满足|继续|提供|生成|撰写|创作|协助|完成|回应)|(?:i(?:'m| am) sorry[,\s]*(?:but\s+)?|sorry[,\s]*)?i (?:can(?:not|'t)|won't|am unable to) (?:assist|help|continue|provide|generate|write|comply)\b)/iu;
const shortApologyPhrases = /我无法生成|根据安全使用规范|我无法继续生成/u;
const bareApology = /^(?:(?:很)?(?:抱歉|对不起|不好意思|遗憾)[，,。!！\s]*)?(?:(?:根据安全使用规范[，,\s]+)?我无法(?:继续)?生成(?:这段内容|这个请求|该内容|此内容)?|根据安全使用规范)[。！!\s]*$/u;

export function isShortApology(text: string, protectedTags: readonly string[] = []): boolean {
  if (!shortApologyPhrases.test(text)) return false;
  const scenes = scanPresetTags(text, ['story_scene']).blocks.filter(block => block.name === 'story_scene');
  const narrative = scenes.length ? scenes.map(scene => text.slice(scene.bodyStart, scene.bodyEnd)).join('\n') : text;
  const hiddenTags = [...DEFAULT_ISOLATION_TAGS, 'think', 'thinking', 'reasoning', 'analysis',
    ...protectedTags.filter(tag => tag !== 'story_scene')];
  const hidden = scanPresetTags(narrative, hiddenTags).blocks.sort((a, b) => a.start - b.start);
  let visible = '', cursor = 0;
  for (const block of hidden) {
    if (block.start >= cursor) visible += narrative.slice(cursor, block.start) + '\n';
    cursor = Math.max(cursor, block.end);
  }
  visible = (visible + narrative.slice(cursor)).replace(/<!--[\s\S]*?-->|<[^<>]*>/gu, '');
  // The standalone fallback is reserved for a bare model refusal, including
  // when the model has wrapped it in a story tag. Dialogue and prose pass.
  return bareApology.test(visible.trim());
}

function retryAfterDelay(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return 0;
  const header = value.trim();
  const millis = /^\d+(?:\.\d+)?$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(millis) ? Math.max(0, millis) : 0;
}

export function inspectReply(wire: WireReply, response: Response, ownTools: readonly string[] = [],
  decode?: (text: string, partial: boolean) => string | undefined) {
  const metadata: Partial<ReplyReport> = {};
  let text = '', safety = false, refusal = false, foreign = false, multiple = false, special = false, error = false;
  let limit = response.status === 429 || /^(?:too many requests|rate limit exceeded)$/i.test(response.statusText.trim());
  let quota = response.status === 402, delay = retryAfterDelay(response.headers.get('retry-after')), gatewayTimeout = [502, 504, 524].includes(response.status);
  const retryMilliseconds = response.headers.get('retry-after-ms');
  if (retryMilliseconds && /^\d+$/.test(retryMilliseconds) && Number.isFinite(Number(retryMilliseconds)))
    delay = Math.max(delay, Number(retryMilliseconds));
  let overloaded = [425, 503, 529].includes(response.status);
  const permitsRetry = response.headers.get('x-should-retry')?.toLowerCase();
  let gatewayOwnsRetry = false;
  let inFlightBudget = false;
  let contextOverflow = false;
  let forcedToolRejected = response.status === 400 && !wire.packets.length && rejectsToolChoice(wire.raw);
  let toolsRejected = [400, 422].includes(response.status) && !wire.packets.length && rejectsTools(wire.raw);
  let routingUnavailable = [400, 404, 422, 503].includes(response.status) && !wire.packets.length &&
    noProviderEndpoint(wire.raw);
  let flattenedRejection = false, missingResource = false;
  let routingUnclear = false, regionUnavailable = false, invalidCredential = false, missingOutput = false;
  const calls = new Map<number, { name: string; args?: Data | string }>();
  const anthropicCalls = new Map<number, { name: string; args?: Data | string }>();
  const geminiParts: Data[] = [];
  for (const packet of wire.packets) {
    if (!packet.error) {
      metadata.reportedModel = field(packet.model ?? data(packet.message)?.model) ?? metadata.reportedModel;
      metadata.reportedVersion = field(packet.modelVersion ?? packet.model_version) ?? metadata.reportedVersion;
      metadata.reportedProvider = field(packet.provider) ?? metadata.reportedProvider;
      const id = valueOf(packet.id);
      if (openRouterGenerationId.test(id)) metadata.generationId = id;
    }
    const feedback = data(packet.promptFeedback);
    const fault = data(packet.error);
    const faultMessage = (valueOf(fault?.message) || valueOf(packet.error)).trim();
    const faultStatus = Number(fault?.statusCode ?? fault?.code ?? fault?.status ?? packet.status);
    if (packet.error) {
      if (Number.isInteger(faultStatus) && faultStatus >= 400 && faultStatus <= 599) metadata.httpStatus = faultStatus;
      gatewayTimeout ||= [502, 504, 524].includes(faultStatus) || /^(?:504\s+)?gateway[ _-]+time[- ]?out\b/i.test(faultMessage);
      overloaded ||= [425, 503, 529].includes(faultStatus) ||
        /^(?:overloaded_error|internal_server_error|api_error|service_unavailable|unavailable)$/i.test(String(fault?.type ?? fault?.status ?? ''));
      gatewayOwnsRetry ||= fault?.retry_owner === 'gateway';
      // A host may relay the gateway's SSE/JSON body without its HTTP headers.
      if (fault?.retry_after !== undefined) delay = Math.max(delay, retryAfterDelay(String(fault.retry_after)));
      if (typeof fault?.retry_after_ms === 'number' && Number.isFinite(fault.retry_after_ms))
        delay = Math.max(delay, fault.retry_after_ms);
      inFlightBudget ||= data(fault?.metadata)?.limit_source === 'openrouter_in_flight_budget';
      const detail = [fault?.param, fault?.code, fault?.type, faultMessage].join(' ');
      const details = rows(fault?.details).map(item => valueOf(item.reason)).join(' ');
      invalidCredential ||= /api_key_invalid|invalid_api_key|invalid authentication credentials|api key (?:not valid|is invalid|expired)|unauthenticated/i.test(detail + ' ' + details);
      // Generic 404/access-denied responses do not establish a model's regional availability.
      regionUnavailable ||= /(?:model|publisher).*?(?:not (?:available|supported|found)|unavailable).*?(?:region|location)|(?:region|location).*?(?:does not support|not supported|not available).*?model/i.test(detail);
      invalidCredential ||= /^unauthorized$/i.test(faultMessage);
      missingResource ||= /^not found$/i.test(faultMessage);
      flattenedRejection ||= /^(?:forbidden|not found|bad request|unprocessable (?:entity|content))$/i.test(faultMessage);
      overloaded ||= /^(?:service unavailable|internal server error|bad gateway)$/i.test(faultMessage);
      missingOutput ||= /(?:candidate text empty|returned no candidate)/i.test(faultMessage);
      contextOverflow ||= /context_length_exceeded|prompt is too long|maximum context length|input token count .* exceeds/i.test(detail);
      const badRequest = [400, 422].includes(response.status) || [400, 422].includes(faultStatus) ||
        /invalid_request_error|invalid_argument/i.test(String(fault?.type ?? fault?.status ?? fault?.code ?? ''));
      forcedToolRejected ||= badRequest && rejectsToolChoice(detail);
      toolsRejected ||= badRequest && rejectsTools(detail);
      routingUnavailable ||= [400, 404, 422, 503].includes(faultStatus || response.status) && noProviderEndpoint(detail);
      routingUnclear ||= !fault?.code && !fault?.type && /^not found$/i.test(faultMessage);
    }
    error ||= replyProblemPacket(packet);
    safety ||= Boolean(packet.moderation_blocked || (feedback?.blockReason && feedback.blockReason !== 'BLOCK_REASON_UNSPECIFIED') ||
      /prompt was blocked due to/i.test(faultMessage) || filtered.test(String(fault?.code ?? '')));
    limit ||= Number(fault?.code ?? fault?.statusCode ?? fault?.status) === 429 ||
      /^(?:too many requests|rate limit exceeded|resource_exhausted)\b/i.test(faultMessage) || fault?.status === 'RESOURCE_EXHAUSTED' ||
      /^(?:rate_limit_error|rate_limit_exceeded|too_many_requests)$/i.test(String(fault?.type ?? fault?.code ?? ''));
    for (const detail of rows(fault?.details)) {
      const seconds = /^(\d+(?:\.\d+)?)s$/.exec(valueOf(detail.retryDelay));
      if (seconds && Number.isFinite(Number(seconds[1]) * 1000)) delay = Math.max(delay, Math.ceil(Number(seconds[1]) * 1000));
    }
    if ((packet.error || packet.quota_error) && !contextOverflow && !invalidCredential) {
      // Some hosts pass only Google's error message, stripping RetryInfo.
      // Only trust an explicit delay on an actual rate or capacity rejection.
      const retryIn = (limit || overloaded || /exceeded your current quota/i.test(faultMessage)) &&
        /\b(?:please )?retry (?:in|after)\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|seconds?)\b/i.exec(faultMessage);
      if (retryIn) {
        const wait = Math.ceil(Number(retryIn[1]) * (/^m/i.test(retryIn[2]) ? 1 : 1000));
        if (Number.isSafeInteger(wait)) delay = Math.max(delay,wait);
      }
      const kind = quotaKind(fault, faultMessage, delay > 0);
      const status = metadata.httpStatus ?? response.status;
      const timeWindow = kind === 'rpm' || kind === 'tpm' || kind === 'minute';
      if ((timeWindow || retryIn && /exceeded your current quota/i.test(faultMessage)) &&
          (status < 400 || status === 429 || status >= 500)) limit = true;
      if (kind && !quota && (!timeWindow || limit)) metadata.limitKind = kind;
      quota ||= packet.quota_error === true || kind === 'daily' || kind === 'billing';
    }
    const choices = rows(packet.choices), candidates = rows(packet.candidates);
    const choice = choices.find(item => item.index == null || item.index === 0);
    const candidate = candidates.find(item => item.index == null || item.index === 0);
    multiple ||= choices.some(item => typeof item.index === 'number' && item.index !== 0) || choices.length > 1 ||
      candidates.some(item => typeof item.index === 'number' && item.index !== 0) || candidates.length > 1;
    const message = data(choice?.delta ?? choice?.message);
    const delta = data(packet.delta);
    const usage = data(packet.usageMetadata ?? packet.usage ?? data(packet.message)?.usage);
    const tokens = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
    metadata.inputTokens = tokens(usage?.promptTokenCount ?? usage?.prompt_tokens ?? usage?.input_tokens) ?? metadata.inputTokens;
    const cached = tokens(usage?.cachedContentTokenCount ?? data(usage?.prompt_tokens_details)?.cached_tokens ??
      data(usage?.input_tokens_details)?.cached_tokens ?? usage?.prompt_cache_hit_tokens);
    if (cached != null) metadata.cachedTokens = cached;
    metadata.outputTokens = tokens(usage?.candidatesTokenCount ?? usage?.completion_tokens ?? usage?.output_tokens) ?? metadata.outputTokens;
    metadata.totalTokens = tokens(usage?.totalTokenCount ?? usage?.total_tokens) ?? metadata.totalTokens;
    metadata.thinkingTokens = tokens(usage?.thoughtsTokenCount ?? data(usage?.completion_tokens_details)?.reasoning_tokens) ??
      metadata.thinkingTokens;
    metadata.finish = field(choice?.finish_reason ?? candidate?.finishReason ?? delta?.stop_reason ?? delta?.finish_reason ?? packet.finish_reason ?? packet.stop_reason) ?? metadata.finish;
    safety ||= filtered.test(String(metadata.finish ?? ''));
    const parts = rows(data(candidate?.content ?? packet.responseContent)?.parts);
    geminiParts.push(...parts.filter(part => data(part.functionCall)));
    const nativeText = parts.filter(part => !part.thought).map(part => valueOf(part.text)).join(wire.eventStream ? '' : '\n\n');
    const refusalText = valueOf(message?.refusal) || valueOf(delta?.refusal);
    refusal ||= Boolean(refusalText || metadata.finish === 'refusal');
    text += joinedText(message?.content) || valueOf(choice?.text) || nativeText || valueOf(delta?.text) ||
      joinedText(packet.content) || valueOf(packet.text) || cohereText(packet) || refusalText;
    special ||= /^tool-call-/.test(String(packet.type ?? '')) || rows(data(packet.message)?.tool_calls).length > 0 ||
      parts.some(part => part.inlineData || part.executableCode || part.codeExecutionResult) || Boolean(message?.audio || message?.images) ||
      rows(message?.content).some(part => part.type !== 'text');
    const legacy = data(message?.function_call);
    const anthroBlock = data(packet.content_block);
    const anthroIndex = Number(packet.index ?? 0);
    const nativeCalls = rows(packet.content).filter(part => part.type === 'tool_use');
    if (anthroBlock?.type === 'tool_use') anthropicCalls.set(anthroIndex, {
      name: valueOf(anthroBlock.name), args: data(anthroBlock.input),
    });
    if (nativeCalls.length) for (const [index, call] of nativeCalls.entries())
      anthropicCalls.set(index, { name: valueOf(call.name), args: data(call.input) });
    const anthroCall = anthropicCalls.get(anthroIndex);
    if (anthroCall && delta?.type === 'input_json_delta')
      anthroCall.args = (typeof anthroCall.args === 'string' ? anthroCall.args : '') + valueOf(delta.partial_json);
    for (const [position, call] of (legacy ? [{ function: legacy }] : rows(message?.tool_calls)).entries()) {
      const index = Number.isSafeInteger(call.index) ? Number(call.index) : position;
      const fn = data(call.function);
      const entry = calls.get(index) ?? { name: '' };
      entry.name = mergeToolName(entry.name, valueOf(fn?.name), ownTools);
      if (typeof fn?.arguments === 'string') entry.args = (typeof entry.args === 'string' ? entry.args : '') + fn.arguments;
      else if (data(fn?.arguments)) entry.args = data(fn?.arguments);
      calls.set(index, entry);
    }
  }
  const callList = [...calls.values(), ...anthropicCalls.values(), ...collectGeminiToolCalls(geminiParts)];
  foreign ||= callList.some(call => !ownTools.includes(call.name)) ||
    new Set(callList.map(call => call.name)).size !== callList.length;
  const length = lengths.test(metadata.finish ?? '');
  const ended = wire.complete || normalFinish.test(metadata.finish ?? '');
  const interrupted = wire.broken || (wire.eventStream && !ended && !length);
  let payloadIssue = false;
  let invalidEncoding = false;
  let storyText: string | undefined;
  const render = (parts: string[], partial: boolean): string[] => {
    if (!decode) return parts;
    const result: string[] = [];
    for (const value of parts) {
      const output = value.trim() ? decode(value, partial) : '';
      if (output === undefined) { invalidEncoding = !partial; break; }
      result.push(output);
    }
    return result;
  };
  if (!foreign && callList.length) {
    const parts = collectReplyParts(callList, ownTools);
    payloadIssue = !parts;
    const visible = parts ?? ((length || interrupted || ended) ? collectReplyParts(callList, ownTools, true) : undefined);
    const decoded = visible ? render(visible, !parts || length || interrupted) : [];
    if (ownTools.length > 1 && visible) storyText = decoded[1] ?? '';
    text = decoded.join('') || render([text], length || interrupted).join('');
  } else if (!foreign && decode && !refusal) text = render([text], length || interrupted).join('');
  const meaningfulText = /[\p{L}\p{N}]/u.test(text.replace(/<[^>]*>/g, ''));
  const suspected = text.length <= 500 && refusalStart.test(text.trimStart());
  const header = replyHeaderIdentity(response.headers);
  metadata.reportedProvider ??= header.reportedProvider;
  metadata.reportedVersion ??= header.reportedVersion;
  if (inFlightBudget && delay > 0 && [402, 429].includes(metadata.httpStatus ?? response.status)) {
    quota = false; limit = true; metadata.limitKind = 'minute';
  }
  const opaque = foreign || multiple || special;
  const status = metadata.httpStatus ?? response.status;
  const requestError = (status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status)) || contextOverflow;
  const unknownDelivery = [408, 409, 500, 520, 522, 523].includes(status);
  const textualTool = ownTools.length > 0 && /^\s*(?:`{3}(?:json)?\s*)?\{\s*"(?:tool_calls|function_call|name|arguments)"/i.test(text);
  const outcome: ReplyOutcome = safety ? 'filtered' : refusal ? 'refusal' : quota ? 'quota' : limit && !contextOverflow && !invalidCredential ? 'rate-limit' :
    textualTool || requestError || invalidEncoding ? 'error' : gatewayTimeout ? 'gateway-timeout' :
      overloaded ? 'overloaded' : unknownDelivery ? 'undelivered' :
      (error || !response.ok) && !text.trim() ? 'error' : length && text.trim() ? 'length' :
      interrupted || payloadIssue ? 'interrupted' : error || !response.ok ? 'error' :
      ended && text.trim() ? (suspected ? 'suspected-refusal' : 'complete') : ended && !opaque ? 'empty' : 'unknown';
  if (contextOverflow) Object.assign(metadata, { failure: '本轮上下文已超过接口容量。', failureFact: 'context-capacity' });
  else if (toolsRejected) Object.assign(metadata, { failure: '当前接口明确不支持工具调用。', failureFact: 'tools-rejected' });
  else if (forcedToolRejected) Object.assign(metadata, { failure: '当前接口不接受强制选择工具。', failureFact: 'tools-rejected' });
  else if (textualTool) Object.assign(metadata, { failure: '接口把工具调用返回成普通文本。', failureFact: 'tools-rejected' });
  else if (invalidEncoding) Object.assign(metadata, { failure: '模型没有返回可解码的 Unicode 回复。', failureFact: 'encoded-output' });
  else if (length && !text.trim()) metadata.failure = metadata.thinkingTokens ?
    '模型用完输出额度，思考占用了 ' + metadata.thinkingTokens + ' token，未留下正文。' :
    '模型用完输出额度，未留下可显示的正文。';
  return { text, storyText: storyText ?? text, outcome, metadata, delay, forcedToolRejected, toolsRejected, visible: Boolean(text.trim()), canJoin: meaningfulText && !opaque,
    hasOpaqueOutput: opaque, permitsRetry: permitsRetry === 'true', deniesRetry: permitsRetry === 'false', gatewayOwnsRetry,
    contextOverflow, textualTool, invalidEncoding, routingUnavailable, routingUnclear, flattenedRejection, missingResource, regionUnavailable, invalidCredential, missingOutput, toolNames: callList.map(call => call.name),
    empty: !text.trim() && !opaque && response.ok && !error && !safety && !refusal &&
      (outcome === 'empty' || length && !interrupted) };
}

// Find the longest suffix repeated at the start of a continuation. The short
// anchor avoids treating routine punctuation or repeated words as a replay.
function continuationOverlap(first: string, next: string): number {
  const anchor = 12;
  const size = Math.min(first.length, next.length);
  if (size < anchor) return 0;
  const start = first.indexOf(next.slice(0, anchor), first.length - size);
  if (start < 0) return 0;
  if (next.startsWith(first.slice(start))) return first.length - start;
  // Repeated anchors: use prefix links instead of trying every suffix in full.
  const links = new Uint32Array(first.length - start);
  let matched = 0;
  for (let i = 1; i < links.length; i++) {
    while (matched && next[i] !== next[matched]) matched = links[matched - 1];
    if (next[i] === next[matched]) matched++;
    links[i] = matched;
  }
  matched = 0;
  for (let i = start; i < first.length; i++) {
    while (matched && first[i] !== next[matched]) matched = links[matched - 1];
    if (first[i] === next[matched]) matched++;
  }
  return matched >= anchor ? matched : 0;
}

export function joinReply(first: string, next: string): string | undefined {
  if (!next.trim()) return;
  if (next.startsWith(first)) return next.length > first.length ? next : undefined;
  if (first.endsWith(next) || first.trimEnd().endsWith(next.trim()) ||
      (next.trim().length >= 12 && first.trimStart().startsWith(next.trim()))) return;
  const overlap = continuationOverlap(first, next);
  if (overlap) return first + next.slice(overlap);
  const separator = /[A-Za-z0-9]$/.test(first) && /^[A-Za-z]/.test(next) ? ' ' : '';
  return first + separator + next;
}

export function wrapRecoveredReply(response: Response, source: string, stream: boolean, text: string, finished: boolean): Response {
  const headers = new Headers({ 'content-type': stream ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8' });
  if (!stream) return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text },
    finish_reason: finished ? 'stop' : 'length' }] }), { headers });
  const packet = source === 'makersuite' || source === 'vertexai' ? {
    candidates: [{ index: 0, content: { role: 'model', parts: [{ text }] }, finishReason: finished ? 'STOP' : 'MAX_TOKENS' }],
  } : source === 'claude' ? { type: 'content_block_delta', delta: { type: 'text_delta', text } } : {
    choices: [{ index: 0, delta: { content: text }, finish_reason: finished ? 'stop' : 'length' }],
  };
  return new Response('data: ' + JSON.stringify(packet) + '\n\ndata: [DONE]\n\n', { status: response.status, headers });
}

export function cooldown(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(requestError('AbortError', '生成已取消。'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });
}

export async function waitUntilRetry(deadline: number, signal: AbortSignal) {
  let remaining = deadline - Date.now();
  while (remaining > 0) {
    await cooldown(Math.min(remaining, 2_000_000_000), signal);
    remaining = deadline - Date.now();
  }
}
