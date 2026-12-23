// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import type { ReplyFailureFact, ReplyOutcome, ReplyReport, ReplyRetryReason } from './reply-reliability';
import type { NoticeEpochs, NoticeGate } from './reply-notice-state';
import { limitLabel } from './retry-diagnostics';

export type WorkflowNoticeAPI = Pick<ReplyReport, 'source' | 'requestedModel' | 'reportedModel' | 'reportedProvider' |
  'reportedVersion' | 'requestedProviders' | 'routing' | 'routingVerification' | 'httpStatus' | 'finish'>;

export type NoticeReplyReport = ReplyReport & {
  noticeEpochs?: NoticeEpochs;
  noticeFinal?: boolean;
  manualWorkflow?: 'polish' | 'translate';
  polisherMode?: 'polish' | 'translate';
  cancellation?: string;
  localGatewayRetry?: number;
  mainGatewayRetries?: number;
  mainStartedAt?: number;
  mainElapsedMs?: number;
  directorElapsedMs?: number;
  directorAPI?: WorkflowNoticeAPI;
  polisherAPI?: WorkflowNoticeAPI;
  mainRetryReasons?: readonly ReplyRetryReason[];
  directorRetryReasons?: readonly ReplyRetryReason[];
  polisherRetryReasons?: readonly ReplyRetryReason[];
};

export interface ReplyNoticeActions {
  active?: boolean;
  mode?: 'polish' | 'translate';
  sendOriginal?: boolean;
  running?: boolean;
  redoFailureId?: number;
  displayedOriginal?: boolean;
  canViewOriginal?: boolean;
  setSendOriginal?(enabled: boolean): boolean;
  redo?(): Promise<void>;
  swap?(): Promise<string | undefined>;
}

export interface CompletedTransfer {
  taskId: string;
  scope?: string;
  title: string;
  detail?: string;
}

export const retryReasonText: Readonly<Record<ReplyRetryReason, string>> = {
  'gateway-timeout': '网关超时', 'rate-limit': '临时限流', 'tool-choice': '接口不接受强制选择工具',
  overloaded: '接口暂时不可用', empty: '未收到正文', offline: '等待网络恢复', 'short-apology': '短道歉回复',
  'director-failure': '导演副接口失败', 'transport-failure': '接口未完成回复', 'connection-failure': '连接未能完成请求',
};

export const mainRetryCount = (report: Readonly<NoticeReplyReport>) =>
  Math.max(report.retryRound?.attempt ?? 0, report.localGatewayRetry ?? 0) + (report.apologyRetries ?? 0);
export const toolRetryCount = (attempts?: number) => Math.max(0, (attempts ?? 0) - 1);

const failureFacts: Readonly<Record<ReplyFailureFact, string>> = {
  timeout: '接口响应超时。', credential: '接口认证失败。', 'model-region': '当前地区不提供这个模型。',
  'unreadable-response': '已收到响应，但未能读取完整正文。', 'route-settings': '无法使用这条连接的配置。',
  'no-response': '未收到 HTTP 响应。',
  'connection-settings': '尚未选好可用的副 API 连接。',
  'connection-address': '已保存的副 API 地址格式无效。',
  'director-rules': '当前预设的规划规则未能完成校验。',
  'director-context': '当前聊天内容无法用于导演规划。',
  'director-request-format': '导演规划需要单回复的普通聊天请求。',
  'director-output': '导演接口未返回完整大纲。',
  'polisher-prompt': '当前角色未选用润色或翻译提示词。',
  'polisher-input': '未找到可处理的完整正文。',
  'polisher-output': '副 API 返回的正文不符合处理格式。',
  'write-unconfirmed': '未能确认处理结果已保存。',
  'request-format': '当前聊天请求的输出设置与编码回复冲突。',
  'request-preparation': '预设工具未能准备本轮请求。',
  'encoded-output': '接口未返回可解码的正文。',
  'context-capacity': '本轮上下文超过接口容量。',
  'tools-rejected': '接口拒绝了本轮工具调用参数或格式。',
  'output-capacity': '接口返回的内容超过可读取大小。',
  binding: '未能确认当前对话绑定的预设。',
  'host-adapter': '预设工具暂未接入，本轮由酒馆照常发送。',
  'routing-unavailable': 'OpenRouter 未找到符合防路由设置的供应商。',
};

const failureOutcomes: Readonly<Partial<Record<ReplyOutcome, string>>> = {
  'rate-limit': '接口暂时限流。',
  'gateway-timeout': '网关等待接口回复超时。',
  overloaded: '接口暂时不可用。',
  quota: '接口的配额或账单受限。',
  filtered: '接口拦截了本轮回复。',
  refusal: '模型本轮拒绝提供回复。',
  length: '接口用完输出额度，回复被截断。',
  interrupted: '接口的回复中途结束。',
  empty: '接口未返回正文。',
};
const failureStatus: Readonly<Record<number, string>> = {
  400: '接口拒绝了本轮请求参数。', 401: '接口认证失败。', 403: '接口拒绝了本轮访问。',
  404: '接口未找到请求的资源。', 408: '接口等待请求超时。', 413: '本轮请求超过接口大小限制。',
  429: '接口暂时限流。', 500: '接口返回内部错误。', 502: '网关未能读取上游回复。',
  503: '接口暂时不可用。', 504: '网关等待接口回复超时。',
};

const known = <K extends string | number>(table: Partial<Record<K, string>>, key?: K) =>
  key !== undefined && Object.hasOwn(table, key) ? table[key] : undefined;

const problemClause = (text?: string) => text?.replace(/。$/, '');
const errorHTTP = (status?: number) => typeof status === 'number' &&
  Number.isInteger(status) && status >= 400 && status <= 599 ? status : undefined;
const stepName = (report: Readonly<NoticeReplyReport>, workflow?: 'director' | 'polisher') =>
  workflow === 'director' ? '导演规划' : workflow === 'polisher' ?
    (report.polisherMode ?? report.manualWorkflow) === 'translate' ? '翻译' : '润色' :
    report.failureFact === 'binding' ? '对话预设切换' : '主请求';

function mainRecoveryAction(shown: boolean, status?: number, fact?: ReplyFailureFact, outcome?: ReplyOutcome) {
  const next = shown ? '在酒馆选择「续写」，从断点补全回复。' : '重新生成。';
  const first = fact === 'credential' || status === 401 ? '检查这条连接的密钥' :
    outcome === 'quota' ? '检查这条连接的配额或账单' :
    fact === 'context-capacity' ? '缩短本轮上下文' :
    fact === 'tools-rejected' ? '核对这条连接的工具调用设置' :
    status === 400 || status === 422 ? '核对这条连接的请求参数' :
    status === 403 ? '核对这条连接的访问权限' : status === 404 ? '核对这条连接的地址和模型' : undefined;
  if (first) return '请' + first + '，再' + next;
  if (status === 429 || status && status >= 500) return '可稍后' + next;
  if (shown) return '可' + next;
  return undefined;
}

export function directorFallback(failure: NonNullable<ReplyReport['workflowFailure']>) {
  const http = errorHTTP(failure.httpStatus);
  const reason = known(failureFacts, failure.fact) ?? known(failureOutcomes, failure.outcome) ??
    known(failureStatus, http) ?? '未能完成本轮规划';
  const advice = failure.fact === 'connection-settings' ? '请在「故事导演」的「接口与调试」选择 API。' :
    failure.fact === 'director-rules' ? '可检查当前预设的导演规则。' :
    failure.fact === 'director-output' ? '可检查导演的输出格式。' :
    http === 401 || failure.fact === 'credential' ? '请核对导演接口的密钥。' :
    http === 403 ? '请核对导演接口的访问权限。' :
    http === 429 || http && http >= 500 ? '后续回合会按设置继续尝试。' :
    failure.fact === 'director-context' ? '' : '可检查故事导演的接口设置。';
  return {
    problem: problemClause(reason) + (http ? '（HTTP ' + http + '）' : '') + '。',
    solution: '本轮已跳过导演规划，主请求沿用原内容。' + advice,
  };
}

export function noticeFailure(report: Readonly<NoticeReplyReport>, redoLabel?: string) {
  const workflow = report.workflowResult === 'error' ? report.workflowStage : undefined;
  const label = stepName(report, workflow);
  const issue = report.settingIssues?.find(issue => issue.blocking && issue.noticeFact);
  const fact = workflow ? report.workflowFailure?.fact : issue?.noticeFact ?? report.failureFact;
  if (fact === 'binding') return {
    channel: undefined,
    title: '对话预设切换未完成',
    detail: `${problemClause(issue?.noticeFact === 'binding' ? issue.problem : failureFacts.binding)}，本轮主请求未发送。`,
    httpStatus: undefined,
  };
  const outcome = workflow ? report.workflowFailure?.outcome : report.outcome;
  const httpStatus = errorHTTP(workflow ? report.workflowFailure?.httpStatus : report.httpStatus);
  if (workflow && fact === 'write-unconfirmed' && (httpStatus || report.workflowFailure?.httpStatus === 0)) {
    const diagnosis = httpStatus ? '酒馆保存回复时返回 HTTP ' + httpStatus : '等待酒馆保存回复时连接中断';
    const action = httpStatus === 401 || httpStatus === 403 ? '请核对酒馆登录状态和保存权限。' :
      httpStatus === 413 ? '请检查酒馆或代理的请求大小限制。' :
      httpStatus === 409 ? '请核对其他设备是否修改了这段对话。' : '请检查酒馆连接和聊天存档。';
    return { channel: workflow, title: label + '保存待确认',
      detail: diagnosis + '，未能确认写入。请先保留当前文字。' + action, httpStatus };
  }
  const delivery = !workflow && !report.noticeLevel ? report.mainTextDelivered : undefined;
  const connection = delivery ? report.retryRoute?.to ?? report.retryRoute?.from : report.retryRoute?.from;
  const limit = workflow ? report.retryRoute?.limitKind : report.limitKind;
  const reason = (!delivery ? report.retryRoute?.setup : undefined) ?? known(failureFacts, fact) ??
    (limit && (outcome === 'quota' || outcome === 'rate-limit') ? limitLabel[limit] : undefined) ?? known(failureOutcomes, outcome) ?? known(failureStatus, httpStatus) ??
    (httpStatus ? '接口回报错误，但未取得可核实的具体原因' : '未取得可核实的失败原因');
  const uncertain = !delivery && !workflow && (report.outcome === 'undelivered' || fact === 'no-response' || fact === 'timeout');
  const stoppedBeforeSending = !workflow && (fact === 'request-format' || fact === 'request-preparation');
  const impact = workflow === 'director' ? '主请求尚未发出。' :
    workflow === 'polisher' && report.workflowFailure?.beforeWrite ? '本轮原文未被覆盖。' :
      delivery ? '已显示的正文保留在当前回复中。' :
      uncertain ? '未收到完整回复，无法确认上游是否收到本轮请求。' :
        stoppedBeforeSending ? '主请求尚未发出。' :
          delivery === false ? report.partialText ? '正文暂存在通知中心，本轮回复尚未显示正文。' : '本轮没有显示正文。' :
          connection ? report.partialText ? '已收到的部分正文仍可查看。' : '本轮未收到可写入的完整回复。' : undefined;
  const recovery = delivery === undefined || uncertain ? undefined : mainRecoveryAction(delivery, httpStatus, fact, outcome);
  const action = recovery ?? (fact === 'connection-settings' || fact === 'connection-address' ?
    '请打开「' + (workflow === 'director' ? '故事导演' : '润色工具') + '」的「接口与调试」，选择连接并测试。' :
    fact === 'director-rules' ? '可在「故事导演」校验当前预设的规划规则，或关闭故事导演后再发送。' :
    fact === 'polisher-prompt' ? '可在「润色工具」为当前角色选用提示词。' :
    fact === 'encoded-output' ? '可在「预设工具」为后续回复切换为原文回复。' :
    fact === 'request-format' ? '可在「预设工具」切换为原文回复后再发送。' :
    fact === 'routing-unavailable' ? '可在「预设工具」为后续请求关闭防路由。' :
    fact === 'host-adapter' ? '可刷新酒馆后再发送。' :
    fact === 'write-unconfirmed' ? '可查看末条回复，核对当前保留的版本。' :
    fact === 'route-settings' ? '请在酒馆的连接方案里核对配置后再试。' :
    connection && (httpStatus === 401 || fact === 'credential') ? '请检查这条连接的密钥' +
      (workflow === 'polisher' && redoLabel ? '，再点「' + redoLabel + '」。' : '后再发送。') :
    connection && outcome === 'quota' ? '请检查该连接的配额或账单，再重试。' :
    connection && httpStatus && httpStatus >= 400 && httpStatus < 500 ? '请核对这条连接的设置后再试。' :
    workflow === 'polisher' && redoLabel && report.workflowFailure?.beforeWrite ? '可使用「' + redoLabel + '」重新处理。' :
    workflow === 'director' && (fact === 'timeout' || fact === 'no-response' ||
      httpStatus === 429 || (httpStatus !== undefined && httpStatus >= 500) ||
      outcome === 'rate-limit' || outcome === 'gateway-timeout' || outcome === 'overloaded') ? '可稍后重新发送。' :
    uncertain ? '可先确认当前对话是否收到回复。' :
    delivery === false ? '可重新生成。' : undefined);
  const http = httpStatus ? `（HTTP ${httpStatus}）` : '';
  return {
    channel: workflow ?? (report.noticeLevel ? undefined : 'main' as const),
    title: uncertain ? '主请求待确认' : fact === 'write-unconfirmed' ? label + '保存待确认' : label + '失败',
    detail: [fact === 'write-unconfirmed' ? label + '写回待确认' : label + (uncertain ? '待确认' : '未完成'),
      (connection ? '「' + connection + '」' : '') + problemClause(reason) + http, problemClause(impact), problemClause(action)].filter(Boolean).join('，') + '。',
    httpStatus,
  };
}

export function noticeRetry(report: Readonly<NoticeReplyReport>) {
  const workflow = report.workflowStage;
  const reason = workflow ? report.workflowRetryReason : report.retryReason;
  const route = report.retryRoute;
  if (!workflow && report.continued && (report.phase === 'continuing' || !report.phase || report.phase === 'retrying')) {
    const impact = report.mainTextDelivered ? '已显示的正文保留在当前回复中' : '本轮回复尚未显示正文';
    const wait = report.phase === 'retrying' ? replyRetryWait(report, Date.now()) : undefined;
    const httpStatus = errorHTTP(report.httpStatus);
    const reason = problemClause(known(failureFacts, report.failureFact) ?? known(failureOutcomes, report.outcome) ?? known(failureStatus, httpStatus));
    const cause = reason && reason + (httpStatus ? '（HTTP ' + httpStatus + '）' : '');
    const action = report.phase === 'retrying' && report.retryReason === 'offline' ? '网络恢复后将从断点自动接写' :
      wait && wait > 0 ? '将在 ' + wait + ' 秒后从断点自动接写' : '正在从断点自动接写';
    return { detail: ['主请求未完成', cause, impact, action].filter(Boolean).join('，') + '。', httpStatus };
  }
  if (route) {
    const cause = problemClause(route.setup ?? known(failureFacts, route.fact) ??
      (route.limitKind ? limitLabel[route.limitKind] : undefined) ?? known(failureOutcomes, route.outcome) ?? known(failureStatus, route.httpStatus) ?? '未完成本轮请求。');
    const http = route.httpStatus ? `（HTTP ${route.httpStatus}）` : '';
    const impact = workflow === 'director' ? '，主请求尚未发出' : workflow === 'polisher' ? '，本轮原文仍在' : '';
    const seconds = replyRetryWait(report, Date.now());
    const why = route.waitSource === 'provider' ? '按接口建议等待，' :
      route.waitSource === 'shared' ? '同一连接正在限流，' : '';
    const when = seconds && seconds > 0 ? why + seconds + ' 秒后' : '正在';
    const target = route.backup ? '用备用连接「' + route.to + '」重试' : route.region ? '在 ' + route.region + ' 重试' : route.changedKey ? '用已选同站凭据重试' : '自动重试';
    const region = route.fromRegion ? '（' + route.fromRegion + '）' : '';
    return { detail: stepName(report, workflow) + '使用的「' + route.from + '」' + region + cause + http + impact + '，' + when + target + '。', httpStatus: route.httpStatus };
  }
  const failure = workflow === 'director' ? report.workflowFailure : undefined;
  const httpStatus = reason === 'offline' ? undefined : errorHTTP(workflow ?
    failure?.httpStatus ?? (workflow === 'director' ? report.directorAPI : report.polisherAPI)?.httpStatus : report.httpStatus);
  const label = problemClause(known(failureFacts, failure?.fact) ?? known(failureOutcomes, failure?.outcome) ??
    (failure ? known(failureStatus, httpStatus) : undefined)) ?? known(retryReasonText, reason);
  const http = httpStatus ? `（HTTP ${httpStatus}）` : '';
  const action = reason === 'offline' ? '系统将在网络恢复后自动重试' : '系统正在自动重试';
  return { detail: [`${stepName(report, workflow)}${label ? '遇到' + (reason === 'offline' ? '网络离线' : label) + http : ''}`, action].join('，') + '。',
    httpStatus: label ? httpStatus : undefined };
}

export function replyProblem(report: Readonly<NoticeReplyReport>, redoLabel?: string) {
  if (report.outcome === 'canceled' || report.workflowResult === 'canceled') return;
  const failure = () => noticeFailure(report, redoLabel);
  const blocking = report.settingIssues?.some(issue => issue.blocking && issue.noticeFact);
  if (report.noticeLevel) {
    if (report.noticeLevel === 'error' || report.settingIssues?.some(issue => issue.blocking))
      return { ...failure(), tone: 'warning' } as const;
    return;
  }
  if (report.workflowResult === 'error')
    return { ...failure(), tone: report.workflowFailure?.fact === 'write-unconfirmed' ? 'warning' : 'error' } as const;
  if (report.outcome === 'undelivered') return { ...failure(), tone: 'warning' } as const;
  if (!['complete', 'unknown', 'suspected-refusal'].includes(report.outcome))
    return { ...failure(), tone: 'error' } as const;
  if (report.outcome === 'unknown' && blocking) return { ...failure(), tone: 'warning' } as const;
  return undefined;
}

// Only the local, non-blocking planning diagnosis belongs in this entry.
// Keep it separate from a subsequent raw model or storage failure.
export function directorSkipNotice(report: Readonly<NoticeReplyReport>) {
  if (!report.noticeFinal || report.notificationId === undefined || report.outcome === 'canceled' ||
    report.workflowResult === 'canceled' || report.noticeLevel) return;
  const skipped = report.settingIssues?.find(item => item.setting === '故事导演' && item.blocking === false);
  if (!skipped) return;
  return { title: '本轮已跳过故事导演', detail: skipped.problem + skipped.solution, tone: 'warning' } as const;
}

export function noticeEvent(report: Readonly<NoticeReplyReport>, showRetries = true, redoLabel?: string) {
  if (!report.noticeFinal || report.notificationId === undefined || report.outcome === 'canceled' || report.workflowResult === 'canceled') return;
  const problem = replyProblem(report, redoLabel);
  if (problem) return {title: problem.title, detail: problem.detail, tone: problem.tone};
  if (report.noticeLevel) return;
  const skipped = directorSkipNotice(report);
  if (skipped) return skipped;
  const retries = showRetries
    ? mainRetryCount(report) + toolRetryCount(report.directorAttempts) + toolRetryCount(report.polisherAttempts)
    : 0;
  if (report.manualWorkflow && report.workflowResult === 'complete') return {
    title: report.manualWorkflow === 'translate' ? '翻译已完成' : '润色已完成',
    detail: retries >= 2 ? `重试 ${retries} 次后已写入末条回复` : '已写入末条回复，可切换原文与处理结果。',
    tone: 'success',
  } as const;
  if (report.outcome === 'complete' && retries >= 2)
    return { title: '本轮回复已恢复', detail: `重试 ${retries} 次后完成，回复已保留。`, tone: 'success' } as const;
  return undefined;
}

export interface ReplyNoticeItem {
  id: string;
  title: string;
  detail?: string;
  tone: 'running' | 'success' | 'warning' | 'error';
  time: number;
  report?: Readonly<NoticeReplyReport>;
  pendingHint?: string;
  gates?: readonly NoticeGate[];
  stored?: { scope: string; id: string; legacy?: boolean };
}

export function replyClock(report: Readonly<ReplyReport>, now: number, pending: boolean, retrying: boolean) {
  const workflow = Boolean(report.workflowStage);
  const startedAt = pending && workflow ? report.workflowStartedAt ?? report.turnStartedAt : report.turnStartedAt;
  const elapsed = startedAt === undefined ? undefined : Math.max(0, (pending ? now : report.turnFinishedAt ?? now) - startedAt);
  const estimateMs = pending && !workflow && !report.directorAttempts && !retrying && !report.continued &&
    !(report.retryRound?.attempt || report.gatewayRetry || report.apologyRetries) &&
    report.phase !== 'applying' ? report.estimateMs : undefined;
  const remaining = estimateMs !== undefined && elapsed !== undefined ? estimateMs - elapsed : undefined;
  return { elapsed, remaining };
}

export function replyRetryWait(report: Readonly<ReplyReport>, now: number) {
  return report.waitingUntil === undefined ? report.waitingSeconds :
    Math.max(0, Math.ceil((report.waitingUntil - now) / 1000));
}
