// Copyright (C) 2026 louisSSR
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

import { bounded, readRetryAfter } from './async-scope';
import { NativePresetDraftError, NativePresetSaveRejectedError, type CatalogImport, type LoadedPresetView, type PresetAdapter, type PresetSelectionScope, type RawPreset,
  type SettingsReadScope, type Snapshot, type SourcePreset } from './contracts';
import { validatePreset } from './model';
import { PARAMETER_DEFAULTS } from './preset-parameters';
import { hostModule } from './native-host-module';
import { sameMigrationSource } from './migration-model';
import { automaticRegexDisplay, type RegexDisplayContext } from './automatic-regex-display';
import { attachPresetRegex } from './preset-regex';
import { resolveHostCapabilities, SUPPORTED_CLASSIC_RANGE, type HostVersionSource } from './host-compat';

type Data = Record<string, unknown>;
type Listener = (...args: unknown[]) => void;
interface NativeManager {
  getAllPresets?(): string[];
  getSelectedPresetName(): string;
  findPreset(name: string): unknown;
  getCompletionPresetByName(name: string): unknown;
  getPresetList(): { presets: unknown[]; preset_names: Record<string, number>; settings: Data };
  savePreset(name: string, raw: RawPreset, options: { skipUpdate: boolean }): Promise<void>;
  // 1.18 returns void; 1.19 additionally returns the native application promise.
  selectPreset(value: unknown): void | Promise<void>;
  updateList(name: string, raw: RawPreset): void;
  deletePreset(name?: string): Promise<boolean>;
}
interface NativeContext {
  getPresetManager(api: string): NativeManager;
  getRequestHeaders(): HeadersInit;
  chatCompletionSettings: Data;
  saveSettingsDebounced?(): void;
  extensionSettings?: Data;
  eventTypes: Record<string, string>;
  eventSource: { on(event: string, listener: Listener): void; removeListener(event: string, listener: Listener): void;
    events?: Record<string, unknown[]>; emit?(event: string, ...args: unknown[]): Promise<unknown> };
}
type Host = Window & {
  jQuery?(selector: string): {
    prop(key: string, value: unknown): unknown;
    val(value: unknown): unknown;
    trigger(event: string, options: { source: string }): unknown;
  };
  toastr?: { info: (...args: unknown[]) => unknown; error?: (...args: unknown[]) => unknown };
  __TAURITAVERN_HOST__?: unknown;
  __TAURI_INTERNALS__?: { invoke?: unknown };
  __TAURITAVERN__?: { invoke?: { safeInvoke?(command: 'preset_exists', args: { name: string; apiId: 'openai' }): Promise<unknown> } };
  SillyTavern?: { getContext(): NativeContext };
  TavernHelper?: {
    builtin?: { promptManager?: {
      configuration?: { promptOrder?: { strategy?: string; dummyId?: number } };
      serviceSettings?: Data;
      updateQuickEdit?(id: string, prompt: Data): unknown;
      sanitizeServiceSettings?(): void;
      renderDebounced?(): void;
      ensureAgentPromptOrderReferences?: unknown;
      normalizeAgentPromptMarkerDefinitions?: unknown;
    } };
  };
};

// Complete default-object fingerprints from chatCompletionDefaultPrompts in the
// pinned 1.18.0 / 1.19.0 PromptManager.js (identical in both). Only exact native
// missing-prompt supplements are projections; an identifier alone is not proof.
const builtinDefaults: Record<string, string> = {
  main: '7bd33ad7e48cb623', nsfw: '82cf4a6ff1eb7c1b', jailbreak: '198534d8bd8851c',
  enhanceDefinitions: '5527d66c98e566b8', dialogueExamples: '677399ad4499b11', chatHistory: 'ab0a72c9ff391fbd',
  worldInfoBefore: '174dd9f476fe2670', worldInfoAfter: '13a1d32e5f1fa322', charDescription: 'dd9dda05c5bd19d9',
  charPersonality: '95c60dc9f35de96d', scenario: '3c392cef2288dc63', personaDescription: '2ee9f4779ea40c33',
};
const legacyPromptFields = [['main_prompt', 'main'], ['nsfw_prompt', 'nsfw'], ['jailbreak_prompt', 'jailbreak']] as const;
// The stock Default preset has its own main text. Both pinned hosts use this
// internal PromptManager default when the legacy preset supplies no main text.
const nativeDefaultMain = "Write {{char}}'s next reply in a fictional chat between {{charIfNotGroup}} and {{user}}.";
// TauriTavern 2.4 adds reserved Agent markers and order entries on load.
const ttAgentMarkers = [
  { identifier: 'agentSystemPrompt', name: 'Agent System Prompt', role: 'system', before: 'main' },
  { identifier: 'agentTask', name: 'Agent Task', role: 'user', before: 'chatHistory' },
  { identifier: 'agentResults', name: 'Agent Results', role: 'system' },
] as const;
function ttAgentPrompt(marker: typeof ttAgentMarkers[number], saved?: Data): Data {
  const role = saved ? String(saved.role || '').trim().toLowerCase() : marker.role;
  const result: Data = { ...saved, identifier: marker.identifier, name: marker.name,
    role: ['system', 'user', 'assistant'].includes(role) ? role : 'system',
    content: '', system_prompt: true, marker: true };
  for (const key of ['forbid_overrides', 'injection_position', 'injection_depth', 'injection_order',
    'injection_trigger', 'attach_role', 'attach_index', 'attach_side']) delete result[key];
  return result;
}
function ttAgentOrder(order: RawPreset['prompt_order'][number]['order']) {
  const result = [...order];
  for (const marker of ttAgentMarkers) {
    if (result.some(entry => entry.identifier === marker.identifier)) continue;
    const index = 'before' in marker ? result.findIndex(entry => entry.identifier === marker.before) : -1;
    result.splice(index < 0 ? result.length : index, 0, { identifier: marker.identifier, enabled: true });
  }
  return result;
}
const aliases: Record<string, string> = {
  temperature: 'temp_openai', frequency_penalty: 'freq_pen_openai', presence_penalty: 'pres_pen_openai',
  top_p: 'top_p_openai', top_k: 'top_k_openai', top_a: 'top_a_openai', min_p: 'min_p_openai',
  repetition_penalty: 'repetition_penalty_openai',
};
// Native openai.js settingsToUpdate; see docs/COMPATIBILITY.md.
// Unknown and newer fields always stay in raw.
const connectionKeys = new Set(`chat_completion_source group_models sort_models openai_model openai_token_limit_parameter claude_model
openrouter_model openrouter_use_fallback openrouter_providers openrouter_quantizations openrouter_allow_fallbacks
openrouter_middleout ai21_model mistralai_model cohere_model perplexity_model groq_model chutes_model siliconflow_model
siliconflow_endpoint minimax_model minimax_endpoint electronhub_model nanogpt_model nanogpt_provider nanogpt_payg_override
deepseek_model aimlapi_model xai_model pollinations_model pollinations_endpoint moonshot_model fireworks_model cometapi_model
custom_model custom_url custom_include_body custom_exclude_body custom_include_headers custom_prompt_post_processing
google_model vertexai_model zai_model zai_endpoint workers_ai_model workers_ai_account_id reverse_proxy show_external_models
proxy_password vertexai_auth_mode vertexai_region vertexai_express_project_id bypass_status_check azure_base_url
azure_deployment_name azure_api_version azure_openai_model`.split(/\s+/));
const valueKeys = new Set(`temperature frequency_penalty presence_penalty top_p top_k top_a min_p repetition_penalty
max_context_unlocked tool_reasoning_mode openai_max_context openai_max_tokens names_behavior send_if_empty impersonation_prompt
new_chat_prompt new_group_chat_prompt new_example_chat_prompt continue_nudge_prompt bias_preset_selected wi_format scenario_format
personality_format group_nudge_prompt stream_openai assistant_prefill assistant_impersonation use_sysprompt squash_system_messages
media_inlining inline_image_quality continue_prefill continue_postfix function_calling tool_call_recurse_limit show_thoughts
reasoning_effort verbosity enable_web_search seed n request_images request_image_aspect_ratio request_image_resolution`.split(/\s+/));
const generationSwitches = ['stream_openai', 'function_calling'] as const;
// First host version that applies these fields to the live preset. A saved
// preset can still carry them unchanged on earlier hosts.
const firstLiveMinor: Record<string, number> = {
  chutes_model: 15, use_sysprompt: 15, media_inlining: 15, verbosity: 15,
  request_image_aspect_ratio: 15, request_image_resolution: 15,
  openrouter_quantizations: 16,
  tool_reasoning_mode: 17, siliconflow_endpoint: 17,
  group_models: 18, sort_models: 18, minimax_model: 18, minimax_endpoint: 18,
  nanogpt_provider: 18, nanogpt_payg_override: 18, workers_ai_model: 18,
  workers_ai_account_id: 18, tool_call_recurse_limit: 18,
  pollinations_endpoint: 19,
  openai_token_limit_parameter: 20,
};
const mediaSettings114 = ['wrap_in_quotes', 'claude_use_sysprompt', 'use_makersuite_sysprompt',
  'image_inlining', 'video_inlining', 'audio_inlining'];
const modelSettingsBefore118 = ['openrouter_group_models', 'openrouter_sort_models',
  'electronhub_group_models', 'electronhub_sort_models'];
// 1.19+'s native migrateChatCompletionSettings changes these values in the live
// projection only. The manager keeps the original raw model names on disk/export.
const modelMigrations119: Record<string, string> = {
  'gemini-3.1-flash-lite-preview': 'gemini-3.1-flash-lite',
  'gemini-3.1-flash-image-preview': 'gemini-3.1-flash-image',
  'gemini-3-pro-image-preview': 'gemini-3-pro-image',
};
const liveModelMigrations: ReadonlyArray<{ sinceMinor: number; keys: readonly string[]; map: Record<string, string> }> = [
  { sinceMinor: 19, keys: ['google_model', 'vertexai_model'], map: modelMigrations119 },
];
// 1.20's native migrateChatCompletionSettings falls back invalid values to 'auto'
// in the live projection only; the saved raw preset remains untouched.
const validOpenAITokenLimitParameters = new Set<unknown>(['auto', 'max_tokens', 'max_completion_tokens']);

function object(value: unknown): value is Data {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function stable(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (object(value)) return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
  return JSON.stringify(value) ?? 'undefined';
}
function equal(a: unknown, b: unknown, native = false): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((value, index) => equal(native && value === undefined ? null : value,
    native && b[index] === undefined ? null : b[index], native));
  if (object(a)) {
    if (!object(b)) return false;
    const keys = native ? Object.keys(a).filter(key => a[key] !== undefined) : Object.keys(a);
    const count = native ? Object.keys(b).filter(key => b[key] !== undefined).length : Object.keys(b).length;
    return keys.length === count && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key], native));
  }
  return typeof a === 'number' && !Number.isFinite(a) && (b === null || typeof b === 'number' && !Number.isFinite(b))
    || typeof b === 'number' && !Number.isFinite(b) && a === null;
}
function hash(value: unknown): string {
  const text = stable(value);
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b);
  }
  return (a >>> 0).toString(16) + (b >>> 0).toString(16);
}
function rawPreset(value: unknown, copy = true): RawPreset {
  validatePreset(value);
  return (copy ? clone(value) : value) as RawPreset;
}

// Native Save As posts JSON but retains the pre-serialization object in the
// preset list. Match its wire form without changing that shared object.
function copyNativePreset(value: unknown): RawPreset {
  validatePreset(value, 'native-cache');
  return clone(value);
}

/** Errors keep an in-memory recovery copy; nothing is logged or sent to the Hub. */
export class PresetOperationError extends Error {
  constructor(message: string, public readonly backup?: Snapshot, public readonly persistedName?: string) { super(message); }
}

const directoryReadLabel = '酒馆预设目录读取';
const directoryRetryDelays = [300, 750];

export class DirectoryReadError extends Error {
  constructor(readonly kind: 'http' | 'transport' | 'format', readonly status?: number, readonly retryAfter?: string | null) {
    const code = status ? `（HTTP ${status}）` : '';
    super(kind === 'transport' ? '暂未收到酒馆保存目录的响应。' :
      kind === 'format' ? '酒馆返回的保存目录无法解析，已停止操作。' :
      status === 401 ? `酒馆登录会话未获授权${code}，保存目录暂不可用。` :
      status === 403 ? `酒馆仍拒绝读取保存目录${code}，无法确认已保存的预设。` :
      `酒馆暂未提供可读取的保存目录${code}。`);
  }
}

function isTransientReadError(error: unknown) {
  if (!(error instanceof DirectoryReadError)) return false;
  const { status, kind } = error;
  return kind === 'transport' || status === 408 || status === 429 ||
    (status !== undefined && status >= 500 && status <= 599);
}

function directoryRetryDelay(error: DirectoryReadError, retries: number, honorCooldown = false) {
  const delay = directoryRetryDelays[retries];
  const { retryAfter } = error;
  if (!isTransientReadError(error) || delay === undefined) return;
  const requested = readRetryAfter(retryAfter) ?? 0;
  // Respect a longer server cooldown without keeping the foreground read open.
  if (!honorCooldown && requested > 2000) return;
  return Math.min(2147482000, Math.max(delay, requested));
}

/** Uses the host's existing modules only; importing core modules inside a script iframe would duplicate state. */
export async function createSTAdapter(windowHost: Window, toolsLifecycle?: {
  rename(oldName: string, newName: string): void;
  remove(name: string): void;
}): Promise<PresetAdapter> {
  const host = windowHost as Host;
  const hostCompat = resolveHostCapabilities(host as HostVersionSource);
  const { ttFrontend, tauriTavern, version, supportedMinor } = hostCompat;
  const promptManager = host.TavernHelper?.builtin?.promptManager;
  const addsAgentMarkers = tauriTavern && typeof promptManager?.ensureAgentPromptOrderReferences === 'function'
    && typeof promptManager.normalizeAgentPromptMarkerDefinitions === 'function';
  // TT's preset repository writes the filename as the JSON name on every save.
  const prepareSave = tauriTavern ? (name: string, raw: RawPreset): RawPreset => ({ ...raw, name }) : undefined;
  const context = host.SillyTavern?.getContext();
  if (!context || !version || supportedMinor === undefined) {
    throw new Error(`当前宿主未通过兼容检查。此版本适配 SillyTavern ${SUPPORTED_CLASSIC_RANGE}，并需要酒馆助手提供原生版本接口。`);
  }
  const hostMinor = supportedMinor;
  const liveConnectionKeys = new Set(connectionKeys);
  if (hostMinor < 18) for (const key of modelSettingsBefore118) liveConnectionKeys.add(key);
  if (hostMinor >= 15 && hostMinor < 18) liveConnectionKeys.add('chutes_sort_models');
  const liveKeys = [...valueKeys, ...liveConnectionKeys].filter(key => hostMinor >= (firstLiveMinor[key] ?? 14));
  if (hostMinor === 14) liveKeys.push(...mediaSettings114);
  const ctx: NativeContext = context;
  const manager = ctx.getPresetManager?.('openai');
  const orderConfig = promptManager?.configuration?.promptOrder;
  const required = ['getSelectedPresetName', 'findPreset', 'getCompletionPresetByName', 'getPresetList',
    'savePreset', 'selectPreset', 'updateList', 'deletePreset'] as const;
  if (!manager || required.some(k => typeof manager[k] !== 'function') || typeof ctx.getRequestHeaders !== 'function'
    || typeof ctx.eventSource?.on !== 'function' || typeof ctx.eventSource?.removeListener !== 'function'
    || typeof ctx.eventTypes?.PRESET_CHANGED !== 'string' || !ctx.eventTypes.PRESET_CHANGED
    || typeof ctx.eventTypes?.OAI_PRESET_CHANGED_BEFORE !== 'string' || !ctx.eventTypes.OAI_PRESET_CHANGED_BEFORE
    || !object(ctx.chatCompletionSettings) || orderConfig?.strategy !== 'global' || orderConfig.dummyId !== 100001) {
    throw new Error('当前宿主缺少已核验的原生预设能力，已停止写入。请使用兼容的酒馆及酒馆助手版本。');
  }
  const activeGroupId = orderConfig.dummyId;
  const source = ctx.eventSource;
  let disposed = false;
  const lifetime = new AbortController();
  let epoch = 0, notificationEpoch = 0, presetNotificationEpoch = 0;
  // Private receipt metadata, never exported with native presets. Arbitrary/cloned
  // snapshots cannot suppress a read; only this adapter's own verified read can.
  const readReceipts = new WeakMap<Snapshot, { parts: Record<string, string>; notifications: number; presetNotifications: number;
    epoch: number; live: string; switches: Pick<Data, typeof generationSwitches[number]>;
    name: string; revision: string; savedDisk: string; streamOffset: number; toolOffset: number; savedNative?: string }>();
  const loadedReceipts = new WeakMap<Snapshot, { parts: Record<string, string>; epoch: number; presetNotifications: number; live: string;
    switches: Pick<Data, typeof generationSwitches[number]>; name: string; revision: string; streamOffset: number; toolOffset: number }>();
  const previewReceipts = new WeakMap<LoadedPresetView, ReturnType<typeof readStamp>>();
  let fingerprint: { name: string; serialized: string; live: string; hash: string } | undefined;
  let tail: Promise<unknown> = Promise.resolve();
  const callbacks = new Set<(source: 'settings' | 'preset') => void>();
  const subscriptions: Array<[string, Listener]> = [];
  const pendingWaits = new Set<() => void>();
  const listen = (key: string, listener: Listener) => {
    const event = ctx.eventTypes[key];
    if (event) { source.on(event, listener); subscriptions.push([event, listener]); }
  };
  const notify = (reason: 'settings' | 'preset') => { notificationEpoch++; for (const callback of callbacks) callback(reason); };
  listen('OAI_PRESET_CHANGED_BEFORE', () => { epoch++; });
  for (const key of ['PRESET_CHANGED', 'PRESET_DELETED', 'PRESET_RENAMED']) listen(key, () => {
    presetNotificationEpoch++; notify('preset');
  });
  listen('SETTINGS_UPDATED', () => notify('settings'));
  const alive = () => { if (disposed) throw new Error('预设管理器已停用，本次操作已停止。'); };
  const current = () => manager.getSelectedPresetName() ?? '';
  function listLoadedPresets() {
    alive();
    const name = current();
    const names = manager.getAllPresets?.() ?? Object.keys(manager.getPresetList().preset_names);
    if ((name && names.includes(name)) || (!name && !names.length)) return { name, names };
    return undefined;
  }
  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const operation = tail.then(() => { alive(); return work(); });
    tail = operation.catch(() => undefined);
    return operation;
  };

  async function disk(confirmPendingWrite = false, caller?: AbortSignal, progressive = false,
    captureSettings?: (value: string | undefined) => void, catalogImport?: CatalogImport, progressScope?: SettingsReadScope) {
    if (!confirmPendingWrite) alive();
    const url = new URL('api/settings/get', host.location.href);
    const signals = [confirmPendingWrite ? undefined : lifetime.signal, caller, confirmPendingWrite ? undefined : catalogImport?.signal,
      progressScope?.signal];
    const started = epoch, selected = current();
    // Confirming a completed write still verifies its original disk target;
    // the caller independently checks the current native selection.
    const inScope = () => confirmPendingWrite || epoch === started && current() === selected
      && catalogImport?.isCurrent?.() !== false && progressScope?.isCurrent() !== false;
    const canceled = () => signals.some(signal => signal?.aborted);
    let data: unknown, token: string | undefined, tokenRefresh = false, retries = 0;
    const honorCooldown = !!(catalogImport || progressScope || (confirmPendingWrite && progressive));
    const read = () => bounded(async signal => {
      let response: Response;
      try {
        const headers = new Headers(ctx.getRequestHeaders());
        if (token) headers.set('X-CSRF-Token', token);
        response = await host.fetch(url.href, { method: 'POST', headers, body: '{}', signal,
          credentials: 'same-origin', redirect: 'error', cache: 'no-store' });
      } catch { throw new DirectoryReadError('transport'); }
      if (!response.ok) {
        const status = Number.isInteger(response.status) && response.status >= 400 && response.status <= 599 ? response.status : undefined;
        void response.body?.cancel().catch(() => undefined);
        throw new DirectoryReadError('http', status, response.headers?.get('Retry-After'));
      }
      try { return await response.json(); }
      catch (error) {
        const syntaxError = object(error) && error.name === 'SyntaxError';
        throw new DirectoryReadError(syntaxError ? 'format' : 'transport');
      }
    }, signals, null, directoryReadLabel);
    for (;;) {
      try { data = await read(); break; }
      catch (error) {
        if (canceled()) throw error;
        if (!inScope()) throw new Error('读取期间酒馆切换了预设，已停止读取。');
        if (!(error instanceof DirectoryReadError)) throw error;
        const failure = error;
        if (failure.status === 403 && !tokenRefresh) {
          tokenRefresh = true;
          // ST initializes its CSRF header from this same-origin endpoint. A
          // refreshed token is used only by this read, leaving native state alone.
          const tokenURL = new URL('csrf-token', host.location.href);
          try {
            token = await bounded(async signal => {
              const response = await host.fetch(tokenURL.href, { method: 'GET', signal,
                credentials: 'same-origin', redirect: 'error', cache: 'no-store' });
              if (!response.ok) return;
              const result: unknown = await response.json();
              if (object(result) && typeof result.token === 'string' && /^[a-f0-9]{64}$/i.test(result.token)) return result.token;
              return undefined;
            }, signals, null, directoryReadLabel);
          } catch (refreshError) { if (canceled()) throw refreshError; }
          if (!inScope()) throw new Error('读取期间酒馆切换了预设，已停止读取。');
          if (token) continue;
        }
        const delay = directoryRetryDelay(failure, retries, honorCooldown);
        if (delay === undefined) throw failure;
        retries++;
        catalogImport?.onStage('retrying');
        await bounded(signal => new Promise<void>(resolve => {
          const done = () => { host.clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
          const timer = host.setTimeout(done, delay);
          signal.addEventListener('abort', done, { once: true });
        }), signals, null, directoryReadLabel);
        if (!inScope()) throw new Error('读取期间酒馆切换了预设，已停止读取。');
      }
    }
    if (!object(data) || !Array.isArray(data.openai_setting_names) || !Array.isArray(data.openai_settings)
      || data.openai_setting_names.length !== data.openai_settings.length) throw new Error('酒馆回读格式不兼容，已停止操作。');
    captureSettings?.(typeof data.settings === 'string' ? data.settings : undefined);
    const result = new Map<string, unknown>();
    data.openai_setting_names.forEach((name, index) => {
      if (typeof name !== 'string') throw new Error('酒馆返回了无效预设名称。');
      result.set(name, (data.openai_settings as unknown[])[index]);
    });
    return result;
  }
  const bindingReads = new WeakMap<SettingsReadScope, Promise<{ presets: Map<string, unknown>; settings?: string;
    stamp: ReturnType<typeof readStamp> | undefined }>>();
  async function bindingDisk(scope: SettingsReadScope) {
    alive();
    if (!scope.isCurrent()) throw Error('读取期间聊天或预设已改变。');
    let result = bindingReads.get(scope);
    if (!result) {
      result = (async () => {
        const stamp = current() ? readStamp() : undefined;
        let settings: string | undefined;
        const presets = await disk(false, scope.signal, true, value => { settings = value; }, undefined, scope);
        return { presets, settings, stamp };
      })();
      bindingReads.set(scope, result);
    }
    const receipt = await result;
    alive();
    if (!scope.isCurrent()) throw Error('读取期间聊天或预设已改变。');
    return receipt;
  }
  function diskPreset(presets: Map<string, unknown>, name: string): unknown {
    const value = presets.get(name);
    try { return typeof value === 'string' ? JSON.parse(value) : value; }
    catch { return null; }
  }
  function sourcePreset(name: string, value: unknown, copy: boolean) {
    const raw = copy ? cachedPreset(value) : rawPreset(value, false);
    return { name, raw, activeGroupId, get fingerprint(){ return hash([name,raw]); } };
  }

  function helperContextActive(live: Data): boolean {
    const helper = ctx.extensionSettings?.tavern_helper;
    // Tavern Helper enables this optimization in its settings schema before it
    // writes its defaults back into the host's extension settings.
    const optimize = object(helper) && (helper.optimize === undefined || (object(helper.optimize) &&
      (helper.optimize.maximize_preset_context_length ?? true) === true));
    return optimize && live.max_context_unlocked === true && live.openai_max_context === 2000000;
  }
  function liveValues(source?: RawPreset): Data {
    const live = ctx.chatCompletionSettings;
    const result: Data = { prompts: live.prompts, prompt_order: live.prompt_order, extensions: live.extensions,
      bind_preset_to_connection: live.bind_preset_to_connection };
    for (const key of liveKeys) {
      // The native preset handler skips these fields entirely when unbound.
      // Keep the switch in the receipt so a change of mode still invalidates it.
      if (liveConnectionKeys.has(key) && !live.bind_preset_to_connection) continue;
      result[key] = live[aliases[key] ?? key];
    }
    // Helper can first apply this exact projection on a delayed SETTINGS_UPDATED
    // while the editor is open. Compare using the saved pair in receipts only.
    // Neither the editor data nor the actual request is modified.
    if (source && helperContextActive(live)) {
      result.max_context_unlocked = source.max_context_unlocked;
      result.openai_max_context = source.openai_max_context;
    }
    return result;
  }
  function irregularOrder(raw: RawPreset) {
    if (!Array.isArray(raw.prompts)||!Array.isArray(raw.prompt_order)||!raw.prompts.length) return true;
    const ids=new Set<string>(), groups=new Set<string>();
    for (const prompt of raw.prompts) {
      if(!object(prompt)||typeof prompt.identifier!=='string'||ids.has(prompt.identifier))return true;
      ids.add(prompt.identifier);
    }
    for (const entry of raw.prompt_order) {
      if (!object(entry)||!Array.isArray(entry.order)||groups.has(String(entry.character_id)))return true;
      groups.add(String(entry.character_id));
      if (String(entry.character_id)===String(activeGroupId)&&!entry.order.length) return true;
      if(entry.order.some(ref=>!ids.has(ref?.identifier)))return true;
    }
    return !groups.has(String(activeGroupId));
  }
  function checkLive(raw: RawPreset, name: string, allowGenerationSwitches: boolean): boolean {
    const live = ctx.chatCompletionSettings;
    let nativeSwitchesDiffer = false;
    const conflict = () => { throw new NativePresetDraftError(name); };
    const helperProjection = helperContextActive(live);
    for (const key of liveKeys) {
      if (helperProjection && (key === 'max_context_unlocked' || key === 'openai_max_context')) continue;
      if (liveConnectionKeys.has(key) && !live.bind_preset_to_connection) continue;
      const value = raw[key];
      const migration = typeof value === 'string'
        ? liveModelMigrations.find(entry => hostMinor >= entry.sinceMinor && entry.keys.includes(key) && Object.hasOwn(entry.map, value))
        : undefined;
      const appliedValue = migration ? migration.map[value as string]
        : hostMinor >= 20 && key === 'openai_token_limit_parameter' && !validOpenAITokenLimitParameters.has(value) ? 'auto'
        : value;
      const activeValue = live[aliases[key] ?? key];
      if (!Object.hasOwn(raw, key) || value === undefined || equal(appliedValue, activeValue)) continue;
      // SillyTavern applies these two switches to native requests immediately.
      if (allowGenerationSwitches && (key === 'stream_openai' || key === 'function_calling')
        && typeof value === 'boolean' && typeof activeValue === 'boolean') {
        nativeSwitchesDiffer = true;
        continue;
      }
      conflict();
    }
    if (!equal(raw.extensions ?? {}, live.extensions ?? {})) conflict();
    // The native prompt manager initializes missing arrays and default groups,
    // and removes unknown references in its runtime copy. Preserve the entire
    // source tree. Subsequent writes still check the captured runtime receipt.
    if (irregularOrder(raw) && matchesCachedPreset(raw, manager.getCompletionPresetByName(name))) return nativeSwitchesDiffer;
    if (!Array.isArray(live.prompts) || !Array.isArray(live.prompt_order)) conflict();
    const prompts = live.prompts as Data[];
    const promptsById = new Map<string, Data>();
    for (const prompt of prompts) {
      const id = prompt?.identifier;
      if (!object(prompt) || typeof id !== 'string' || promptsById.has(id)) conflict();
      else promptsById.set(id, prompt);
    }
    const savedIds = new Set(raw.prompts.map(prompt => prompt.identifier));
    for (const prompt of raw.prompts) {
      const actual = promptsById.get(prompt.identifier);
      const ttMarker = addsAgentMarkers && ttAgentMarkers.find(marker => marker.identifier === prompt.identifier);
      // Service settings are plain objects, not Prompt constructor projections.
      // Even a default-looking new attribute may be an unsaved native/third-party
      // edit. Compare both directions; never rebase a revision over that delta.
      if (!actual || !equal(ttMarker ? ttAgentPrompt(ttMarker, prompt) : prompt, actual)) conflict();
    }
    for (const prompt of prompts) {
      const id = String(prompt.identifier);
      if (savedIds.has(id)) continue;
      const ttMarker = addsAgentMarkers && ttAgentMarkers.find(marker => marker.identifier === id);
      if (ttMarker ? !equal(ttAgentPrompt(ttMarker), prompt)
        : !Object.hasOwn(builtinDefaults, id) || hash(prompt) !== builtinDefaults[id]) conflict();
    }
    const groups = live.prompt_order as Data[];
    if (groups.length !== raw.prompt_order.length || groups.some(g => !object(g))
      || new Set(groups.map(g => String(g.character_id))).size !== groups.length) conflict();
    for (const group of raw.prompt_order) {
      const actual = groups.find(g => String(g.character_id) === String(group.character_id));
      const order = addsAgentMarkers ? ttAgentOrder(group.order) : group.order;
      if (!actual || !equal({ ...group, order, character_id: String(group.character_id) },
        { ...actual, character_id: String(actual.character_id) })) conflict();
    }
    return nativeSwitchesDiffer;
  }
  function readStamp() {
    alive();
    const name = current();
    if (!name && !listLoadedPresets()) throw new Error('酒馆尚未选中 Chat Completion 预设。');
    return { epoch, notifications: notificationEpoch, presetNotifications: presetNotificationEpoch, name };
  }
  function serializeLive(values: Data) {
    const keys = Object.keys(values).sort();
    const parts = Object.fromEntries(keys.map(key => [key, stable(values[key])]));
    const fields = keys.map(key => JSON.stringify(key) + ':' + parts[key]);
    const offset = (key: string) => fields.slice(0, keys.indexOf(key)).reduce((total, field) => total + field.length + 1, 1);
    return { parts,
      live: '{' + fields.join(',') + '}', streamOffset: offset('stream_openai'), toolOffset: offset('function_calling') };
  }
  // TT migrates a clone into its list *before* the BEFORE event, without
  // writing the file. Remember only observed migration fields on that object.
  // Keep unrelated fields, template contents and subsequent edits visible.
  const ttMigrations = new WeakMap<object, { before: Data; after: Data }>();
  function observeTTMigration(name: string, input: RawPreset, payload: Data) {
    if (payload.presetName !== name || !object(payload.preset)) return;
    const native = manager.getCompletionPresetByName(name);
    if (!object(native) || ttMigrations.has(native)) return;
    const before: Data = {}, after: Data = {};
    for (const key of ['strip_old_tool_calls', 'claude_fast_mode', 'names_in_completion', 'names_behavior',
      'chat_completion_source', 'custom_prompt_post_processing', 'ai21_model', 'google_model', 'vertexai_model',
      'image_inlining', 'video_inlining', 'audio_inlining', 'media_inlining', 'claude_use_sysprompt',
      'use_makersuite_sysprompt', 'use_sysprompt', 'mistralai_model', 'additional_parameters_by_source',
      'additional_parameters_migration_version', 'custom_models_by_source']) {
      if (equal(input[key], native[key], true)) continue;
      if (!equal(payload.preset[key], native[key], true)) return;
      before[key] = input[key];
      after[key] = native[key];
    }
    if (Object.keys(before).length) ttMigrations.set(native, structuredClone({ before, after }));
  }
  function savedView(value: unknown): unknown {
    if (!ttFrontend || !object(value)) return value;
    const receipt = ttMigrations.get(value);
    if (!receipt) return value;
    const view = { ...value };
    for (const key of Object.keys(receipt.after)) {
      if (!equal(value[key], receipt.after[key], true)) return value;
      if (receipt.before[key] === undefined) delete view[key];
      else view[key] = receipt.before[key];
    }
    return view;
  }
  function cachedPreset(value: unknown) { return copyNativePreset(savedView(value)); }
  function matchesCachedPreset(raw: RawPreset, native: unknown) {
    native = savedView(native);
    if (!ttFrontend || !object(native)) return equal(raw, native, true);
    // TT 2.5.1 hydrates these defaults on select, even for a file without them.
    // Compare the projection only. Keep the actual file and any explicit values intact.
    const projected: Data = { ...raw };
    for (const [key, value] of Object.entries({
      strip_old_tool_calls: false, claude_fast_mode: false, additional_parameters_by_source: {},
      additional_parameters_migration_version: 1, custom_models_by_source: {},
    })) {
      if (!Object.hasOwn(raw, key) && native[key] !== undefined) projected[key] = value;
    }
    return equal(projected, native, true);
  }
  function matchesDraftSource(snapshot: Snapshot) {
    const proof = loadedReceipts.get(snapshot) ?? readReceipts.get(snapshot);
    if (!proof || disposed || proof.name !== snapshot.name || proof.revision !== snapshot.revision) return false;
    try { return matchesCachedPreset(snapshot.raw, manager.getCompletionPresetByName(snapshot.name)); }
    catch { return false; }
  }
  function nativeEditor() {
    const pm = promptManager, live = ctx.chatCompletionSettings;
    if (!pm || pm.serviceSettings !== live || !Array.isArray(live.prompts) || !Array.isArray(live.prompt_order)
        || !pm.updateQuickEdit || !pm.sanitizeServiceSettings || !pm.renderDebounced || !ctx.saveSettingsDebounced) return;
    return { live, pm, update: pm.updateQuickEdit, sanitize: pm.sanitizeServiceSettings,
      render: pm.renderDebounced, save: ctx.saveSettingsDebounced };
  }
  function keepsOpenEditor(snapshot: Snapshot) {
    const proof = loadedReceipts.get(snapshot) ?? readReceipts.get(snapshot);
    return !!nativeEditor() && proof?.epoch === epoch && current() === snapshot.name && matchesDraftSource(snapshot);
  }
  function matchesLoadedPreset(snapshot: Snapshot) {
    const proof = loadedReceipts.get(snapshot);
    if (!proof || disposed || proof.epoch !== epoch || proof.presetNotifications !== presetNotificationEpoch
      || proof.name !== current() || proof.name !== snapshot.name || proof.revision !== snapshot.revision) return false;
    try {
      return proof.live === stable(liveValues(snapshot.raw)) && (proof.name ? matchesCachedPreset(snapshot.raw, manager.getCompletionPresetByName(proof.name)) : listLoadedPresets()?.names.length===0);
    } catch { return false; }
  }
  function matchesAppliedPreset(snapshot: Snapshot) {
    const receipt = readReceipts.get(snapshot);
    if (!receipt || disposed || receipt.savedNative === undefined || receipt.epoch !== epoch
      || receipt.presetNotifications !== presetNotificationEpoch || receipt.name !== snapshot.name
      || receipt.revision !== snapshot.revision) return false;
    try {
      // Unrelated host saves also emit SETTINGS_UPDATED. The saved native
      // preset version and its applied runtime values are the evidence here.
      return receipt.name === current() && receipt.live === stable(liveValues(snapshot.raw))
        && receipt.savedNative === stable(manager.getCompletionPresetByName(receipt.name));
    } catch { return false; }
  }
  function captureAppliedPreset(name: string, raw = name ? cachedPreset(manager.getCompletionPresetByName(name)) : {} as RawPreset): Snapshot {
    alive();
    if (name !== current()) throw Error('读取期间酒馆切换了预设，请重新读取。');
    validatePreset(raw);
    const appliedValues = liveValues(raw), proof = serializeLive(appliedValues);
    const revision = `${epoch}:${hash([name, raw, proof.live])}`;
    const names = listLoadedPresets()?.names ?? Object.keys(manager.getPresetList().preset_names);
    const snapshot: Snapshot = { name, names, raw, activeGroupId, version, revision, loadedOnly: true };
    loadedReceipts.set(snapshot, { epoch, presetNotifications: presetNotificationEpoch, ...proof, name, revision,
      switches: { stream_openai: appliedValues.stream_openai, function_calling: appliedValues.function_calling } });
    return snapshot;
  }
  function matchesSwitchProjection(before: Snapshot, after: Snapshot, key: typeof generationSwitches[number],
    from: boolean, to: boolean) {
    const prior = readReceipts.get(before) ?? loadedReceipts.get(before);
    const latest = readReceipts.get(after) ?? loadedReceipts.get(after);
    if (!prior || !latest || disposed || prior.epoch !== epoch || latest.epoch !== epoch ||
      prior.presetNotifications !== latest.presetNotifications || latest.presetNotifications !== presetNotificationEpoch ||
      prior.name !== latest.name || latest.name !== current() || prior.switches[key] !== from || latest.switches[key] !== to) return false;
    const samePreset = 'savedDisk' in prior && 'savedDisk' in latest ? prior.savedDisk === latest.savedDisk : equal(before.raw, after.raw);
    const offset = key === 'stream_openai' ? 'streamOffset' : 'toolOffset';
    if (!samePreset || prior[offset] !== latest[offset]) return false;
    const flag = JSON.stringify(key) + ':';
    const position = latest[offset] + flag.length;
    return latest.live.startsWith(flag, latest[offset]) &&
      prior.live === latest.live.slice(0, position) + String(from) + latest.live.slice(position + String(to).length);
  }
  const draftReads = new WeakMap<NativePresetDraftError, { presets: Map<string, unknown>; stamp: ReturnType<typeof readStamp>;
    savedNative: string | undefined; renamedTo?: string }>();
  function snapshotFromDisk(presets: Map<string, unknown>, stamp: ReturnType<typeof readStamp>, raw?: RawPreset,
    allowGenerationSwitches = false): Snapshot {
    alive();
    const { epoch: started, notifications, presetNotifications, name } = stamp;
    if (started !== epoch || name !== current()) throw new Error('读取期间酒馆切换了预设，请重新读取。');
    if(!name&&!presets.size)return captureAppliedPreset('');
    raw ??= rawPreset(diskPreset(presets, name), false);
    let nativeSwitchesDiffer: boolean;
    try { nativeSwitchesDiffer = checkLive(raw, name, allowGenerationSwitches); }
    catch (error) {
      if (error instanceof NativePresetDraftError) {
        const savedNative = manager.getCompletionPresetByName(name);
        draftReads.set(error, { presets, stamp, savedNative: object(savedNative) ? stable(savedNative) : undefined });
      }
      throw error;
    }
    const values = liveValues(raw);
    // Keep the same canonical revision and remember the top-level stream field
    // so a nested field with the same key cannot be mistaken for the switch.
    const { live, streamOffset, toolOffset, parts } = serializeLive(values);
    const serialized = presets.get(name);
    const previous = fingerprint;
    // Only reuse the hash after a fresh disk read returned identical bytes and
    // the complete live state matched again. Never cache the saved raw preset.
    const signature = typeof serialized === 'string' && previous?.name === name &&
      previous.serialized === serialized && previous.live === live ? previous.hash : hash([name, raw, live]);
    fingerprint = typeof serialized === 'string' ? { name, serialized, live, hash: signature } : undefined;
    const result: Snapshot = { name, names: [...presets.keys()], raw, activeGroupId, version, revision: `${epoch}:${signature}` };
    if (nativeSwitchesDiffer) result.nativeSwitchesDiffer = true;
    // A notification during the request is not covered by this receipt.
    let savedNative: string | undefined;
    try {
      const native = manager.getCompletionPresetByName(name);
      if (object(native) && matchesCachedPreset(raw, native)) savedNative = stable(native);
    } catch { /* Missing cache evidence only disables the generation fallback. */ }
    readReceipts.set(result, { parts, notifications, presetNotifications, epoch: started, live, name,
      switches: { stream_openai: values.stream_openai, function_calling: values.function_calling },
      revision: result.revision, savedDisk: typeof serialized === 'string' ? serialized : stable(raw), streamOffset, toolOffset, savedNative });
    return result;
  }
  async function read(signal?: AbortSignal, { restoreName, allowGenerationSwitches = false, progressive = false,
    isCurrent, scope, evidence, progressScope, onApplying, renamedTo }:
    { restoreName?: string; allowGenerationSwitches?: boolean; progressive?: boolean; isCurrent?: () => boolean;
      scope?: SettingsReadScope; evidence?: NativePresetDraftError; progressScope?: SettingsReadScope; onApplying?: () => void;
      renamedTo?: (missingName: string) => Promise<string | undefined> } = {}): Promise<Snapshot> {
    const stamp = readStamp(), { name } = stamp;
    signal?.throwIfAborted();
    const receipt = evidence && draftReads.get(evidence);
    if (evidence) draftReads.delete(evidence);
    const canReuse = receipt && receipt.stamp.name === stamp.name && receipt.stamp.epoch === stamp.epoch &&
      receipt.stamp.presetNotifications === stamp.presetNotifications && receipt.savedNative !== undefined &&
      receipt.savedNative === stable(manager.getCompletionPresetByName(stamp.name));
    if (restoreName !== undefined && name !== restoreName &&
        !(canReuse && receipt.renamedTo === restoreName)) throw new Error('酒馆已切换到其他预设，请重新读取。');
    const presets = canReuse ? receipt.presets : scope ? (await bindingDisk(scope)).presets
      : await disk(false, signal, progressive, undefined, undefined, progressScope);
    alive();
    if (stamp.epoch !== epoch || name !== current()) throw new Error('读取期间酒馆切换了预设，请重新读取。');
    if (!name && !presets.size) return captureAppliedPreset('');
    if (name && !presets.has(name) && restoreName === undefined && progressScope) {
      const target = await renamedTo?.(name);
      signal?.throwIfAborted();
      if (!progressScope.isCurrent() || stamp.epoch !== epoch || name !== current())
        throw Error('读取期间酒馆切换了聊天或预设。');
      if (!target || !presets.has(target))
        throw Error(`「${name}」已改名或删除，未找到对应的新名称。请刷新酒馆查看最新列表。`);
      // Reuse this one read through the same guarded native application as
      // restoring an edited preset. The previous name remains live until then.
      const error = new NativePresetDraftError(target);
      draftReads.set(error, { presets, stamp, savedNative: stable(manager.getCompletionPresetByName(name)), renamedTo: target });
      throw error;
    }
    if (canReuse && receipt.renamedTo && restoreName === receipt.renamedTo) {
      const raw = rawPreset(diskPreset(presets, restoreName), false);
      validatePreset(raw);
      if (!isCurrent?.()) throw Error('重读期间聊天或预设已改变。');
      onApplying?.();
      await loadSaved(restoreName, raw, isCurrent, signal);
      if (!isCurrent() || current() !== restoreName || epoch !== stamp.epoch + 1) throw Error('重读期间聊天或预设已改变。');
      // The other device already deleted the file. Remove only the obsolete
      // in-memory alias and option, like native delete without the HTTP write.
      const { preset_names } = manager.getPresetList();
      const index = preset_names[name];
      if (Number.isInteger(index) && index !== preset_names[restoreName] &&
          stable(manager.getCompletionPresetByName(name)) === receipt.savedNative) {
        host.document?.querySelector?.(`#settings_preset_openai option[value="${index}"]`)?.remove();
        delete preset_names[name];
      }
      return snapshotFromDisk(presets, readStamp(), raw);
    }
    const raw = rawPreset(diskPreset(presets, name), false);
    try { return snapshotFromDisk(presets, stamp, raw, allowGenerationSwitches); }
    catch (error) {
      if (restoreName === undefined || !(error instanceof NativePresetDraftError)) throw error;
      validatePreset(raw);
      signal?.throwIfAborted();
      if (isCurrent && !isCurrent()) throw Error('恢复前聊天或预设已改变。');
      onApplying?.();
      await loadSaved(name, raw, isCurrent, signal);
      const appliedEpoch = epoch;
      signal?.throwIfAborted();
      if (isCurrent && !isCurrent()) throw Error('恢复期间聊天或预设已改变。');
      // The passive restore applies the verified preset through the native UI;
      // it does not save a preset. Verify the live result against this read.
      if (isCurrent && presetNotificationEpoch === stamp.presetNotifications + 1) {
        return snapshotFromDisk(presets, readStamp(), raw);
      }
      const restored = await read(signal, { progressive, progressScope });
      if (epoch !== appliedEpoch || restored.name !== name || !equal(restored.raw, raw)) {
        throw new Error('恢复期间酒馆预设已被修改或切换，请重新读取。');
      }
      return restored;
    }
  }
  function sameSelectionRevision(expected: Snapshot, actual: Snapshot): boolean {
    const prior = readReceipts.get(expected), latest = readReceipts.get(actual)!;
    if (!prior || prior.revision !== expected.revision || prior.epoch !== latest.epoch || prior.name !== latest.name) return false;
    const values = liveValues(expected.raw);
    for (const key of generationSwitches) {
      if (typeof prior.switches[key] === 'boolean' && typeof values[key] === 'boolean') values[key] = prior.switches[key];
    }
    // A selection may proceed after these switches change, while checking the
    // exact saved preset and all other live data from the original read.
    return stable(values) === prior.live && equal(expected.raw, actual.raw);
  }
  async function expectedState(expected: Snapshot, selecting = false, catalogImport?: CatalogImport, selection?: SettingsReadScope) {
    const stamp = readStamp();
    const presets = await disk(false, undefined, false, undefined, catalogImport, selection);
    const actual = snapshotFromDisk(presets, stamp, undefined, selecting);
    if (actual.name !== expected.name || (actual.revision !== expected.revision && !(selecting && sameSelectionRevision(expected, actual)))) {
      throw new PresetOperationError('预设已在其他地方改变，请重新读取后再操作。', expected);
    }
    return { actual, presets };
  }
  function unchanged(expected: Snapshot, actual: Snapshot): boolean {
    if (!expected.name && !actual.name) return matchesLoadedPreset(actual) && actual.revision===expected.revision;
    const receipt = readReceipts.get(actual)!;
    return !disposed && epoch === receipt.epoch && current() === receipt.name && expected.name === receipt.name &&
      expected.revision === receipt.revision && stable(liveValues(actual.raw)) === receipt.live && equal(actual.raw, expected.raw);
  }
  async function verifySaved(name: string, raw: RawPreset, backup: Snapshot, catalogImport?: CatalogImport) {
    let saved: unknown, presets: Map<string, unknown>;
    try {
      presets = await disk(true, undefined, true, undefined, catalogImport);
      saved = diskPreset(presets, name);
    }
    catch { throw new PresetOperationError(`酒馆已接受「${name}」的保存，但无法回读确认完整性；已停止应用，请重新读取。`, backup, name); }
    if (!equal(saved, raw)) throw new PresetOperationError(`无法确认「${name}」完整保存；已停止后续操作，请重新读取。`, backup, name);
    return presets;
  }
  async function persist(name: string, raw: RawPreset, backup: Snapshot, catalogImport?: CatalogImport) {
    const toast = host.toastr, nativeError = toast?.error;
    const t = (ctx as Partial<RegexDisplayContext>).t;
    const caption = typeof t === 'function' ? t`Preset could not be saved` : 'Preset could not be saved';
    const silentError = (...args: unknown[]) => {
      if (args[1] !== caption && args[1] !== 'Preset could not be saved') return nativeError?.apply(toast, args);
      return undefined;
    };
    try {
      catalogImport?.onStage('saving');
      if (toast && nativeError) toast.error = silentError;
      await bounded(() => manager.savePreset(name, clone(raw), { skipUpdate: true }), [lifetime.signal], null, '预设保存');
    }
    catch {
      // A dropped response does not prove the server failed to commit the file.
      catalogImport?.onStage('verifying');
      try {
        const presets = await disk(true, undefined, true, undefined, catalogImport);
        if (equal(diskPreset(presets, name), raw)) return presets;
      }
      catch { throw new PresetOperationError(`「${name}」保存请求中断，磁盘结果尚不确定；请重新读取，操作前副本仍保留。`, backup); }
      throw new PresetOperationError(`「${name}」保存失败，未将修改应用到当前界面；请重新读取。`, backup);
    }
    finally { if (toast?.error === silentError) toast.error = nativeError; }
    catalogImport?.onStage('verifying');
    return verifySaved(name, raw, backup, catalogImport);
  }

  // A free-form model edit updates custom_model but ST leaves the previous
  // option selected. Helper's context unlock during preset application can
  // replay that option, even though connections are unbound. Align only the
  // stale picker. Don't emit a change, touch a credential or rewrite a preset.
  function alignCustomModelPicker() {
    const live = ctx.chatCompletionSettings;
    if (live.bind_preset_to_connection !== false || live.chat_completion_source !== 'custom' ||
        typeof live.custom_model !== 'string' || !live.custom_model) return;
    const picker = host.document?.getElementById('model_custom_select') as HTMLSelectElement | null;
    if (!picker?.value || picker.value === live.custom_model ||
        (host.document.getElementById('custom_model_id') as HTMLInputElement | null)?.value !== live.custom_model) return;
    picker.value = Array.prototype.some.call(picker.options, (o: HTMLOptionElement) => o.value === live.custom_model)
      ? live.custom_model : '';
  }
  async function apply(name: string, action: () => unknown, signal?: AbortSignal, input?: RawPreset): Promise<void> {
    alive();
    signal?.throwIfAborted();
    alignCustomModelPicker();
    const started = epoch;
    const event = ctx.eventTypes.PRESET_CHANGED;
    let listener!: Listener, onBegin!: Listener;
    const applied = new Promise<void>((resolve, reject) => {
      const replaced = () => reject(new Error('应用过程中发生了另一次预设切换，已停止后续操作，请重新读取。'));
      onBegin = payload => {
        if (epoch > started + 1 || (object(payload) && typeof payload.presetName === 'string' && payload.presetName !== name)) replaced();
        else if (ttFrontend && input && object(payload)) observeTTMigration(name, input, payload);
      };
      listener = payload => {
        if (!object(payload) || payload.apiId !== 'openai') return;
        if (payload.name === name) resolve();
      };
    });
    let cancel!: () => void;
    const onScopeChange = () => cancel();
    const interrupted = new Promise<never>((_, reject) => {
      cancel = () => reject(signal?.reason ?? new Error('预设管理器已停用，酒馆操作的最终结果需重新读取确认。'));
    });
    // A synchronous native action can dispose and throw before the race attaches.
    void interrupted.catch(() => undefined);
    pendingWaits.add(cancel);
    source.on(ctx.eventTypes.OAI_PRESET_CHANGED_BEFORE, onBegin);
    source.on(event, listener);
    signal?.addEventListener('abort', onScopeChange, { once: true });
    try {
      // Subscribe before triggering either release. PRESET_CHANGED is the shared
      // completion barrier; await a returned promise too, while allowing cancellation.
      await Promise.race([Promise.all([Promise.resolve(action()), applied]), interrupted]);
    } finally {
      source.removeListener(ctx.eventTypes.OAI_PRESET_CHANGED_BEFORE, onBegin);
      signal?.removeEventListener('abort', onScopeChange);
      source.removeListener(event, listener);
      pendingWaits.delete(cancel);
    }
    alive();
    if (current() !== name || epoch !== started + 1) throw new Error('应用过程中发生了另一次预设切换，已停止后续操作，请重新读取。');
  }
  function cacheSaved(name: string, raw: RawPreset): boolean {
    const list = manager.getPresetList();
    const index = list.preset_names[name];
    if (!Number.isInteger(index)) return false;
    list.presets[index] = clone(raw);
    return true;
  }
  async function loadSaved(name: string, raw: RawPreset, isCurrent?: () => boolean, signal?: AbortSignal, quiet = true): Promise<void> {
    await applyWithRegex(name, () => cacheSaved(name, raw) ? manager.selectPreset(manager.findPreset(name)) :
      manager.updateList(name, clone(raw)), isCurrent, signal, quiet, raw);
  }
  function applyWithRegex(name: string, action: () => unknown, isCurrent?: () => boolean, signal?: AbortSignal, quiet = true, input?: RawPreset) {
    const before = epoch;
    return automaticRegexDisplay(host, () => host.SillyTavern?.getContext() as NativeContext & RegexDisplayContext,
      name, () => !disposed && epoch === before + 1 && current() === name && (!isCurrent || isCurrent()),
      () => apply(name, action, signal, input), signal ?? lifetime.signal, quiet);
  }
  function verifyMigrationSources(expected: Snapshot, presets: Map<string, unknown>, migrationSources?: readonly SourcePreset[]) {
    for (const source of migrationSources ?? []) {
      const saved = diskPreset(presets, source.name);
      if (!saved || !(source.uses?.length ? sameMigrationSource(source,sourcePreset(source.name,saved,false),source.uses) : equal(saved, source.raw))) {
        throw new PresetOperationError('迁移来源已修改、重命名或删除。未保存迁移内容，请重新读取来源后确认。', expected);
      }
    }
  }
  async function saveCurrent(expected: Snapshot, actual: Snapshot, next: RawPreset, scope?: PresetSelectionScope): Promise<Snapshot> {
    const raw = rawPreset(prepareSave?.(expected.name, next) ?? next);
    if (scope?.isCurrent() === false || !unchanged(expected, actual)) throw new PresetOperationError('保存前原生状态已改变，请重新读取。', expected);
    await persist(expected.name, raw, expected);
    if (!unchanged(expected, actual)) {
      cacheSaved(expected.name, raw);
      throw new PresetOperationError(`修改已保存到「${expected.name}」，但原生状态已改变；保留当前选择和未保存修改，没有自动应用。请重新读取。`, expected, expected.name);
    }
    try {
      scope?.signal.throwIfAborted();
      scope?.onApplying?.();
      await loadSaved(expected.name, raw, scope?.isCurrent, scope?.signal);
      return await read(undefined, { progressScope: scope });
    }
    catch { throw new PresetOperationError(`修改已保存到「${expected.name}」，但应用状态未确认；请重新读取。`, expected, expected.name); }
  }
  async function writeWithReceipt(name: string, expected: Snapshot, raw: RawPreset, isCurrent: () => boolean, signal?: AbortSignal) {
    const url = new URL('api/presets/save', host.location.href);
    const body = JSON.stringify({ preset: raw, name, apiId: 'openai' });
    let acknowledged = false;
    try {
      acknowledged = await bounded(async requestSignal => {
        // PresetManager.savePreset(skipUpdate) discards the server's name.
        // Call that same native OpenAI endpoint to verify its actual receipt.
        const response = await host.fetch(url.href, { method: 'POST', headers: ctx.getRequestHeaders(), body, signal: requestSignal,
          credentials: 'same-origin', redirect: 'error' });
        if (response.status >= 400 && response.status < 500) throw new NativePresetSaveRejectedError(response.status);
        if (!response.ok) return false;
        const receipt: unknown = await response.json();
        return object(receipt) && receipt.name === name;
      }, [lifetime.signal, signal], null, '预设保存');
    } catch (error) {
      if (error instanceof NativePresetSaveRejectedError) throw error;
    }
    if (!acknowledged) {
      const unconfirmed = () => new PresetOperationError(`「${name}」的保存结果尚未确认，未保存内容仍保留。`, expected);
      if (!isCurrent()) throw unconfirmed();
      let saved: unknown;
      try {
        const presets = await disk(false, undefined, false, undefined, undefined, { isCurrent, signal });
        saved = diskPreset(presets, name);
      } catch { throw unconfirmed(); }
      if (!isCurrent() || !equal(saved, raw)) throw unconfirmed();
    }
  }
  const changedKeys = (a: Data, b: Data) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !equal(a[k], b[k]));
  // Native toggles change one reference in place. Keep all other runtime
  // state out of the file, including temporary switches and attached prompts.
  function mergeOrder(before: unknown, after: unknown, live: unknown) {
    if (!Array.isArray(before) || !Array.isArray(after) || !Array.isArray(live)) return;
    // Use the occurrence in this group for untouched duplicate references.
    const entries = (rows: unknown[]) => {
      const seen = new Map<string, number>();
      return rows.map((item, index) => {
        const id = object(item) && typeof item.identifier === 'string' ? ':' + item.identifier : '';
        const occurrence = seen.get(id) ?? 0;
        seen.set(id, occurrence + 1);
        return { key: occurrence + id, item, index };
      });
    };
    const original = new Map(entries(before).map(e => [e.key, e]));
    const edited = entries(after);
    const next = new Map(edited.map(e => [e.key, e.item]));
    const retained = new Map<string, { prefix: unknown[]; current: unknown }>();
    let previous = -1, reordered = false, pending: unknown[] = [];
    for (const { key, item } of entries(live)) {
      const source = original.get(key);
      if (!source) {
        if (!next.has(key)) pending.push(item);
        else if (!equal(item, next.get(key))) return;
        continue;
      }
      if (!next.has(key)) {
        if (!equal(item, source.item)) return; // Competing delete or edit.
        continue;
      }
      if (source.index < previous) reordered = true;
      previous = source.index;
      retained.set(key, { prefix: pending, current: item });
      pending = [];
    }
    const updates = new Map<string, unknown>();
    for (const { key, item } of edited) {
      const source = original.get(key);
      if (!source) { updates.set(key, item); continue; }
      const ref = retained.get(key);
      if (!ref) {
        if (equal(source.item, item)) continue; // Detached in the native UI.
        return;
      }
      const current = ref.current;
      if (equal(source.item, item)) { updates.set(key, current); continue; }
      if (!object(source.item) || !object(item) || !object(current)) return;
      const merged = { ...current };
      for (const field of changedKeys(source.item, item)) {
        if (!equal(current[field], source.item[field]) && !equal(current[field], item[field])) return;
        if (item[field] === undefined) delete merged[field];
        else Object.defineProperty(merged, field, { value: item[field], enumerable: true, writable: true, configurable: true });
      }
      updates.set(key, merged);
    }
    // An order already different when the editor opened stays local for
    // simple toggles. A later reordering still requires conflict detection.
    const keepSort = reordered && before.length === edited.length &&
      edited.every(({key, index}) => original.get(key)?.index === index);
    const order: unknown[] = [];
    for (const key of keepSort ? retained.keys() : updates.keys()) {
      // Anchor temporary rows to their next surviving neighbour.
      for (const extra of retained.get(key)?.prefix ?? []) order.push(extra);
      order.push(updates.get(key));
    }
    return { order: order.concat(pending), reordered };
  }
  // A definition belongs to its identifier, an order list to its character.
  // Only merge the rows and fields the player changed. Native editors and
  // extensions can have other unsaved data in the very same arrays.
  function rowChanges(original: Data[], edited: Data[], id: 'identifier' | 'character_id') {
    const index = (rows: Data[]) => {
      const map = new Map<string, Data>();
      for (const row of rows) {
        if (!object(row) || row[id] == null || row[id] === '') continue;
        const key = String(row[id]);
        if (!map.has(key)) map.set(key, row); // Native order groups use the first match.
      }
      return map;
    };
    const before = index(original), after = index(edited);
    const edits: Array<{ key: string; old?: Data; item?: Data; fields: string[] }> = [];
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(key), item = after.get(key);
      if (!old || !item) edits.push({ key, old, item, fields: [] });
      else {
        const fields = changedKeys(old, item);
        if (fields.length) edits.push({ key, old, item, fields });
      }
    }
    return {
      edited: edits.length > 0,
      structural: edits.some(e => !e.old || !e.item),
      quick: edits.filter(e => !e.old || !e.item || e.fields.includes('content')).map(e => e.key),
      plan(rows: Data[], baseline: string) {
        if (!edits.length) return () => {};
        const active = index(rows), operations: Array<() => void> = [];
        let verify = false;
        for (const { key, old, item, fields } of edits) {
          const row = active.get(key);
          if (!item) {
            if (!row) continue;
            if (!equal(row, old)) verify = true;
            operations.push(() => rows.splice(rows.indexOf(row), 1));
          } else if (!row) {
            if (old) verify = true;
            operations.push(() => rows.splice(edited.indexOf(item), 0, clone(item)));
          } else if (!old) {
            if (!equal(row, item)) return;
          } else {
            const merged = id === 'character_id' && fields.includes('order') && !equal(row.order, old.order)
              ? mergeOrder(old.order, item.order, row.order) : undefined;
            const order = merged?.order;
            if (merged?.reordered || fields.some(k => !(k === 'order' && order) && !equal(row[k], old[k]) && !equal(row[k], item[k]))) verify = true;
            operations.push(() => {
              for (const k of fields) {
                if (item[k] === undefined) delete row[k];
                else Object.defineProperty(row, k, { value: clone(k === 'order' && order ? order : item[k]),
                  enumerable: true, writable: true, configurable: true });
              }
            });
          }
        }
        // A field can already differ on opening (e.g. native normalization).
        // A later competing edit must remain intact.
        if (verify && baseline !== stable(rows)) return;
        return () => { for (const op of operations) op(); };
      }
    };
  }
  // A same-preset edit follows PromptManager quick edit and the native controls.
  // Re-selecting would reset unrelated runtime fields and reconnect the API.
  async function ordinaryEdit(expected: Snapshot, raw: RawPreset, savedSource?: () => Snapshot) {
    const editor = nativeEditor();
    if (!editor) return;
    const { live, pm } = editor;
    const { prompts, prompt_order, ...before } = prepareSave?.(expected.name, expected.raw) ?? expected.raw;
    const { prompts: next, prompt_order: order, ...after } = raw;
    if (!Array.isArray(prompts ?? []) || !Array.isArray(next) || !Array.isArray(prompt_order ?? []) || !Array.isArray(order ?? [])) return;
    const parameters = changedKeys(before, after);
    const inputs: Array<() => void> = [];
    if (parameters.length) {
      // Only the settings editor's fields use this path. Imports and changes
      // to regex, connections etc. still go through native preset selection.
      if (!host.jQuery || parameters.some(k => !(k === 'n' || Object.hasOwn(PARAMETER_DEFAULTS, k)))) return;
      const api = await hostModule(windowHost, '/scripts/openai.js') as
        {settingsToUpdate?: Record<string, [string, string, boolean, boolean]>} | undefined;
      const jquery = host.jQuery;
      for (const k of parameters) {
        const field = api?.settingsToUpdate?.[k];
        if (!field || field[3] || after[k] === undefined || field[1] !== (aliases[k] ?? k)) return;
        const [selector, key, checkbox] = field;
        inputs.push(() => {
          const control = jquery(selector);
          if (checkbox) control.prop('checked', after[k]); else control.val(after[k]);
          control.trigger('input', { source: 'preset' });
          live[key] = after[k];
        });
      }
    }
    const definitions = rowChanges(prompts ?? [], next, 'identifier');
    const groups = rowChanges(prompt_order ?? [], order ?? [], 'character_id');
    const proof = loadedReceipts.get(expected) ?? readReceipts.get(expected);
    return () => {
      if (!proof || proof.epoch !== epoch || current() !== expected.name || !matchesDraftSource(savedSource?.() ?? expected)
        || pm.serviceSettings !== live || !Array.isArray(live.prompts) || !Array.isArray(live.prompt_order)) return;
      if (parameters.length) {
        const values = liveValues(expected.raw);
        if (parameters.some(k => proof.parts[k] !== stable(values[k]) && !equal(values[k], after[k]))) return;
      }
      const applyDefinitions = definitions.plan(live.prompts, proof.parts.prompts);
      const applyGroups = groups.plan(live.prompt_order, proof.parts.prompt_order);
      if (!applyDefinitions || !applyGroups) return;
      return () => {
        if (!savedSource && !cacheSaved(expected.name, raw)) throw Error('保存后预设已切换。');
        applyDefinitions();
        applyGroups();
        if (definitions.structural || groups.edited) editor.sanitize.call(pm);
        for (const id of ['main', 'nsfw', 'jailbreak']) {
          if (!definitions.quick.includes(id)) continue;
          const item = (live.prompts as Data[]).find(row => row?.identifier === id);
          if (item) editor.update.call(pm, id, item);
        }
        for (const input of inputs) input();
        editor.save.call(ctx);
        editor.render.call(pm);
      };
    };
  }
  async function saveOrdinary(expected: Snapshot, next: RawPreset, scope?: PresetSelectionScope): Promise<Snapshot> {
    const name = expected.name;
    if (!tauriTavern) checkSavedName(name);
    const raw = rawPreset(prepareSave?.(name, next) ?? next);
    const edit = await ordinaryEdit(expected, raw);
    const ready = () => {
      if (scope?.isCurrent() === false) return;
      if (edit) return edit();
      if (!(expected.loadedOnly ? matchesLoadedPreset(expected) : matchesAppliedPreset(expected))) return;
      return () => {
        scope?.onApplying?.();
        return loadSaved(name, raw, scope?.isCurrent, scope?.signal);
      };
    };
    const changed = () => new PresetOperationError('酒馆预设或运行设置已在其他地方改变。未保存修改仍保留，请重新读取。', expected);
    if (!ready()) throw changed();

    await writeWithReceipt(name, expected, raw, () => !!ready(), scope?.signal);
    const apply = ready();
    if (!apply) throw new PresetOperationError(`修改已保存到「${name}」，但原生状态已改变。未保存修改仍保留，未自动应用。`, expected, name);
    try {
      await apply();
      if (scope?.isCurrent() === false || !matchesCachedPreset(raw, manager.getCompletionPresetByName(name))) throw changed();
      return captureAppliedPreset(name, raw);
    } catch { throw new PresetOperationError(`修改已保存到「${name}」，但应用状态未确认；请重新读取。`, expected, name); }
  }
  // Save normally while the host is generating. Keep the live prompt manager
  // untouched. Repeated saves plan one delta from the turn's original values
  // and check the latest saved file, including edits to the same prompt.
  const saveForTurn: NonNullable<PresetAdapter['saveForTurn']> = (expected, next, original, currentChat, sources) => serialize(async () => {
    const {name} = expected;
    if (!tauriTavern) checkSavedName(name);
    const raw = rawPreset(prepareSave?.(name, next) ?? next);
    let source = expected;
    const edit = await ordinaryEdit(original, raw, () => source);
    const valid = () => currentChat() && current() === name && original.name === name &&
      (edit ? !!edit() : source.loadedOnly ? matchesLoadedPreset(source) : matchesAppliedPreset(source));
    if (!valid()) throw Error('保存前聊天或预设已改变，未覆盖修改。');
    if (sources?.length) {
      const presets = await disk(false, undefined, false, undefined, undefined, {isCurrent:valid});
      verifyMigrationSources(expected, presets, sources);
      if (!equal(diskPreset(presets, name), expected.raw) || !valid()) throw Error('保存前预设已改变，未覆盖修改。');
    }
    await writeWithReceipt(name, expected, raw, valid);
    if (!valid() || !cacheSaved(name, raw)) throw new PresetOperationError(`已保存「${name}」，当前聊天或预设已改变，未自动应用。`, expected, name);
    const saved = source = captureAppliedPreset(name, raw);
    return { original, saved, apply: isCurrent => serialize(async () => {
      if (!isCurrent() || !currentChat() || current() !== name) return;
      const plan = edit?.();
      if (plan) plan();
      else if (!edit && matchesLoadedPreset(saved)) await loadSaved(name, raw, isCurrent);
      else throw Error(`「${name}」已保存，酒馆中同一项已改变，未覆盖当前修改。`);
      return isCurrent() && current() === name ? captureAppliedPreset(name, raw) : undefined;
    }) };
  });
  function checkSavedName(name: string): void {
    // ST's preset endpoint canonicalizes names with sanitize-filename, whose
    // 255-byte boundary truncates input. Never write to that different name.
    if (!name || /[<>:"/\\|?*\u0000-\u001f\u0080-\u009f]/.test(name) || /[. ]$/.test(name)
      || new TextEncoder().encode(name).length > 255 || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?$/i.test(name)) {
      throw new Error('酒馆会改变这个预设文件名。请使用可以原样保存的名称，避免覆盖别的预设。');
    }
  }
  const ttLookup = tauriTavern ? host.__TAURITAVERN__?.invoke?.safeInvoke : undefined;
  function checkName(name: string, names: string[]): void {
    if (!ttLookup) checkSavedName(name.trim() ? name : '');
    else if (!name.trim()) throw Error('名称不能为空。');
    // Protect case-insensitive, canonically equivalent file names. A locale's
    // sorting rules also fold accents, width and symbols that ST can store separately.
    const literal = name.normalize('NFC').replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
    const sameFile = new RegExp('^' + literal + '$', 'iu');
    if (names.some(n => sameFile.test(n.normalize('NFC')))) throw new Error('已存在同名预设，请换一个名称。');
  }
  function newPresetValue(name: string, value: RawPreset) {
    // A direct adapter caller must also run the native legacy conversion:
    // otherwise PromptManager writes a second, unreviewed file on application.
    if (name !== 'Default' && legacyPromptFields.some(([key]) => value[key]))
      throw Error('此文件需要先完成旧格式迁移，未写入预设。');
    return rawPreset(prepareSave?.(name, value) ?? value);
  }
  async function checkTTName(expected: Snapshot, name: string, stillCurrent: () => boolean, catalogImport?: CatalogImport) {
    // A TT logical name may address an existing canonical *or* legacy file
    // under a different label. Resolve both through TT, never guess the stem.
    if (ttLookup) {
      let exists: unknown;
      try {
        exists = await bounded(() => ttLookup('preset_exists', { name, apiId: 'openai' }),
          [lifetime.signal, catalogImport?.signal], null, '预设文件检查');
      } catch (error) {
        if (disposed || catalogImport?.signal?.aborted) throw error;
      }
      if (!stillCurrent()) throw new PresetOperationError('检查文件时当前预设已切换，未写入新文件。', expected);
      if (exists === true) throw Error('TT 酒馆的这个文件名已被占用，换个名称即可保留两份预设。');
      if (exists !== false) throw Error('TT 酒馆未能确认新文件名是否可用。未写入预设，请检查名称和预设目录。');
    }
  }
  async function saveNew(expected: Snapshot, name: string, value: RawPreset, catalogImport?: CatalogImport): Promise<Snapshot> {
    const raw = newPresetValue(name, value);
    catalogImport?.onStage('checking');
    // A new file only needs a free destination. A's current parameters and
    // A's saved body are not written into the user's imported file.
    const stamp = readStamp();
    const stillCurrent = () => !disposed && stamp.epoch === epoch && stamp.name === expected.name &&
      current() === stamp.name && catalogImport?.isCurrent?.() !== false;
    if (!stillCurrent()) throw new PresetOperationError('当前预设已切换，未写入新文件。', expected);
    const presets = await disk(false, undefined, false, undefined, catalogImport);
    if (!stillCurrent()) throw new PresetOperationError('保存前当前预设已改变，未写入新文件。', expected);
    checkName(name, [...presets.keys()]);
    if (ttLookup) await checkTTName(expected, name, stillCurrent, catalogImport);
    const verified = await persist(name, raw, expected, catalogImport);
    if (!stillCurrent()) {
      throw new PresetOperationError(`「${name}」已保存，但原生状态已改变或管理器已停用；保留当前选择和未保存修改，未自动应用。请重新读取，必要时刷新酒馆以显示新预设。`, expected, name);
    }
    try {
      catalogImport?.onStage('applying');
      await loadSaved(name, raw, catalogImport?.isCurrent, catalogImport?.signal);
      // The independent write receipt already identifies this file.
      const applied = snapshotFromDisk(verified, readStamp(), raw);
      if (catalogImport?.isCurrent?.() === false || applied.name !== name)
        throw Error('应用期间聊天或预设已改变。');
      return applied;
    }
    catch { throw new PresetOperationError(`「${name}」已保存，但未能确认应用完成；请重新读取实际状态。`, expected, name); }
  }

  async function deleteLoaded(name: string) {
    const started = epoch, selectedBefore = current();
    const liveBefore = stable(liveValues());
    let ok = false;
    try { ok = await bounded(() => manager.deletePreset(name), [lifetime.signal], null, '预设删除'); } catch { /* Re-read before deciding whether rollback is required. */ }
    return { ok, started, selectedBefore, liveBefore };
  }

  async function deleteNative(name: string, backup: Snapshot, checked?: Map<string,unknown>, receipt?: SettingsReadScope) {
    alive();
    const started = epoch;
    const selectedBefore = current();
    const beforeDelete = checked ?? await disk();
    if (!equal(diskPreset(beforeDelete, name), backup.raw)) {
      throw new PresetOperationError('待删除预设已被其他操作更新，已保留其新内容，请重新读取。', backup);
    }
    if (disposed || epoch !== started || current() !== selectedBefore) {
      throw new PresetOperationError('删除前原生状态发生变化或管理器已停用，删除没有执行。', backup);
    }
    return confirmDeletion(name, backup, await deleteLoaded(name), receipt);
  }
  async function confirmDeletion(name: string, backup: Snapshot, outcome: Awaited<ReturnType<typeof deleteLoaded>>, receipt?: SettingsReadScope) {
    const { ok, started, selectedBefore, liveBefore } = outcome;
    let remaining: Map<string, unknown>;
    const stamp = readStamp();
    let settings: string | undefined;
    try { remaining = await disk(true, undefined, false, value => { settings = value; }); }
    catch { throw new PresetOperationError('删除请求结果无法确认，请重新读取。操作前副本仍保留在内存中。', backup); }
    if (!remaining.has(name)) {
      // This response already contains the directory and account used by
      // the caller's next binding operation. Never reuse it for the write receipt.
      if (receipt?.isCurrent()) bindingReads.set(receipt, Promise.resolve({ presets: remaining, settings, stamp }));
      return { remaining, stamp };
    }
    // Native delete mutates the list before the request. Restore only while the user has not switched away.
    if (!disposed && epoch === started && (current() === selectedBefore || !current() && selectedBefore===name && !listLoadedPresets()?.names.length) && stable(liveValues()) === liveBefore) {
      try { await loadSaved(name, rawPreset(diskPreset(remaining, name), false)); }
      catch { throw new PresetOperationError('删除未完成，原预设仍在磁盘；列表恢复未完成，请重新读取或刷新酒馆。', backup); }
    }
    throw new PresetOperationError(ok ? '酒馆仍返回原预设，删除未通过回读确认。' : '删除失败，原预设仍保留；请重新读取。', backup);
  }

  async function readDefaultPreset() {
    try { return await shippedDefault(); }
    catch (error) {
      alive();
      const api = await hostModule(windowHost,'/scripts/openai.js') as {getChatCompletionPreset?:()=>Data}|undefined;
      alive();
      // ST's New button saves the live settings. Do not copy all of
      // chatCompletionSettings, which can include unrelated credentials.
      const native=api?.getChatCompletionPreset?.() ?? liveValues();
      const fields=Object.entries(native).filter(([key,value])=>value!==undefined &&
        (native.bind_preset_to_connection===true || !liveConnectionKeys.has(key)));
      if(!fields.length)throw error;
      return cachedPreset(Object.fromEntries(fields));
    }
  }
  async function shippedDefault() {
      alive();
      const url = new URL('api/presets/restore', host.location.href);
      // This endpoint reads the shipped file; the native restore UI saves separately.
      const result: unknown = await bounded(async signal => {
        const response = await host.fetch(url.href, { method: 'POST', headers: ctx.getRequestHeaders(),
          body: JSON.stringify({ apiId: 'openai', name: 'Default' }), signal });
        if (!response.ok) throw Error('无法读取酒馆原始 Default 模板，请检查连接后重试。');
        return response.json();
      }, [lifetime.signal]);
      alive();
      if (!object(result) || result.isDefault !== true) throw Error('酒馆未提供原始 Default 模板，未创建预设。');
      const raw = rawPreset(result.preset);
      validatePreset(raw);
      return raw;
  }

  async function prepareImport(value: unknown): Promise<RawPreset> {
    if (!object(value)) {
      validatePreset(value);
      return value;
    }
    // PromptManager builds missing defaults in the runtime clone. Copying the
    // stock order into a file here would rewrite partial or intentionally empty lists.
    if (!legacyPromptFields.some(([key])=>value[key])) {
      validatePreset(value);
      return value;
    }
    if (legacyPromptFields.some(([key]) => Object.hasOwn(value, key) && typeof value[key] !== 'string') ||
        (value.prompts !== undefined && !Array.isArray(value.prompts)) ||
        (value.prompt_order !== undefined && !Array.isArray(value.prompt_order)))
      throw Error('旧预设的提示词或顺序格式已损坏，原文件未修改。');
    const stock = await shippedDefault();
    const defaults = stock.prompts.map(prompt => prompt.identifier === 'main' ? { ...prompt, content: nativeDefaultMain } : prompt);
    const prompts: unknown[] = Array.isArray(value.prompts) ? clone(value.prompts) : [];
    const orders: unknown[] = Array.isArray(value.prompt_order) ? clone(value.prompt_order) : [];
    const candidate: Data = { ...value, prompts, prompt_order: orders };
    const savedIds = new Set(prompts.filter(object).map(prompt => prompt.identifier));
    for (const prompt of defaults) if (!savedIds.has(prompt.identifier)) prompts.push(clone(prompt));
    const active = orders.find(entry => object(entry) && String(entry.character_id) === String(activeGroupId));
    const stockOrder = stock.prompt_order.find(entry => String(entry.character_id) === String(activeGroupId));
    if (!stockOrder) throw Error('未找到酒馆的默认发送顺序，原文件未修改。');
    if (!object(active)) orders.push(clone(stockOrder));
    else if (Array.isArray(active.order) && active.order.length === 0) active.order = clone(stockOrder.order);
    // Pin the supported native migration without emitting a global preset
    // change or letting its save callback rewrite third-party fields.
    for (const [field, id] of legacyPromptFields) {
      const content = value[field];
      if (!content) continue;
      const prompt = prompts.find(entry => object(entry) && entry.identifier === id);
      if (!object(prompt)) throw Error('未找到旧提示词对应的酒馆条目，原文件未修改。');
      prompt.content = content;
      delete candidate[field];
    }
    validatePreset(candidate);
    return candidate;
  }

  return {
    read,
    readForReload: (scope, renamedTo) => read(scope.signal, { progressScope: scope, renamedTo }),
    readForDisplay: signal => read(signal, { progressive: true }),
    listLoadedPresets, selectedName: current,
    exportSavedPreset(name = current()) {
      alive();
      const value = manager.getCompletionPresetByName(name);
      if (!object(value)) throw Error('没有找到要导出的已保存预设。');
      return { name, text: JSON.stringify(savedView(value), null, 2) };
    },
    readLoadedForDisplay() {
      const selection = listLoadedPresets();
      if (!selection) return undefined;
      const raw = selection.name ? cachedPreset(manager.getCompletionPresetByName(selection.name)) : {} as RawPreset;
      const preview = { ...selection, raw, activeGroupId };
      previewReceipts.set(preview, readStamp());
      return preview;
    },
    readLoadedPresetByName(name) {
      alive();
      const value = manager.getCompletionPresetByName(name);
      if (value === undefined) throw Error('来源预设已删除或重命名，请重新选择来源。');
      return sourcePreset(name, value, true);
    },
    matchesLoadedPreset, matchesDraftSource, keepsOpenEditor,
    captureAppliedPreset,
    async readSelectionBindingSettings(snapshot, scope) {
      let settings: string | undefined;
      const presets = await disk(false, undefined, false, data => { settings = data; }, undefined, scope);
      if (!scope.isCurrent() || !matchesLoadedPreset(snapshot) || !equal(diskPreset(presets, snapshot.name), snapshot.raw)) {
        throw new PresetOperationError('已加载预设与实际状态不一致，请重新读取后再保存绑定。', snapshot);
      }
      if (settings === undefined) throw Error('酒馆保存的设置无法读取。');
      return settings;
    },
    async readForGeneration(signal, scope) {
      signal?.throwIfAborted();
      if (scope && !scope.isCurrent()) throw Error('读取期间聊天或预设已改变。');
      return captureAppliedPreset(current());
    },
    async readBindingSettings(scope) { return (await bindingDisk(scope)).settings; },
    async confirmedBindingDirectory(scope) {
      const evidence = await bindingReads.get(scope);
      const stamp = evidence?.stamp;
      if (!evidence || !stamp || disposed || !scope.isCurrent() || stamp.name !== current() || stamp.epoch !== epoch
          || stamp.notifications !== notificationEpoch || stamp.presetNotifications !== presetNotificationEpoch) return undefined;
      return snapshotFromDisk(evidence.presets, stamp);
    },
    matchesHelperStreamProjection(before, after) {
      return matchesSwitchProjection(before, after, 'stream_openai', true, false);
    },
    matchesNativeToolProjection(before, after) {
      return matchesSwitchProjection(before, after, 'function_calling', false, true);
    },
    isTransientReadError,
    readRetryAfter: error => error instanceof DirectoryReadError ? readRetryAfter(error.retryAfter) : undefined,
    prepareSave,
    restoreSavedPreset: (expectedName, scope) => serialize(() => read(scope?.signal,
      { restoreName: expectedName, progressScope: scope, isCurrent: scope?.isCurrent, evidence: scope?.evidence, onApplying: scope?.onApplying })),
    readDefaultPreset,
    prepareImport,
    async readPresetByName(name, signal) {
      alive();
      const presets = await disk(false, signal);
      alive();
      if (!presets.has(name)) throw Error('来源预设已删除或重命名，请重新选择来源。');
      return sourcePreset(name, diskPreset(presets, name), false);
    },
    async directory(scope) {
      const presets = scope ? (await bindingDisk(scope)).presets : await disk(false, undefined, true);
      if (typeof manager.getAllPresets !== 'function') throw Error('宿主缺少原生预设列表顺序能力，未选择默认替代项。');
      const listed = manager.getAllPresets();
      const nativeNames = new Set(listed);
      if (listed.length !== nativeNames.size) throw Error('原生预设列表重复，已停止选择默认替代项。');
      const names = [...presets.keys()];
      // The server returned all bodies as strings. Resolving a binding needs
      // only the chosen body, or the first usable fallback in native order.
      const checked = new Map<string, boolean>();
      const supports = (name: string) => {
        if (!nativeNames.has(name) || !presets.has(name)) return false;
        if (!checked.has(name)) {
          try { rawPreset(diskPreset(presets, name), false); checked.set(name, true); }
          catch { checked.set(name, false); }
        }
        return checked.get(name)!;
      };
      const firstSupported = (except?: string) => listed.find(name => name !== except && supports(name));
      if (names.some(name => !nativeNames.has(name)) && firstSupported() === undefined)
        throw Error('保存目录出现原生列表尚未加载的预设；请刷新酒馆，未误判为空目录。');
      return { names, supports, firstSupported, get supported() { return listed.filter(supports); } };
    },
    coversNotifications(snapshot) {
      const receipt = readReceipts.get(snapshot);
      if (!receipt || disposed || receipt.notifications !== notificationEpoch || receipt.epoch !== epoch
        || receipt.name !== current() || receipt.name !== snapshot.name || receipt.revision !== snapshot.revision) return false;
      try { return receipt.live === stable(liveValues(snapshot.raw)); } catch { return false; }
    },
    matchesAppliedPreset,
    selectLoaded: (name, expected, scope) => serialize(async () => {
      scope.signal.throwIfAborted();
      const stamp = readStamp();
      const native = manager.getCompletionPresetByName(stamp.name);
      const verified = 'revision' in expected ? expected : undefined;
      let sameSource = false;
      if (verified) {
        const prior = readReceipts.get(verified) ?? loadedReceipts.get(verified);
        sameSource = !!prior && prior.epoch === stamp.epoch && prior.name === verified.name
          && prior.revision === verified.revision && prior.presetNotifications === stamp.presetNotifications;
      } else {
        // An explicit native switch from a preview accepts replacing the
        // current live inputs. The selected saved object must still match.
        const preview = previewReceipts.get(expected);
        sameSource = !!preview && preview.epoch === stamp.epoch && preview.presetNotifications === stamp.presetNotifications
          && preview.name === expected.name;
      }
      if (!scope.isCurrent() || !sameSource || stamp.name !== expected.name || !matchesCachedPreset(expected.raw, native)) {
        throw new PresetOperationError('选择期间当前预设已改变，请重新读取。', verified);
      }
      if (name === stamp.name) {
        if (verified) return verified;
        throw Error('请先选择另一份预设。');
      }
      const raw = cachedPreset(manager.getCompletionPresetByName(name));
      scope.onApplying?.();
      await applyWithRegex(name, () => manager.selectPreset(manager.findPreset(name)), scope.isCurrent, scope.signal, false, raw);
      if (!scope.isCurrent() || name !== current() || !matchesCachedPreset(raw, manager.getCompletionPresetByName(name))) {
        throw new PresetOperationError('选择期间目标预设已改变，请重新读取。', verified);
      }
      return captureAppliedPreset(name, raw);
    }),
    select: (name, expected, stillCurrent, scope) => serialize(async () => {
      scope?.signal.throwIfAborted();
      const verification = scope ?? { isCurrent: stillCurrent ?? (() => !disposed) };
      const { actual, presets } = await expectedState(expected, true, undefined, verification);
      if (!unchanged(actual, actual) || !equal(expected.raw, actual.raw)) {
        throw new PresetOperationError('选择期间当前预设已改变，请重新读取。', expected);
      }
      if (stillCurrent && !stillCurrent()) throw Error('聊天或预设已改变，已交由新的状态协调。');
      if (name === expected.name) return actual;
      const raw = rawPreset(diskPreset(presets, name), false);
      scope?.onApplying?.();
      await loadSaved(name, raw, scope?.isCurrent, scope?.signal, false);
      const appliedEpoch = epoch;
      const applied = await read(undefined, { allowGenerationSwitches: true, progressScope: verification });
      if (epoch !== appliedEpoch || applied.name !== name || !equal(applied.raw, raw)) {
        throw new PresetOperationError('选择期间目标预设已改变，请重新读取。', expected);
      }
      return applied;
    }),
    saveForTurn,
    saveDetached: (expected, next, stillHere, sources) => serialize(async () => {
      const {name} = expected;
      if (!tauriTavern) checkSavedName(name);
      const valid = () => stillHere() && current() !== name && matchesDraftSource(expected);
      const changed = () => new PresetOperationError('草稿对应的预设已改变，未覆盖。', expected);
      if (!valid()) throw changed();
      // Unlike the active prompt editor, a detached source may no longer
      // have a live manager. Verify the actual file before replacing it.
      const files = await disk(false, undefined, false, undefined, undefined, {isCurrent:valid});
      verifyMigrationSources(expected, files, sources);
      if (!valid() || !equal(diskPreset(files, name), expected.raw)) throw changed();
      const raw = rawPreset(prepareSave?.(name, next) ?? next);
      await writeWithReceipt(name, expected, raw, valid);
      if (!valid() || !cacheSaved(name, raw))
        throw new PresetOperationError(`已保存「${name}」，期间选择已改变，未替换正在使用的预设。`, expected, name);
      return raw;
    }),
    save: (expected, next, migrationSources, scope) => serialize(async () => {
      if (!migrationSources?.length) return saveOrdinary(expected, next, scope);
      const started = epoch;
      const { actual, presets } = await expectedState(expected, false, undefined,
        scope ?? { isCurrent: () => !disposed && epoch === started && current() === expected.name });
      verifyMigrationSources(expected, presets, migrationSources);
      return saveCurrent(expected, actual, next, scope);
    }),
    create: (expected, name, raw, catalogImport) =>
      serialize(() => saveNew(expected, name, raw, catalogImport)),
    // Binding to another file cannot overwrite or apply the active draft.
    // Verify only the destination, and never switch the native picker.
    appendSavedRegex: (name,scripts)=>serialize(async()=>{
      const loaded=cachedPreset(manager.getCompletionPresetByName(name));
      const stillTarget=()=>!disposed && current()!==name && equal(manager.getCompletionPresetByName(name),loaded,true);
      if(!stillTarget()) throw Error('正则目标已成为当前预设，请确认编辑中的内容。');
      const presets=await disk();
      if(!stillTarget() || !equal(diskPreset(presets,name),loaded)) throw Error('目标预设已修改或删除，未追加正则。');
      const next=attachPresetRegex(loaded,scripts);
      if(equal(loaded,next))return;
      const saved=rawPreset(prepareSave?.(name,next)??next);
      const backup:Snapshot={name,names:[...presets.keys()],raw:loaded,activeGroupId,version,revision:String(epoch)};
      await persist(name,saved,backup);
      if (!stillTarget() || !cacheSaved(name,saved)) throw new PresetOperationError('正则已保存，但目标状态已改变，未覆盖页面上的新选择。',backup,name);
    }),
    bindRegex: (expected, name, scripts) => serialize(async () => {
      const { actual, presets } = await expectedState(expected);
      if (!presets.has(name)) throw Error('绑定目标已删除或重命名，请重新选择。');
      const raw = name === expected.name ? actual.raw : rawPreset(diskPreset(presets, name), false);
      const next = attachPresetRegex(raw, scripts);
      if (equal(raw, next)) return actual;
      if (name === expected.name) return saveCurrent(expected, actual, next);
      if (!unchanged(expected, actual) || !Number.isInteger(manager.getPresetList().preset_names[name])) {
        throw Error('绑定目标或当前预设已改变，请重新读取。');
      }
      const saved = rawPreset(prepareSave?.(name, next) ?? next);
      await persist(name, saved, expected);
      if (!cacheSaved(name, saved) || !unchanged(expected, actual)) {
        throw new PresetOperationError(`正则已保存到「${name}」，但原生状态已改变；请重新读取。`, expected, name);
      }
      return actual;
    }),
    rename: (expected, name) => serialize(async () => {
      // Match native Save As + Delete. The catalog belongs to this loaded
      // session. A successful HTTP receipt is not a cross-device lock.
      const source = expected.name, started = epoch;
      const currentSource = () => !disposed && epoch === started && current() === source;
      const matches = (key: string, value: RawPreset) => Number.isInteger(manager.getPresetList().preset_names[key])
        && matchesCachedPreset(value, manager.getCompletionPresetByName(key));
      const raw = newPresetValue(name, expected.raw);
      if (ttLookup) await checkTTName(expected, name, currentSource);
      const loaded = listLoadedPresets();
      if (!loaded || !currentSource() || !matches(source, expected.raw))
        throw new PresetOperationError('原预设已切换、修改或删除，未创建新名称，也没有删除原文件。', expected);
      checkName(name, loaded.names);
      await writeWithReceipt(name, expected, raw, currentSource);
      if (!currentSource() || Number.isInteger(manager.getPresetList().preset_names[name]))
        throw new PresetOperationError('新名称已保存，但原生列表或当前选择已改变，保留旧文件。', expected, name);
      try {
        await loadSaved(name, raw);
        if (disposed || epoch !== started + 1 || current() !== name ||
          !matches(source, expected.raw) || !matches(name, raw)) throw Error('本机的预设已变化。');
        const deletion = await deleteLoaded(source);
        // Native delete changes the dropdown before the network request.
        // Reconcile an uncertain response once, never retry the write.
        if (deletion.ok !== true) await confirmDeletion(source, expected, deletion);
      }
      catch { throw new PresetOperationError(`「${name}」已保存，但旧预设「${expected.name}」未确认删除；可能保留两份。请重新读取。`, expected, name); }
      toolsLifecycle?.rename(expected.name, name);
      if (current() !== name || Number.isInteger(manager.getPresetList().preset_names[source])) throw new PresetOperationError(`已重命名为「${name}」，期间当前预设发生切换，请重新读取。`, expected, name);
      return captureAppliedPreset(name, raw);
    }),
    remove: (expected, receipt) => serialize(async () => {
      // Deletion writes the saved file, never the connection or temporary
      // generation settings. Check only that file and the current selection.
      const stamp = readStamp();
      const presets = await disk();
      if (disposed || epoch !== stamp.epoch || stamp.name !== expected.name || current() !== stamp.name)
        throw new PresetOperationError('删除前选中的预设已改变，未执行删除。', expected);
      if (!equal(diskPreset(presets, expected.name), expected.raw))
        throw new PresetOperationError('待删除预设已被修改或删除，未切换或删除预设。', expected);
      const names = [...presets.keys()].filter(name => name !== expected.name);
      if (!names.length) {
        const deletion=await deleteNative(expected.name, expected, presets, receipt);
        toolsLifecycle?.remove(expected.name);
        if (!deletion.remaining.size && !current()) return captureAppliedPreset('');
        return snapshotFromDisk(deletion.remaining,deletion.stamp);
      }
      // Explicitly select a surviving preset before native deletion, avoiding native fallback selection races.
      const replacement = names[0];
      const raw = rawPreset(diskPreset(presets, replacement), false);
      await loadSaved(replacement, raw);
      const deletion = await deleteNative(expected.name, expected, undefined, receipt);
      toolsLifecycle?.remove(expected.name);
      if (current() !== replacement) throw new PresetOperationError(`「${expected.name}」已删除，但当前预设发生切换，请重新读取。`, expected);
      return snapshotFromDisk(deletion.remaining, deletion.stamp);
    }),
    subscribe(callback) { callbacks.add(callback); return () => { callbacks.delete(callback); }; },
    dispose() {
      disposed = true; lifetime.abort();
      for (const cancel of [...pendingWaits]) cancel();
      for (const [event, listener] of subscriptions) source.removeListener(event, listener);
      callbacks.clear();
    },
  };
}
