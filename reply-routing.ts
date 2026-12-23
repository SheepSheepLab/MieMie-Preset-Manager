// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ReplyReport, SettingIssue } from './reply-reliability';

type Comparison = 'match' | 'different' | 'unknown';
export type RoutingVerification = { model: Comparison; provider?: Comparison };
type RoutingRequest = { routing: NonNullable<ReplyReport['routing']>; providers: string[]; issues: SettingIssue[] };

const opaqueName = /^(?:auto|router|default|unknown|any|best|proxy|load[-_]?balance)$/;
const openRouterSelector = /^(?:openrouter\/(?:auto|bodybuilder|free)(?=$|:)|(?:[^\s]+)?@preset\/|~)/;
const revision = /-(?:(?:20\d{2}-)?(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|20\d{6}|0\d{2})$/;
const geminiLatest = /^gemini-(pro|flash(?:-lite)?)-latest$/;
const geminiFamily = /^gemini-(?:[\d.]+-)?(pro|flash-lite|flash)(?:-|$)/;
const googleProvider = /^google-(?:vertex|ai-studio)(?:\/|$)/;
const routeIssue = (problem: string, solution: string): SettingIssue => ({ setting: '防路由', problem, solution });

function modelId(value?: string) {
  const normalized = value?.trim().toLowerCase()
    .replace(/^(?:projects\/[^/]+\/locations\/[^/]+\/)?publishers\/google\/models\//, 'google/')
    .replace(/^models\//, '')
    .replace(/:(?:nitro|floor|exacto|online|free|extended|thinking)$/, '');
  if (!normalized || openRouterSelector.test(normalized) ||
      !/^(?:[a-z\d][\w.-]*\/)?[a-z\d][\w.-]*$/.test(normalized)) return;
  const parts = normalized.split('/');
  const name = parts.at(-1)!;
  if (opaqueName.test(name)) return;
  return { name: name.replace(/-latest$/, ''), publisher: parts.length > 1 ? parts[0] : undefined,
    latestGeminiFamily: geminiLatest.exec(name)?.[1] };
}

function compareModels(requested?: string, reported?: string): Comparison {
  const from = modelId(requested), to = modelId(reported);
  if (!from || !to) return 'unknown';
  if (from.publisher && to.publisher && from.publisher !== to.publisher) return 'different';
  if (from.latestGeminiFamily && !to.latestGeminiFamily)
    return geminiFamily.exec(to.name)?.[1] === from.latestGeminiFamily ? 'match' : 'different';
  if (to.latestGeminiFamily) return 'unknown';
  if (from.name === to.name || from.name === to.name.replace(revision, '') ||
      to.name === from.name.replace(revision, '')) return 'match';
  return 'different';
}

function providerId(value: string) {
  return value.trim().toLowerCase().replace(/\s*\/\s*/g, '/').replace(/[\s_]+/g, '-')
    .replace(/^microsoft-azure(?=\/|$)/, 'azure');
}

function compareProviders(selected: readonly string[], reported?: string): Comparison {
  const observed = reported ? providerId(reported) : '';
  if (!observed || opaqueName.test(observed) || observed === 'openrouter') return 'unknown';
  const providers = selected.map(providerId);
  if (providers.some(provider => provider === observed || observed.startsWith(provider + '/'))) return 'match';
  // A display name may identify the provider while omitting its endpoint suffix.
  if (providers.some(provider => provider.startsWith(observed + '/'))) return 'unknown';
  // Older SillyTavern versions and OpenRouter replies can use the bare name Google.
  if ((observed === 'google' && providers.some(provider => googleProvider.test(provider))) ||
      (providers.includes('google') && googleProvider.test(observed))) return 'unknown';
  return 'different';
}

export function inspectRoutingRequest(source: string, request: Record<string, unknown>): RoutingRequest {
  const issues: SettingIssue[] = [];
  const providers = source === 'openrouter' && Array.isArray(request.provider) ? request.provider
    .filter((provider): provider is string => typeof provider === 'string' && Boolean(provider.trim()))
    .map(provider => provider.trim()) : [];
  const routing = source !== 'openrouter' ? 'unsupported' : providers.length ? 'applied' : 'choose-provider';
  if (routing === 'unsupported') {
    issues.push(routeIssue('当前连接不是酒馆的 OpenRouter 直连，本轮按现有路由发送，并核对上游回报的模型。',
      '需要限制 OpenRouter 供应商时，请选用酒馆的 OpenRouter 连接并选择供应商。'));
    return { routing, providers, issues };
  }
  if (routing === 'choose-provider')
    issues.push(routeIssue('酒馆尚未选定 OpenRouter 供应商，本轮按现有路由发送。',
      '在酒馆的 OpenRouter 连接设置里选择至少一家供应商，或关闭【防路由】。'));
  if (request.use_fallback === true || request.route === 'fallback' ||
      (Array.isArray(request.models) && request.models.some(model => typeof model === 'string' && model.trim() && model !== request.model))) {
    issues.push(routeIssue('本轮请求启用了备用路由或包含候选模型，仍可能使用其他模型。',
      '需要固定模型时，请在酒馆的 OpenRouter 连接设置关闭【允许后备模型】，并检查所选预设是否配置了其他候选模型。'));
  }
  if (typeof request.model === 'string' && openRouterSelector.test(request.model.trim().toLowerCase()))
    issues.push(routeIssue('本轮使用 OpenRouter 的动态模型选择，具体模型由上游解析。',
      '需要固定模型时，请在酒馆选择具体的模型名称。'));
  return { routing, providers, issues };
}

export function verifyReplyRouting(report: Pick<ReplyReport, 'requestedModel' | 'reportedModel' | 'reportedVersion' | 'reportedProvider'>,
  providers: readonly string[]) {
  // Gemini may return a concrete model ID in modelVersion alongside the requested alias in model.
  const version = modelId(report.reportedVersion);
  const reported = version?.name.startsWith('gemini-') ? report.reportedVersion : report.reportedModel;
  const model = compareModels(report.requestedModel, reported);
  const provider = providers.length ? compareProviders(providers, report.reportedProvider) : undefined;
  const verification: RoutingVerification = { model, provider };
  const issues: SettingIssue[] = [];
  if (model === 'different')
    issues.push(routeIssue(`本轮请求「${report.requestedModel}」，接口回报「${reported}」。`,
      '核对酒馆选中的模型与接口的生成记录。若使用反代，请检查它是否配置了模型映射或后备模型。'));
  if (provider === 'different')
    issues.push(routeIssue(`接口回报的供应商「${report.reportedProvider}」不在本轮已选供应商名单中。`,
      '请对照 OpenRouter 的生成记录和酒馆已选供应商。若使用私有端点，也请检查账户中的私有路由配置。'));
  return { verification, issues };
}
