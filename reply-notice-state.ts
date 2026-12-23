// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { noticeRetry, replyClock, replyProblem, replyRetryWait, retryReasonText, type NoticeReplyReport,
  type WorkflowNoticeAPI } from './reply-notice-data';
import type { ReplyPhase, ReplyRetryReason } from './reply-reliability';

type Channel = 'main' | 'director' | 'polisher';
type ChannelConfig = { enabled?: boolean; source?: string; model?: string };
export type NoticeFeature = 'toolReply' | 'autoRetry' | 'lowThinking' | 'pinProvider' | 'affinity' | 'status' |
  'worldReport' | 'tagIsolation' | 'input' | 'reply';
export type NoticeGate = NoticeFeature | Exclude<Channel, 'main'>;
export type NoticeEpochs = Readonly<Partial<Record<NoticeGate, number>>>;
type FeatureConfig = { mode?: string; unsupported?: boolean; observable?: boolean };
export type ReplyNoticeConfiguration = Partial<Record<Channel, ChannelConfig>> & {
  features?: Partial<Record<NoticeFeature, FeatureConfig>>;
  epochs?: NoticeEpochs;
};

export interface ReplyNoticeChannel {
  id: Channel;
  state: 'idle' | 'running' | 'complete' | 'error' | 'pending' | 'canceled' | 'unknown';
  phase?: ReplyPhase;
  configuredModel?: string;
  configuredService?: string;
  requestedModel?: string;
  reportedModel?: string;
  requestedService?: string;
  reportedService?: string;
  httpStatus?: number;
  elapsedMs?: number;
  problem?: { detail: string; httpStatus?: number };
}

interface FeatureReading {
  id: NoticeFeature;
  label: string;
  mode?: string;
  state: 'enabled' | 'waiting' | 'running' | 'applied' | 'warning' | 'unsupported';
  text?: string;
  detail?: string;
  measure?: { value: number; unit: 'tokens' | '次' };
}
export interface ReplyNoticeProgress {
  title: string;
  time?: string;
  width: number;
  overrun: boolean;
  retry?: string;
  waiting: boolean;
  offline?: true;
  terminal?: {
    kind: 'complete' | 'canceled' | 'failed';
    startedAt: number;
    title?: string;
    detail?: string;
  };
}

export interface ReplyNoticeState {
  channels: readonly ReplyNoticeChannel[];
  features: readonly FeatureReading[];
  elapsedMs?: number;
  phase?: ReplyPhase;
  activeChannel?: Channel;
  progress?: ReplyNoticeProgress;
  problem?: string;
}

const featureLabels = {
  affinity: '好感度引擎', status: '状态栏引擎', worldReport: '世界运行报告引擎', tagIsolation: '标签隔离',
  toolReply: '工具调用回复', autoRetry: '自动重试与防截断', lowThinking: '低思考', pinProvider: '防路由',
  input: '输入格式', reply: '回复格式',
} satisfies Record<NoticeFeature, string>;
const issueGates: Readonly<Record<string, NoticeGate>> = {
  '工具调用回复': 'toolReply', '自动重试与防截断': 'autoRetry', '低思考模式': 'lowThinking', '防路由': 'pinProvider',
  '好感度引擎': 'affinity', '状态栏引擎': 'status', '世界运行报告引擎': 'worldReport', '标签隔离': 'tagIsolation',
  '拼音': 'input', 'Unicode 转义': 'input', '编码回复': 'reply', '故事导演': 'director',
  '润色工具': 'polisher', '发送原文': 'polisher',
};
const stateToolProblems = {
  affinity: '好感度引擎未能确认本轮变动，反复出现时可在预设工具中停用该引擎。',
  status: '状态栏引擎未能确认本轮变动，反复出现时可恢复该引擎的默认提示词。',
  worldReport: '世界运行报告引擎未能确认本轮变动，反复出现时可恢复该引擎的默认提示词。',
} as const;
const serviceNames: Readonly<Record<string, string>> = {
  openai: 'OpenAI', openrouter: 'OpenRouter', custom: '自定义接口', makersuite: 'Google AI Studio',
  vertexai: 'Google Vertex AI', claude: 'Anthropic', textgenerationwebui: 'Text Completion', windowai: 'Window AI',
  mistralai: 'Mistral AI', groq: 'Groq', deepseek: 'DeepSeek', cohere: 'Cohere', xai: 'xAI',
  perplexity: 'Perplexity', azure_openai: 'Azure OpenAI', anthropic: 'Anthropic', ollama: 'Ollama',
  kobold: 'KoboldAI', novel: 'NovelAI', scale: 'Scale', aimlapi: 'AI/ML API',
};
const publicProviders = new Map(Object.values(serviceNames).map(name => [name.toLowerCase(), name]));
const service = (value?: string) => typeof value === 'string' && Object.hasOwn(serviceNames, value) ? serviceNames[value] : undefined;
// Accept only recognized public model families and known suffix formats. Free-form
// names, unknown providers and all model identifiers on custom endpoints stay local.
const publicModel = /^(?:(?:openai|google|anthropic|deepseek|x-ai|meta-llama|mistralai|qwen)\/)?(?:gpt-(?:[345](?:\.\d{1,2})?o?)(?:-(?:mini|nano|turbo|preview|chat-latest))?|o[134](?:-mini|-pro)?|gemini-[123](?:\.\d{1,2})?-(?:flash-lite|flash|pro)(?:-(?:preview|exp|latest))?|claude-(?:(?:opus|sonnet|haiku)-[34](?:-[0-9])?|3(?:-5|-7)?-(?:opus|sonnet|haiku))|deepseek-(?:chat|reasoner|r1|v3)(?:-\d{4})?|grok-[234](?:-mini|-fast)?)(?:-20\d{2}-\d{2}-\d{2}|-20\d{6}|-\d{2}-\d{2})?(?::free)?$/i;
const model = (value?: string) => typeof value === 'string' && publicModel.test(value) ? value : undefined;
const integer = (value?: number, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && value! >= 0 && value! <= max ? value : undefined;
const retryLabel = (count: number, gatewayMax?: number) => gatewayMax === undefined ?
  '重试 ' + count + ' 次' : '网关重试 ' + count + '/' + gatewayMax;
const millis = (value?: number) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
const duration = (start?: number, end?: number) => start === undefined || end === undefined ? undefined : millis(end - start);

export function noticeGateEnabled(config: ReplyNoticeConfiguration, key: NoticeGate) {
  return key === 'director' || key === 'polisher' ? config[key]?.enabled === true : Boolean(config.features?.[key]);
}

export function replyNoticeDependencies(report: Readonly<NoticeReplyReport>, title: string): NoticeGate[] {
  if (title === '本轮回复已恢复') return ['autoRetry'];
  if (title === '本轮已跳过故事导演') return ['director'];
  if (report.workflowStage && (report.workflowResult === 'error' || report.manualWorkflow)) return [report.workflowStage];
  if (report.noticeLevel || report.settingIssues?.some(issue => issue.blocking && issue.noticeFact)) return [...new Set((report.settingIssues ?? [])
    .map(issue => issueGates[issue.setting]).filter((gate): gate is NoticeGate => Boolean(gate)))];
  return [];
}

export function canDisplayReplyEvidence(config: ReplyNoticeConfiguration, report: Readonly<NoticeReplyReport>, key: NoticeGate) {
  return noticeGateEnabled(config, key) && (!config.epochs || config.epochs[key] === report.noticeEpochs?.[key]);
}

export function visibleReplyReport(report: Readonly<NoticeReplyReport> | undefined, config: ReplyNoticeConfiguration) {
  if (!report) return;
  const allows = (key: NoticeGate) => canDisplayReplyEvidence(config, report, key);
  const director = allows('director'), polisher = allows('polisher'), retry = allows('autoRetry'), pin = allows('pinProvider');
  const shown = { ...report };
  if (report.workflowStage && !allows(report.workflowStage)) {
    if (report.manualWorkflow || report.workflowStage === 'director' && !report.mainStartedAt && !report.mainElapsedMs) return;
    Object.assign(shown, { workflowStage: undefined, workflowResult: undefined, workflowStartedAt: undefined,
      workflowRetryReason: undefined, workflowFailure: undefined, retryRoute: undefined, cancelWait: undefined, phase: undefined, failure: undefined,
      waitingSince: undefined, waitingUntil: undefined, waitingSeconds: undefined,
      turnFinishedAt: report.workflowStartedAt ?? report.turnFinishedAt });
  }
  if (!director) Object.assign(shown, { directorAPI: undefined, directorAttempts: undefined, directorCompleted: undefined,
    directorElapsedMs: undefined, directorRetryReasons: undefined });
  if (!polisher) Object.assign(shown, { polisherAPI: undefined, polisherAttempts: undefined, polisherRetryReasons: undefined });
  if (!retry) {
    if (shown.phase === 'retrying' || shown.phase === 'continuing') shown.phase = 'sending';
    if (report.retryRound?.attempt || report.gatewayRetry || report.continued || shown.phase !== report.phase) shown.estimateMs = undefined;
    Object.assign(shown, { retryRoute: undefined, retryReason: undefined, retryRound: undefined, gatewayRetry: undefined, waitingSince: undefined,
      waitingUntil: undefined, waitingSeconds: undefined, workflowRetryReason: undefined, localGatewayRetry: undefined,
      mainGatewayRetries: undefined, mainRetryReasons: undefined, directorRetryReasons: undefined, polisherRetryReasons: undefined,
      apologyRetries: undefined, continuations: undefined, continued: undefined, recovered: undefined });
  }
  if (!pin) {
    const withoutRouting = (api?: WorkflowNoticeAPI) => api && {
      ...api, routing: undefined, routingVerification: undefined, requestedProviders: undefined,
    };
    Object.assign(shown, withoutRouting(shown), {
      directorAPI: withoutRouting(shown.directorAPI), polisherAPI: withoutRouting(shown.polisherAPI),
    });
  }
  if (!allows('toolReply')) Object.assign(shown, { waitingForTool: undefined, toolBuffered: undefined });
  if (!allows('lowThinking')) {
    if (typeof shown.failure === 'string' && /思考占用|思考 token/i.test(shown.failure)) shown.failure = undefined;
    Object.assign(shown, { thinking: undefined, thinkingTokens: undefined });
  }
  shown.settingIssues = shown.settingIssues?.filter(issue => !Object.hasOwn(issueGates, issue.setting) || allows(issueGates[issue.setting]));
  // Free-form warnings can combine multiple tools and are kept at their original
  // business log rather than reused after a display setting changes.
  shown.warnings = undefined;
  if (shown.noticeLevel && report.settingIssues?.length && !shown.settingIssues?.length) return;
  return shown;
}

function channelStatus(report: Readonly<NoticeReplyReport> | undefined, id: Channel, active?: Channel): ReplyNoticeChannel['state'] {
  if (id === active) return 'running';
  if (!report) return 'idle';
  if (id === 'director' && report.directorCompleted) return 'complete';
  if (id === report.workflowStage && report.workflowResult)
    return report.workflowFailure?.fact === 'write-unconfirmed' ? 'pending' : report.workflowResult;
  if (id !== 'main' || !(report.attempts || report.mainElapsedMs !== undefined || !report.workflowStage)) return 'idle';
  if (report.outcome === 'complete' || report.outcome === 'canceled' || report.outcome === 'unknown') return report.outcome;
  if (report.outcome === 'undelivered') return 'pending';
  return 'error';
}

function features(config: ReplyNoticeConfiguration, report?: Readonly<NoticeReplyReport>): FeatureReading[] {
  return (Object.keys(featureLabels) as NoticeFeature[]).flatMap(id => {
    const feature = config.features?.[id];
    if (!feature) return [];
    const supported: FeatureReading = { id, label: featureLabels[id], mode: feature.mode,
      state: feature.unsupported ? 'unsupported' : 'enabled',
      text: feature.unsupported ? '当前接口不支持' : '仅启用' };
    if (feature.unsupported || !report || !canDisplayReplyEvidence(config, report, id)) return [supported];
    const observe = (state: FeatureReading['state'], text?: string, measure?: FeatureReading['measure']) =>
      [{ ...supported, state, text, measure }];
    if (id === 'toolReply' && (!report.manualWorkflow || report.workflowStage === 'polisher')) {
      if (report.noticeFinal && report.outcome === 'complete' && report.toolBuffered) return observe('applied');
      if (report.waitingForTool && report.phase) return observe('running', '等待工具回复');
    }
    if (id === 'affinity' || id === 'status' || id === 'worldReport') {
      if (report.settingIssues?.some(issue => issueGates[issue.setting] === id))
        return [{ ...supported, state: 'warning', text: '本轮未确认', detail: stateToolProblems[id] }];
      if (report.conversationStates?.[id] && report.noticeFinal && report.outcome === 'complete')
        return observe('applied');
    }
    if (id === 'lowThinking') {
      const tokens = integer(report.thinkingTokens);
      if (tokens !== undefined) return observe('enabled', '已观测', { value: tokens, unit: 'tokens' });
    }
    if (id === 'pinProvider') {
      const api = report.workflowStage === 'director' ? report.directorAPI :
        report.workflowStage === 'polisher' ? report.polisherAPI : report;
      if (api?.routing === 'unsupported') return observe('unsupported', '当前接口不支持');
      if (api?.routing === 'choose-provider') return observe('warning', '未指定供应商');
      if (api?.routing === 'applied') {
        const { model, provider } = api.routingVerification ?? {};
        if (model === 'different' || provider === 'different') return observe('warning', '已限定供应商 · 回报不一致');
        if (model === 'match' && provider === 'match') return observe('applied', '已限定供应商 · 回报一致');
        return observe('applied', '已限定供应商');
      }
    }
    if (id === 'autoRetry') {
      const retry = report.workflowStage
        ? (report.workflowStage === 'director' ? report.directorAttempts : report.polisherAttempts)
        : (report.retryRound?.attempt ?? report.gatewayRetry?.attempt ?? report.localGatewayRetry ?? report.apologyRetries);
      const count = integer(retry, Number.MAX_SAFE_INTEGER);
      const gatewayMax = report.workflowStage ? undefined : integer(report.retryRound?.maxAttempts ?? report.gatewayRetry?.maxAttempts);
      const continuations = integer(report.continuations);
      const reason = report.workflowStage ? report.workflowRetryReason : report.retryReason;
      const label = reason && Object.hasOwn(retryReasonText, reason) ? retryReasonText[reason as ReplyRetryReason] : undefined;
      const state = report.phase ? 'running' : 'applied';
      if (count !== undefined && (count > (report.workflowStage && report.phase !== 'retrying' ? 1 : 0))) {
        const observed = report.workflowStage && report.phase !== 'retrying' ? count - 1 : count;
        return [{ ...supported, state, text: retryLabel(observed, gatewayMax),
          detail: label ? `${supported.label}：${label}。` : undefined }];
      }
      if (continuations !== undefined && continuations > 0)
        return observe(state, '接续', { value: continuations, unit: '次' });
      if (report.phase === 'retrying' && label) return observe('running', label);
      const http = integer(report.httpStatus, 299);
      // Automatic polishing inherits the main result and records its own outcome separately.
      const afterMain = report.workflowStage === 'polisher' && !report.manualWorkflow &&
        millis(report.mainElapsedMs) !== undefined;
      const hadMainRetry = report.retryReason || report.mainRetryReasons?.length ||
        [report.retryRound?.attempt, report.gatewayRetry?.attempt, report.localGatewayRetry, report.mainGatewayRetries,
          report.apologyRetries].some(attempts => attempts !== undefined && attempts !== 0);
      if ((!report.workflowStage || afterMain) && report.noticeFinal && !report.phase && report.outcome === 'complete' &&
          report.attempts === 1 && http !== undefined && http >= 200 && !hadMainRetry)
        return observe('applied', afterMain ? '主 API · 重试 0 次' : '重试 0 次');
    }
    if (feature.observable && report.phase === 'sending' && !report.workflowStage) return observe('waiting', '等待采集');
    return [supported];
  });
}

function progressReading(report: Readonly<NoticeReplyReport>, now: number, showRetries: boolean): ReplyNoticeProgress {
  const workflow = report.workflowStage;
  const waiting = report.phase === 'retrying' || Boolean(report.gatewayRetry || report.waitingUntil !== undefined || report.waitingSeconds);
  const count = workflow ?
    integer(workflow === 'director' ? report.directorAttempts : report.polisherAttempts, Number.MAX_SAFE_INTEGER) :
    integer(report.retryReason === 'short-apology' ? report.apologyRetries :
      report.retryRound?.attempt ?? report.gatewayRetry?.attempt ?? report.localGatewayRetry ?? report.apologyRetries, Number.MAX_SAFE_INTEGER);
  const gatewayMax = workflow || report.retryReason === 'short-apology' ? undefined :
    integer(report.retryRound?.maxAttempts ?? report.gatewayRetry?.maxAttempts);
  const retries = !showRetries || count === undefined || workflow && count === 0 ?
    undefined : workflow && !waiting ? count - 1 : count;
  const retry = retries === undefined ? undefined : retryLabel(retries, gatewayMax);
  const { elapsed, remaining } = replyClock(report, now, true, waiting);
  const wait = replyRetryWait(report, now);
  const reason = workflow ? report.workflowRetryReason : report.retryReason;
  const time = waiting && wait !== undefined && wait > 0 ? `${wait} 秒后重试` :
      remaining !== undefined && remaining > 0 ? `预计剩余 ${Math.ceil(remaining / 1000)} 秒` :
        elapsed === undefined ? undefined : `已等待 ${Math.floor(elapsed / 1000)} 秒`;
  const target = report.retryRoute;
  const stage = workflow === 'director' ? '故事导演' : workflow === 'polisher' ? '润色工具' : '主 API';
  const title = target?.to && (report.phase === 'retrying' || report.phase === 'sending') ?
    stage + (target.backup ? ' · 备用连接 ' + (target.backup <= 20 ? String.fromCodePoint(0x245f + target.backup) : target.backup) : target.region ? ' · ' + target.region : target.changedKey ? ' · 同站备用凭据' : ' · 自动重试') :
    report.phase === 'applying' ? '写回中' : workflow === 'director' ? '导演规划中' :
    workflow === 'polisher' ? report.manualWorkflow === 'translate' ? '翻译中' : '润色中' :
    report.phase === 'receiving' ? '接收回复中' : report.phase === 'continuing' ? '接写中' :
    report.directorCompleted && report.phase === 'sending' ? '导演已交接 · 主请求中' : '主请求中';
  const overrun = remaining !== undefined && remaining <= 0;
  const low = report.phase === 'applying' ? .82 : workflow === 'director' ? .06 :
    workflow === 'polisher' && !report.manualWorkflow ? .66 :
    report.phase === 'receiving' || report.phase === 'continuing' ? .46 : report.directorCompleted ? .18 : .08;
  const high = report.phase === 'applying' ? .88 : workflow === 'director' ? .18 : workflow === 'polisher' ? .82 : .66;
  const age = elapsed ?? 0;
  let width: number;
  if (remaining !== undefined) {
    const reference = Math.max(1, remaining + age);
    width = overrun ? high + (.95 - high) * (1 - Math.exp(remaining / 110_000)) :
      low + (high - low) * Math.min(1, age / reference);
  } else {
    const stageScale = report.phase === 'applying' ? 3500 : workflow === 'director' ? 25_000 : 55_000;
    const stageFill = low + (high - low) * (1 - Math.exp(-age / stageScale));
    width = stageFill + (.95 - high) * (1 - Math.exp(-Math.max(0, age - stageScale) / 145_000));
  }
  return { title, time, width, overrun, retry, waiting,
    ...(waiting && reason === 'offline' ? { offline: true } : {}) };
}

export function advanceReplyWidth(previous: number, width: number, elapsedMs: number) {
  const drift = previous + (.95 - previous) * (1 - Math.exp(-Math.max(0, elapsedMs) / 280_000));
  return Math.min(.95, Math.max(previous, width, drift));
}

export function projectReplyNoticeState(snapshot?: Readonly<NoticeReplyReport>, config: ReplyNoticeConfiguration = {},
  now = Date.now(), redoLabel?: string): ReplyNoticeState {
  const visible = visibleReplyReport(snapshot, config);
  const report = visible?.noticeLevel ? undefined : visible;
  const phase = report?.noticeFinal ? undefined : report?.phase ?? (report?.waitingUntil !== undefined || report?.waitingSeconds || report?.gatewayRetry ? 'retrying' :
    report?.turnFinishedAt === undefined && report?.continued && !report?.recovered ? 'continuing' : undefined);
  const activeChannel = phase ? report?.workflowStage ?? 'main' : undefined;
  const failure = visible && visible.noticeFinal !== false && !phase ? replyProblem(visible, redoLabel) : undefined;
  const retry = report && (phase === 'retrying' || phase === 'continuing' || phase === 'sending' && report.retryRoute?.to) ? noticeRetry(report) : undefined;
  const end = activeChannel ? now : report?.turnFinishedAt;
  const elapsedMs = duration(report?.turnStartedAt, end);
  const entries = (['main', 'director', 'polisher'] as const)
    .filter(id => id === 'main' || noticeGateEnabled(config, id))
    .map(id => {
      const configured = config[id];
      const mainHasRequest = report && (report.attempts > 0 || activeChannel === 'main' || report.mainElapsedMs !== undefined ||
        Boolean(report.httpStatus && !report.workflowStage));
      const api = id === 'main' ? mainHasRequest ? report : undefined : id === 'director' ? report?.directorAPI : report?.polisherAPI;
      const configuredService = service(configured?.source);
      const requestedService = service(api?.source) ?? (api ? configuredService : undefined);
      const allowsAlias = (source?: string) => source !== undefined && source !== serviceNames.custom;
      const httpStatus = integer(api?.httpStatus, 599);
      const mainStart = report?.mainStartedAt ?? (report?.directorAttempts || report?.manualWorkflow ? undefined : report?.turnStartedAt);
      const problem = id === activeChannel ? retry : failure?.channel === id ?
        {detail: failure.detail, httpStatus: failure.httpStatus} : undefined;
      return {
        id, state: channelStatus(report, id, activeChannel), phase: id === activeChannel ? phase : undefined, problem,
        configuredModel: allowsAlias(configuredService) ? model(configured?.model) : undefined, configuredService,
        requestedModel: allowsAlias(requestedService) ? model(api?.requestedModel) : undefined,
        reportedModel: allowsAlias(requestedService) ? model(api?.reportedModel ?? api?.reportedVersion) : undefined,
        requestedService,
        reportedService: allowsAlias(requestedService) && typeof api?.reportedProvider === 'string' ?
          publicProviders.get(api.reportedProvider.toLowerCase()) : undefined,
        httpStatus: problem?.httpStatus ?? (httpStatus !== undefined && httpStatus >= 100 ? httpStatus : undefined),
        elapsedMs: id === 'main' ? millis(report?.mainElapsedMs) ??
          (mainHasRequest && (!report?.workflowStage || activeChannel === 'main') ? duration(mainStart, end) : undefined) :
          (id === 'director' ? millis(report?.directorElapsedMs) : undefined) ??
          (report?.workflowStage === id ? duration(report.workflowStartedAt, end) : undefined),
      } satisfies ReplyNoticeChannel;
    });
  return { channels: entries, features: features(config, report), elapsedMs, phase, activeChannel,
    problem: failure && !failure.channel ? failure.detail : undefined,
    progress: report && phase ? progressReading({ ...report, phase }, now, canDisplayReplyEvidence(config, report, 'autoRetry')) : undefined };
}
