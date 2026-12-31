// SPDX-License-Identifier: GPL-3.0-or-later
import { hostModule } from './native-host-module';
import { resolveHostCapabilities, type HostVersionSource } from './host-compat';
import { customSettingIdentity, excludedKeys, transferGeneration, yamlObject } from './retry-transfer';
import type { WorkflowConnection, WorkflowStore } from './workflow-settings';
import { inspectReply, readReply } from './reply-reliability';
import { RetryConfigurationError, withIsolatedRetryFetch } from './retry-native-probe';
import { preferGlobal } from './vertex-retry-regions';
import type { NativeRetryConnection } from './retry-routing-engine';
import type { RetryCatalog, RetryScope, RetryScopeSettings, RetryTestResult } from './retry-settings';

type Data = Record<string, unknown>;
type Profile = Data & { id: string; name: string };
type Key = { id: string; label: string; active?: boolean };
interface HostContext {
  mainApi?: string;
  chatCompletionSettings?: Data;
  getChatCompletionModel?(settings?: Data): string;
  getRequestHeaders?(): HeadersInit;
  eventTypes?: Record<string, string>;
  eventSource?: {
    on(type: string, listener: (profile?: Profile | string) => void): void;
    removeListener(type: string, listener: (profile?: Profile | string) => void): void;
  };
  extensionSettings?: { connectionManager?: { profiles?: Profile[]; selectedProfile?: string }; disabledExtensions?: string[] };
  CONNECT_API_MAP?: Record<string, { selected: string; source?: string; type?: string }>;
  getPresetManager?(api: string): { getCompletionPresetByName(name: string): Data | undefined } | undefined;
  textCompletionSettings?: Data;
  getTextGenServer?(type: string): string;
  TextCompletionService?: { createRequestData(input: Data): Data };
  extractMessageFromData?(result: Data, api: string): unknown;
}
type YamlParser = (text: string) => unknown;

type SecretModule = { secret_state: Record<string, Key[] | null>; SECRET_KEYS: Record<string, string> };
type OaiModule = { proxies: { name: string; url: string; password?: string }[]; model_list?: Data[] };
const str = (value: unknown) => typeof value === 'string' ? value : '';
const noPrefs: RetryScopeSettings = { keyRotation: false, backupEnabled: false, keyIds: [], profileIds: [] };
const proxySources = new Set(['claude', 'openai', 'mistralai', 'makersuite', 'vertexai', 'deepseek', 'xai', 'zai', 'moonshot']);
const siteSources = new Set(['custom', 'azure_openai', 'workers_ai', 'zai', 'siliconflow', 'minimax']);
const label = (s: string, fallback: string) => !s || /https?:\/\/|\bBearer\s|\bsk-[a-z\d_-]{10,}|AIza[\w-]{20,}/i.test(s) ? fallback : s;
function root(value: unknown) {
  try {
    const u = new URL(str(value));
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    u.hash = '';
    if (!u.search) u.pathname = u.pathname.replace(/\/+$/, '');
    return u.href;
  } catch { return ''; }
}
function localWithoutKey(profile: Profile, source: string, cfg: Data) {
  if (source !== 'custom' || profile['secret-id']) return false;
  const url = root(cfg.custom_url);
  return !!url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
}

// Omitting secret_id alone tells ST to send the active key. Across 1.14–1.19
// the custom backend applies these headers last. Never forward another site's
// bearer to a keyless local tool. Keep the profile's own explicit headers.
function isolateLocalHeaders(cfg: Data, parse: YamlParser) {
  const raw = str(cfg.custom_include_headers);
  try {
    const headers = raw ? yamlObject(raw, parse) : {};
    const auth = Object.keys(headers).find(name => name.toLowerCase() === 'authorization');
    const value = auth ? headers[auth] : '';
    if (auth) delete headers[auth];
    cfg.custom_include_headers = JSON.stringify({ ...headers, Authorization: value });
  } catch { throw new RetryConfigurationError('无法核对本机连接的自定义请求头，未发送。请检查酒馆的连接设置。'); }
}
function runtime(host: Window) {
  return (host as Window & { SillyTavern?: { getContext(): HostContext } }).SillyTavern?.getContext() ?? {};
}
const src = (ctx: HostContext, p: Profile) => ctx.CONNECT_API_MAP?.[str(p.api)]?.source ?? '';
const isText = (ctx: HostContext, p: Profile) => p.mode === 'tc' || ctx.CONNECT_API_MAP?.[str(p.api)]?.selected === 'textgenerationwebui';
const manager = (ctx: HostContext) => ctx.extensionSettings?.disabledExtensions?.includes('connection-manager') ? undefined : ctx.extensionSettings?.connectionManager;
function selectedProfile(ctx: HostContext) {
  const saved = manager(ctx);
  return saved?.profiles?.find(p => p.id === saved.selectedProfile);
}
function settingsFor(ctx: HostContext, p: Profile) {
  return p.preset ? ctx.getPresetManager?.('openai')?.getCompletionPresetByName(str(p.preset)) ?? {} : {};
}
// Only expose display metadata to the picker. No profile activation, secret reads or requests.
export function workflowProfileChoices(host: Window) {
  const ctx = runtime(host);
  const saved = manager(ctx);
  return (saved?.profiles ?? []).map(p => ({
    id: p.id, name: label(p.name, '已保存的连接'), text: isText(ctx, p), main: p.id === saved?.selectedProfile,
  }));
}
export function watchWorkflowProfiles(host: Window, refresh: (profile?: { id: string } | string) => void) {
  const { eventSource, eventTypes } = runtime(host);
  if (!eventSource?.on || !eventSource.removeListener || !eventTypes) return;
  const events = ['LOADED', 'CREATED', 'UPDATED', 'DELETED'].map(action => eventTypes['CONNECTION_PROFILE_' + action]).filter(Boolean);
  for (const event of events) eventSource.on(event, refresh);
  return () => { for (const event of events) eventSource.removeListener(event, refresh); };
}
export function workflowProfileInfo(host: Window, id: string) {
  const ctx = runtime(host);
  const p = manager(ctx)?.profiles?.find(item => item.id === id);
  if (!p) return;
  const source = src(ctx, p);
  let model = str(p.model);
  if (!model && p.preset && !isText(ctx, p)) {
    try { model = str(ctx.getChatCompletionModel?.({ ...settingsFor(ctx, p), chat_completion_source: source })); }
    catch { /* The profile can still be changed while the host is loading. */ }
  }
  return { name: label(p.name, '已保存的连接'), model: label(model, ''), source, text: isText(ctx, p),
    proxy: !!p.proxy && p.proxy !== 'None' };
}
function site(source: string, cfg: Data) {
  if (source === 'custom') return root(cfg.custom_url);
  if (source === 'azure_openai') return root(cfg.azure_base_url);
  if (source === 'workers_ai') return str(cfg.workers_ai_account_id);
  if (source === 'zai') return cfg.zai_endpoint === 'coding' ? 'zai/coding' : 'zai/common';
  if (source === 'siliconflow' || source === 'minimax') return source + (cfg[source + '_endpoint'] === 'cn' ? '/cn' : '/global');
  return source;
}
function currentFields(ctx: HostContext, body: Data): Data {
  // A native generation already carries the complete endpoint and its credentials.
  // A later change to the live settings must not contribute headers to this snapshot.
  if (body.chat_completion_source) return { ...body };
  const s = ctx.chatCompletionSettings ?? {};
  const source = str(s.chat_completion_source);
  const fields: Data = { chat_completion_source: source, model: body.model ?? ctx.getChatCompletionModel?.(s) };
  for (const k of sourceFields(source)) if (s[k] !== undefined) fields[k] = s[k];
  if (source === 'openrouter') for (const [key, setting] of Object.entries(openRouterFields)) {
    if (s[setting] !== undefined) fields[key] = s[setting];
  }
  if (proxySources.has(source) && s.reverse_proxy) Object.assign(fields, { reverse_proxy: s.reverse_proxy, proxy_password: s.proxy_password });
  return { ...fields, ...body };
}
function sourceFields(source: string): string[] {
  switch (source) {
    case 'custom': return ['custom_url', 'custom_include_headers', 'custom_include_body', 'custom_exclude_body', 'custom_prompt_post_processing'];
    case 'azure_openai': return ['azure_base_url', 'azure_deployment_name', 'azure_api_version'];
    case 'vertexai': return ['vertexai_auth_mode', 'vertexai_express_project_id', 'vertexai_region'];
    case 'workers_ai': return ['workers_ai_account_id'];
    case 'zai': case 'siliconflow': case 'minimax': return [source + '_endpoint'];
    default: return [];
  }
}
const openRouterFields: Record<string, string> = {
  provider: 'openrouter_providers', quantizations: 'openrouter_quantizations', use_fallback: 'openrouter_use_fallback',
  allow_fallbacks: 'openrouter_allow_fallbacks', middleout: 'openrouter_middleout',
};
function profileFields(ctx: HostContext, p: Profile, proxies: OaiModule['proxies']) {
  const source = src(ctx, p);
  const preset = settingsFor(ctx, p);
  const native = ctx.chatCompletionSettings ?? {};
  const model = p.model || (p.preset && ctx.getChatCompletionModel?.({ ...preset, chat_completion_source: source }));
  const cfg: Data = { chat_completion_source: source, model };
  for (const k of sourceFields(source)) if (preset[k] !== undefined) cfg[k] = preset[k];
  const processing = p['prompt-post-processing'] ?? preset.custom_prompt_post_processing;
  if (processing !== undefined) cfg.custom_prompt_post_processing = processing === 'none' ? '' : processing;
  if (source === 'openrouter') for (const [key, setting] of Object.entries(openRouterFields)) {
    const value = preset[setting] ?? native[setting];
    if (value !== undefined) cfg[key] = value;
  }
  if (p['api-url']) {
    if (source === 'custom') cfg.custom_url = p['api-url'];
    if (source === 'vertexai') cfg.vertexai_region = p['api-url'];
    if (['zai', 'siliconflow', 'minimax'].includes(source)) cfg[source + '_endpoint'] = p['api-url'];
  }
  if (source === 'custom') {
    // A profile may apply a preset from another site and then override its URL.
    // Never carry that preset's headers or body overrides to the other site.
    if (!root(cfg.custom_url) || root(cfg.custom_url) !== root(preset.custom_url)) {
      delete cfg.custom_include_headers; delete cfg.custom_include_body; delete cfg.custom_exclude_body;
    }
  }
  if (source === 'vertexai') {
    cfg.vertexai_auth_mode ??= native.vertexai_auth_mode ?? 'express';
    cfg.vertexai_express_project_id ??= native.vertexai_express_project_id;
    cfg.vertexai_region ??= native.vertexai_region;
  }
  if (proxySources.has(source) && p.proxy && p.proxy !== 'None') {
    const proxy = proxies.find(v => v.name === p.proxy);
    if (!proxy) throw new RetryConfigurationError('此连接保存的代理已不可用，请在酒馆连接管理器核对。');
    if (proxy.url) Object.assign(cfg, { reverse_proxy: proxy.url, proxy_password: proxy.password });
  }
  return cfg;
}
function nativeSecrets(secrets: SecretModule | undefined, source: string, fullVertex = false) {
  const bucket = fullVertex ? 'VERTEXAI_SERVICE_ACCOUNT' : source.toUpperCase();
  const entries = secrets?.secret_state?.[secrets.SECRET_KEYS?.[bucket]];
  const all = Array.isArray(entries) ? entries : [];
  // An initialized native state has a null or an array for every known bucket.
  // An absent field also occurs in an uninitialized realm.
  return { all, known: entries === null || Array.isArray(entries), active: all.find(entry => entry.active)?.id };
}

function customAuth(cfg: Data, parse: YamlParser) {
  const headers = str(cfg.custom_include_headers);
  if (cfg.chat_completion_source !== 'custom' || !headers.trim()) return false;
  try {
    return Object.keys(yamlObject(headers, parse)).some(name => /^(?:.*(?:authorization|api[-_]?key|auth[-_]?token|access[-_]?token)|cookie)$/i.test(name));
  } catch { return true; } // Unrecognized header syntax cannot prove which credential the endpoint uses.
}

function listedKeys(e: Env, cfg: Data) {
  const source = str(cfg.chat_completion_source);
  const { active, all, known } = nativeSecrets(e.secrets, source, source === 'vertexai' && cfg.vertexai_auth_mode === 'full');
  if (source === 'vertexai' || cfg.reverse_proxy || customAuth(cfg, e.parse)) return { active, all, known, eligible: [] };
  if (!siteSources.has(source)) return { active, all, known, eligible: all };
  const endpoint = site(source, cfg);
  const refs = new Map<string, Set<string>>();
  for (const p of e.profiles) {
    const id = str(p['secret-id']);
    if (!id || src(e.ctx, p) !== source) continue;
    const preset = settingsFor(e.ctx, p);
    const ownerConfig = { ...preset };
    if (p['api-url']) {
      if (source === 'custom') ownerConfig.custom_url = p['api-url'];
      if (['zai', 'siliconflow', 'minimax'].includes(source)) ownerConfig[source + '_endpoint'] = p['api-url'];
    }
    const owner = site(source, ownerConfig);
    const sites = refs.get(id) ?? new Set<string>();
    sites.add(owner);
    refs.set(id, sites);
  }
  const eligible = all.filter(key => endpoint && refs.get(key.id)?.size === 1 && refs.get(key.id)?.has(endpoint));
  return { active, all, known, eligible };
}

async function environment(host: Window) {
  const api = (host as Window & { SillyTavern?: { libs?: { yaml?: { parse: YamlParser } } } }).SillyTavern;
  // ST 1.14–1.17 save a secret ID on a profile, but their generation backends
  // ignore per-request IDs. Never let them use an unrelated active credential.
  const { activeSecretOnly } = resolveHostCapabilities(host as HostVersionSource);
  const parse: YamlParser = api?.libs?.yaml?.parse ?? JSON.parse;
  const [secrets, openai] = await Promise.all([
    hostModule(host, '/scripts/secrets.js') as Promise<SecretModule | undefined>,
    hostModule(host, '/scripts/openai.js') as Promise<OaiModule | undefined>,
  ]);
  return {
    get ctx() { return runtime(host); },
    get profiles() { return manager(runtime(host))?.profiles ?? []; },
    get proxies() { return openai?.proxies ?? []; },
    get models() { return openai?.model_list; },
    secrets, parse, nativeYaml: typeof api?.libs?.yaml?.parse === 'function',
    activeSecretOnly,
  };
}
type Env = Awaited<ReturnType<typeof environment>>;
const activeKeyAdvice = '此版本酒馆只能使用当前启用的密钥。请在酒馆启用这条连接的密钥，或选择其他连接。';
function currentProfile(e: Env, scope: RetryScope, cfg: Data) {
  if (scope !== 'main') return;
  const p = selectedProfile(e.ctx);
  if (!p || src(e.ctx, p) !== cfg.chat_completion_source || p.model && cfg.model !== p.model) return;
  const source = str(cfg.chat_completion_source);
  try {
    const saved = profileFields(e.ctx, p, e.proxies);
    if (site(source, saved) !== site(source, cfg) || str(saved.reverse_proxy) !== str(cfg.reverse_proxy) ||
      str(saved.proxy_password) !== str(cfg.proxy_password) ||
      sourceFields(source).some(field => field !== 'custom_url' && str(saved[field]) !== str(cfg[field]))) return;
  } catch { return; }
  const savedKey = str(p['secret-id']);
  if (savedKey && savedKey !== (cfg.secret_id || listedKeys(e, cfg).active)) return;
  return p;
}
function currentChoice(scope: RetryScope, cfg: Data, p?: Profile) {
  const scopeName = { main: '当前主 API', director: '故事导演当前连接', polisher: '润色工具当前连接' }[scope];
  return { id: p?.id ?? '@current', name: label(str(p?.name), label(str(cfg.model), scopeName)) };
}
export async function retryCatalog(host: Window, scope: RetryScope, store?: WorkflowStore): Promise<RetryCatalog> {
  const e = await environment(host);
  let profileId: string | undefined, selected: Profile | undefined, cfg: Data;
  try {
    const config = scope === 'main' ? undefined : store?.connection(scope);
    profileId = config?.profileId;
    selected = scope === 'main' ? selectedProfile(e.ctx) : profileId ? e.profiles.find(p => p.id === profileId) : undefined;
    cfg = scope === 'main' ? currentFields(e.ctx, {}) : selected ? profileFields(e.ctx, selected, e.proxies) : {};
  }
  catch { cfg = {}; } // An incomplete current endpoint cannot prevent selecting saved profiles.
  const textMain = scope === 'main' && e.ctx.mainApi === 'textgenerationwebui';
  // A profile is the player's selected UI entry even if its settings have been edited.
  // Only makeRoute uses strict request identity for transport and deduplication.
  const shown = selected && isText(e.ctx, selected) === textMain ? selected : undefined;
  const current = scope !== 'main' && !profileId ? { id: '@current', name: '尚未选择 API' } :
    profileId && !shown ? { id: profileId, name: '连接不可用，请在「接口与调试」重新选择' } :
    textMain ? { id: shown?.id ?? '@current', name: label(str(shown?.name), '当前文本补全连接') } :
    currentChoice(scope, cfg, shown);
  const keys = listedKeys(e, cfg);
  let keyNote: string | undefined;
  if (textMain) keyNote = '文本补全使用此连接的原生凭据。';
  else if (cfg.reverse_proxy) keyNote = '此连接使用代理保存的凭据。';
  else if (cfg.chat_completion_source === 'vertexai') keyNote = '使用当前 Google 凭据，自动重试时会尝试模型支持的区域。';
  else if (customAuth(cfg, e.parse)) keyNote = '此连接使用自定义认证头。';
  else if (!keys.known) keyNote = '酒馆的凭据目录暂不可用。';
  else if (e.activeSecretOnly) keyNote = '此版本酒馆只能使用当前启用的密钥。';
  const profiles = e.profiles.map(p => ({
    id: p.id, name: label(p.name, '已保存的连接') + (isText(e.ctx, p) ? ' · 文本补全' : ''),
  }));
  return { current, profiles, keyNote,
    prepareTest(id) {
      // Capture only the selected route when testing starts. Never queue a raw key or a request.
      id ??= profileId;
      let expected: string | undefined;
      try {
        if (id) expected = probeRoute(e, id);
      } catch (error) {
        const summary = error instanceof RetryConfigurationError ? error.message : '无法确认这条连接，测试未发送。请核对连接方案。';
        return async () => ({ ok: false, summary });
      }
      return signal => testRetryConnection(host, scope, id, signal, store, e, expected);
    },
    keys: (textMain || e.activeSecretOnly ? [] : keys.eligible).map(key => ({ id: key.id, name: label(key.label, '已保存的密钥') })),
  };
}

function unavailable(id: string, name: string, reason: string): NativeRetryConnection {
  return { id, name, identity: 'unavailable:' + id, model: '', source: '', native: true, keys: [], build() { throw new RetryConfigurationError(reason); } };
}
function makeRoute(e: Env, scope: RetryScope, first: Data, prefs: RetryScopeSettings, p?: Profile, probe = false, primaryProfile = false): NativeRetryConnection {
  const current = !p;
  const choice = p ? { id: p.id, name: label(p.name, '备用连接') } : currentChoice(scope, first, currentProfile(e, scope, first));
  const cfg = p && !primaryProfile ? profileFields(e.ctx, p, e.proxies) : first;
  const source = str(cfg.chat_completion_source);
  const model = str(cfg.model);
  const keys = listedKeys(e, cfg);
  const usesSecret = !cfg.reverse_proxy;
  const saved = p ? str(p['secret-id']) : str(first.secret_id);
  const local = scope !== 'main' && p && localWithoutKey(p, source, cfg);
  const initialKey = !usesSecret || local ? undefined : saved || keys.active;
  if (p) {
    if (usesSecret && !local && !keys.known && (saved || siteSources.has(source))) return unavailable(p.id, choice.name, '暂未取得该连接的凭据归属，未向这个站点发送。');
    if (isText(e.ctx, p) || !source) return unavailable(p.id, choice.name, '此方案不能原样承接聊天补全回合。');
    if (!model || !site(source, cfg)) return unavailable(p.id, choice.name, '此方案缺少可确认的模型或接口地址，请核对连接设置。');
    if (usesSecret && saved && !keys.all.some(k => k.id === saved)) return unavailable(p.id, choice.name, '此连接保存的密钥已不可用。');
    if (source === 'vertexai' && saved && saved !== keys.active)
      return unavailable(p.id, choice.name, '此 Vertex 方案指定的凭据与酒馆当前凭据不同，本次无法使用该方案。');
    if (usesSecret && !saved && !local && siteSources.has(source) && keys.active && !keys.eligible.some(k => k.id === keys.active) &&
      !(site(source, e.ctx.chatCompletionSettings ?? {}) === site(source, cfg) && e.ctx.chatCompletionSettings?.chat_completion_source === source))
      return unavailable(p.id, choice.name, '无法确认这条连接使用哪把密钥，请在酒馆为这个连接方案保存对应密钥。');
  }
  const regional = source === 'vertexai' && !cfg.reverse_proxy;
  const expressGlobal = cfg.vertexai_auth_mode !== 'full' && !cfg.vertexai_express_project_id;
  const region = regional ? preferGlobal(cfg, prefs.vertexPolicy) ? 'global' : str(cfg.vertexai_region) || 'us-central1' : undefined;
  const endpoint = site(source, cfg);
  const customIdentity = (kind: 'body' | 'exclude' | 'headers', value: unknown) =>
    source === 'custom' ? customSettingIdentity(kind, value, e.parse, e.nativeYaml) : null;
  const nativeIdentity = JSON.stringify([source, endpoint, str(cfg.reverse_proxy), cfg.vertexai_auth_mode, cfg.vertexai_express_project_id,
    cfg.azure_deployment_name, cfg.azure_api_version, cfg.zai_endpoint, cfg.siliconflow_endpoint, cfg.minimax_endpoint,
    cfg.reverse_proxy ? cfg.proxy_password : null, customIdentity('body', cfg.custom_include_body), customIdentity('exclude', cfg.custom_exclude_body),
    customIdentity('headers', cfg.custom_include_headers), str(cfg.custom_prompt_post_processing),
    cfg.provider, cfg.quantizations, cfg.use_fallback, cfg.allow_fallbacks, cfg.middleout]);
  const active = e.ctx.chatCompletionSettings ?? {};
  const hasModelDirectory = active.chat_completion_source === source && site(source, active) === endpoint &&
    (!proxySources.has(source) || str(active.reverse_proxy) === str(cfg.reverse_proxy)) &&
    (source !== 'vertexai' || active.vertexai_region === cfg.vertexai_region && active.vertexai_express_project_id === cfg.vertexai_express_project_id) &&
    (source !== 'azure_openai' || active.azure_deployment_name === cfg.azure_deployment_name && active.azure_api_version === cfg.azure_api_version);
  return {
    ...choice, identity: nativeIdentity, nativeIdentity, source, model, native: true, region, regionalMode: regional ? (expressGlobal ? 'express-global' : 'standard') : undefined,
    regions: regional && prefs.vertexPolicy === 'native' ? [] : undefined,
    loadedModel: hasModelDirectory ? e.models?.find(item => item.id === model) : undefined,
    initialKey, keys: prefs.keyRotation && !e.activeSecretOnly ? keys.eligible.filter(key => key.id !== initialKey).map(key => key.id) : [],
    build(body, key, location) {
      if (p) {
        const live = e.profiles.find(profile => profile.id === p.id);
        if (!live) throw new RetryConfigurationError('此连接方案已移除，请重新选择。');
        const liveFields = profileFields(e.ctx, live, e.proxies);
        if (JSON.stringify(liveFields) !== JSON.stringify(cfg) || str(live['secret-id']) !== saved) {
          throw new RetryConfigurationError('此连接的设置已变化，请核对后再使用。');
        }
      }
      const liveKeys = nativeSecrets(e.secrets, source, source === 'vertexai' && cfg.vertexai_auth_mode === 'full');
      if (usesSecret && e.activeSecretOnly && key && key !== liveKeys.active) throw new RetryConfigurationError(activeKeyAdvice);
      if (usesSecret && key && e.secrets && !liveKeys.all.some(entry => entry.id === key)) {
        throw new RetryConfigurationError('此连接保存的凭据已移除。请检查酒馆的凭据设置。');
      }
      if (usesSecret && source === 'vertexai' && e.secrets && key !== liveKeys.active) {
        throw new RetryConfigurationError('当前 Vertex 凭据已变化。请核对正在使用的 Google 凭据。');
      }
      if (key && key !== initialKey && !listedKeys(e, cfg).eligible.some(entry => entry.id === key)) {
        throw new RetryConfigurationError('现在无法确认此凭据属于当前端点。请核对连接与凭据。');
      }
      if (usesSecret && !local && siteSources.has(source) && !saved) {
        const live = e.ctx.chatCompletionSettings ?? {};
        const sameEndpoint = source === live.chat_completion_source && site(source, live) === endpoint;
        const pinned = key ?? liveKeys.active;
        if (pinned && !sameEndpoint && !listedKeys(e, cfg).eligible.some(entry => entry.id === pinned)) {
          throw new RetryConfigurationError('无法确认这条连接使用哪把密钥，请在酒馆为这个连接方案保存对应密钥。');
        }
        if (!liveKeys.known && !sameEndpoint) throw new RetryConfigurationError('暂未取得该连接的凭据归属，未向这个站点发送。');
      }
      if (p && source === 'custom' && !probe) verifyCustomTransfer(cfg, body, e.parse);
      const sameEndpoint = source === first.chat_completion_source && site(source, first) === endpoint &&
        str(first.reverse_proxy) === str(cfg.reverse_proxy);
      const input = primaryProfile && cfg.custom_prompt_post_processing !== undefined ?
        { ...body, custom_prompt_post_processing: cfg.custom_prompt_post_processing } : body;
      const routed = probe ? { ...cfg } : current ? { ...body } :
        transferGeneration(input, first, cfg, sameEndpoint, scope !== 'main', e.parse);
      if (source === 'claude' && first.chat_completion_source === 'claude' && Object.hasOwn(body, 'assistant_prefill')) {
        routed.assistant_prefill = body.assistant_prefill;
      }
      if (key && source !== 'vertexai' && usesSecret) routed.secret_id = key;
      if (local && !key) isolateLocalHeaders(routed, e.parse);
      if (regional && location) routed.vertexai_region = location;
      return routed;
    }
  };
}
export async function resolveRetryRoutes(host: Window, scope: RetryScope, body: Data, prefs: RetryScopeSettings = noPrefs,
  store?: WorkflowStore, captured?: WorkflowConnection) {
  const config = scope === 'main' ? undefined : captured ?? store?.connection(scope);
  const e = await environment(host);
  let first: Data = {};
  let current: NativeRetryConnection;
  if (config?.profileId) {
    const id = config.profileId;
    const p = e.profiles.find(profile => profile.id === id);
    if (!p) current = unavailable(id, '已失效的连接', '酒馆中找不到已选连接，请在「接口与调试」重新选择。');
    else try {
      first = profileFields(e.ctx, p, e.proxies);
      current = makeRoute(e, scope, first, prefs, p, false, true);
    } catch (error) {
      current = unavailable(id, label(p.name, '已选连接'), error instanceof RetryConfigurationError ? error.message :
        '未能读取已选连接，请在酒馆的连接管理器中核对设置。');
    }
  } else if (scope !== 'main') {
    current = unavailable('@current', '尚未选择 API', '请在「接口与调试」选择 API。');
  } else {
    first = currentFields(e.ctx, body);
    current = makeRoute(e, scope, first, prefs);
  }
  const routes = [current];
  if (prefs.backupEnabled) for (const id of prefs.profileIds) {
    if (id === current.id) continue;
    const p = e.profiles.find(v => v.id === id);
    if (!p) { routes.push(unavailable(id, '已失效的连接', '此连接方案已移除。')); continue; }
    try { routes.push(makeRoute(e, scope, first, prefs, p)); }
    catch { routes.push(unavailable(id, label(p.name, '备用连接'), '此连接的设置不完整，请核对其接口或代理。')); }
  }
  return routes;
}

function probeFailure(reply: ReturnType<typeof inspectReply>, status: number) {
  const code = reply.metadata.httpStatus ?? (status >= 400 ? status : undefined);
  const suffix = code ? '（HTTP ' + code + '）' : '';
  if (reply.outcome === 'quota') return '接口报告额度或账单受限' + suffix + '，请查看这条连接的可用额度。';
  if (reply.invalidCredential || code === 401) return '认证失败' + suffix + '，请核对这条连接使用的凭据。';
  if (code === 403) return '接口拒绝访问' + suffix + '，请核对这个模型的访问权限。';
  if (reply.outcome === 'rate-limit' || code === 429) return '接口正在限流' + suffix + '，请稍后再测这条连接。';
  if (code === 404 || reply.regionUnavailable) return '接口未找到请求的资源' + suffix + '，请核对模型和接口设置。';
  if ((code && code >= 500) || reply.outcome === 'overloaded') return '服务端暂时无法完成请求' + suffix + '，可稍后再测。';
  if (code || reply.flattenedRejection) return '接口拒绝了测试请求' + suffix + '，请核对这条连接的接口与模型。';
  return '已收到响应，但没有可确认的模型回复，可核对接口和模型后再测。';
}

const probePrompt = 'Reply OK.';
const probeMessages = [{ role: 'user', content: probePrompt }];
const probeLimit = 16;

// Use the native YAML parser. Keep provider-specific routing and inference parameters,
// replacing prompt-bearing fields with our isolated probe, even inside vendor wrappers.
const privateProbeFields = new Set([
  'messages', 'message', 'prompt', 'prompts', 'system', 'system_instruction', 'systeminstruction', 'instructions',
  'tools', 'tool_choice', 'functions', 'function_call', 'contents', 'content', 'input', 'history', 'chat_history',
  'response_format', 'json_schema', 'examples', 'world_info', 'stop', 'stopping_strings',
]);
function verifyCustomTransfer(cfg: Data, body: Data, parse: YamlParser) {
  const include = str(cfg.custom_include_body), exclude = str(cfg.custom_exclude_body);
  if (!include && !exclude) return;
  let overrides: Data, removed: unknown[];
  try {
    overrides = include ? yamlObject(include, parse) : {};
    removed = excludedKeys(exclude, parse);
  } catch { return; } // SillyTavern ignores malformed custom YAML.
  const guarded = ['messages', 'prompt', 'tools', 'tool_choice', 'functions', 'function_call',
    'model', 'stream', 'response_format', 'json_schema', 'parallel_tool_calls'];
  for (const field of guarded) {
    const expected = field === 'model' ? cfg.model : body[field];
    if (expected !== undefined && removed.includes(field) ||
      Object.hasOwn(overrides, field) && JSON.stringify(overrides[field]) !== JSON.stringify(expected)) {
      throw new RetryConfigurationError('此连接的自定义请求参数会改写本轮消息、模型或工具设置，请核对方案。');
    }
  }
}

function stripProbeContent(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripProbeContent);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !privateProbeFields.has(key.toLowerCase()) && !/(?:^|_)(?:prompt|instructions?|messages?)(?:_|$)/i.test(key))
    .map(([key, item]) => [key, stripProbeContent(item)]));
}
function prepareProbeBody(cfg: Data, parse: YamlParser) {
  const output: Data = { ...cfg, messages: probeMessages, stream: false, n: 1 };
  if (/^(?:o[134](?:-|$)|gpt-5(?:-|$))/i.test(str(cfg.model))) output.max_completion_tokens = probeLimit;
  else output.max_tokens = probeLimit;
  const include = str(cfg.custom_include_body);
  const exclude = str(cfg.custom_exclude_body);
  if (cfg.chat_completion_source !== 'custom' || !include && !exclude) return output;
  try {
    if (include) {
      const configured = yamlObject(include, parse);
      const extra = stripProbeContent(configured) as Data;
      for (const key of ['model', 'stream', 'n', 'max_tokens', 'max_completion_tokens']) delete extra[key];
      if (Object.hasOwn(configured, 'max_completion_tokens')) {
        delete output.max_tokens;
        output.max_completion_tokens = probeLimit;
      }
      output.custom_include_body = JSON.stringify(extra);
    }
    if (exclude) {
      const keys = excludedKeys(exclude, parse);
      // If the connection intentionally excludes a token parameter, keep that omission.
      output.custom_exclude_body = JSON.stringify(keys.filter(key => typeof key === 'string' && !['messages', 'prompt', 'model'].includes(key)));
    }
  } catch {
    throw new RetryConfigurationError('无法解析此连接的自定义请求参数，测试未发送。请核对连接预设。');
  }
  return output;
}
function textTarget(e: Env, p?: Profile) {
  const ctx = e.ctx;
  const type = p ? ctx.CONNECT_API_MAP?.[str(p.api)]?.type : str(ctx.textCompletionSettings?.type);
  if (!type) throw new RetryConfigurationError('无法确定文本补全的接口类型，请核对连接方案。');
  const nativeServer = ctx.getTextGenServer?.(type);
  const server = str(p?.['api-url']) || nativeServer;
  if (!server) throw new RetryConfigurationError('此文本补全连接没有可用的接口地址。');
  const { all, active, known } = nativeSecrets(e.secrets, type);
  const saved = str(p?.['secret-id']);
  const fixedServers = ['featherless', 'mancer', 'togetherai', 'infermaticai', 'dreamgen', 'openrouter'];
  if (p && !fixedServers.includes(type) && !known && (saved || root(server) !== root(nativeServer))) {
    throw new RetryConfigurationError('暂未取得该连接的凭据归属，测试未发送。');
  }
  if (saved && !all.some(entry => entry.id === saved)) throw new RetryConfigurationError('此连接保存的凭据已不可用。请检查酒馆的凭据设置。');
  if (saved && e.activeSecretOnly && saved !== active) throw new RetryConfigurationError(activeKeyAdvice);
  if (p && saved && !p['api-url'] && !fixedServers.includes(type) && saved !== active) {
    throw new RetryConfigurationError('此方案没有保存可核对的接口地址。请在酒馆连接管理中保存接口地址。');
  }
  if (p && active && !saved && root(server) !== root(nativeServer)) {
    const owners = e.profiles.filter(other => e.ctx.CONNECT_API_MAP?.[str(other.api)]?.type === type && other['secret-id'] === active)
      .map(other => root(other['api-url']));
    if (!owners.length || owners.some(owner => owner !== root(server))) {
      throw new RetryConfigurationError('无法确认这条连接的凭据属于该端点。请为这个连接方案保存对应凭据。');
    }
  }
  return { type, server, key: saved || active };
}
function probeRoute(e: Env, id: string) {
  const p = e.profiles.find(profile => profile.id === id);
  if (!p) throw new RetryConfigurationError('此连接方案已移除，请重新选择。');
  if (isText(e.ctx, p)) return JSON.stringify(['text', textTarget(e, p), str(p.model)]);
  const cfg = profileFields(e.ctx, p, e.proxies);
  const key = cfg.reverse_proxy ? undefined : str(p['secret-id']) || listedKeys(e, cfg).active;
  return JSON.stringify(['chat', cfg, key]);
}

export async function testRetryConnection(host: Window, scope: RetryScope, profileId: string | undefined,
  signal: AbortSignal, store?: WorkflowStore, loaded?: Env, expected?: string): Promise<RetryTestResult> {
  let response: Response | undefined;
  let sent = false;
  let localNoKey = false;
  try {
    signal.throwIfAborted();
    if (scope !== 'main') profileId ??= store?.connection(scope).profileId;
    if (!profileId && scope !== 'main') throw new RetryConfigurationError('请在「接口与调试」选择 API。');
    const e = loaded ?? await environment(host);
    signal.throwIfAborted();
    if (profileId && expected && probeRoute(e, profileId) !== expected) {
      throw new RetryConfigurationError('排队期间连接已变化，本次未发送。请核对后再测。');
    }
    const p = profileId ? e.profiles.find(v => v.id === profileId) : undefined;
    if (profileId && !p) throw new RetryConfigurationError('此连接方案已移除，请重新选择。');
    const text = p ? isText(e.ctx, p) : scope === 'main' && e.ctx.mainApi === 'textgenerationwebui';
    let payload: Data;
    let url = '/api/backends/chat-completions/generate';
    if (text) {
      const { type, server, key } = textTarget(e, p);
      const service = e.ctx.TextCompletionService;
      if (!service) throw new RetryConfigurationError('酒馆文本补全服务暂不可用，请核对这条连接。');
      url = '/api/backends/text-completions/generate';
      let model = str(p?.model);
      if (!p) {
        const module = await hostModule(host, '/scripts/textgen-settings.js') as { getTextGenModel(settings?: Data): string } | undefined;
        if (!module) throw new RetryConfigurationError('无法读取文本补全的当前模型，测试未发送。');
        model = str(module.getTextGenModel(e.ctx.textCompletionSettings));
      }
      payload = service.createRequestData({
        prompt: probePrompt, max_tokens: probeLimit, stream: false,
        api_type: type, api_server: server, model: model || undefined, secret_id: key
      });
    } else {
      if (!p && e.ctx.mainApi !== 'openai') throw new RetryConfigurationError('当前接口没有可独立执行的聊天补全测试。请核对酒馆的连接类型。');
      const current = p ? {} : currentFields(e.ctx, {});
      const route = makeRoute(e, scope, current, noPrefs, p, true);
      const fields = await route.build(current, route.initialKey, route.region);
      localNoKey = scope !== 'main' && !!p && localWithoutKey(p, route.source, fields);
      payload = prepareProbeBody(fields, e.parse);
    }
    const headers = e.ctx.getRequestHeaders?.();
    if (!headers) throw new RetryConfigurationError('暂未取得酒馆请求凭据，测试未发送。请重新打开酒馆再测。');
    signal.throwIfAborted();
    sent = true;
    response = await withIsolatedRetryFetch(host, url, { method: 'POST', credentials: 'same-origin', headers, signal, body: JSON.stringify(payload) });
    const wire = await readReply(response, response.headers.get('content-type')?.includes('text/event-stream') === true, undefined, { signal });
    signal.throwIfAborted();
    const result = inspectReply(wire, response);
    const ok = response.ok && !wire.broken && wire.complete && !wire.packets.some(packet => packet.error) &&
      (text ? wire.packets.some(packet => str(e.ctx.extractMessageFromData?.(packet, 'textgenerationwebui')).trim()) :
        result.visible && ['complete', 'unknown', 'length'].includes(result.outcome));
    if (!ok && localNoKey && (result.invalidCredential || (result.metadata.httpStatus ?? response.status) === 401))
      return { ok: false, summary: '本机接口要求认证。请在酒馆连接管理器中给这条连接绑定密钥，再测试。' };
    return ok ? { ok: true, summary: '已收到模型回复。' } : { ok: false, summary: probeFailure(result, response.status) };
  } catch (error) {
    if (signal.aborted) return { ok: false, summary: '已取消测试。' };
    if (error instanceof RetryConfigurationError) return { ok: false, summary: error.message };
    return {
      ok: false, summary: response ? '已收到接口响应，但未能完整读取模型回复，请核对接口后再测。' :
        sent ? '未收到接口响应，请核对连接状态后再测。' : '未能取得这条连接的设置，测试未发送。请核对连接方案。'
    };
  }
}
