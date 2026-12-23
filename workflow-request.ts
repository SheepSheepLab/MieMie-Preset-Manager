// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { cooldown, inspectReply, isShortApology, joinReply, readReply, waitUntilRetry, WorkflowFailure, type ReplyPhase, type ReplyReport, type ReplyRetryReason,
  type SettingIssue } from './reply-reliability';
import { createRouteSession, classifyRouteFailure, transportProblem, verifyTransfer, type RouteFailure, type RouteProgress, type NativeRetryConnection } from './retry-routing-engine';
import { withIsolatedRetryFetch, RetryConfigurationError } from './retry-native-probe';
import { retryBackoff } from './retry-diagnostics';
import { inspectRoutingRequest, verifyReplyRouting } from './reply-routing';
import { decodeUnicode, prepareAuxiliaryTransport, type UnicodeReply } from './unicode-chat';
import { thinkingProfile } from './workflow-legacy/polisher.cjs';
import { extractScene } from './workflow-legacy/director.cjs';
import { workflowNames, type WorkflowConnection, type WorkflowKind, type WorkflowStore } from './workflow-settings';
import { applyLowThinking } from './low-thinking';
import type { WorkflowNoticeAPI } from './reply-notice-data';

type Data = Record<string, unknown>;
export interface WorkflowRequestOptions {
  retryWindows?: import('./retry-routing-engine').RetryWindows;
  autoRetry?: boolean;
  resolveRoutes?(kind: WorkflowKind, body: Data, captured: WorkflowConnection): Promise<readonly NativeRetryConnection[]>;
  requestHeaders?(): HeadersInit | undefined;
  lowThinking?: boolean;
  toolReply?: boolean;
  pinProvider?: boolean;
  reply?: UnicodeReply;
  /** Active chat-completion preset at the start of this turn. */
  maxTokens?: unknown;
}
export type WorkflowProgress = (phase: ReplyPhase, attempts: number, wait?: number, reason?: ReplyRetryReason,
  failure?: ReplyReport['workflowFailure'], route?: RouteProgress) => void;
export type WorkflowIssue = (issue: SettingIssue) => void;
export interface WorkflowRequestTrace {
  attempt: number;
  request: Data;
  response?: string;
  httpStatus?: number;
  finishReason?: string;
  usage?: { inputTokens?: number; outputTokens?: number; thinkingTokens?: number };
  notice: WorkflowNoticeAPI;
}

const outputTool = ['MieMie_reply'];
const canRetry = new Set(['empty', 'rate-limit', 'overloaded']);
const structured = (kind: WorkflowKind, value: string) => kind === 'director' ?
  /<story_scene>[\s\S]*<\/story_scene>/i.test(value) : /^\s*(?:```(?:json)?\s*)?\{\s*"translations"\s*:/i.test(value);

// Mirror OpenAI settings in the tavern, including its field name for reasoning models.
function outputBudget(source: string, model: string, tokens: unknown): Data {
  if (tokens === undefined) return {};
  const openAI = source === 'openai' || source === 'azure_openai';
  const router = source === 'openrouter';
  const completion = (openAI && /^(o1|o3|o4)/.test(model)) || (router && /^openai\/(o1|o3|o4)/.test(model)) ||
    ((openAI || router) && model.includes('gpt-5'));
  return completion ? { max_completion_tokens: tokens } : { max_tokens: tokens };
}

export async function requestWorkflow(host: Window, store: WorkflowStore, kind: WorkflowKind, messages: Data[],
  options: WorkflowRequestOptions, signal: AbortSignal, progress: WorkflowProgress, issue: WorkflowIssue, trace?: (value: WorkflowRequestTrace) => void, consume?: (value: string) => string) {
  const config = store.connection(kind);
  if (!config.profileId)
    throw new WorkflowFailure('请在「' + workflowNames[kind] + '」的「接口与调试」选择 API。', 'connection-settings');
  signal.throwIfAborted();
  const saved = await options.resolveRoutes?.(kind, {}, config);
  signal.throwIfAborted();
  if (!saved?.[0]?.native || saved[0].id !== config.profileId)
    throw new WorkflowFailure('无法读取已选连接，请在「接口与调试」重新选择。', 'route-settings');
  const primary = saved[0];
  const firstTarget = { connection: primary, index: 0, key: primary.initialKey, region: primary.region };
  let useThinking = options.lowThinking ?? (kind === 'polisher');
  let routes: ReturnType<typeof createRouteSession> | undefined, activeRoute: RouteProgress | undefined;
  const directorRetry = kind === 'director' && options.autoRetry;
  let attempts = 0, partial = '', retryPrompt = false, useTool = options.toolReply === true;
  const backoff = () => retryBackoff(attempts);
  async function retryDirector(failure: WorkflowFailure, requestedDelay = 0, reason: ReplyRetryReason = 'director-failure') {
    const delay = Number.isFinite(requestedDelay) && requestedDelay > 0 ? requestedDelay : backoff();
    const until = Date.now() + delay;
    progress('retrying', attempts, Math.ceil(delay / 1000), reason,
      { fact: failure.fact, outcome: failure.outcome, httpStatus: failure.httpStatus });
    await waitUntilRetry(until, signal);
  }
  async function advance(failure: RouteFailure) {
    const before = routes?.current ?? firstTarget;
    const next = await routes?.failed(failure, signal);
    if (!next) return false;
    activeRoute = next.detail;
    if (next.terminal) return false;
    if (partial && before?.connection !== routes?.current?.connection) partial = '';
    const until = Date.now() + next.delay;
    progress('retrying', attempts, next.delay ? Math.ceil(next.delay / 1000) : undefined, failure.reason,
      { fact: failure.fact, outcome: failure.outcome, httpStatus: failure.httpStatus }, activeRoute);
    if (next.delay) await waitUntilRetry(until, signal);
    let remaining: number;
    while ((remaining = routes!.remaining()) > 0) {
      activeRoute.waitSource = 'shared';
      progress('retrying', attempts, Math.ceil(remaining / 1000), failure.reason,
        { fact: failure.fact, outcome: failure.outcome, httpStatus: failure.httpStatus }, activeRoute);
      await waitUntilRetry(Date.now() + remaining, signal);
    }
    signal.throwIfAborted();
    return true;
  }
  for (;;) {
    signal.throwIfAborted();
    const context = partial ? [...messages, { role: 'assistant', content: partial },
      { role: 'user', content: '从断点返回尚未输出的内容，保持原有格式、标签或 JSON 结构，不复述前文。' }] :
      retryPrompt ? [...messages, { role: 'user', content: '请直接按本阶段约定的格式返回本轮结果。' }] : messages;
    const target = routes?.current ?? firstTarget;
    const { source, model } = target.connection;
    const profile = useThinking ? thinkingProfile({ model }) : null;
    let thinking: Data | undefined = profile?.params;
    if (useThinking && source !== 'custom') {
      // ST converts native provider fields itself. Don't forward custom OpenAI wire objects.
      const hint = { model, chat_completion_source: source, include_reasoning: false, reasoning_effort: undefined as string | undefined };
      const status = await applyLowThinking(hint, host, () => !signal.aborted);
      signal.throwIfAborted();
      thinking = status?.applied || profile ? { include_reasoning: false,
        reasoning_effort: hint.reasoning_effort ?? profile?.params.reasoning_effort ?? 'none' } : undefined;
    }
    if (options.lowThinking && !attempts && !thinking) issue({ setting: '低思考模式',
      problem: workflowNames[kind] + '的副 API 模型缺少已知最低思考档位。',
      solution: '可在该工具的「接口与调试」选用支持低思考的模型。' });
    const request = { model, ...outputBudget(source, model, options.maxTokens), stream: false, ...thinking,
      ...prepareAuxiliaryTransport(context, options.reply, useTool) };
    if (!routes && options.autoRetry) routes = createRouteSession(async () => saved, request, options.retryWindows);
    ++attempts;
    let requestedProviders: readonly string[] = [];
    const notice: WorkflowNoticeAPI = { source, requestedModel: model };
    const traceRequest = () => trace?.({ attempt: attempts, request, notice });
    progress(partial ? 'continuing' : 'sending', attempts, undefined, undefined, undefined, activeRoute);
    let response: Response | undefined, result: ReturnType<typeof inspectReply> | undefined, thinkingRejected = false;
    let transportFailure: WorkflowFailure | undefined;
    try {
      const headers = options.requestHeaders?.();
      if (!headers) throw new WorkflowFailure('酒馆无法构造该连接的请求。', 'connection-settings');
      let body: Data;
      try {
        body = await target.connection.build(request, target.key, target.region);
        verifyTransfer({ ...request, chat_completion_source: primary.source }, body, target.connection.loadedModel);
      } catch (error) {
        const detail = error instanceof RetryConfigurationError ? error.message : '无法构造该连接的请求。';
        throw new WorkflowFailure(detail, 'route-settings', 'error', undefined, undefined, detail);
      }
      if (options.pinProvider) {
        const pin = inspectRoutingRequest(source, body);
        if (attempts === 1) for (const problem of pin.issues) issue(problem);
        requestedProviders = pin.providers;
        notice.routing = pin.routing;
        notice.requestedProviders = requestedProviders.length ? requestedProviders : undefined;
        if (pin.routing === 'applied') body.allow_fallbacks = false;
      }
      traceRequest();
      signal.throwIfAborted();
      response = await withIsolatedRetryFetch(host, '/api/backends/chat-completions/generate', {
        method: 'POST', headers, body: JSON.stringify(body), signal,
      });
      progress('receiving', attempts, undefined, undefined, undefined, activeRoute);
      const wire = await readReply(response, response.headers.get('content-type')?.includes('text/event-stream') === true,
        undefined, { signal });
      signal.throwIfAborted();
      result = inspectReply(wire, response, useTool ? outputTool : [],
        options.reply === 'encoded' ? value => { try { return decodeUnicode(value); } catch { return undefined; } } : undefined);
      if (trace) {
        const { finish, inputTokens, outputTokens, thinkingTokens } = result.metadata;
        const { reportedModel, reportedProvider, reportedVersion, httpStatus } = result.metadata;
        const observed: WorkflowNoticeAPI = { ...notice, reportedModel, reportedProvider, reportedVersion, httpStatus: httpStatus ?? response.status, finish };
        if (options.pinProvider) observed.routingVerification = verifyReplyRouting(observed, requestedProviders).verification;
        trace({ attempt: attempts, request, response: response.ok && !wire.packets.some(packet => packet.error) ? result.text || wire.raw :
          (result.metadata.failure ?? '接口未完成本次请求。'), httpStatus: response.status,
          finishReason: finish, usage: { inputTokens, outputTokens, thinkingTokens }, notice: observed });
      }
      if (thinking && [400, 422].includes(result.metadata.httpStatus ?? response.status) && wire.packets.some(packet => {
        if (!packet.error) return false;
        const error = JSON.stringify(packet.error);
        return /reasoning_effort|\breasoning\b|\bthinking\b/i.test(error) &&
          /unsupported|not supported|not allowed|unknown|unrecognized|invalid/i.test(error);
      })) thinkingRejected = true;
    } catch (error) {
      if (!signal.aborted && (error as Error | undefined)?.name === 'TimeoutError')
        transportFailure = new WorkflowFailure('接口响应超时。', 'timeout', undefined, response?.status);
      else if (!signal.aborted && !response && (error as Error | undefined)?.name === 'TypeError')
        transportFailure = new WorkflowFailure('未收到副 API 响应。', 'no-response');
      else if (error instanceof WorkflowFailure && !signal.aborted) transportFailure = error;
      else throw error;
    }
    signal.throwIfAborted();
    if (transportFailure) {
      if (routes) {
        const problem = transportFailure.fact === 'timeout' || transportFailure.fact === 'no-response' ?
          transportProblem(transportFailure.fact) :
          { ...transportProblem('no-response'), disposition: 'connection' as const, fact: transportFailure.fact, setup: transportFailure.setup };
        if (await advance(problem)) continue;
        throw new WorkflowFailure(transportFailure.message, transportFailure.fact, problem.outcome, problem.httpStatus, activeRoute);
      }
      if (!directorRetry) throw transportFailure;
      await retryDirector(transportFailure);
      continue;
    }
    if (!response || !result) throw new WorkflowFailure('未收到副 API 响应。', 'no-response');
    const httpStatus = result.metadata.httpStatus ?? response.status;
    const failure = () => new WorkflowFailure(result.metadata.failure ?? (result.outcome === 'length' ? '副 API 输出被截断，请检查预设的最大回复长度。' :
      !response.ok ? '副 API 返回 HTTP ' + response.status + '。' : '副 API 没有返回可使用的完整内容。'),
    result.metadata.failureFact ?? activeRoute?.fact, result.outcome, httpStatus, activeRoute);
    const canRetryCompatibility = kind === 'director' ? directorRetry : !result.deniesRetry;
    if (useTool && canRetryCompatibility && !result.visible && !result.toolNames.length &&
        (result.toolsRejected || result.forcedToolRejected)) {
      useTool = false;
      issue({ setting: '工具调用回复', problem: workflowNames[kind] + '的副 API 拒绝了工具参数，已改用普通回复。',
        solution: '可使用支持工具调用的副 API，或在【预设工具】关闭【工具调用回复】。' });
      if (directorRetry) await retryDirector(failure(), result.delay, 'tool-choice');
      continue;
    }
    if (thinkingRejected && canRetryCompatibility && !result.visible && !result.toolNames.length) {
      useThinking = false;
      issue({ setting: '低思考模式', problem: workflowNames[kind] + '的副 API 拒绝了思考参数，已跟随接口设置。',
        solution: '需要指定思考档位时，请选用支持这些参数的副 API。' });
      if (directorRetry) await retryDirector(failure(), result.delay);
      continue;
    }
    if (useTool && result.outcome === 'complete' && result.visible && !result.toolNames.includes(outputTool[0]))
      issue({ setting: '工具调用回复', problem: workflowNames[kind] + '的副 API 返回了普通文本，已按约定格式读取。',
        solution: '需要工具回复时，请确认副 API 支持带工具的聊天补全。' });
    if (options.pinProvider && response.ok && result.visible)
      for (const item of verifyReplyRouting({ requestedModel: model, ...result.metadata }, requestedProviders).issues)
        issue({ ...item, problem: workflowNames[kind] + '副 API：' + item.problem });
    if (response.ok && !result.invalidEncoding && !result.textualTool && !result.hasOpaqueOutput && result.visible &&
        (result.outcome === 'complete' || result.outcome === 'suspected-refusal' || result.outcome === 'length')) {
      const apology = options.autoRetry && canRetryCompatibility && !structured(kind, result.text) && isShortApology(result.text);
      if (!apology) {
        const body = partial ? joinReply(partial, result.text) : result.text;
        if (body && result.outcome !== 'length') {
          try {
            if (kind === 'director') extractScene(body);
            return consume ? consume(body) : body;
          } catch {
            const fact = kind === 'director' ? 'director-output' : 'polisher-output';
            const invalid = new WorkflowFailure(kind === 'director' ? '导演未返回完整大纲。' : '副 API 返回的正文不符合处理格式。',
              fact, result.outcome, httpStatus, activeRoute);
            partial = '';
            if (routes) {
              if (await advance({ disposition: 'temporary', outcome: 'error', reason: 'empty', fact, delay: result.delay })) continue;
              throw invalid;
            }
            if (!directorRetry) throw invalid;
            await retryDirector(invalid, result.delay);
            continue;
          }
        }
        if (!body && !directorRetry) throw Error('副 API 没有返回可接续的内容。');
        if (body && options.autoRetry && canRetryCompatibility) { partial = body; continue; }
      } else {
        retryPrompt = true;
        partial = '';
        if (directorRetry) await retryDirector(failure(), result.delay, 'short-apology');
        else {
          progress('retrying', attempts, 1, 'short-apology');
          await cooldown(1000, signal);
        }
        continue;
      }
    }
    if (routes) {
      const problem = classifyRouteFailure(result, response.status);
      if (problem && await advance(problem)) continue;
      throw failure();
    }
    if (directorRetry) {
      partial = '';
      const reason = result.outcome === 'rate-limit' || result.outcome === 'gateway-timeout' || result.outcome === 'overloaded' ||
        result.outcome === 'empty' ? result.outcome : 'director-failure';
      await retryDirector(failure(), result.delay, reason);
      continue;
    }
    const transient = canRetry.has(result.outcome) ||
      result.outcome === 'gateway-timeout' && (result.permitsRetry || result.delay > 0);
    if (!result.deniesRetry && !result.gatewayOwnsRetry && options.autoRetry && transient &&
        !(requestedProviders.length && result.routingUnavailable)) {
      const delay = result.delay || backoff();
      const until = Date.now() + delay;
      progress('retrying', attempts, Math.ceil(delay / 1000), result.outcome === 'rate-limit' ||
        result.outcome === 'gateway-timeout' || result.outcome === 'overloaded' ? result.outcome : 'empty');
      await waitUntilRetry(until, signal);
      continue;
    }
    throw failure();
  }
}
