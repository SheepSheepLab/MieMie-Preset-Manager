// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { scopeSettings } from './retry-settings';
import { createRetryWindows } from './retry-routing-engine';
import { resolveRetryRoutes, retryCatalog, workflowProfileInfo } from './retry-native';
import { pinyin } from 'pinyin-pro';
import { bindRetryOrigin } from './retry-reply-origin';
import { createChatTransport, type ChatMessage, type UnicodeReply } from './unicode-chat';
import { prepareAffinity } from './affinity';
import { DEFAULT_STATUS_PROMPT, prepareStatus } from './status';
import { prepareWorldReport, WORLD_REPORT_PROMPT } from './world-report';
import { DEFAULT_ISOLATION_TAGS, parseCustomTags, scanPresetTags, type IsolationSelection } from './tag-isolation';
import { applyLowThinking, type ThinkingRequest } from './low-thinking';
import { createTagIsolationDisplay, type DisplayContext } from './tag-isolation-display';
import { isMieMiePreset } from './miemie-preset';
import { canPolishReply, mergeSettingIssues, WorkflowFailure, type ReplyFailureFact, type ReplyReport, type SettingIssue } from './reply-reliability';
import { normalizeRetryRouting, type RetryRouting, type RetryCatalog, type RetryScope } from './retry-settings';
import { gatewayRetryUrl } from './gateway-retry';
import { createReplyTimings, replyTimingKey } from './reply-timing';
import { createPresetWorkflows, type NativeDirectorPlayer, type WorkflowChat, type WorkflowChatMessage } from './preset-workflows';
import { createWorkflowStore, dataObject, normalizeWorkflowPreferences, type WorkflowBridge,
  type WorkflowKind, type WorkflowPreferences, type WorkflowStore } from './workflow-settings';
import type { WorkflowRequestOptions } from './workflow-request';
import type { NoticeReplyReport, ReplyNoticeActions } from './reply-notice-data';
import { noticeFailure } from './reply-notice-data';
import type { NoticeEpochs, ReplyNoticeConfiguration } from './reply-notice-state';
import { isPendingNativeSwipe } from './native-swipe';
import { replySlot, type ReplySlot } from './safety-floor';
import { createContextLog, type ContextLog } from './context-log';
import { readHostVersion, type HostVersionSource } from './host-compat';

type Listener = (...args: unknown[]) => void;
type Content = string | Array<{ type: string; text?: string }>;
interface Message {
  identifier?: string;
  role?: string;
  content?: Content;
  tool_calls?: unknown;
}
interface Collection {
  identifier: string;
  getCollection(): Array<Message | Collection>;
}
interface ChatContext extends DisplayContext, WorkflowChat {
  chatId?: string;
  chatMetadata?: Record<string, unknown>;
  mainApi: string;
  chatCompletionSettings?: { preset_settings_openai?: unknown; chat_completion_source?: unknown; [key: string]: unknown };
  getChatCompletionModel?(): string;
  getRequestHeaders?(): HeadersInit;
  symbols?: { ignore?: symbol };
  getPresetManager?(api: string): {
    getSelectedPresetName(): string;
    getCompletionPresetByName?(name: string): unknown;
  };
  chat: Array<ChatMessage & WorkflowChatMessage & { name?: string }>;
  eventTypes: Record<string, string>;
  eventSource: {
    on(event: string, fn: Listener): void;
    makeFirst?(event: string, fn: Listener): void;
    removeListener(event: string, fn: Listener): void;
    emit?(event: string, id: number): void | Promise<void>;
  };
  stopGeneration?(): void;
}
type ToolsHost = Window & {
  SillyTavern?: { getContext(): ChatContext };
  TavernHelper?: { builtin?: { promptManager?: { messages?: Collection } } };
  toastr?: { error?(message: string, title: string): void; warning?(message: string, title: string): void;
    info?(message: string, title: string): void };
};
type InputMode = 'off' | 'pinyin' | 'unicode';
interface ToolSettings extends WorkflowPreferences {
  input: InputMode;
  reply: UnicodeReply;
  toolReply?: boolean;
  splitToolReply?: boolean;
  lowThinking?: boolean;
  affinity?: boolean;
  status?: boolean;
  statusPrompt?: string;
  worldReport?: boolean;
  worldReportPrompt?: string;
  autoRetry?: boolean;
  retryRouting?: RetryRouting;
  pinProvider?: boolean;
  tagIsolation?: boolean;
  disabledBuiltinTags?: string[];
  customTags?: string[];
}
export interface PresetTools {
  readonly contextLog?: ContextLog;
  readonly available: boolean;
  readonly unicodeAvailable: boolean;
  readonly tagIsolationAvailable: boolean;
  readonly workflows?: WorkflowStore;
  retryKeyNote(scope: RetryScope): string | undefined;
  vertexRoute?(scope: RetryScope): 'direct' | 'proxy' | undefined;
  retryCatalog(scope: RetryScope): Promise<RetryCatalog>;
  workflowRole?(): string | undefined;
  processPolisher?(): Promise<void>;
  restorePolisher?(toggle?: boolean): Promise<string | undefined>;
  workflowPreset?(): unknown;
  workflowDiagnostic?(kind: WorkflowKind, preset?: string): ReturnType<ReturnType<typeof createPresetWorkflows>['diagnostic']>;
  clearWorkflowDiagnostic?(kind: WorkflowKind): void;
  workflowBackup?(): ReturnType<ReturnType<typeof createPresetWorkflows>['currentBackup']>;
  usesOpenRouter(): boolean;
  enabled(): boolean;
  setEnabled(value: boolean): boolean;
  presetName(): string | undefined;
  settings(preset?: string): Readonly<ToolSettings>;
  setSettings(changes: Partial<ToolSettings>, expectedPreset?: string): boolean;
  renameSettings(oldName: string, newName: string): void;
  deleteSettings(name: string): void;
  lastReply(preset?: string): Readonly<NoticeReplyReport> | undefined;
  onReplyChange(listener: () => void): () => void;
  notificationEnabled(): boolean;
  noticeScope(): string | undefined;
  legacyNoticeScope?(): string | undefined;
  noticeConfiguration?(): ReplyNoticeConfiguration;
  noticeActions(): ReplyNoticeActions;
  settingWarnings?(preset?: string): readonly string[];
  notify(message: string, level?: 'info' | 'warning' | 'error', issues?: readonly SettingIssue[], fact?: ReplyFailureFact): void;
  dispose(): void;
}

const preference = 'miemie_preset_manager_message_tools_by_preset_v2';
const legacyPreference = 'miemie_preset_manager_message_tools_v1';
const defaultFormats = { input: 'off', reply: 'plain' } as const;
const defaults: Readonly<ToolSettings> = { ...defaultFormats, tagIsolation: false };
const miemieDefaults: Readonly<ToolSettings> = {
  ...defaultFormats, tagIsolation: true, affinity: true, status: true, worldReport: true,
};
const switches = ['toolReply', 'splitToolReply', 'lowThinking', 'affinity', 'status', 'worldReport',
  'autoRetry', 'pinProvider'] as const;
const legacyPinyin = 'miemie_preset_manager_pinyin_v1';
const promptKeys = ['statusPrompt', 'worldReportPrompt'] as const;
const defaultPrompts = { statusPrompt: DEFAULT_STATUS_PROMPT, worldReportPrompt: WORLD_REPORT_PROMPT };
const han = /\p{Script=Han}/u;
const alphaNumeric = /[\p{Letter}\p{Number}]/u;
const protectedOrHan = /\x60{3,}[\s\S]*?\x60{3,}|\x60+[^\x60\n]+\x60+|https?:\/\/[^\s<>"'\x60，。！？；、）\])]+|<\/?[A-Za-z][^<>\n]*>|\{\{[^{}\n]*\}\}|(\p{Script=Han}+)/gu;

export function romanizeUserText(text: string): string {
  return text.replace(protectedOrHan, (whole: string, chinese: string | undefined, offset: number) => {
    if (!chinese) return whole;
    const converted = pinyin(chinese, { toneType: 'none' });
    if (converted === chinese) return whole;
    const before = text[offset - 1] ?? '', after = text[offset + whole.length] ?? '';
    return (alphaNumeric.test(before) ? ' ' : '') + converted + (alphaNumeric.test(after) ? ' ' : '');
  });
}

function isCollection(item: Message | Collection): item is Collection {
  return 'getCollection' in item && typeof item.getCollection === 'function';
}

function sentMessages(groups: Array<Message | Collection>) {
  return groups.flatMap(group => isCollection(group) ? group.getCollection() : [group])
    .filter((item): item is Message => !isCollection(item) && Boolean(item.content || item.tool_calls));
}

function nativeDirectorPlayer(prompt: Message[], root: Collection, ctx: ChatContext, firstFloor: number): NativeDirectorPlayer | undefined {
  let floor = ctx.chat.length - 1;
  while (floor >= 0 && (!ctx.chat[floor].is_user || ctx.chat[floor].is_system)) floor--;
  if (floor < 0) return;
  const message = ctx.chat[floor];
  const hasInvocations = (item: WorkflowChatMessage) => Array.isArray(item.extra?.tool_invocations);
  if ((floor < firstFloor || floor !== ctx.chat.length - 1) && !ctx.chat.slice(floor + 1).some(hasInvocations)) return;
  const ignored = ctx.symbols?.ignore;
  if (ignored && ctx.chat.some(item => (item.extra as Record<symbol, unknown> | undefined)?.[ignored])) return;
  const floors = ctx.chat.filter(item => !item.is_system || hasInvocations(item));
  const groups = root.getCollection();
  const history = groups.find(group => group.identifier === 'chatHistory' && isCollection(group));
  if (!history || !isCollection(history)) return;
  const retained = history.getCollection().filter(item => item.identifier !== 'newMainChat' &&
    (isCollection(item) || item.role !== 'tool'));
  const firstRetained = floors.length - retained.length;
  // ST numbers history after adding depth injections, then keeps a suffix for its token budget.
  // A mismatched sequence cannot prove the current floor, even when a prompt uses identical text.
  if (firstRetained < 0 || !retained.every((item, offset) => {
    const index = firstRetained + offset, source = floors[index];
    return !isCollection(item) && item.role === (source.is_user ? 'user' : 'assistant') &&
      (item.identifier === 'chatHistory-' + (index + 1) ||
        (hasInvocations(source) && item.tool_calls && item.identifier === 'toolCall-chatHistory-' + (index + 1)));
  })) return;
  const target = retained[floors.indexOf(message) - firstRetained];
  if (!target || isCollection(target)) return;
  const flattened = sentMessages(groups), index = flattened.indexOf(target);
  if (index < 0 || flattened.length !== prompt.length || !flattened.every((item, offset) =>
    item.role === prompt[offset]?.role && item.content === prompt[offset]?.content && item.tool_calls === prompt[offset]?.tool_calls)) return;
  return { index, floor, message, text: message.mes };
}

// ST's flattened API payload drops identifiers. Find the native Chat History
// item first, then verify the matching position and content on the wire.
function replaceLatestUser(prompt: Message[], root: Collection, message: ChatContext['chat'][number]) {
  const original = message.mes?.replace(/\r/g, '').trim();
  if (!original || !han.test(original)) return;
  const groups = root.getCollection();
  const history = groups.find(group => group.identifier === 'chatHistory' && isCollection(group));
  if (!history || !isCollection(history)) return;
  const target = history.getCollection().filter((item): item is Message => !isCollection(item) && item.role === 'user' &&
    typeof item.identifier === 'string' && /^chatHistory-\d+$/.test(item.identifier)).at(-1);
  if (!target) return;
  const matchText = (text: string) => {
    for (const start of ['', message.name ? `${message.name}: ` : '']) {
      if (text === start + original || text.startsWith(start + original + '\n\n')) return start.length;
    }
    return -1;
  };
  const getText = (content: Content | undefined) => typeof content === 'string' ? content :
    content?.find(part => part.type === 'text')?.text;
  const flattened = sentMessages(groups);
  const index = flattened.indexOf(target), outgoing = prompt[index];
  if (flattened.length !== prompt.length || outgoing?.role !== 'user' || outgoing.content !== target.content) return;
  const text = getText(outgoing.content) ?? '';
  const offset = matchText(text);
  if (offset < 0) return;
  const converted = text.slice(0, offset) + romanizeUserText(original) + text.slice(offset + original.length);
  if (converted === text) return;
  const content = typeof outgoing.content === 'string' ? converted :
    outgoing.content!.map((part, index, parts) => index === parts.findIndex(entry => entry.type === 'text') ?
      { ...part, text: converted } : part);
  prompt[index] = { ...outgoing, content };
}

export function createPresetTools(host: ToolsHost, bridge: WorkflowBridge = {}): PresetTools {
  const context = () => host.SillyTavern?.getContext();
  const workflowStore = createWorkflowStore(host, bridge);
  const workflows = createPresetWorkflows(host, context, bridge, workflowStore);
  const initial = context(), source = initial?.eventSource, types = initial?.eventTypes;
  const keys = ['GENERATION_AFTER_COMMANDS', 'GENERATE_AFTER_DATA', 'GENERATION_STOPPED', 'GENERATION_ENDED', 'CHAT_CHANGED'];
  const available = Boolean(source && types && keys.every(key => typeof types[key] === 'string') &&
    host.TavernHelper?.builtin?.promptManager);
  const unicodeAvailable = Boolean(source && types && [...keys, 'CHAT_COMPLETION_PROMPT_READY', 'CHAT_COMPLETION_SETTINGS_READY']
    .every(key => typeof types[key] === 'string') && typeof host.fetch === 'function');
  const transport = createChatTransport(host);
  const retryWindows = createRetryWindows();
  const contextLog = createContextLog(host,context);
  const refreshingFrames = new Set<number>();
  const tagDisplay = createTagIsolationDisplay(host.document, context, id => {
    if (!source?.emit || !types?.MESSAGE_UPDATED || refreshingFrames.has(id)) return;
    refreshingFrames.add(id);
    void Promise.resolve(source.emit(types.MESSAGE_UPDATED, id))
      .catch(() => {}).finally(() => refreshingFrames.delete(id));
  });
  const subscriptions: Array<[string, Listener]> = [];
  const presetName = (ctx = context()) => {
    const name = ctx?.getPresetManager?.('openai')?.getSelectedPresetName() || ctx?.chatCompletionSettings?.preset_settings_openai;
    return typeof name === 'string' && name ? name : undefined;
  };
  let entries = new Map<string, ToolSettings>();
  let lastStored: string | null | undefined;
  function normalize(value: unknown): ToolSettings {
    const entry = value as (Partial<ToolSettings> & { replyRecovery?: boolean; rateLimitRetry?: boolean; thinkingMode?: string }) | null;
    const settings: ToolSettings = { ...defaultFormats };
    if (entry?.input === 'pinyin' || entry?.input === 'unicode') settings.input = entry.input;
    if (entry?.reply === 'encoded') settings.reply = entry.reply;
    for (const key of switches) if (entry?.[key] === true) settings[key] = true;
    if (entry?.autoRetry === undefined && (entry?.replyRecovery || entry?.rateLimitRetry)) settings.autoRetry = true;
    const routing = normalizeRetryRouting(entry?.retryRouting);
    if (routing) settings.retryRouting = routing;
    for (const key of promptKeys) {
      const prompt = entry?.[key];
      if (typeof prompt === 'string' && prompt.trim() && prompt.trim() !== defaultPrompts[key]) settings[key] = prompt.trim();
    }
    // A previously selected manual mode took precedence over the low-thinking switch.
    if (entry?.thinkingMode) delete settings.lowThinking;
    if (typeof entry?.tagIsolation === 'boolean') settings.tagIsolation = entry.tagIsolation;
    const inactive = entry?.disabledBuiltinTags;
    if (Array.isArray(inactive)) {
      const disabled = DEFAULT_ISOLATION_TAGS.filter(tag => inactive.includes(tag));
      if (disabled.length) settings.disabledBuiltinTags = disabled;
    }
    if (Array.isArray(entry?.customTags)) {
      settings.customTags = parseCustomTags(entry.customTags.filter(name => typeof name === 'string').join('\n')).names;
    }
    return { ...settings, ...normalizeWorkflowPreferences(dataObject(entry)) };
  }
  function saveEntries() {
    try {
      const stored = JSON.stringify(Object.fromEntries(entries));
      host.localStorage.setItem(preference, stored);
      lastStored = stored;
      return true;
    } catch { return false; }
  }
  function readEntries() {
    try {
      const stored = host.localStorage.getItem(preference) ?? null;
      if (stored && stored !== lastStored) {
        const parsed: unknown = JSON.parse(stored);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
          entries = new Map(Object.entries(parsed).map(([name, value]) => [name, normalize(value)]));
        lastStored = stored;
      } else if (!stored && lastStored === undefined) {
        const preset = presetName();
        if (!preset) return entries;
        lastStored = null;
        // Keep pre-existing preferences with the selected preset on upgrade.
        // Every other preset starts with its own defaults.
        const previous = host.localStorage.getItem(legacyPreference);
        const pinyin = !previous && host.localStorage.getItem(legacyPinyin) === 'true';
        if (previous || pinyin) {
          entries.set(preset, normalize(previous ? JSON.parse(previous) : { input: 'pinyin' }));
          saveEntries();
        }
      }
    } catch { /* Keep the current session usable if local storage is unavailable. */ }
    return entries;
  }
  function defaultsFor(name: string): Readonly<ToolSettings> {
    const preset = context()?.getPresetManager?.('openai')?.getCompletionPresetByName?.(name);
    return isMieMiePreset(preset) ? miemieDefaults : defaults;
  }
  function settingsFor(name = presetName()): Readonly<ToolSettings> {
    if (!name) return defaults;
    const saved = readEntries().get(name);
    if (!saved) return defaultsFor(name);
    // Older records can predate tag isolation. Resolve only the requested preset.
    return saved.tagIsolation === undefined ? { ...saved, tagIsolation: defaultsFor(name).tagIsolation } : saved;
  }
  function renameSettings(oldName: string, newName: string) {
    const stored = readEntries();
    const settings = stored.get(oldName);
    if (!settings || oldName === newName) return;
    stored.delete(oldName);
    stored.set(newName, settings);
    saveEntries();
    syncTagDisplay();
    changedReport();
  }
  function deleteSettings(name: string) {
    if (readEntries().delete(name)) saveEntries();
    syncTagDisplay();
    changedReport();
  }
  type OriginalTarget = ReturnType<typeof workflows.originalTarget>;
  type ChatScope = { chatId: string; chat: ChatContext['chat']; scope?: string; metadata?: ChatContext['chatMetadata'] };
  type RawInput = { raw: string; before: number };
  let startedOriginal: (ChatScope & { type: unknown; target?: OriginalTarget; stopped?: boolean; composer?: RawInput }) | undefined;
  type Attempt = ChatScope & { preset: string; lowThinking: boolean; type: unknown; input: InputMode; reply: UnicodeReply;
    composer?: RawInput; activated?: unknown[]; continueFrom?: ReplySlot;
    toolReply: boolean; splitToolReply: boolean; miemieFormat: boolean; affinity: boolean; statusPrompt?: string; worldReportPrompt?: string;
    protectedTags?: IsolationSelection;
    reliability: Pick<ToolSettings, 'autoRetry' | 'pinProvider'>;
    retryRouting?: ToolSettings['retryRouting'];
    origin?: ReturnType<typeof bindRetryOrigin>;
    workflow?: { prefs: WorkflowPreferences; options: WorkflowRequestOptions; originalTarget: OriginalTarget;
      firstFloor: number; directorPlayer?: NativeDirectorPlayer };
    noticeEpochs: NoticeEpochs; historyEnd?: number; projections: WeakSet<unknown[]>; prompt?: unknown[] };
  type Turn = ChatScope & { id: number; preset?: string; source: string; type: string; thinking?: string;
    noticeEpochs: NoticeEpochs; notice?: Partial<NoticeReplyReport>;
    directorStartedAt?: number;
    start?: number; timingKey: string; received?: boolean; partial?: boolean; warnings: string[];
    polish?: { prefs: WorkflowPreferences; options: WorkflowRequestOptions;
      prior?: { message: WorkflowChatMessage; text?: string; swipe?: number } };
    settingIssues?: readonly SettingIssue[];
    worldInfoEntries?: number; worldInfoBudget?: number; worldInfoOverflow?: boolean };
  let attempt: Attempt | undefined;
  // Native streaming emits GENERATION_ENDED immediately before MESSAGE_RECEIVED.
  // Keep the accepted route tied to its own chat/slot until that native save event.
  let pendingOrigin: Attempt | undefined;
  let turn: Turn | undefined;
  let polishing: { item: Turn; mode: 'polish' | 'translate'; controller: AbortController; promise: Promise<void>;
    target?: WorkflowChatMessage; text?: string; swipe?: number; applying: boolean } | undefined;
  let restoring: Promise<string | undefined> | undefined;
  let lastReport: (ChatScope & { preset?: string; report: NoticeReplyReport }) | undefined;
  const timings = createReplyTimings(() => host.localStorage);
  const reportListeners = new Set<() => void>();
  let disposed = false;
  const changedReport = () => { for (const listener of reportListeners) listener(); };
  const notificationEnabled = () => Boolean(host.document?.getElementById?.('send_form'));
  let notificationId = 0;
  const drafts = new Map<string, string>();
  function legacyNoticeScope() {
    const ctx = context();
    if (!ctx?.chatId) return undefined;
    const owner = ctx.groupId ?? ctx.characters?.[Number(ctx.characterId)]?.avatar ?? ctx.characterId ?? null;
    return JSON.stringify([ctx.groupId ? 'group' : 'single', owner, ctx.chatId]);
  }
  function noticeScope(ctx = context(), preset = presetName(ctx)) {
    if (!ctx) return undefined;
    return JSON.stringify([ctx.groupId ?? null, workflows.card(ctx) ?? ctx.characterId ?? null, ctx.chatId ?? null, preset ?? null]);
  }
  const captureScope = (ctx: ChatContext, preset = presetName(ctx)): ChatScope => ({
    chat: ctx.chat, chatId: ctx.chatId ?? '', scope: noticeScope(ctx, preset), metadata: ctx.chatMetadata,
  });
  function sendOriginal(settings: Readonly<ToolSettings>, ctx = context()) {
    return settings.sendPolisherOriginal ?? (workflowStore.rolePreferences(workflows.card(ctx)).sendOriginal === true);
  }
  let epochs: NoticeEpochs = {};
  let epochKeys: Partial<Record<keyof NoticeEpochs, string>> = {};
  let epochScope: string | undefined;
  let epoch = 0;
  function noticeEpochs(settings = settingsFor(), scope = noticeScope()): NoticeEpochs {
    const keys = {
      toolReply: settings.toolReply ? Boolean(settings.splitToolReply) : null,
      autoRetry: Boolean(settings.autoRetry), lowThinking: Boolean(settings.lowThinking), pinProvider: Boolean(settings.pinProvider),
      affinity: Boolean(settings.affinity), status: settings.status ? settings.statusPrompt ?? true : false,
      worldReport: settings.worldReport ? settings.worldReportPrompt ?? true : false,
      tagIsolation: settings.tagIsolation ? [settings.customTags, settings.disabledBuiltinTags] : false,
      input: settings.input, reply: settings.input === 'unicode' ? settings.reply : 'plain',
      director: Boolean(settings.director), polisher: Boolean(settings.polisher),
    } satisfies Record<keyof NoticeEpochs, unknown>;
    const previousScope = epochScope;
    const previousKeys = epochKeys;
    epochKeys = {};
    const next = { ...epochs };
    for (const key of Object.keys(keys) as Array<keyof NoticeEpochs>) {
      const value = JSON.stringify(keys[key]);
      epochKeys[key] = value;
      if (scope !== previousScope || value !== previousKeys[key]) next[key] = ++epoch;
    }
    epochScope = scope;
    epochs = next;
    return epochs;
  }
  function notify(message: string, level: 'info' | 'warning' | 'error' = 'info', issues?: readonly SettingIssue[], fact?: ReplyFailureFact) {
    const ctx = context(), preset = presetName(ctx);
    if (!ctx || !notificationEnabled()) return;
    if (turn?.start && matchesTurn(turn) && lastReport?.report.phase) {
      if (issues?.length) turn.settingIssues = mergeSettingIssues(turn.settingIssues, issues);
      else if (!turn.warnings.includes(message)) turn.warnings.push(message);
      reportTurn(turn, lastReport.report);
      return;
    }
    const id = ++notificationId;
    lastReport = { ...captureScope(ctx, preset), preset, report: {
      notificationId: id, noticeEpochs: noticeEpochs(), noticeLevel: level, outcome: level === 'error' ? 'error' : 'unknown',
      attempts: 0, failure: message, failureFact: fact, settingIssues: issues, noticeFinal: true,
    } };
    changedReport();
  }
  const matchesTurn = (item: ChatScope, ctx = context()) => item.chat === ctx?.chat && item.chatId === ctx?.chatId && item.scope === noticeScope(ctx);
  function reportTurn(item: Turn, report: NoticeReplyReport, final = false) {
    if (disposed || !item.start || !matchesTurn(item)) return;
    if (!report.phase && item.scope) {
      if (report.partialText) drafts.set(item.scope, report.partialText);
      else if (report.outcome === 'complete') drafts.delete(item.scope);
    }
    const notice = item.notice ??= {};
    const now = Date.now();
    if (report.gatewayRetry) {
      notice.localGatewayRetry = Math.max(notice.localGatewayRetry ?? 0, report.gatewayRetry.attempt);
      // A gateway waiting event announces a round. The retrying event confirms it started.
      if (report.waitingUntil === undefined)
        notice.mainGatewayRetries = Math.max(notice.mainGatewayRetries ?? 0, report.gatewayRetry.attempt);
    }
    if (report.workflowStage === 'director') {
      item.directorStartedAt ??= report.workflowStartedAt;
      if (!report.phase && item.directorStartedAt !== undefined) notice.directorElapsedMs = now - item.directorStartedAt;
    } else if (!report.workflowStage && report.directorCompleted && item.directorStartedAt !== undefined) {
      notice.directorElapsedMs ??= now - item.directorStartedAt;
      notice.mainStartedAt ??= now;
    }
    if (report.workflowStage === 'polisher' && !report.manualWorkflow && report.workflowStartedAt !== undefined)
      notice.mainElapsedMs ??= report.workflowStartedAt - (notice.mainStartedAt ?? item.start);
    if (report.retryReason) notice.mainRetryReasons = [...new Set([...(notice.mainRetryReasons ?? []), report.retryReason])];
    if (report.workflowStage === 'director' && report.workflowRetryReason)
      notice.directorRetryReasons = [...new Set([...(notice.directorRetryReasons ?? []), report.workflowRetryReason])];
    if (report.workflowStage === 'polisher' && report.workflowRetryReason)
      notice.polisherRetryReasons = [...new Set([...(notice.polisherRetryReasons ?? []), report.workflowRetryReason])];
    if (report.directorAttempts) notice.directorAPI = workflows.diagnostic('director', item.preset)?.trace?.notice ?? notice.directorAPI;
    if (report.polisherAttempts) notice.polisherAPI = workflows.diagnostic('polisher', item.preset)?.trace?.notice ?? notice.polisherAPI;
    const issues = mergeSettingIssues(item.settingIssues, report.settingIssues);
    lastReport = { preset: item.preset, chatId: item.chatId, chat: item.chat, scope: item.scope, metadata: item.metadata, report: {
      ...report, ...notice, noticeFinal: final, thinking: item.thinking, notificationId: item.id, noticeEpochs: item.noticeEpochs,
      turnStartedAt: item.start,
      worldInfoEntries: item.worldInfoEntries, worldInfoBudget: item.worldInfoBudget, worldInfoOverflow: item.worldInfoOverflow,
      turnFinishedAt: report.phase ? undefined : report.turnFinishedAt ?? Date.now(),
      estimateMs: timings.estimate(item.timingKey), warnings: [...new Set([...item.warnings, ...(report.warnings ?? [])])],
      settingIssues: issues,
    } };
    changedReport();
  }
  function noticeConfiguration(): ReplyNoticeConfiguration {
    const ctx = context(), settings = settingsFor(presetName(ctx));
    let mainModel: string | undefined;
    if (ctx?.mainApi === 'openai') {
      try { mainModel = ctx.getChatCompletionModel?.(); }
      catch { /* Model selection may be unavailable while the connection changes. */ }
    }
    const workflow = (kind: WorkflowKind) => {
      const id = workflowStore.connection(kind).profileId;
      const profile = id ? workflowProfileInfo(host, id) : undefined;
      return { enabled: settings[kind] === true, source: profile?.source, model: profile?.model };
    };
    const completionSource = ctx?.chatCompletionSettings?.chat_completion_source;
    const observed = ctx?.mainApi === 'openai' && unicodeAvailable;
    return {
      main: { enabled: ctx ? Boolean(ctx.mainApi) : undefined,
        source: ctx?.mainApi === 'openai' && typeof completionSource === 'string' ? completionSource : ctx?.mainApi,
        model: mainModel },
      director: workflow('director'), polisher: workflow('polisher'),
      epochs: noticeEpochs(settings, noticeScope(ctx)),
      features: {
        toolReply: settings.toolReply ? { mode: settings.splitToolReply ? '多工具' : '单工具', observable: observed,
          unsupported: !observed } : undefined,
        autoRetry: settings.autoRetry ? { unsupported: !observed && !settings.director && !settings.polisher } : undefined,
        lowThinking: settings.lowThinking ? { observable: observed, unsupported: !observed } : undefined,
        pinProvider: settings.pinProvider ? { unsupported: completionSource !== 'openrouter' &&
          !settings.director && !settings.polisher } : undefined,
        affinity: settings.affinity ? { unsupported: !observed } : undefined,
        status: settings.status ? { unsupported: !observed } : undefined,
        worldReport: settings.worldReport ? { unsupported: !observed } : undefined,
        tagIsolation: settings.tagIsolation ? { unsupported: !tagDisplay.available } : undefined,
        input: settings.input === 'off' ? undefined : settings.input === 'pinyin'
          ? { mode: '拼音', unsupported: !available || ctx?.mainApi !== 'openai' }
          : { mode: 'Unicode 转义', unsupported: !observed },
        reply: settings.input === 'unicode' && settings.reply === 'encoded'
          ? { mode: 'Unicode 转义', unsupported: !observed } : undefined,
      },
    };
  }
  function showReport(item: Attempt, report: ReplyReport, tracked?: Turn) {
    if (tracked) {
      if (turn === tracked) reportTurn(tracked, report);
      return;
    }
    if (attempt !== item || !sameChat(item) || item.scope !== noticeScope()) return;
    lastReport = { preset: item.preset, chatId: item.chatId, chat: item.chat, scope: item.scope,
      report: { ...report, noticeEpochs: item.noticeEpochs } };
    changedReport();
  }
  function workflowOptions(settings: ToolSettings, ctx = context()): WorkflowRequestOptions {
    return { retryWindows, resolveRoutes: (kind, body, captured) =>
      resolveRetryRoutes(host, kind, body, settings.autoRetry ? scopeSettings(settings.retryRouting, kind) : undefined, workflowStore, captured),
      requestHeaders: () => context()?.getRequestHeaders?.(), autoRetry: settings.autoRetry, lowThinking: settings.lowThinking, toolReply: settings.toolReply,
      pinProvider: settings.pinProvider, reply: settings.input === 'unicode' ? settings.reply : undefined,
      maxTokens: ctx?.chatCompletionSettings?.openai_max_tokens };
  }
  function auxiliaryTurn() {
    const ctx = context();
    if (!ctx?.chatId) return;
    return { ...captureScope(ctx), id: ++notificationId, preset: presetName(ctx), type: 'polisher',
      source: ctx.mainApi, timingKey: replyTimingKey(ctx.mainApi), start: Date.now(), warnings: [],
      noticeEpochs: noticeEpochs() } satisfies Turn;
  }
  let failedPolisher: { id: number; target: WorkflowChatMessage; text: string; swipe?: number } | undefined;
  function processPolisher(prefs: WorkflowPreferences, options: WorkflowRequestOptions, target?: Turn,
    expected?: WorkflowChatMessage, base?: ReplyReport) {
    if (disposed) return Promise.resolve();
    if (polishing) return polishing.promise;
    const item = target ?? auxiliaryTurn();
    if (!item || restoring || (!target && (attempt || turn?.start))) {
      notify('请在单人角色聊天的当前回复完成后再处理。', 'warning');
      return Promise.resolve();
    }
    const controller = new AbortController();
    const message = expected ?? [...item.chat].reverse().find(entry => !entry.is_user && !entry.is_system);
    const mode: 'polish' | 'translate' = workflowStore.selectedPolisher(prefs, workflows.card())?.lane === 'translate' ? 'translate' : 'polish';
    const active = { item, mode, controller, promise: Promise.resolve(), target: message,
      text: message?.mes, swipe: message?.swipe_id, applying: false };
    failedPolisher = undefined;
    polishing = active;
    const report: NoticeReplyReport = { ...base, source: base?.source ?? item.source, outcome: 'complete',
      attempts: base?.attempts ?? 0, workflowStage: 'polisher', phase: 'sending', workflowStartedAt: Date.now(),
      manualWorkflow: target ? undefined : mode, polisherMode: mode,
      turnFinishedAt: undefined, waitingSeconds: undefined, waitingSince: undefined, waitingUntil: undefined,
      gatewayRetry: undefined, retryRoute: undefined, cancelWait: () => controller.abort() };
    const publish = (final = false) => {
      if (polishing === active && matchesTurn(item)) reportTurn(item, report, final);
    };
    active.promise = (async () => {
      publish();
      try {
        await workflows.process(prefs, options, controller.signal, (phase, attempts, wait, reason, failure, route) => {
          const now = Date.now();
          active.applying = phase === 'applying';
          Object.assign(report, { phase, polisherAttempts: attempts || report.polisherAttempts, waitingSeconds: wait,
            waitingSince: wait ? now : undefined, waitingUntil: wait ? now + wait * 1000 : undefined,
            workflowRetryReason: reason, workflowFailure: failure, retryRoute: route, cancelWait: phase === 'applying' ? undefined : () => controller.abort() });
          publish();
        }, issue => { report.settingIssues = mergeSettingIssues(report.settingIssues, [issue]); }, expected, item.preset);
        report.workflowResult = 'complete';
      } catch (error) {
        report.workflowResult = controller.signal.aborted ? 'canceled' : 'error';
        if (controller.signal.aborted) report.cancellation = '润色或翻译请求已停止，当前正文已保留。';
        else {
          const { fact, outcome, httpStatus, route } = error instanceof WorkflowFailure ? error : {};
          report.retryRoute = route;
          const unchanged = !active.applying && message && active.text && message.mes === active.text &&
            message.swipe_id === active.swipe;
          report.workflowFailure = { fact, outcome, httpStatus, beforeWrite: Boolean(unchanged) };
          if (unchanged) failedPolisher = {id: item.id, target: message, text: active.text!, swipe: active.swipe};
          const { detail } = noticeFailure(report);
          report.settingIssues = mergeSettingIssues([{ setting: '润色工具', problem: detail, solution: '' }], report.settingIssues);
        }
      } finally {
        Object.assign(report, { phase: undefined, waitingSeconds: undefined, waitingSince: undefined,
          waitingUntil: undefined, workflowRetryReason: undefined, turnFinishedAt: Date.now(), cancelWait: undefined });
        if (polishing === active) {
          polishing = undefined;
          reportTurn(item, report, true);
        }
      }
    })();
    return active.promise;
  }
  const unsupportedIssue = (setting: string, problem: string): SettingIssue => ({
    setting, problem,
    solution: /^(?:拼音|Unicode 转义)$/.test(setting) ?
      '在【预设工具】将【发送格式】改为【原文】，或换用支持此功能的酒馆连接。' :
      '在【预设工具】关闭【' + setting + '】，或换用支持此功能的酒馆连接。',
  });
  const clear = () => { attempt = undefined; };
  const sameChat = (item: Attempt, ctx = context()) =>
    ctx?.mainApi === 'openai' && matchesTurn(item, ctx);
  const usesTransport = (item: Attempt) => item.input === 'unicode' || item.toolReply || item.affinity ||
    Boolean(item.statusPrompt || item.worldReportPrompt || item.workflow?.prefs.director || item.workflow?.originalTarget) ||
    Object.values(item.reliability).some(Boolean);
  function listen(key: string, fn: Listener, first = false) {
    const event = types![key];
    if (first && source!.makeFirst) source!.makeFirst(event, fn);
    else source!.on(event, fn);
    subscriptions.push([event, fn]);
  }
  function protectedTags(settings: Readonly<ToolSettings>, preset: string | undefined) {
    if (settings.tagIsolation === false || !tagDisplay.available) return;
    const custom = settings.customTags ?? [];
    const disabled = new Set(settings.disabledBuiltinTags);
    const candidates = preset && defaultsFor(preset) === miemieDefaults ? [...DEFAULT_ISOLATION_TAGS, ...custom] : custom;
    const names = disabled.size ? candidates.filter(name => !disabled.has(name)) : candidates;
    if (!names.length && disabled.size === DEFAULT_ISOLATION_TAGS.length) return;
    return { names, disabled };
  }
  let displayTagKey: string | undefined;
  function syncTagDisplay() {
    const preset = presetName();
    const tags = protectedTags(settingsFor(preset), preset);
    const key = tags && JSON.stringify([tags.names, [...tags.disabled]]);
    if (key === displayTagKey) return;
    displayTagKey = key;
    tagDisplay.set(tags);
  }
  syncTagDisplay();
  for (const key of ['PRESET_CHANGED', 'OAI_PRESET_CHANGED_AFTER', 'CHAT_CHANGED'])
    if (source && types?.[key]) listen(key, syncTagDisplay);
  for (const key of ['PRESET_CHANGED', 'OAI_PRESET_CHANGED_AFTER'])
    if (source && types?.[key]) listen(key, () => {
      if (attempt && !sameChat(attempt)) { transport.cancelActive(); clear(); }
      if (polishing && !matchesTurn(polishing.item)) polishing.controller.abort();
      changedReport();
    });
  if (source && types?.PRESET_RENAMED) listen('PRESET_RENAMED', payload => {
    const change = payload as { apiId?: string; oldName?: string; newName?: string } | undefined;
    if (change?.apiId === 'openai' && change.oldName && change.newName) renameSettings(change.oldName, change.newName);
  });
  if (source && types?.PRESET_DELETED) listen('PRESET_DELETED', payload => {
    const change = payload as { apiId?: string; name?: string } | undefined;
    if (change?.apiId === 'openai' && change.name) deleteSettings(change.name);
  });
  const onStorage = (event: StorageEvent) => { if (event.key === preference) { syncTagDisplay(); changedReport(); } };
  host.addEventListener?.('storage', onStorage);
  if (tagDisplay.available && !tagDisplay.modern && source && types) {
    for (const key of ['CHARACTER_MESSAGE_RENDERED', 'MESSAGE_SWIPED', 'MESSAGE_UPDATED', 'CHAT_CHANGED', 'MORE_MESSAGES_LOADED']) {
      if (typeof types[key] !== 'string') continue;
      listen(key, id => {
        if (settingsFor().tagIsolation === false || refreshingFrames.has(Number(id))) return;
        tagDisplay.refresh(key === 'CHAT_CHANGED' || key === 'MORE_MESSAGES_LOADED' ? undefined : Number(id));
      }, true);
    }
  }
  if (available || unicodeAvailable) {
    if (types?.GENERATION_STARTED) listen('GENERATION_STARTED', async (type, _options, dry) => {
      const ctx = context();
      if (dry !== true && ctx?.chatId) {
        const starting: NonNullable<typeof startedOriginal> = { ...captureScope(ctx), type };
        if (type === 'normal' && !(_options as { automatic_trigger?: boolean } | undefined)?.automatic_trigger) {
          const raw = (host.document?.getElementById?.('send_textarea') as HTMLTextAreaElement | null)?.value;
          if (raw) starting.composer = { raw, before: ctx.chat.length };
        }
        startedOriginal = starting;
        await (restoring ?? polishing?.promise);
        if (startedOriginal === starting && !starting.stopped && matchesTurn(starting)) starting.target = workflows.originalTarget(type);
      }
    });
    listen('GENERATION_AFTER_COMMANDS', (type, _options, dryRun) => {
      if (dryRun === true) return;
      contextLog.begin();
      pendingOrigin = undefined;
      const ctx = context();
      const starting = startedOriginal && matchesTurn(startedOriginal, ctx) ? startedOriginal : undefined;
      startedOriginal = undefined;
      if (starting?.stopped) return;
      const originalTarget = starting && starting.type === type ? starting.target : workflows.originalTarget(type);
      if (polishing && !polishing.applying) polishing.controller.abort();
      transport.cancelActive();
      clear();
      const preset = presetName(ctx);
      turn = ctx?.chatId && ['normal', 'regenerate', 'swipe', 'continue'].includes(String(type)) && host.document?.getElementById?.('send_form') ?
        { ...captureScope(ctx, preset), id: ++notificationId, preset, type: String(type), source: ctx.mainApi ?? '',
          timingKey: replyTimingKey(ctx.mainApi ?? ''), warnings: [], noticeEpochs: noticeEpochs() } : undefined;
      if (lastReport) { lastReport = undefined; changedReport(); }
      if (!preset) return;
      const settings = settingsFor(preset), { input, reply } = settings;
      if (!ctx?.chatId || !['normal', 'regenerate', 'swipe', 'continue'].includes(String(type))) return;
      const options = workflowOptions(settings, ctx);
      if (turn && settings.polisher && type !== 'continue') {
        const message = [...ctx.chat].reverse().find(item => !item.is_system && !item.is_user);
        turn.polish = { prefs: settings, options, prior: message ? { message, text: message.mes, swipe: message.swipe_id } : undefined };
      }
      if (ctx.mainApi !== 'openai' || !unicodeAvailable) {
        const skipped = [
          settings.toolReply && '工具调用回复', settings.autoRetry && '自动重试与防截断',
          settings.lowThinking && '低思考模式',
          settings.input === 'unicode' && 'Unicode 转义',
          settings.pinProvider && '防路由', settings.affinity && '好感度引擎', settings.director && '故事导演',
          settings.status && '状态栏引擎', settings.worldReport && '世界运行报告引擎',
        ].filter((name): name is string => typeof name === 'string');
        if (skipped.length) {
          const note = '当前酒馆连接无法应用：' + skipped.join('、') + '。本轮沿用酒馆发送方式。';
          const issues = skipped.map(setting => unsupportedIssue(setting, '本轮的酒馆环境或连接不支持这个选项。'));
          if (turn) turn.settingIssues = issues;
          else notify(note, 'warning', issues);
        }
      }
      if (ctx.mainApi !== 'openai') return;
      if (settings.toolReply && type === 'continue')
        turn?.warnings.push('手动续写沿用酒馆原来的续写格式，本轮未使用咩咩工具调用。');
      const lowThinking = settings.lowThinking === true && unicodeAvailable;
      const toolReply = settings.toolReply === true && unicodeAvailable && type !== 'continue';
      const splitToolReply = toolReply && settings.splitToolReply === true;
      const affinity = settings.affinity === true && unicodeAvailable;
      const statusPrompt = settings.status === true && unicodeAvailable ? settings.statusPrompt ?? DEFAULT_STATUS_PROMPT : undefined;
      const worldReportPrompt = settings.worldReport === true && unicodeAvailable ? settings.worldReportPrompt ?? WORLD_REPORT_PROMPT : undefined;
      const reliability = unicodeAvailable ? { autoRetry: settings.autoRetry, pinProvider: settings.pinProvider } : {};
      if ((input === 'pinyin' && available) || (input === 'unicode' && unicodeAvailable) || lowThinking || toolReply ||
          affinity || statusPrompt || worldReportPrompt || Object.values(reliability).some(Boolean) || unicodeAvailable) {
        const last = ctx.chat.at(-1);
        // At this native event, a re-roll target is still in the chat. ST may
        // clear, replace or remove that entry before sending the request.
        const replacingReply = (type === 'swipe' || type === 'regenerate') && last && !last.is_user && !last.is_system;
        const historyEnd = replacingReply ? ctx.chat.length - 1 : undefined;
        const original = sendOriginal(settings, ctx) ? originalTarget : undefined;
        attempt = { ...captureScope(ctx, preset), preset, lowThinking, type, input, reply, toolReply,
          composer: starting?.type === type ? starting?.composer : undefined,
          continueFrom: type === 'continue' ? replySlot(ctx.chat,ctx.chat.length-1) : undefined,
          splitToolReply, miemieFormat: splitToolReply && defaultsFor(preset) === miemieDefaults,
          affinity, statusPrompt, worldReportPrompt, reliability, retryRouting: settings.retryRouting,
          workflow: settings.director || original ? { prefs: { ...settings, director: settings.director && type !== 'continue' },
            options, originalTarget: original, firstFloor: ctx.chat.length } : undefined,
          protectedTags: protectedTags(settings, preset), noticeEpochs: turn?.noticeEpochs ?? noticeEpochs(),
          historyEnd, projections: new WeakSet() };
      }
    });
    listen('GENERATE_AFTER_DATA', (data, dryRun) => {
      if (dryRun === false && turn && !turn.start && matchesTurn(turn)) {
        turn.start = Date.now();
        reportTurn(turn, { phase: 'sending', outcome: 'unknown', attempts: 0, source: turn.source,
          cancelWait: context()?.stopGeneration ? () => context()?.stopGeneration?.() : undefined });
      }
      if (dryRun !== false || !attempt || !sameChat(attempt)) return;
      const prompt = (data as { prompt?: unknown } | null)?.prompt;
      if (!Array.isArray(prompt)) return;
      const current = attempt;
      if (usesTransport(current) || current.lowThinking) {
        if (!current.projections.has(prompt)) return;
        current.prompt = prompt;
      } else if (unicodeAvailable) {
        if (current.projections.has(prompt)) current.prompt = prompt;
      } else clear();
      const root = host.TavernHelper?.builtin?.promptManager?.messages;
      if (current.type === 'normal' && current.workflow?.prefs.director) {
        const ctx = context();
        current.workflow.directorPlayer = ctx && typeof root?.getCollection === 'function' ?
          nativeDirectorPlayer(prompt, root, ctx, current.workflow.firstFloor) : undefined;
      }
      if (current.input !== 'pinyin' || typeof root?.getCollection !== 'function') return;
      const message = current.chat.filter(item => item.is_user === true && !item.is_system).at(-1);
      if (message) replaceLatestUser(prompt, root, message);
    });
    if (types?.WORLD_INFO_ACTIVATED) listen('WORLD_INFO_ACTIVATED', entries => {
      if (turn && !turn.start && matchesTurn(turn) && Array.isArray(entries)) {
        turn.worldInfoEntries = entries.length;
        if (attempt && sameChat(attempt)) attempt.activated = entries;
      }
    });
    if (types?.WORLDINFO_SCAN_DONE) listen('WORLDINFO_SCAN_DONE', event => {
      const budget = (event as { budget?: { current?: unknown; overflowed?: unknown } } | undefined)?.budget;
      if (!turn || turn.start || !matchesTurn(turn) || !budget) return;
      if (typeof budget.current === 'number' && Number.isFinite(budget.current)) turn.worldInfoBudget = budget.current;
      if (typeof budget.overflowed === 'boolean') turn.worldInfoOverflow = budget.overflowed;
    });
    for (const key of ['GENERATION_STOPPED', 'GENERATION_ENDED']) listen(key, clear);
    if (types?.STREAM_TOKEN_RECEIVED) listen('STREAM_TOKEN_RECEIVED', text => {
      if (!turn?.start || turn.partial || typeof text !== 'string' || !text.trim() || !lastReport?.report.phase) return;
      turn.partial = true;
      if (lastReport.report.phase === 'sending') reportTurn(turn, {
        ...lastReport.report, attempts: Math.max(1, lastReport.report.attempts), phase: 'receiving',
      });
    });
    if (types?.TOOL_CALLS_PERFORMED) listen('TOOL_CALLS_PERFORMED', invocations => {
      const item = pendingOrigin;
      if (item && sameChat(item) && item.metadata === context()?.chatMetadata && item.origin?.performed(invocations))
        pendingOrigin = undefined;
    });
    if (types?.MESSAGE_RECEIVED) listen('MESSAGE_RECEIVED', (index, kind) => {
      contextLog.received(Number(index),kind);
      const item = pendingOrigin;
      if (item && sameChat(item) && item.metadata === context()?.chatMetadata && item.origin?.received(Number(index),kind))
        pendingOrigin = undefined;
      if (!turn?.start || !matchesTurn(turn) || kind === 'first_message' || !lastReport?.report.phase) return;
      const message = turn.chat[Number(index)];
      if (!message || message.is_user || message.is_system || !message.mes?.trim() || message.mes.trim() === '...') return;
      turn.received = true;
      const settings = turn.preset ? settingsFor(turn.preset) : undefined;
      const selection = settings && protectedTags(settings, turn.preset);
      if (selection) {
        const scanned = scanPresetTags(message.mes, selection);
        if (scanned.isolated.length) {
          const note = `本轮有 ${scanned.isolated.length} 个落单或示例标签，由显示隔离处理。`;
          if (!turn.warnings.includes(note)) turn.warnings.push(note);
        }
      }
      if (!lastReport.report.waitingSeconds) reportTurn(turn, {
        ...lastReport.report, attempts: Math.max(1, lastReport.report.attempts), phase: 'applying',
      });
    });
    listen('GENERATION_ENDED', () => {
      contextLog.ended();
      const finished = turn;
      // Native Stop emits ENDED just before STOPPED. Give cancellation the
      // same turn before deciding the final status.
      queueMicrotask(() => {
        if (!finished || turn !== finished) return;
        if (!finished.start || !matchesTurn(finished) || lastReport?.report.notificationId !== finished.id) {
          turn = undefined;
          return;
        }
        const previous = lastReport.report;
        const message = [...finished.chat].reverse().find(item => !item.is_user && !item.is_system);
        const prior = finished.polish?.prior;
        const newReply = message?.mes?.trim() && message.mes.trim() !== '...' &&
          (message !== prior?.message || message.mes !== prior?.text || message.swipe_id !== prior?.swipe);
        const completed = canPolishReply(previous, Boolean(finished.received || newReply));
        const polish = finished.polish && completed && newReply && message ? finished.polish : undefined;
        let report = previous;
        if (previous.phase) {
          const success = finished.received || previous.outcome === 'complete';
          const end = Date.now();
          if (success && finished.type === 'normal' && !previous.directorAttempts && !previous.retryRound &&
              !previous.continued && previous.attempts <= 1)
            timings.record(finished.timingKey, end - finished.start);
          report = { ...previous, phase: undefined, cancelWait: undefined,
            outcome: success ? 'complete' : finished.partial ? 'interrupted' : 'error', turnFinishedAt: end,
            failure: success ? undefined : finished.partial ? '只收到部分回复。' : '本轮未收到可用回复。' };
        }
        turn = undefined;
        if (polish) void processPolisher(polish.prefs, polish.options, finished, message, report);
        else reportTurn(finished, report, true);
      });
    });
    listen('GENERATION_STOPPED', () => {
      contextLog.stop();
      pendingOrigin = undefined;
      if (startedOriginal) startedOriginal.stopped = true;
      transport.cancelActive();
      if (polishing) { polishing.controller.abort(); return; }
      if (!lastReport || lastReport.scope !== noticeScope()) return;
      const { report } = lastReport;
      if (!report.phase && !report.waitingSeconds && !report.cancelWait && (!report.continued || report.recovered) && report.outcome !== 'canceled') return;
      turn = undefined;
      lastReport.report = { ...report, phase: undefined, continued: false, waitingSeconds: undefined,
        waitingSince: undefined, waitingUntil: undefined, gatewayRetry: undefined, failure: undefined,
        cancelWait: undefined, outcome: 'canceled', workflowResult: report.workflowStage === 'director' ? 'canceled' : report.workflowResult,
        workflowRetryReason: undefined, turnFinishedAt: Date.now(), noticeFinal: true, cancellation: '酒馆已发出停止生成事件。' };
      changedReport();
    });
    listen('CHAT_CHANGED', () => {
      contextLog.changed();
      const ctx = context();
      const ownerKnown = ctx?.groupId != null || Boolean(workflows.card(ctx));
      // ST loads the chat and exposes Send before it emits this event. Keep
      // work already started in that exact load; native reloads replace its
      // metadata even when the chat ID and the reused message array are equal.
      const isCurrentLoad = (item?: ChatScope) => item && ownerKnown && item.metadata &&
        item.metadata === ctx?.chatMetadata && matchesTurn(item, ctx);
      if (!isCurrentLoad(pendingOrigin)) pendingOrigin = undefined;
      if (!isCurrentLoad(startedOriginal)) startedOriginal = undefined;
      if (!attempt || !isCurrentLoad(attempt) || !sameChat(attempt, ctx)) { transport.cancelActive(); clear(); }
      if (polishing && !isCurrentLoad(polishing.item)) polishing.controller.abort();
      if (!isCurrentLoad(turn)) turn = undefined;
      if (!isCurrentLoad(lastReport)) lastReport = undefined;
      if (!attempt && !turn && !lastReport && !isCurrentLoad(polishing?.item)) workflows.clearDiagnostic();
      changedReport();
    });
    for (const key of ['MESSAGE_SWIPED', 'MESSAGE_EDITED', 'MESSAGE_DELETED', 'MESSAGE_UPDATED']) {
      if (!types?.[key]) continue;
      listen(key, () => {
        if (key === 'MESSAGE_DELETED' || key === 'MESSAGE_SWIPED') contextLog.changed();
        const active = polishing;
        if (active && !active.applying) {
          const latest = [...(context()?.chat ?? [])].reverse().find(entry => !entry.is_user && !entry.is_system);
          if (latest !== active.target || latest?.mes !== active.text || latest?.swipe_id !== active.swipe) active.controller.abort();
        }
        changedReport();
      });
    }
  }
  if (unicodeAvailable) {
    listen('CHAT_COMPLETION_PROMPT_READY', event => {
      const data = event as { chat?: unknown; dryRun?: boolean } | null;
      if (attempt && data?.dryRun === false &&
          Array.isArray(data.chat) && sameChat(attempt)) {
        attempt.projections.add(data.chat);
      }
    });
    listen('CHAT_COMPLETION_SETTINGS_READY', async event => {
      const request = event as (ThinkingRequest & { type?: unknown; messages?: unknown }) | null;
      const current = attempt;
      if (!request || !current?.prompt || !sameChat(current) || request.type !== current.type ||
          !Array.isArray(request.messages) || request.messages.length !== current.prompt.length ||
          !request.messages.every((message, index) => message === current.prompt![index])) return;
      current.prompt = undefined;
      const valid = () => attempt === current && sameChat(current);
      const hostVersion = readHostVersion(host as HostVersionSource) ?? '';
      if (current.lowThinking) {
        const result = await applyLowThinking(request, host, valid, hostVersion);
        if (!valid()) return;
        if (result && !result.applied && result.reason) {
          notify('低思考模式：' + result.reason, 'warning', [unsupportedIssue('低思考模式', result.reason)]);
        } else if (result?.applied) {
          if (turn) turn.thinking = '最低可用';
        }
      }
      const required = usesTransport(current);
      const watchGateway = typeof host.setTimeout === 'function' && gatewayRetryUrl(request as Record<string, unknown>);
      const tracked = turn?.start && matchesTurn(turn) ? turn : undefined;
      if ((!required && !watchGateway && !tracked && !notificationEnabled()) || attempt !== current || !sameChat(current)) return;
      if (tracked) {
        const source = String(request.chat_completion_source ?? tracked.source);
        const model = typeof request.model === 'string' ? request.model : undefined;
        tracked.timingKey = replyTimingKey(source, model, Boolean((request as Record<string, unknown>).stream));
      }
      const warn = (message: string, setting: string, solution: string) => {
        const issue = { setting, problem: message, solution };
        if (tracked && turn === tracked && lastReport) {
          tracked.settingIssues = mergeSettingIssues(tracked.settingIssues, [issue]);
          reportTurn(tracked, lastReport.report);
        } else notify(message, 'warning', [issue]);
      };
      const continuing = current.type === 'continue';
      const workflow = current.workflow;
      const originalTarget = workflow?.originalTarget;
      const player = workflow?.prefs.director ?
        [...current.chat].reverse().find(item => item.is_user && !item.is_system)?.mes ?? '' : '';
      const trimmedPlayer = player.replace(/\r/g, '').trim();
      const userVariants = current.input === 'pinyin' ? [player, trimmedPlayer, romanizeUserText(trimmedPlayer)] : [player, trimmedPlayer];
      if (current.reliability.autoRetry) current.origin = bindRetryOrigin(current.chat, current.type, current.historyEnd);
      if (!transport.mark(request as Record<string, unknown>, {
        onDispatch: contextLog.observe(context(), current.type, current.composer,
          host.TavernHelper?.builtin?.promptManager, current.activated, current.continueFrom),
        onRetryOrigin: origin => {
          if (attempt !== current) return;
          current.origin?.select(origin);
          pendingOrigin = origin ? current : undefined;
        },
        reply: current.input === 'unicode' ? current.reply : undefined,
        toolReply: current.toolReply,
        splitToolReply: current.splitToolReply,
        miemieFormat: current.miemieFormat,
        retryWindows, vertexPolicy: scopeSettings(current.retryRouting, 'main').vertexPolicy,
        resolveRoutes: current.reliability.autoRetry ? body =>
          resolveRetryRoutes(host, 'main', body, scopeSettings(current.retryRouting, 'main'), workflowStore) : undefined,
        recovery: current.reliability.autoRetry,
        retryEmpty: current.reliability.autoRetry,
        waitForCompletion: current.reliability.autoRetry,
        protectedTags: current.protectedTags?.names,
        diagnose: true,
        retryRateLimit: current.reliability.autoRetry,
        pinProvider: current.reliability.pinProvider,
        progress: Boolean(tracked && notificationEnabled()),
        stop: tracked && context()?.stopGeneration ? () => context()?.stopGeneration?.() : undefined,
        onReport: report => showReport(current, report, tracked),
        rewriteHistory: originalTarget ? (messages, issue) => sendOriginal(settingsFor(current.preset), context())
          ? workflows.originalForRequest(messages, originalTarget, issue, current.preset) : messages : undefined,
        director: workflow?.prefs.director ? (messages, signal, progress, issue) =>
          workflows.plan(messages, workflow.prefs, workflow.options, signal, progress, issue, userVariants,
            current.preset, workflow.directorPlayer, () => attempt === current && sameChat(current) && presetName() === current.preset) : undefined,
        affinity: current.affinity ? messages => prepareAffinity(messages, current.chat, current.historyEnd,
          () => warn('本回合的好感度变动无法确认，已保留上次的完整名单。', '好感度引擎',
            '检查回复的好感度标签和名单格式。反复出现时，可在【对话状态】关闭【好感度引擎】。'), continuing) : undefined,
        status: current.statusPrompt ?
          messages => prepareStatus(messages, current.chat, current.historyEnd,
            () => warn('本回合的状态栏变动无法确认。', '状态栏引擎',
            '检查状态栏提示词或恢复默认提示词。反复出现时，可在【对话状态】关闭【状态栏引擎】。'), continuing, current.statusPrompt, current.protectedTags) : undefined,
        worldReport: current.worldReportPrompt ?
          messages => prepareWorldReport(messages, current.chat, current.historyEnd,
            () => warn('本回合的世界运行报告变动无法确认。', '世界运行报告引擎',
            '检查世界运行报告提示词或恢复默认提示词。反复出现时，可在【对话状态】关闭【世界运行报告引擎】。'), continuing, current.worldReportPrompt) : undefined,
        valid: () => attempt === current && sameChat(current),
      }) && required) {
        notify('预设工具暂未接入，本轮由酒馆照常发送。', 'warning', [{
          setting: '预设工具', problem: '预设工具暂未接入，本轮由酒馆照常发送。',
          solution: '需要使用预设工具时，可刷新酒馆后重试。',
        }], 'host-adapter');
      }
    });
  }
  function settingWarnings(name = presetName()) {
    const settings = settingsFor(name);
    return [
      settings.input === 'pinyin' && !available && '拼音',
      settings.tagIsolation && !tagDisplay.available && '标签隔离',
      ...(!unicodeAvailable ? [
        settings.input === 'unicode' && 'Unicode 转义', settings.toolReply && '工具调用回复',
        settings.autoRetry && '自动重试与防截断', settings.lowThinking && '低思考模式',
        settings.pinProvider && '防路由', settings.affinity && '好感度引擎',
        settings.status && '状态栏引擎', settings.worldReport && '世界运行报告引擎',
      ] : []),
    ].filter((value): value is string => typeof value === 'string');
  }
  function setSettings(changes: Partial<ToolSettings>, expectedPreset = presetName()) {
    if (disposed || !expectedPreset || expectedPreset !== presetName()) return false;
    if (changes.customTags && parseCustomTags(changes.customTags.join('\n')).invalid.length) return false;
    const stored = readEntries();
    const previous = stored.get(expectedPreset);
    stored.set(expectedPreset, normalize({ ...(previous ?? defaultsFor(expectedPreset)), ...changes }));
    const saved = saveEntries();
    // The automation switches represent persisted state. Keep the previous
    // setting when storage refuses the change.
    if (!saved && (changes.director !== undefined || changes.polisher !== undefined || changes.sendPolisherOriginal !== undefined)) {
      if (previous) stored.set(expectedPreset, previous);
      else stored.delete(expectedPreset);
    }
    syncTagDisplay();
    changedReport();
    return saved;
  }
  async function restorePolisher(toggle?: boolean) {
    if (disposed) return undefined;
    if (restoring) return restoring;
    if (attempt || polishing || turn?.start) return '请等待当前生成或处理结束后再恢复原文。';
    const ctx = context(), scope = noticeScope(ctx);
    const same = () => ctx?.chat === context()?.chat && scope === noticeScope();
    restoring = workflows.restore(toggle).then(() => undefined,
      error => same() ? error instanceof Error ? error.message : '恢复原文失败。' : undefined)
      .finally(() => { restoring = undefined; changedReport(); });
    changedReport();
    return restoring;
  }
  function noticeActions(): ReplyNoticeActions {
    const ctx = context(), preset = presetName(ctx), scope = noticeScope(ctx, preset), role = workflows.card(ctx);
    const settings = settingsFor(preset);
    if (!settings.polisher || disposed) return { active: false };
    const prompt = workflowStore.selectedPolisher(settings, role);
    const mode = prompt?.lane === 'translate' ? 'translate' : 'polish';
    const send: ReplyNoticeActions = { active: true, mode, canViewOriginal: false };
    if (!ctx?.chatId || !role || !scope || ctx.groupId || workflows.blocked('polisher')) return send;
    const currentContext = () => {
      const current = context();
      if (!disposed && current?.chat === ctx.chat && scope === noticeScope(current) &&
          settingsFor(preset).polisher === true && !workflows.blocked('polisher')) return current;
      return undefined;
    };
    const ready = () => !attempt && !polishing && !restoring && !turn?.start;
    if (preset && unicodeAvailable && ctx.mainApi === 'openai') {
      send.sendOriginal = sendOriginal(settings, ctx);
      if (ready()) send.setSendOriginal = enabled => currentContext()?.mainApi === 'openai' && ready() &&
        setSettings({ sendPolisherOriginal: enabled }, preset);
    }
    const latestReply = (chat: ChatContext['chat']) => [...chat].reverse().find(entry => !entry.is_user && !entry.is_system);
    const message = latestReply(ctx.chat);
    const running = polishing;
    if (running && matchesTurn(running.item, ctx) && running.target === message) {
      return { ...send, mode: running.mode, running: true, redo: !running.applying && !running.controller.signal.aborted
        ? async () => {
          if (polishing !== running || !currentContext() || running.applying) return;
          running.controller.abort();
          await running.promise;
        } : undefined };
    }
    if (!ready() || !message?.mes?.trim() || message.mes.trim() === '...' || isPendingNativeSwipe(message)) return send;
    const { mes, swipe_id } = message;
    const currentReplyContext = () => {
      const current = currentContext();
      if (current && ready() && latestReply(current.chat) === message && message.mes === mes && message.swipe_id === swipe_id)
        return current;
      return undefined;
    };
    const restorable = () => {
      if (!currentReplyContext()) return;
      const backup = workflows.currentBackup();
      if (!backup) return;
      const processed = backup.processed ?? (backup.expected !== backup.source ? backup.expected : undefined);
      if (processed !== undefined && processed !== backup.source)
        return { displayedOriginal: backup.expected === backup.source };
      return undefined;
    };
    const currentBackup = restorable();
    const writable = Boolean(bridge.setChatMessages && bridge.readChatFile);
    return {
      ...send,
      ...currentBackup,
      canViewOriginal: writable && currentBackup !== undefined,
      redoFailureId: prompt && writable && failedPolisher?.target === message &&
        failedPolisher.text === mes && failedPolisher.swipe === swipe_id ? failedPolisher.id : undefined,
      redo: prompt && writable ? async () => {
        const current = currentReplyContext();
        if (!current) return;
        const preferences = settingsFor(preset);
        const selected = workflowStore.selectedPolisher(preferences, role);
        if (selected?.id === prompt.id && selected.lane === prompt.lane)
          await processPolisher(preferences, workflowOptions(preferences, current), undefined, message);
      } : undefined,
      swap: currentBackup && writable ? () => restorable() ? restorePolisher(true) :
        Promise.resolve('末条回复已变化，请重新核对。') : undefined,
    };
  }
  return {
    available,
    contextLog,
    unicodeAvailable,
    tagIsolationAvailable: tagDisplay.available,
    workflows: workflowStore,
    vertexRoute(scope) {
      if (scope !== 'main') {
        const id = workflowStore.connection(scope).profileId;
        const selected = id && workflowProfileInfo(host, id);
        if (!selected || selected.source !== 'vertexai') return undefined;
        return selected.proxy ? 'proxy' : 'direct';
      }
      const ctx = context(), config = ctx?.chatCompletionSettings;
      if (ctx?.mainApi !== 'openai' || config?.chat_completion_source !== 'vertexai') return undefined;
      return config.reverse_proxy ? 'proxy' : 'direct';
    },
    retryKeyNote(scope) {
      const route = this.vertexRoute?.(scope);
      return route === 'proxy' ? '使用当前凭据，地区由代理处理。' :
        route ? '使用当前凭据，自动尝试模型适用地区。' : undefined;
    },
    retryCatalog: scope => retryCatalog(host, scope, workflowStore),
    workflowRole: () => workflows.card(),
    workflowPreset: () => bridge.getPreset?.('in_use'),
    workflowDiagnostic: workflows.diagnostic,
    clearWorkflowDiagnostic: workflows.clearDiagnostic,
    workflowBackup: () => workflows.currentBackup(),
    processPolisher: () => processPolisher(settingsFor(), workflowOptions(settingsFor())),
    restorePolisher,
    usesOpenRouter: () => {
      const ctx = context();
      return ctx?.mainApi === 'openai' && ctx.chatCompletionSettings?.chat_completion_source === 'openrouter';
    },
    enabled: () => available && settingsFor().input === 'pinyin',
    setEnabled: value => setSettings({ input: value ? 'pinyin' : 'off' }),
    presetName,
    settings: name => settingsFor(name),
    renameSettings,
    deleteSettings,
    setSettings,
    notificationEnabled,
    noticeScope,
    legacyNoticeScope,
    noticeConfiguration,
    noticeActions,
    settingWarnings,
    notify,
    lastReply(preset = presetName()) {
      const ctx = context(), latest = lastReport;
      if (!latest || latest.preset !== preset || latest.chatId !== (ctx?.chatId ?? '') || latest.chat !== ctx?.chat ||
          latest.scope !== noticeScope(ctx, preset)) return;
      const draft = !latest.report.phase && latest.scope ? drafts.get(latest.scope) : undefined;
      return draft && !latest.report.partialText ? { ...latest.report, partialText: draft } : latest.report;
    },
    onReplyChange(listener) {
      reportListeners.add(listener);
      return () => { reportListeners.delete(listener); };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clear();
      turn = undefined;
      polishing?.controller.abort();
      pendingOrigin = undefined;
      reportListeners.clear();
      workflows.clearDiagnostic();
      drafts.clear();
      transport.dispose();
      retryWindows.dispose();
      contextLog.dispose();
      host.removeEventListener?.('storage', onStorage);
      for (const [event, fn] of subscriptions.splice(0)) source!.removeListener(event, fn);
      tagDisplay.dispose();
    },
  };
}
