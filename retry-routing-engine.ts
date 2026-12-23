// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import type { ReplyFailureFact, ReplyOutcome, ReplyRetryReason, inspectReply } from './reply-reliability';
import { RetryConfigurationError } from './retry-native-probe';
import { verifyRetryMedia } from './retry-request-media';
import { vertexRetryRegions } from './vertex-retry-regions';
import { retryBackoff, type LimitKind } from './retry-diagnostics';

type Body = Record<string, unknown>;
export interface NativeRetryConnection {
  id: string;
  name: string;
  identity: string;
  nativeIdentity?: string;
  source: string;
  model: string;
  native: boolean;
  region?: string;
  regionalMode?: 'express-global' | 'standard';
  regions?: readonly string[];
  loadedModel?: Body;
  keys: readonly string[];
  initialKey?: string;
  build(body: Body, key?: string, region?: string): Body | Promise<Body>;
}
export type RetryRouteResolver = (body: Body) => Promise<readonly NativeRetryConnection[]>;
export type RouteDisposition = 'temporary' | 'credential' | 'region' | 'resource' | 'connection';
export interface RouteFailure {
  limitKind?: LimitKind;
  disposition: RouteDisposition;
  reason: ReplyRetryReason;
  outcome: ReplyOutcome;
  fact?: ReplyFailureFact;
  httpStatus?: number;
  delay: number;
  setup?: string;
}
export interface RouteTarget {
  connection: NativeRetryConnection;
  index: number;
  key?: string;
  region?: string;
}
export interface RouteProgress {
  limitKind?: LimitKind;
  fromRegion?: string;
  waitSource?: 'provider' | 'shared' | 'backoff';
  from: string;
  to?: string;
  backup?: number;
  region?: string;
  changedKey?: boolean;
  setup?: string;
  outcome: ReplyOutcome;
  httpStatus?: number;
  fact?: ReplyFailureFact;
}
export const transportProblem = (fact: 'timeout' | 'no-response'): RouteFailure => ({
  disposition: 'temporary', reason: 'transport-failure', outcome: 'undelivered', fact, delay: 0,
});

export function classifyRouteFailure(reply: ReturnType<typeof inspectReply>, status: number): RouteFailure | undefined {
  if (reply.visible || reply.hasOpaqueOutput || reply.toolNames.length ||
      ['filtered', 'refusal', 'suspected-refusal'].includes(reply.outcome)) return;
  const code = reply.metadata.httpStatus ?? status;
  let disposition: RouteDisposition = 'temporary';
  let reason: ReplyRetryReason = 'connection-failure';
  const outcome = reply.outcome;
  // A final rate-limit receipt may explicitly schedule a new attempt. Never
  // start a competing loop while an upstream still owns recovery.
  if (reply.contextOverflow || reply.deniesRetry || reply.gatewayOwnsRetry && !reply.delay) disposition = 'connection';
  else if (reply.invalidCredential || code === 401 || outcome === 'quota') disposition = 'credential';
  else if (reply.regionUnavailable) disposition = 'region';
  else if (code === 404 || reply.missingResource) disposition = 'resource';
  else if (code === 501 || code === 505 || reply.flattenedRejection || code >= 400 && code < 500 && ![408, 409, 425, 429].includes(code)) disposition = 'connection';
  else if (outcome === 'overloaded' || outcome === 'rate-limit' || outcome === 'gateway-timeout' || reply.empty)
    reason = reply.empty ? 'empty' : outcome as 'overloaded' | 'rate-limit' | 'gateway-timeout';
  else if (code >= 500 || code === 408 || code === 409 || outcome === 'undelivered') reason = 'transport-failure';
  else if (reply.outcome === 'interrupted' || reply.outcome === 'unknown' || reply.missingOutput) reason = 'empty';
  else if (outcome === 'error') disposition = 'connection';
  else return;
  return { disposition, reason, outcome, fact: reply.invalidCredential ? 'credential' : reply.regionUnavailable ? 'model-region' :
      reply.metadata.failureFact ?? (reason === 'empty' && !reply.empty ? 'unreadable-response' : undefined),
    httpStatus: code >= 400 ? code : undefined, delay: reply.delay, limitKind: reply.metadata.limitKind };
}

// ST 1.18 openai.js:createGenerationParameters and tool-calling.js:isToolCallingSupported.
const multiSwipeSources = new Set(['openai','azure_openai','custom','xai','aimlapi','moonshot']);
const toolSources = new Set(['openai','custom','mistralai','claude','openrouter','aimlapi','groq','cohere','deepseek',
  'makersuite','vertexai','ai21','xai','pollinations','moonshot','fireworks','cometapi','chutes','electronhub',
  'azure_openai','zai','siliconflow','nanogpt','workers_ai','minimax']);
export function verifyTransfer(original: Body, routed: Body, loadedModel?: Body) {
  verifyRetryMedia(original, routed, loadedModel);
  const source = String(routed.chat_completion_source);
  if (Number(original.n) > 1 && !multiSwipeSources.has(source))
    throw new RetryConfigurationError('该连接无法承接本轮的多候选回复。');
  if (original.assistant_prefill && source !== 'claude')
    throw new RetryConfigurationError('该连接无法承接本轮的助手预填充。');
  if (Array.isArray(original.tools) && original.tools.length && !toolSources.has(source))
    throw new RetryConfigurationError('该连接无法承接本轮的工具调用。');
  for (const key of ['tools','tool_choice','messages','n','json_schema','assistant_prefill','request_images']) {
    if (original[key] && original[key] !== routed[key])
      throw new RetryConfigurationError('该连接无法保留本轮请求所用的参数。');
  }
}

function choices(connections: readonly NativeRetryConnection[], body: Body) {
  const seen = new Set<string>();
  const list: RouteTarget[] = [];
  const later: RouteTarget[] = [];
  for (const [index, connection] of connections.entries()) {
    const regions = connection.region && connection.source === 'vertexai' ?
      [connection.region, ...(connection.regions ?? vertexRetryRegions(connection.model, connection.regionalMode, body))] : [undefined];
    let distinct = 0;
    for (const region of new Set(regions)) {
      // Give the first alternate region a chance, then try the player's
      // selected backups before walking the rest of the deployment matrix.
      const queue = ++distinct <= 2 ? list : later;
      for (const key of [connection.initialKey, ...connection.keys]) {
        const identity = !connection.native && key !== connection.initialKey ? connection.nativeIdentity ?? connection.identity : connection.identity;
        const id = JSON.stringify([identity, connection.model, key, region]);
        if (seen.has(id)) continue;
        seen.add(id);
        queue.push({ connection, key, region, index });
      }
    }
  }
  return list.concat(later);
}

// One per manager. Only explicit provider deadlines participate. This is never
// consulted by a first dispatch, a manual resend or a connection test.
export function createRetryWindows() {
  const ends = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  function clean() {
    const now = Date.now();
    let first = Infinity;
    for (const [id, end] of ends) {
      if (end <= now) ends.delete(id);
      else first = Math.min(first,end);
    }
    if (timer !== undefined) clearTimeout(timer);
    timer = first < Infinity ? setTimeout(clean, Math.min(first - now, 2_000_000_000)) : undefined;
  }
  // The connection's existing in-memory identity includes the endpoint and
  // project. Never serialize this key to a log, notification or settings.
  const key = (t: RouteTarget) => JSON.stringify([t.connection.identity,t.connection.model,t.key,t.region]);
  return {
    note(t: RouteTarget, ms: number) {
      if (disposed || !Number.isFinite(ms) || ms <= 0) return;
      const id = key(t);
      ends.set(id, Math.max(ends.get(id) ?? 0, Date.now() + ms));
      clean();
    },
    remaining(t: RouteTarget) { return ends.size ? Math.max(0,(ends.get(key(t)) ?? 0) - Date.now()) : 0; },
    dispose() { disposed = true; ends.clear(); if (timer !== undefined) clearTimeout(timer); },
  };
}
export type RetryWindows = ReturnType<typeof createRetryWindows>;

export function createRouteSession(resolve: RetryRouteResolver, firstBody: Body, windows?: RetryWindows) {
  let targets: RouteTarget[] | undefined;
  let cursor = 0, round = 0, busy = 0;
  const blocked = new Set<RouteTarget>();
  return {
    get current() { return targets?.[cursor]; },
    remaining() { return targets && windows ? windows.remaining(targets[cursor]) : 0; },
    async failed(failure: RouteFailure, signal: AbortSignal) {
      signal.throwIfAborted();
      targets ??= choices(await resolve(firstBody), firstBody);
      signal.throwIfAborted();
      const from = targets[cursor];
      if (!from) return;
      for (const target of targets) {
        if (target.connection.identity !== from.connection.identity) continue;
        if (failure.disposition === 'credential' && from.key === target.key ||
            failure.disposition === 'connection' && from.connection.model === target.connection.model ||
            failure.disposition === 'resource' && from.key === target.key && from.region === target.region && from.connection.model === target.connection.model ||
            failure.disposition === 'region' && from.region === target.region && from.connection.model === target.connection.model)
          blocked.add(target);
      }
      const detail: RouteProgress = { from: from.connection.name, outcome: failure.outcome,
        fromRegion: from.region, limitKind: failure.limitKind,
        fact: failure.fact, httpStatus: failure.httpStatus, setup: failure.setup };
      const retryBusy = failure.disposition === 'temporary' &&
        ['rate-limit','overloaded','gateway-timeout'].includes(failure.outcome);
      if (retryBusy) {
        ++busy;
        if (failure.delay) windows?.note(from,failure.delay);
      }
      let next = targets.findIndex((target, i) => i > cursor && !blocked.has(target));
      const loop = next < 0;
      if (next < 0) {
        next = targets.findIndex(target => !blocked.has(target));
        if (next < 0) return { detail, terminal: true as const, delay: 0 };
        ++round;
      }
      cursor = next;
      const to = targets[cursor];
      // Don't wait for a dead credential when moving to an independent one.
      let delay = failure.disposition === 'temporary' ? failure.delay : 0;
      if (delay) detail.waitSource = 'provider';
      else if (retryBusy || loop && failure.disposition === 'temporary') {
        delay = retryBackoff(retryBusy ? busy : round);
        detail.waitSource = 'backoff';
      }
      const shared = windows?.remaining(to) ?? 0;
      if (shared > delay) { delay = shared; detail.waitSource = 'shared'; }
      Object.assign(detail, { to: to.connection.name, backup: to.index || undefined,
        region: to.region !== from.region ? to.region : undefined,
        changedKey: from.connection.identity === to.connection.identity && from.key !== to.key });
      return { detail, terminal: false as const, delay };
    },
  };
}
