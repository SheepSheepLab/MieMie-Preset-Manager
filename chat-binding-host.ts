// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { hostModule } from './native-host-module';
import { bounded, readRetryAfter } from './async-scope';
import { restoreSavedNativeSwipe, saveMetadataWithSwipeSnapshot } from './native-swipe';
import { BINDING_NAMESPACE as NS, object, same, nativeChatFilename, parseChat, type ChatIdentity } from './preset-binding';
import { createNativeReplySaves, observeNativeChatBindingReceipts, type NativeChatBindingReceipt } from './native-chat-binding-receipt';
export type GlobalSelectionPreflight = { isCurrent(): boolean } & (
  { readSettings?(): Promise<string | undefined> } | { checkedBinding: unknown }
);
export interface ChatBindingWriteReceipt {
  covers(identity: ChatIdentity, binding: unknown): boolean;
}
export type HostEvent = { kind: 'chat' | 'before' | 'preset' | 'directory' | 'settings' | 'chat-renamed';
  from?: ChatIdentity; to?: ChatIdentity;
  branch?: { sourceKey: string; preset: string };
  name?: string; oldName?: string; rename?: boolean; renamed?: boolean; rejectedRename?: HostEvent;
  chatKey?: string; transition?: boolean; serial?: number; sameCommandScope?: boolean };
export interface BindingHost {
  currentChat(): { identity: ChatIdentity; binding: unknown; integrity?: string };
  selectedName(): string;
  presetRegexAllowed?(name: string): boolean;
  readLoadedGlobal?(): unknown;
  matchesLoadedLegacyBindings?(expected: unknown): boolean;
  currentNativeChatBindingReceipt?(): NativeChatBindingReceipt | undefined;
  hasUnboundNativeHeader?(): boolean;
  readNativeChatBindingReceipt?(signal?: AbortSignal): Promise<NativeChatBindingReceipt | undefined>;
  nativeChatRenamePending?(): boolean;
  readGlobal(savedSettings?: string): Promise<unknown>;
  writeGlobal(expected: unknown, next: unknown, readBack?: () => Promise<string | undefined>,
    selection?: GlobalSelectionPreflight): Promise<void>;
  writeChat(identity: ChatIdentity, expected: unknown, next: unknown, isCurrent?: () => boolean, verified?: ChatBindingWriteReceipt): Promise<ChatBindingWriteReceipt | void>;
  verifyChat?(identity: ChatIdentity, expected: unknown): Promise<ChatBindingWriteReceipt | void>;
  readRetryDelay?(error: unknown): number | undefined;
  subscribe(fn: (event: HostEvent) => void | Promise<void>): () => void;
  verifyRename?(from: ChatIdentity, to: ChatIdentity): Promise<unknown>;
  verifyNativeRename?(from: ChatIdentity, to: ChatIdentity): Promise<NativeChatBindingReceipt | undefined>;
  verifyCopy?(target: ChatIdentity, binding: unknown): Promise<void>;
  waitNativeIdle(): Promise<void>;
  nativeBusy(): boolean;
  installGenerationGate(check: (stage: 'commands' | 'request', signal?: AbortSignal,
    ownsHelperProjection?: () => boolean, acceptNativeToolProjection?: () => boolean,
    canRecheckCommands?: () => boolean) => Promise<boolean>,
    canceled: () => string | null | void): () => void;
  invalidateGeneration(): void;
  dispose(): void;
}
type Listener = (...args: unknown[]) => unknown;
type ChatLoad = { key: string; metadata: object };
type CheckingChat = ChatLoad & { attempt: AbortController; sameCommandScope(ctx: Context): boolean };
type NativeToolProjection = { id: string; approve(payload: object): boolean };
interface Context {
  characterId?: number; groupId?: string | number | null; chatId?: string;
  chat?: unknown[];
  getCurrentChatId?(): string | undefined;
  updateMessageBlock?(index: number, message: unknown): unknown;
  characters: Array<{ avatar: string; name: string }>;
  groups?: Array<{ id: string | number; chats?: string[] }>;
  chatMetadata: Record<string, unknown>; extensionSettings: Record<string, unknown>;
  chatCompletionSettings?: { stream_openai?: unknown; function_calling?: unknown };
  getPresetManager(api: string): { getSelectedPresetName(): string; renamePreset?(name: string): Promise<unknown> };
  getRequestHeaders(): HeadersInit;
  saveMetadata(): Promise<void>; saveSettingsDebounced(): void; stopGeneration(): unknown; activateSendButtons?(): void;
  swipe?: { state?(): string; refresh?(updateCounters: boolean, fade: boolean): void };
  eventTypes: Record<string, string>;
  eventSource: { makeFirst?(event: string, fn: Listener): void; makeLast?(event: string, fn: Listener): void; on(event: string, fn: Listener): void;
    removeListener(event: string, fn: Listener): void; emit(event: string, ...args: unknown[]): Promise<unknown> };
}
type TTChatHandle = {
  ref: { kind: 'character'; characterId: string; fileName: string } | { kind: 'group'; chatId: string };
  metadata: { get(): Promise<unknown> };
};
interface STWindow extends Window {
  __TAURI_INTERNALS__?: { invoke?: unknown };
  __TAURITAVERN__?: { api?: { chat?: { current?: { handle?(): TTChatHandle } } } };
  toastr?: { warning?: (...args: unknown[]) => unknown; info: (...args: unknown[]) => unknown };
  SillyTavern?: { getContext(): Context };
  TavernHelper?: { getTavernVersion?(): string; stopGenerationById?(id: string): boolean; builtin?: { saveSettings?: () => Promise<void> } };
  MieMieMultiplayerLobby?: { generationContext?(payload: unknown): { id: string } | null;
    nativeToolProjection?(subject: unknown): NativeToolProjection | null };
}
export class NativeReadError extends Error {
  readonly retryable: boolean;
  constructor(readonly status?: number, readonly retryAfter?: number) {
    super(status ? `无法回读酒馆数据（HTTP ${status}）。` : '无法回读酒馆数据，未收到酒馆响应。');
    this.retryable = status === undefined || status === 408 || status === 429 || status >= 500 && status <= 599;
  }
}
export class BindingVerificationError extends Error {}
export function createBindingHost(windowHost: Window, notify?: (message: string) => void,
  options?: { observeNativeBindingHeaders?: boolean; showPendingSendCancel?(cancel: () => void): () => void }): BindingHost & {
  readCurrentChatFile(signal: AbortSignal): Promise<unknown[] | undefined>;
  saveReply(message: object, save: (writeNow?: () => Promise<void>) => Promise<void> | void, signal: AbortSignal): Promise<boolean>;
} {
  const host = windowHost as STWindow;
  const context = () => { const ctx = host.SillyTavern?.getContext(); if (!ctx) throw Error('酒馆上下文不可用。'); return ctx; };
  const initial = context(), source = initial.eventSource, types = initial.eventTypes;
  const version = host.TavernHelper?.getTavernVersion?.();
  const usesGroupFileMetadata = !version?.startsWith('1.14.');
  const classicHost = !('__TAURITAVERN_HOST__' in host);
  const revisionedSettings = !classicHost && version === '1.19.1';
  const legacyApplicationEvents = classicHost && /^1\.(?:14|15|16|17|18)\./.test(version ?? '');
  // TT 2.5.1 exposes the same loaded account, filename and metadata as the
  // pre-bridge host. It still verifies the file through the native chat reader.
  const legacyAccount = classicHost ? /^1\.(14|15|16|17)\./.test(version ?? '')
    : version === '1.19.1' && typeof initial.getCurrentChatId === 'function';
  const supportsBindingReceipts = version?.startsWith('1.18.') || (classicHost && version?.startsWith('1.19.'));
  for (const key of ['CHAT_CHANGED', 'PRESET_CHANGED', 'OAI_PRESET_CHANGED_BEFORE', 'SETTINGS_UPDATED',
    'GENERATION_STARTED', 'GENERATION_AFTER_COMMANDS', 'CHAT_COMPLETION_SETTINGS_READY', 'GENERATION_ENDED'])
    if (!types[key]) throw Error(`缺少安全绑定所需的原生事件：${key}`);
  for (const fn of ['saveMetadata', 'saveSettingsDebounced', 'stopGeneration'] as const)
    if (typeof initial[fn] !== 'function') throw Error('缺少安全绑定所需的原生持久化或生成能力。');
  if (typeof source.emit !== 'function') throw Error('缺少安全绑定所需的原生生成事件。');
  if (!object(initial.extensionSettings) || !object(initial.chatMetadata)) throw Error('酒馆绑定存储尚未就绪。');
  const quietLifetime = new AbortController();
  let disposed = false, transition = false, nativeSerial = 0;
  let activeGeneration: ChatLoad | undefined;
  let generation = new AbortController(), chatLifetime = new AbortController();
  let checkingChat: CheckingChat | undefined;
  let invalidateAuxiliary: ((applyingPreset?: boolean) => void) | undefined;
  let hasVerifiedAuxiliary: (() => boolean) | undefined;
  const subscriptions: Array<[string, Listener]> = [], callbacks = new Set<(event: HostEvent) => void | Promise<void>>();
  const waits = new Set<() => void>(), native = new Map<string, Array<{ serial: number; chatKey: string; transition: boolean }>>();
  type NativeApplication = { getPresetApplicationPromise(): Promise<void> };
  let applicationModule: Promise<NativeApplication | undefined> | undefined;
  type NativeSettings = {
    saveSettings?: () => Promise<void>;
    isChatSaving?: boolean; chat?: unknown[]; chat_metadata?: object; saveChat?(): Promise<void>;
  };
  let settingsModule: Promise<NativeSettings | undefined> | undefined;
  const nativeScript = () => settingsModule ??= hostModule(host, '/script.js') as Promise<NativeSettings | undefined>;
  const alive = () => { if (disposed) throw Error('预设绑定服务已停用。'); };
  function listenEvent(event: string, fn: Listener, first = false) {
    if (!event) return () => {};
    if (first && source.makeFirst) source.makeFirst(event, fn);
    else source.on(event, fn);
    subscriptions.push([event, fn]);
    return () => { source.removeListener(event, fn); const i = subscriptions.findIndex(s => s[0] === event && s[1] === fn); if (i >= 0) subscriptions.splice(i, 1); };
  }
  const listen = (key: string, fn: Listener, first = false) => listenEvent(types[key], fn, first);
  const emit = (event: HostEvent) => callbacks.forEach(fn => fn(event));
  function identity(ctx: Context, filename = ctx.chatId): ChatIdentity {
    if (!filename) return { kind: 'none', key: 'none' };
    if (ctx.groupId) {
      const groupId = String(ctx.groupId);
      return { kind: 'group', groupId, filename, key: JSON.stringify(['group', groupId, filename]) };
    }
    const character = ctx.characterId !== undefined ? ctx.characters?.[ctx.characterId] : undefined;
    if (!character?.avatar) throw Error('无法确认当前聊天的角色身份，已停止绑定写入。');
    return { kind: 'single', avatar: character.avatar, characterName: character.name, filename,
      key: JSON.stringify(['single', character.avatar, filename]) };
  }
  const currentChat = () => {
    const ctx = context();
    return { identity: identity(ctx), binding: structuredClone(ctx.chatMetadata[NS]),
      integrity: typeof ctx.chatMetadata.integrity === 'string' ? ctx.chatMetadata.integrity : undefined };
  };
  const selectedName = () => context().getPresetManager('openai').getSelectedPresetName();
  // branchChat saves the new file's itemized prompts while its source is still
  // open, after appending the destination to the chosen message. Checkpoints
  // also have main_chat, but do not append a branch. Ignore ordinary saves.
  let pendingBranch: { sourceKey: string; filename: string; preset?: string; binding: unknown } | undefined;
  let activeHeader = initial.chatMetadata;
  let branchCopy: { key: string; binding: unknown } | undefined;
  listen('ITEMIZED_PROMPTS_SAVED', data => {
    if (!object(data) || typeof data.chatId !== 'string') return;
    const ctx = context(), filename = data.chatId;
    if (!ctx.chatId || !filename || filename === ctx.chatId) return;
    const branch = ctx.chat?.some(row => object(row) && object(row.extra) &&
      Array.isArray(row.extra.branches) && row.extra.branches.at(-1) === filename);
    pendingBranch = { sourceKey: identity(ctx).key, filename, preset: branch ? selectedName() : undefined,
      binding: structuredClone(ctx.chatMetadata[NS]) };
  });
  function takeBranch(ctx: Context, key: string): HostEvent['branch'] {
    const pending = pendingBranch, parent = ctx.chatMetadata.main_chat, name = ctx.chatId;
    if (!name || key === 'none' || pending?.sourceKey === key) return;
    pendingBranch = undefined;
    const previous = activeHeader;
    activeHeader = ctx.chatMetadata;
    if (previous !== activeHeader) branchCopy = undefined;
    if (typeof parent !== 'string' || !parent || name === parent) return;
    const sourceKey = identity(ctx, parent).key;
    if (pending) {
      if (pending.sourceKey !== sourceKey || pending.filename !== name || !pending.preset) return;
      if (same(pending.binding, ctx.chatMetadata[NS])) branchCopy = { key, binding: pending.binding };
      return { sourceKey, preset: pending.preset };
    }
    // Older ST versions have no itemized-save event. Require ST's own name
    // format AND the exact parent in this character/group, checked on switch.
    const stem = parent.replace(/ - Branch #\d+$/, '').replace(/^Branch #\d+ - /, '');
    const matches = /^1\.(14|15)\./.test(version ?? '') ? /^Branch #\d+ - .+/.test(name)
      : name.startsWith(stem) && /^ - Branch #\d+$/.test(name.slice(stem.length));
    if (!matches) return;
    const binding = previous[NS];
    if (object(binding) && binding.chatKey === sourceKey && same(binding, ctx.chatMetadata[NS]))
      branchCopy = { key, binding: structuredClone(binding) };
    return { sourceKey, preset: selectedName() };
  }
  let nativeBindingReceipt: NativeChatBindingReceipt | undefined;
  const observedChatHeaders = new WeakMap<object, { key: string; integrity?: string; binding: unknown; latest: boolean; nativeLoad?: boolean }>();
  let mixedChatMetadata: object | undefined;
  let nativeRenameDestination: string | undefined;
  async function post(path: string, body: unknown, label: string, load?: AbortSignal): Promise<unknown> {
    alive();
    return bounded(async signal => {
      let response: Response;
      try {
        response = await host.fetch(new URL(path, host.location.href).href,
          { method: 'POST', headers: context().getRequestHeaders(), body: JSON.stringify(body), cache: 'no-cache', signal });
      } catch (error) {
        if (!signal.aborted && (error as Error | undefined)?.name === 'TypeError') throw new NativeReadError();
        throw error;
      }
      if (!response.ok) throw response.status ? new NativeReadError(response.status, readRetryAfter(response.headers?.get('Retry-After')))
        : new BindingVerificationError('酒馆没有提供可确认的读取结果。');
      try {
        const result = await response.json();
        alive(); return result;
      }
      catch (error) {
        if (signal.aborted || disposed) throw error;
        if ((error as Error | undefined)?.name === 'TypeError') throw new NativeReadError();
        if ((error as Error | undefined)?.name === 'SyntaxError') throw new BindingVerificationError('酒馆返回的绑定资料无法解析。');
        throw error;
      }
    }, [quietLifetime.signal, load], null, label);
  }
  async function readGlobal(savedSettings?: string) {
    if (savedSettings === undefined) {
      const result = await post('api/settings/get', {}, '全局预设绑定读取');
      if (!object(result) || typeof result.settings !== 'string') throw new BindingVerificationError('酒馆保存的设置无法读取。');
      savedSettings = result.settings;
    }
    let settings: unknown;
    try { settings = JSON.parse(savedSettings); } catch { throw new BindingVerificationError('酒馆保存的设置无法解析。'); }
    if (!object(settings) || !object(settings.extension_settings)) throw new BindingVerificationError('酒馆没有返回扩展设置。');
    return structuredClone(settings.extension_settings[NS]);
  }
  type TTChatReader = {
    loadCharacterChatPayload?(args: { characterName: string; avatarUrl: string; fileName: string }): Promise<unknown>;
    loadGroupChatPayload?(args: { id: string }): Promise<unknown>;
  };
  let ttReader: Promise<TTChatReader | undefined> | undefined;
  async function readChatFile(target: ChatIdentity, load?: AbortSignal): Promise<unknown[]> {
    if (target.kind === 'none') throw Error('没有当前对话，不能保存聊天绑定。');
    const label = '聊天预设绑定读取';
    // TT 2.5 loads chat JSONL in the host realm. Its Web Host does not implement
    // the JSON-array bridge used by /api/chats/get. Never replay a failed read.
    const tt = !classicHost && version?.startsWith('1.19.')
      ? await (ttReader ??= hostModule(host, '/scripts/tauri/chat/transport.js') as Promise<TTChatReader | undefined>)
      : undefined;
    let result: unknown;
    if (target.kind === 'single' && tt?.loadCharacterChatPayload) {
      result = await bounded(() => tt.loadCharacterChatPayload!({
        characterName: target.characterName, avatarUrl: target.avatar, fileName: target.filename,
      }), [quietLifetime.signal, load], null, label);
    } else if (target.kind === 'group' && tt?.loadGroupChatPayload) {
      result = await bounded(() => tt.loadGroupChatPayload!({ id: target.filename }), [quietLifetime.signal, load], null, label);
    } else {
      result = target.kind === 'group' ? await post('api/chats/group/get', { id: target.filename }, label, load) :
        await post('api/chats/get', { ch_name: target.characterName, file_name: target.filename, avatar_url: target.avatar }, label, load);
    }
    const fileHasMetadata = usesGroupFileMetadata || target.kind !== 'group';
    const header = Array.isArray(result) ? result[0] : undefined;
    // Native single-character chats read a missing/null metadata field as {}.
    // A message in place of the header is not evidence of an unbound chat.
    const emptySingleMetadata = target.kind === 'single' && object(header) && header.chat_metadata == null &&
      !['mes', 'is_user', 'is_system'].some(key => Object.hasOwn(header, key));
    if (!Array.isArray(result) || (fileHasMetadata && result.length &&
        (!object(header) || (!object(header.chat_metadata) && !emptySingleMetadata))))
      throw Error('无法确认目标对话的 metadata，未继续写入。');
    return result;
  }
  const fileBinding = (file: unknown[]) => {
    const metadata = object(file[0]) ? file[0].chat_metadata : undefined;
    return object(metadata) ? structuredClone(metadata[NS]) : undefined;
  };
  const readChat = async (target: ChatIdentity, load = chatLifetime.signal) => {
    // TT's native metadata reader only opens the header. The Web Host lacks
    // this command. A legacy unbound single chat can also lack chat_metadata
    // altogether, which the native JSONL loader accepts and metadata.get rejects.
    if (!classicHost && version?.startsWith('1.19.') && typeof host.__TAURI_INTERNALS__?.invoke === 'function' &&
        target.kind !== 'none' && (target.kind === 'group' || context().chatMetadata[NS] !== undefined) &&
        identity(context()).key === target.key) {
      const handle = host.__TAURITAVERN__?.api?.chat?.current?.handle?.();
      if (handle?.metadata?.get) {
        const ref = handle.ref, filename = target.filename.replace(/\.jsonl$/, '');
        const matches = target.kind === 'group'
          ? ref.kind === 'group' && ref.chatId === filename
          : ref.kind === 'character' && ref.characterId + '.png' === target.avatar && ref.fileName === filename;
        if (matches) {
          const metadata = await bounded(() => handle.metadata.get(), [quietLifetime.signal, load], null, '聊天预设绑定读取');
          if (!object(metadata)) throw Error('无法确认目标对话的 metadata，未继续写入。');
          return structuredClone(metadata[NS]);
        }
      }
    }
    if (usesGroupFileMetadata || target.kind !== 'group') return fileBinding(await readChatFile(target, load));
    // ST 1.14 stores group chat metadata in the group settings, outside JSONL.
    const groups = await post('api/groups/all', {}, '群聊预设绑定读取', load);
    const group = Array.isArray(groups) ? groups.find(g => object(g) && String(g.id) === target.groupId) : undefined;
    if (!object(group) || !Array.isArray(group.chats) || !group.chats.map(String).includes(target.filename))
      throw Error('无法确认目标群聊的 metadata，未继续写入。');
    const metadata = String(group.chat_id) === target.filename ? group.chat_metadata
      : object(group.past_metadata) ? group.past_metadata[target.filename] : undefined;
    if (metadata !== undefined && !object(metadata)) throw Error('目标群聊的 metadata 格式不兼容，未继续写入。');
    return object(metadata) ? structuredClone(metadata[NS]) : undefined;
  };
  function previousIdentity(target: ChatIdentity, key: string): ChatIdentity {
    const parts: unknown = JSON.parse(key);
    if (target.kind === 'none' || !Array.isArray(parts) || parts.length !== 3 || parts[0] !== target.kind ||
      parts[1] !== (target.kind === 'single' ? target.avatar : target.groupId) || typeof parts[2] !== 'string' || !parts[2])
      throw Error('聊天身份来源不匹配，未继承其他聊天绑定。');
    return { ...target, filename: parts[2], key };
  }
  async function verifyCopy(target: ChatIdentity, value: unknown) {
    if (target.kind === 'none') return; // ST may retain the previous metadata while closing a chat.
    const binding = parseChat(value);
    if (!binding || binding.chatKey === target.key) return;
    const origin = previousIdentity(target, binding.chatKey);
    // The live source already witnessed this exact copy, even if its V2
    // metadata still points to a grandparent. Do not download that history.
    if (branchCopy?.key === target.key && activeHeader === context().chatMetadata && same(branchCopy.binding, value)) return;
    // A successful read of the still-existing source proves this is a distinct
    // file. Missing/unreadable source is NOT proof of a new chat or a rename.
    if (!(await readChatFile(origin, chatLifetime.signal)).length)
      throw Error('正在确认聊天重命名；原文件不存在，未覆盖原绑定。请完成原生重命名后重新读取。');
  }
  async function verifyRenameFile(from: ChatIdentity, to: ChatIdentity) {
    if (from.kind === 'none' || to.kind === 'none' || from.key === to.key) throw Error('无效的聊天重命名回执。');
    previousIdentity(to, from.key);
    if (!types.CHAT_RENAMED && from.kind === 'single') {
      // The old single-chat endpoint returns {} for both absence and read errors.
      // The native directory listing positively confirms which files exist.
      const files = await post('api/characters/chats', { avatar_url: from.avatar, simple: true }, '聊天目录读取');
      if (!Array.isArray(files) || files.some(file => !object(file) || typeof file.file_id !== 'string') ||
          files.some(file => file.file_id === from.filename) || !files.some(file => file.file_id === to.filename))
        throw Error('无法确认聊天文件已完成重命名，未继承绑定。');
    } else if ((await readChatFile(from)).length) {
      throw Error('原聊天仍存在，未将复制当作重命名。');
    }
    // The 1.14 group record is updated by ST after the rename HTTP response.
    // During that callback the original group metadata still holds the binding.
    const rows = !usesGroupFileMetadata && from.kind === 'group' ? undefined : await readChatFile(to);
    const binding = parseChat(rows ? fileBinding(rows) : await readChat(from));
    if (binding) previousIdentity(to, binding.chatKey);
    const header = rows?.[0];
    const saved = object(header) ? header.chat_metadata : undefined;
    const integrity = object(saved) && typeof saved.integrity === 'string' ? saved.integrity : undefined;
    return { binding, receipt: integrity ? { chatKey: to.key, integrity, legacyBinding: binding ?? undefined } : undefined };
  }
  const verifyRename = async (from: ChatIdentity, to: ChatIdentity) => (await verifyRenameFile(from, to)).binding;
  function eventWait(key: string): { promise: Promise<void>; cancel(): void } {
    let cancel!: () => void;
    const promise = new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => { off(); waits.delete(cancel); error ? reject(error) : resolve(); };
      const off = listen(key, () => finish());
      cancel = () => finish(Error('绑定等待已停止，持久化结果尚未确认。'));
      waits.add(cancel);
    });
    void promise.catch(() => undefined); return { promise, cancel };
  }
  async function confirmGlobalWrite(readBack?: () => Promise<string | undefined>) {
    const delays = [300, 750];
    let retry = 0;
    for (;;) {
      try { return await readGlobal(await (retry === 0 ? readBack?.() : undefined)); }
      catch (error) {
        if (quietLifetime.signal.aborted || !(error instanceof NativeReadError) || !error.retryable || retry >= delays.length) throw error;
        const delay = Math.min(2147482000, Math.max(delays[retry++], error.retryAfter ?? 0));
        await bounded(signal => new Promise<void>(resolve => {
          const wake = () => { host.clearTimeout(timer); signal.removeEventListener('abort', wake); resolve(); };
          const timer = host.setTimeout(wake, delay);
          signal.addEventListener('abort', wake, { once: true });
        }), [quietLifetime.signal], null, '全局预设绑定回读');
      }
    }
  }
  async function writeGlobal(expected: unknown, next: unknown, readBack?: () => Promise<string | undefined>,
    selection?: GlobalSelectionPreflight) {
    // TT 2.5.1 rejects a stale full-settings revision on the native write.
    // Classic ST has no such check: an independent device could have created
    // the initial mapping while this page was inspecting the preset directory.
    const disk = selection && 'checkedBinding' in selection
      ? revisionedSettings ? selection.checkedBinding : await readGlobal()
      : await readGlobal(await selection?.readSettings?.());
    alive();
    if (selection?.isCurrent() === false) throw new BindingVerificationError('保存前聊天或预设已切换，未写入全局预设绑定。');
    const ctx = context();
    if (!same(disk, expected) || !same(ctx.extensionSettings[NS], expected))
      throw Error('全局绑定设置已被其他来源修改，未覆盖新状态。');
    let saveNow = host.TavernHelper?.builtin?.saveSettings;
    if (!saveNow && (revisionedSettings || (classicHost && /^1\.(14|15|16|17|18|19)\./.test(version ?? '')))) {
      saveNow = (await nativeScript())?.saveSettings;
      alive();
      if (selection?.isCurrent() === false || !same(ctx.extensionSettings[NS], expected))
        throw new BindingVerificationError('准备保存时绑定或预设已改变，未写入全局预设绑定。');
    }
    // The native promise is a completion signal. Only a debounce-only
    // host needs an event, which can arrive after an arbitrary upload time.
    const saved = typeof saveNow === 'function' ? undefined : eventWait('SETTINGS_UPDATED');
    ctx.extensionSettings[NS] = structuredClone(next);
    try {
      // Native saveSettings compresses and uploads the entire profile before
      // resolving. A competing timeout cannot stop that native request, so
      // wait for the one invocation instead of reading an older file mid-upload.
      if (typeof saveNow === 'function') {
        await bounded(() => saveNow(), [quietLifetime.signal], null, '全局绑定保存');
      } else {
        ctx.saveSettingsDebounced();
        await saved!.promise;
      }
    }
    catch { /* A lost acknowledgement can still be verified on disk. Never repeat the write. */ }
    finally { saved?.cancel(); }
    const verified = await confirmGlobalWrite(readBack).catch(() => {
      throw new BindingVerificationError('酒馆未能回读本次全局预设绑定，保存结果尚未确认。');
    });
    const live = context().extensionSettings[NS];
    if (!same(verified, next) && same(verified, expected) && same(live, next))
      throw new BindingVerificationError('酒馆磁盘尚未读到本次全局预设绑定，未继续写入聊天绑定。');
    if (!same(verified, next) || !same(live, next))
      throw Error('全局绑定保存部分完成或未确认；请重新协调，未回写旧配置。');
  }
  // On classic ST, context.saveMetadata and context.saveChat both wait before
  // reading global chat. During openCharacterChat that can serialize the cleared
  // history into another file. Use the native writer which captures the request
  // synchronously, after any actual in-flight save and a last scope check.
  async function saveInChat(ctx: Context, target: ChatIdentity, hadRows: boolean, signal: AbortSignal,
    submit: (writeNow?: () => Promise<void>) => Promise<void> | void, metadataOnly = false) {
    const check = () => {
      signal.throwIfAborted();
      const live = context();
      if (target.kind === 'none' || identity(live).key !== target.key || live.chatMetadata !== ctx.chatMetadata ||
        live.chat !== ctx.chat || (hadRows && !live.chat?.length))
        throw Error('保存前聊天已切换，没有改写其他对话。');
    };
    check();
    // TT has its own metadata endpoint and commit queue. Standalone adapters
    // without the classic current-chat API own their respective save contract.
    if (!classicHost || !ctx.getCurrentChatId) return submit();
    const st = await nativeScript();
    const groups = target.kind === 'group' ? await hostModule(host, '/scripts/group-chats.js') as {
      saveGroupChat?(id: string, saveGroup: boolean): Promise<void>;
      editGroup?(id: string, immediately: boolean, reload: boolean): Promise<void>;
    } | undefined : undefined;
    while (st?.isChatSaving) {
      check();
      await new Promise<void>(resolve => setTimeout(resolve, 100));
    }
    check();
    if (st && st.chat === ctx.chat && st.chat_metadata === ctx.chatMetadata) {
      if (target.kind === 'single' && st.saveChat) return submit(() => st.saveChat!());
      if (target.kind === 'group') {
        // In 1.14 the metadata belongs to the group itself. Later versions
        // serialize it into this file header; no delayed group edit is needed.
        if (metadataOnly && !usesGroupFileMetadata && groups?.editGroup)
          return submit(() => groups.editGroup!(target.groupId, true, false));
        if (groups?.saveGroupChat) return submit(() => groups.saveGroupChat!(target.groupId, false));
      }
    }
    throw Error('酒馆未提供当前聊天的安全写入入口，未提交此次保存。');
  }
  async function writeChat(target: ChatIdentity, expected: unknown, next: unknown, isCurrent?: () => boolean, verifiedBeforeApply?: ChatBindingWriteReceipt) {
    if (target.kind === 'none') throw Error('没有当前对话，未保存 override。');
    if (currentChat().identity.key !== target.key) throw Error('保存前对话已切换，未写入新对话。');
    const load = chatLifetime, ctx = context(), metadata = ctx.chatMetadata;
    const hadRows = !!ctx.chat?.length;
    const disk = verifiedBeforeApply?.covers(target, expected) ? expected : await readChat(target, load.signal);
    if (isCurrent?.() === false || load !== chatLifetime || identity(context()).key !== target.key ||
        context().chatMetadata !== metadata || !same(metadata[NS], expected) || !same(disk, expected))
      throw Error('聊天绑定基线已改变，未覆盖 metadata。');
    if (same(expected, next)) return;
    let submitted = false;
    try {
      await bounded(signal => saveInChat(ctx, target, hadRows, signal, writeNow => {
        if (load !== chatLifetime || isCurrent?.() === false || !same(metadata[NS], expected))
          throw Error('保存前聊天绑定已改变，未覆盖原有设置。');
        if (next === undefined) delete metadata[NS]; else metadata[NS] = structuredClone(next);
        submitted = true;
        return saveMetadataWithSwipeSnapshot(writeNow ? { chat: ctx.chat, saveMetadata: writeNow } : ctx, signal);
      }, true), [quietLifetime.signal, load.signal], null, '聊天绑定保存');
    } catch (error) {
      if (!submitted) throw error; // Only a submitted write can lose its acknowledgement.
    }
    if (load !== chatLifetime || currentChat().identity.key !== target.key || context().chatMetadata !== metadata)
      throw Error('保存期间对话已切换，原聊天写入尚未确认；没有向新对话迁移绑定。');
    const verified = await readChat(target, load.signal).catch(() => {
      throw new BindingVerificationError('酒馆未能回读本次对话预设绑定，保存结果尚未确认。');
    });
    if (!same(verified, next) || load !== chatLifetime || currentChat().identity.key !== target.key || !same(metadata[NS], next))
      throw Error('目标聊天绑定回读不一致，保存未确认。');
    return { covers(candidate: ChatIdentity, binding: unknown) {
      return !disposed && load === chatLifetime && candidate.key === target.key && context().chatMetadata === metadata
        && same(metadata[NS], verified) && same(binding, verified);
    } };
  }
  function restoreLoadedSwipe(ctx: Context) {
    const chat = ctx.chat, swipeState = ctx.swipe?.state?.();
    if (!ctx.chatId || !chat || host.document?.body?.dataset.swiping || (swipeState && swipeState !== 'none')) return;
    const message = restoreSavedNativeSwipe(chat);
    if (!message) return;
    ctx.updateMessageBlock?.(chat.length - 1, message);
    ctx.swipe?.refresh?.(true, false);
    void bounded(signal => saveInChat(ctx, identity(ctx), true, signal, writeNow =>
      saveMetadataWithSwipeSnapshot(writeNow ? { chat, saveMetadata: writeNow } : ctx, signal)),
      [quietLifetime.signal, chatLifetime.signal], null, '聊天回复索引恢复')
      .catch(() => undefined); // A later native save also persists the recovered selection.
  }
  function invalidateGeneration(applyingPreset = false) {
    invalidateAuxiliary?.(applyingPreset);
    if (activeGeneration) context().stopGeneration();
  }
  const chatBegin = () => {
    const ctx = context();
    let key: string | undefined;
    try { key = identity(ctx).key; } catch { /* An unconfirmed identity is treated as a chat change. */ }
    const observed = observedChatHeaders.get(ctx.chatMetadata);
    mixedChatMetadata = key && key !== 'none' && observed && observed.key !== key && observed.integrity &&
      observed.integrity === ctx.chatMetadata.integrity && same(observed.binding, ctx.chatMetadata[NS]) ? ctx.chatMetadata : undefined;
    if (nativeBindingReceipt?.chatKey !== key || nativeBindingReceipt?.integrity !== ctx.chatMetadata.integrity) nativeBindingReceipt = undefined;
    // A display refresh can emit CHAT_CHANGED while the same load is generating.
    // Keep both the confirmed generation and its binding fence in that load.
    if (activeGeneration && key !== 'none' && activeGeneration.key === key && activeGeneration.metadata === ctx.chatMetadata) return;
    if (key && key !== 'none' && !mixedChatMetadata && hasVerifiedAuxiliary?.()) return;
    transition = true;
    invalidateAuxiliary?.();
    if (checkingChat?.attempt === generation) {
      if (key !== checkingChat.key || ctx.chatMetadata !== checkingChat.metadata) {
        ctx.stopGeneration(); generation.abort();
      }
    } else { invalidateGeneration(); generation.abort(); }
    chatLifetime.abort(); chatLifetime = new AbortController();
    restoreLoadedSwipe(context());
    const sameCommandScope = key === checkingChat?.key && checkingChat?.sameCommandScope(ctx);
    const transient = !!mixedChatMetadata || !!observed && !observed.latest;
    emit({ kind: 'chat', sameCommandScope, transition: transient, branch: !transient && key ? takeBranch(ctx, key) : undefined });
  };
  const chatEnd = () => { transition = false; };
  listen('CHAT_CHANGED', chatBegin);
  source.makeFirst?.(types.CHAT_CHANGED, chatBegin);
  listen('CHAT_CHANGED', chatEnd);
  source.makeLast?.(types.CHAT_CHANGED, chatEnd);
  restoreLoadedSwipe(initial);
  const replySaves = createNativeReplySaves();
  const stopBridgeObservation = options?.observeNativeBindingHeaders && supportsBindingReceipts
    ? observeNativeChatBindingReceipts(host, () => identity(context()), receipt => { nativeBindingReceipt = receipt; },
      key => nativeBindingReceipt?.chatKey === key, to => { nativeRenameDestination = to; }, (metadata, key, latest) => {
        // ST assigns the parsed header object directly when loading a single
        // chat. Its request identity remains useful even when a prior response
        // arrives after the native picker moved to a different file.
        observedChatHeaders.set(metadata, { key, nativeLoad: true, integrity: typeof metadata.integrity === 'string' && metadata.integrity
          ? metadata.integrity : undefined, binding: structuredClone(metadata[NS]), latest });
      }, replySaves.sent) : undefined;
  const mixedNativeHeader = () => new BindingVerificationError('酒馆正在使用的聊天资料与当前文件不一致，预设绑定尚未应用。');
  function matchingNativeHeader(ctx: Context, key: string) {
    const observed = observedChatHeaders.get(ctx.chatMetadata);
    if (!observed?.latest || observed.key !== key || !observed.integrity || observed.integrity !== ctx.chatMetadata.integrity ||
      !same(observed.binding, ctx.chatMetadata[NS])) return undefined;
    return { chatKey: key, integrity: observed.integrity, legacyBinding: structuredClone(observed.binding) };
  }
  function currentNativeChatBindingReceipt() {
    const ctx = context(), key = identity(ctx).key, saved = nativeBindingReceipt;
    const observed = observedChatHeaders.get(ctx.chatMetadata);
    if (observed && (observed.key !== key || !observed.latest)) return undefined;
    if (saved && saved.chatKey === key && saved.integrity === ctx.chatMetadata.integrity
      && same(saved.legacyBinding, ctx.chatMetadata[NS])) return structuredClone(saved);
    return matchingNativeHeader(ctx, key);
  }
  if (stopBridgeObservation) listen('CHARACTER_EDITED', payload => {
    if (!mixedChatMetadata || activeGeneration) return;
    const ctx = context(), current = identity(ctx), detail = object(payload) ? payload.detail : undefined;
    if (current.kind !== 'single' || ctx.chatMetadata !== mixedChatMetadata || !object(detail) ||
      String(detail.id) !== String(ctx.characterId) || !object(detail.character) || detail.character.avatar !== current.avatar) return;
    const confirmed = matchingNativeHeader(ctx, current.key);
    if (!confirmed) return;
    // A late native character refresh can fix the file name after its own
    // CHAT_CHANGED. Reconcile exactly once when that same file header is valid.
    mixedChatMetadata = undefined;
    nativeBindingReceipt = confirmed;
    chatLifetime.abort(); chatLifetime = new AbortController();
    emit({ kind: 'chat' });
  });
  const chatRenamed: Listener = async payload => {
    if (!object(payload) || typeof payload.oldFileName !== 'string' || typeof payload.newFileName !== 'string') return;
    const oldName = nativeChatFilename(payload.oldFileName), newName = nativeChatFilename(payload.newFileName);
    if (!oldName || !newName) return;
    const ctx = context(), character = ctx.characters.find(c => c.avatar === payload.avatarId);
    const make = (filename: string): ChatIdentity | null => payload.groupId ?
      { kind: 'group', groupId: String(payload.groupId), filename, key: JSON.stringify(['group', String(payload.groupId), filename]) } :
      character ? { kind: 'single', avatar: character.avatar, characterName: character.name, filename,
        key: JSON.stringify(['single', character.avatar, filename]) } : null;
    const from = make(oldName), to = make(newName);
    if (from && to && from.key !== to.key) {
      if (nativeRenameDestination === to.key) nativeRenameDestination = undefined;
      await Promise.all([...callbacks].map(fn => fn({ kind: 'chat-renamed', from, to })));
    }
  };
  let restoreRenameFetch: (() => void) | undefined;
  if (types.CHAT_RENAMED) listen('CHAT_RENAMED', chatRenamed);
  else {
    // ST 1.14–1.17 reload after a successful rename without emitting CHAT_RENAMED.
    // Capture the server receipt before that reload, then use the same disk checks.
    const next = host.fetch;
    const renameUrl = new URL('api/chats/rename', host.location.href).href;
    const wrapped: typeof fetch = async (input, init) => {
      const request = next.call(host, input, init);
      if (!disposed && !stopBridgeObservation && input === '/api/chats/save') replySaves.sent(init, request);
      const response = await request;
      if (disposed || !response.ok || typeof input !== 'string' ||
          new URL(input, host.location.href).href !== renameUrl ||
          init?.method !== 'POST' || typeof init.body !== 'string') return response;
      try {
        const request: unknown = JSON.parse(init.body);
        const result: unknown = await response.clone().json();
        if (!object(request) || !object(result) || result.ok !== true || typeof request.is_group !== 'boolean' ||
            typeof request.original_file !== 'string' || typeof result.sanitizedFileName !== 'string') return response;
        const oldName = nativeChatFilename(request.original_file);
        const groups = request.is_group === true ? context().groups?.filter(group => group.chats?.includes(oldName)) : undefined;
        if (request.is_group === true && groups?.length !== 1 ||
            request.is_group === false && typeof request.avatar_url !== 'string') return response;
        await chatRenamed({ avatarId: request.avatar_url, groupId: groups?.[0].id,
          oldFileName: request.original_file, newFileName: result.sanitizedFileName + '.jsonl' });
      } catch { /* A failed receipt must not alter the native rename response. */ }
      return response;
    };
    host.fetch = wrapped;
    restoreRenameFetch = () => { if (host.fetch === wrapped) host.fetch = next; };
  }
  // ST snapshots its listeners before dispatch. A regex permission prompt
  // can reload the chat mid-dispatch. A replacement PRESET_CHANGED listener
  // would miss this very completion, so wake from the permanent handler.
  const nativeIdle = new Set<() => void>();
  const releaseNativeIdle = () => {
    if (!native.size) nativeIdle.forEach(finish => finish());
  };
  const presetBegin: Listener = payload => {
    invalidateGeneration(true);
    const name = object(payload) && typeof payload.presetName === 'string' ? payload.presetName : '?';
    const record = { serial: ++nativeSerial, chatKey: currentChat().identity.key, transition };
    native.set(name, [...(native.get(name) ?? []), record]);
    emit({ kind: 'before', name, ...record });
  };
  listen('OAI_PRESET_CHANGED_BEFORE', presetBegin);
  source.makeFirst?.(types.OAI_PRESET_CHANGED_BEFORE, presetBegin);
  listen('PRESET_CHANGED', payload => {
    if (!object(payload) || payload.apiId !== 'openai' || typeof payload.name !== 'string') return;
    const records = native.get(payload.name), record = records?.shift();
    if (!records?.length) native.delete(payload.name);
    try { emit({ kind: 'preset', name: payload.name, ...record }); }
    finally { releaseNativeIdle(); }
  });
  let restoreRenameObserver:(()=>void)|undefined;
  listen('PRESET_RENAMED_BEFORE', payload => {
    if (!object(payload)||payload.apiId!=='openai'||typeof payload.oldName!=='string'||typeof payload.newName!=='string')return;
    restoreRenameObserver?.();
    const event:HostEvent={kind:'directory',rename:true,oldName:payload.oldName,name:payload.newName};
    const manager=context().getPresetManager('openai'),rename=manager.renamePreset;
    // ST 1.14–1.19 saves and selects the new item before deleting the old
    // one. If that second step rejects there is no RENAMED event. Observe
    // this invocation only, forwarding the original request, result and error.
    if(typeof rename==='function'){
      const original=Object.getOwnPropertyDescriptor(manager,'renamePreset');
      const restore=()=>{
        if(restoreRenameObserver===restore)restoreRenameObserver=undefined;
        if(manager.renamePreset!==watch)return;
        if(original)Object.defineProperty(manager,'renamePreset',original);
        else delete manager.renamePreset;
      };
      const failed=()=>{if(!disposed)emit({kind:'directory',rejectedRename:event});};
      function watch(this:typeof manager, name:string){
        restore();
        if(this!==manager||name!==event.name){failed();return rename!.call(this,name);}
        try{
          const result=rename!.call(this,name);
          void Promise.resolve(result).catch(failed);
          return result;
        }catch(error){failed();throw error;}
      }
      try{
        Object.defineProperty(manager,'renamePreset',{value:watch,configurable:true,writable:true,enumerable:original?.enumerable});
        restoreRenameObserver=restore;
      }catch{return;} // A read-only host can still announce the final rename.
    }
    emit(event);
  });
  listen('PRESET_RENAMED', payload => {
    if (object(payload) && payload.apiId === 'openai') restoreRenameObserver?.();
    if (object(payload) && payload.apiId === 'openai') emit({ kind: 'directory', renamed: true,
      oldName: String(payload.oldName), name: String(payload.newName) });
  });
  listen('PRESET_DELETED', payload => {
    if (object(payload) && payload.apiId === 'openai') emit({ kind: 'directory', name: String(payload.name) });
  });
  let observedGlobal = structuredClone(initial.extensionSettings[NS]);
  function retainsBoundPreset(value: unknown, chatKey: string, id: string, name: string) {
    if (!object(value) || value.schemaVersion !== 2 || !object(value.bindings) || !Object.hasOwn(value.bindings, id)) return false;
    const binding = value.bindings[id];
    return object(binding) && binding.nativeName === name && binding.tombstone === undefined &&
      (!object(value.chatRenames) || !Object.hasOwn(value.chatRenames, chatKey));
  }
  listen('SETTINGS_UPDATED', () => {
    const ctx = context(), next = ctx.extensionSettings[NS];
    if (same(next, observedGlobal)) return;
    let sameCommandScope = false;
    try {
      if (checkingChat?.sameCommandScope(ctx) || (activeGeneration && activeGeneration.key === identity(ctx).key && activeGeneration.metadata === ctx.chatMetadata)) {
        const binding = parseChat(ctx.chatMetadata[NS]), name = selectedName();
        sameCommandScope = !!binding && binding.chatKey === identity(ctx).key &&
          retainsBoundPreset(observedGlobal, binding.chatKey, binding.presetBindingId, name) &&
          retainsBoundPreset(next, binding.chatKey, binding.presetBindingId, name);
      }
    } catch { /* Unverified settings keep the ordinary invalidation. */ }
    observedGlobal = structuredClone(next);
    if (!sameCommandScope) invalidateGeneration(true);
    emit({ kind: 'settings', sameCommandScope });
  });
  return {
    currentChat, verifyRename, verifyCopy, selectedName, readGlobal, writeGlobal, writeChat,
    verifyNativeRename: stopBridgeObservation ? async (from, to) => {
      const { receipt } = await verifyRenameFile(from, to);
      if (receipt && identity(context()).key === to.key) nativeBindingReceipt = receipt;
      return receipt;
    } : undefined,
    nativeChatRenamePending: stopBridgeObservation ? () => nativeRenameDestination === identity(context()).key : undefined,
    currentNativeChatBindingReceipt: stopBridgeObservation ? currentNativeChatBindingReceipt : undefined,
    // ST installs the actual parsed object and fills an absent integrity
    // in memory. An id or filename alone is not evidence of this load.
    hasUnboundNativeHeader: stopBridgeObservation ? () => {
      const ctx = context(), current = identity(ctx), header = observedChatHeaders.get(ctx.chatMetadata);
      return current.kind === 'single' && !!header?.nativeLoad && header.latest && header.key === current.key && !header.integrity &&
        header.binding === undefined && ctx.chatMetadata[NS] === undefined &&
        typeof ctx.chatMetadata.integrity === 'string' && !!ctx.chatMetadata.integrity && !currentNativeChatBindingReceipt();
    } : undefined,
    readNativeChatBindingReceipt: stopBridgeObservation ? async signal => {
      const known = currentNativeChatBindingReceipt();
      if (known) return known;
      const start = context(), current = identity(start);
      if (current.kind === 'none') return undefined;
      if (current.kind === 'single' && !start.chatMetadata.integrity) throw mixedNativeHeader();
      const observed = observedChatHeaders.get(start.chatMetadata);
      if (observed) {
        if (!observed.latest || observed.key !== current.key || (observed.integrity && observed.integrity !== start.chatMetadata.integrity) ||
          !same(observed.binding, start.chatMetadata[NS])) throw mixedNativeHeader();
        return undefined;
      }
      const header = (await readChatFile(current, signal))[0];
      const saved = object(header) ? header.chat_metadata : undefined;
      const ctx = context();
      if (signal?.aborted || identity(ctx).key !== current.key || ctx.chatMetadata !== start.chatMetadata || !object(saved)) return undefined;
      const integrity = typeof saved.integrity === 'string' && saved.integrity ? saved.integrity : undefined;
      const binding = structuredClone(saved[NS]);
      observedChatHeaders.set(ctx.chatMetadata, { key: current.key, integrity, binding, latest: true });
      if (!integrity) return undefined;
      if (integrity !== ctx.chatMetadata.integrity || !same(binding, ctx.chatMetadata[NS])) throw mixedNativeHeader();
      nativeBindingReceipt = { chatKey: current.key, integrity, legacyBinding: binding };
      return currentNativeChatBindingReceipt();
    } : undefined,
    matchesLoadedLegacyBindings: legacyAccount
      ? expected => same(context().extensionSettings[NS], expected) : undefined,
    // Older ST has no bridge receipts. Confirm the live filename on both sides
    // of verifyChat before reusing the global binding already loaded with ST.
    readLoadedGlobal: (classicHost && supportsBindingReceipts) || (legacyAccount && typeof initial.getCurrentChatId === 'function')
      ? () => {
          const ctx = context();
          if (legacyAccount && (!ctx.chatId || ctx.getCurrentChatId?.() !== ctx.chatId)) return undefined;
          return structuredClone(ctx.extensionSettings[NS]);
        } : undefined,
    presetRegexAllowed(name) {
      const allowed = context().extensionSettings.preset_allowed_regex;
      return object(allowed) && Array.isArray(allowed.openai) && allowed.openai.includes(name);
    },
    readRetryDelay: error => error instanceof NativeReadError && error.retryable ? (error.retryAfter ?? 0) : undefined,
    saveReply(message, save, signal) {
      const ctx = context(), current = identity(ctx);
      return bounded(proof => replySaves.save(current, message,
        () => saveInChat(ctx, current, !!ctx.chat?.length, proof, save), proof),
        [signal, chatLifetime.signal], null, '保存本次回复');
    },
    async readCurrentChatFile(signal) {
      const target = currentChat().identity;
      const load = chatLifetime;
      if (target.kind !== 'single') throw Error('未找到要确认的单人角色聊天。');
      const file = await readChatFile(target, signal).catch(error => {
        if (!signal.aborted && error instanceof NativeReadError && error.retryable) return undefined;
        throw error;
      });
      if (load !== chatLifetime || currentChat().identity.key !== target.key)
        throw Error('回读期间对话已切换。');
      return file;
    },
    async verifyChat(target, expected) {
      if (target.kind === 'none') return;
      const load = chatLifetime, metadata = context().chatMetadata;
      const saved = await readChat(target, load.signal);
      if (load !== chatLifetime || currentChat().identity.key !== target.key || context().chatMetadata !== metadata
        || !same(metadata[NS], expected) || !same(saved, expected))
        throw new BindingVerificationError('酒馆中保存的对话预设绑定与当前对话不一致。');
      return { covers(candidate: ChatIdentity, binding: unknown) {
        return !disposed && load === chatLifetime && candidate.key === target.key && context().chatMetadata === metadata
          && currentChat().identity.key === target.key && same(metadata[NS], saved) && same(binding, saved);
      } };
    },
    subscribe(fn) { callbacks.add(fn); return () => callbacks.delete(fn); },
    nativeBusy: () => native.size > 0,
    async waitNativeIdle() {
      alive(); if (!native.size) return;
      if (classicHost && version?.startsWith('1.19.')) {
        // The native handler assigns its application promise after dispatching
        // BEFORE. Resume after that handler has returned to capture its result.
        const load = chatLifetime, serial = nativeSerial;
        applicationModule ??= hostModule(host, '/scripts/openai.js') as Promise<NativeApplication | undefined>;
        const module = await applicationModule;
        alive();
        if (load !== chatLifetime) throw Error('原生预设应用期间已经切换聊天。');
        if (!native.size) return;
        if (typeof module?.getPresetApplicationPromise === 'function' && serial === nativeSerial && native.size === 1) {
          const [name, records] = native.entries().next().value!;
          if (records.length === 1 && records[0].serial === serial) {
            const record = records[0], promise = module.getPresetApplicationPromise();
            try { await bounded(() => promise, [quietLifetime.signal, load.signal], null, '原生预设应用'); }
            catch (error) {
              if (!load.signal.aborted && !quietLifetime.signal.aborted && native.get(name)?.includes(record)) {
                const remaining = native.get(name)!.filter(item => item !== record);
                if (remaining.length) native.set(name, remaining); else native.delete(name);
                releaseNativeIdle();
              }
              throw error;
            }
            alive();
            if (!native.size) return;
            if (serial !== nativeSerial) return this.waitNativeIdle();
            throw Error('酒馆已结束应用，但未确认目标预设。');
          }
        }
      }
      // Several overlapping native applications can only be matched by their completion events.
      const load = chatLifetime;
      await new Promise<void>((resolve, reject) => {
        const finish = (error?: Error) => {
          nativeIdle.delete(finish);
          load.signal.removeEventListener('abort', cancel);
          quietLifetime.signal.removeEventListener('abort', cancel);
          if (error) reject(error); else resolve();
        };
        const cancel = () => finish(Error('原生预设等待已随当前聊天或脚本关闭。'));
        nativeIdle.add(finish);
        load.signal.addEventListener('abort', cancel, { once: true });
        quietLifetime.signal.addEventListener('abort', cancel, { once: true });
      });
      alive();
    },
    installGenerationGate(check, canceled) {
      type HelperTurn = { id: string; stage: 'requested' | 'checking' | 'commands' | 'started' | 'claimed';
        attempt: AbortController; toggle: HTMLInputElement };
      type ToolTurn = { proof: NativeToolProjection; attempt: AbortController;
        toggle: HTMLInputElement; checked: boolean; edits: number };
      type ToolEmission = { turn: ToolTurn; deferred: boolean; repeated: boolean };
      type AuxiliaryTurn = {
        attempt: AbortController; marker: string; room: boolean; matchesChat: () => boolean;
        commandsSeen: boolean; checked: boolean; started: boolean;
        selection?: { name: string; binding: unknown };
      };
      const auxiliaryTurns = new Map<string, AuxiliaryTurn>();
      const auxiliaryPayloads = new WeakSet<object>();
      // Helper forwards the actual prompt rows to sendOpenAIRequest. ST filters
      // the array but keeps these objects. Never match a generic request by text.
      const helperPrompts = new WeakMap<object, Set<AuxiliaryTurn>>();
      const directPromptRows = new WeakSet<object>();
      const directQuietPayloads = new WeakSet<object>();
      const supersededHelpers = new Set<string>();
      const stoppingAuxiliary = new Set<string>();
      const releaseAuxiliary = (id: string, turn: AuxiliaryTurn, stopHelper: boolean) => {
        if (auxiliaryTurns.get(id) !== turn) return;
        auxiliaryTurns.delete(id);
        turn.attempt.abort();
        if (stopHelper && turn.commandsSeen) {
          stoppingAuxiliary.add(id);
          let stopped = false;
          try { stopped = host.TavernHelper?.stopGenerationById?.(id) === true; }
          finally {
            // A successful Helper stop announces the ID; the listener clears it.
            if (!stopped) {
              stoppingAuxiliary.delete(id);
              // A helper that did not acknowledge the stop may still assemble
              // the old request. Keep only its ID, never the private input.
              if (turn.room && turn.checked) supersededHelpers.add(id);
            }
          }
        }
      };
      const cancelAuxiliary = (applyingPreset = false) => {
        for (const [id, turn] of [...auxiliaryTurns]) {
          // The commands gate is still waiting for this load's own binding
          // and native application. It checks explicit choices separately.
          if (applyingPreset && !turn.selection && turn.matchesChat()) continue;
          releaseAuxiliary(id, turn, true);
        }
      };
      invalidateAuxiliary = cancelAuxiliary;
      hasVerifiedAuxiliary = () => {
        for (const turn of auxiliaryTurns.values()) if (turn.selection && turn.matchesChat()) return true;
        return false;
      };
      let helper: HelperTurn | undefined;
      let toolTurn: ToolTurn | undefined;
      const toolEmissions = new WeakMap<object, ToolEmission>(), usedToolPayloads = new WeakMap<object, AbortController>();
      const streamToggle = () => host.document?.getElementById('stream_toggle') as HTMLInputElement | null | undefined;
      const toolToggle = () => host.document?.getElementById('openai_function_calling') as HTMLInputElement | null | undefined;
      let toolEdits = 0;
      const onToggle = (event: Event) => {
        const tools = toolToggle();
        if (tools && event.target === tools) toolEdits++;
      };
      const doc = host.document;
      doc?.addEventListener?.('change', onToggle, true);
      doc?.addEventListener?.('input', onToggle, true);
      const nativeProof = (subject: unknown) => {
        try { return host.MieMieMultiplayerLobby?.nativeToolProjection?.(subject) ?? null; }
        catch { return null; }
      };
      // STARTED is not paired with ENDED. Each attempt/continuation supersedes
      // only our pending check; ST owns the actual generation and abort controller.
      // ST can pass an existing signal to AFTER_COMMANDS yet create a different
      // controller for the actual request. Keep the caller scoped to this
      // attempt; never listen across attempts or stop an unrelated quiet call.
      const commandSignals = new WeakMap<AbortController, AbortSignal>();
      const stopWait = () => { helper = undefined; toolTurn = undefined; activeGeneration = undefined; generation.abort(); };
      const gate = async (stage: 'commands' | 'request', attempt = generation, stillHere = () => true,
        ownsHelperProjection?: () => boolean, acceptNativeToolProjection?: () => boolean,
        canRecheckCommands?: () => boolean) => {
        if (attempt.signal.aborted || disposed) return false;
        const caller = stage === 'request' ? commandSignals.get(attempt) : undefined;
        let allowed = false;
        let dismiss: (() => void) | undefined;
        if (stage === 'commands' && legacyApplicationEvents && native.size && attempt === generation) {
          try {
            dismiss = options?.showPendingSendCancel?.(() => {
              if (!disposed && attempt === generation && !attempt.signal.aborted && stillHere()) {
                attempt.abort();
                context().stopGeneration();
              }
            });
          } catch { /* Notification presentation cannot prevent native generation. */ }
        }
        try {
          allowed = stage === 'commands' ? await check(stage, attempt.signal, undefined, undefined, canRecheckCommands) :
            await bounded(signal => check(stage, signal, ownsHelperProjection, acceptNativeToolProjection),
              [attempt.signal, quietLifetime.signal, caller], null, '生成前预设确认');
        }
        catch { /* Report a failed gate through the coordinator. */ }
        finally { dismiss?.(); }
        if (attempt !== generation || attempt.signal.aborted || disposed || !stillHere()) return false;
        if (caller?.aborted) {
          context().stopGeneration();
          return false;
        }
        if (!allowed) {
          const message = canceled();
          context().stopGeneration();
          if (message !== null) {
            const reason = message || '未能核实本轮使用的对话预设';
            if (notify) notify(reason);
            else host.toastr?.warning?.(reason, '咩咩预设管理', { timeOut: 8000, preventDuplicates: true });
          }
        } else {
          const ctx = context();
          activeGeneration = { key: identity(ctx).key, metadata: ctx.chatMetadata };
        }
        return allowed;
      };
      const next = source.emit, ownEmit = Object.hasOwn(source, 'emit');
      let installed = true;
      // The lobby uses an explicit input when the native composer has a private
      // draft or attachment. Confirm its live ownership, never just an ID prefix.
      const roomOwns = (id: string, payload: unknown) => {
        try { return host.MieMieMultiplayerLobby?.generationContext?.(payload)?.id === id; }
        catch { return false; }
      };
      const canceledAuxiliary = () => Object.assign(Error('本轮生成已取消。'), { name: 'AbortError' });
      const ownsAuxiliary = (turn: AuxiliaryTurn) => installed && !disposed &&
        !turn.attempt.signal.aborted && turn.matchesChat();
      async function checkAuxiliary(stage: 'commands' | 'request', turn: AuxiliaryTurn) {
        if (!ownsAuxiliary(turn)) throw canceledAuxiliary();
        const allowed = stage === 'commands' ? await check(stage, turn.attempt.signal) :
          await bounded(signal => check(stage, signal), [turn.attempt.signal, quietLifetime.signal], null, '生成前预设确认');
        if (!allowed || !ownsAuxiliary(turn)) throw canceledAuxiliary();
      }
      async function checkAuxiliaryCommands(receiver: typeof source, event: string, args: unknown[],
        candidates: [string, AuxiliaryTurn][]) {
        // This TH event has no ID. The candidates share this exact chat load
        // and selected preset. The settings event must still prove its own ID.
        for (const [, turn] of candidates) turn.commandsSeen = true;
        try {
          let verified = false;
          for (const [, turn] of candidates) {
            if (!ownsAuxiliary(turn)) continue;
            try {
              await checkAuxiliary('commands', turn);
              verified = true;
              break;
            } catch (error) {
              if (ownsAuxiliary(turn)) throw error;
            }
          }
          if (!verified) throw canceledAuxiliary();
          // Pin the choice *after* the same chat's application, before any
          // listener may build the prompt. Never rebase an existing claim.
          const selection = { name: selectedName(), binding: structuredClone(context().chatMetadata[NS]) };
          for (const [, turn] of candidates) if (ownsAuxiliary(turn)) turn.selection ??= selection;
          const result = await next.call(receiver, event, ...args);
          const confirmed = candidates.filter(([, turn]) => ownsAuxiliary(turn));
          if (!confirmed.length) throw canceledAuxiliary();
          for (const [, turn] of confirmed) turn.checked = true;
          return result;
        } catch (error) {
          for (const [id, turn] of candidates) releaseAuxiliary(id, turn, true);
          throw error;
        }
      }
      async function checkAuxiliaryRequest(receiver: typeof source, event: string, args: unknown[],
        id: string, turn: AuxiliaryTurn, payload: object) {
        auxiliaryPayloads.add(payload);
        try {
          await checkAuxiliary('request', turn);
          const result = await next.call(receiver, event, ...args);
          if (!ownsAuxiliary(turn)) throw canceledAuxiliary();
          return result;
        } finally {
          if (auxiliaryTurns.get(id) === turn) auxiliaryTurns.delete(id);
        }
      }
      async function checkCommands(receiver: typeof source, event: string, args: unknown[]) {
        const attempt = generation, ctx = context();
        toolTurn = undefined;
        const toggle = toolToggle(), checked = toggle?.checked, edits = toolEdits;
        // Helper's commands event has empty options. A second commands event or
        // another generation cannot lend its permit to this Helper request.
        const turn = helper?.stage === 'requested' && helper.attempt === attempt && args[0] === 'normal' &&
          object(args[1]) && Object.keys(args[1]).length === 0 && args[2] === false ? helper : undefined;
        const key = identity(ctx).key, metadata = ctx.chatMetadata;
        const reviewable = args[0] === 'normal' && !turn && key !== 'none';
        const bindingAtStart = reviewable ? structuredClone(metadata[NS]) : undefined;
        const presetAtStart = reviewable ? selectedName() : undefined;
        const integrityAtStart = metadata.integrity, rowsAtStart = ctx.chat;
        const captured: CheckingChat = { attempt, key, metadata, sameCommandScope(live) {
          return reviewable && checkingChat === captured && attempt === generation && !attempt.signal.aborted &&
            live.chatMetadata === metadata && live.chat === rowsAtStart && metadata.integrity === integrityAtStart &&
            identity(live).key === key && same(metadata[NS], bindingAtStart) && selectedName() === presetAtStart;
        } };
        checkingChat = captured;
        helper = turn;
        if (turn) turn.stage = 'checking';
        const signalFromCaller = () => {
          try {
            const signal = object(args[1]) ? args[1].signal : undefined;
            if (object(signal) && typeof signal.aborted === 'boolean' && typeof signal.addEventListener === 'function' &&
                typeof signal.removeEventListener === 'function') return signal as unknown as AbortSignal;
          } catch { /* Ignore an invalid option and preserve native event handling. */ }
          return undefined;
        };
        const caller = signalFromCaller();
        const cancel = () => { if (attempt === generation) { activeGeneration = undefined; attempt.abort(); } };
        try {
          if (caller?.aborted) cancel();
          else caller?.addEventListener('abort', cancel, { once: true });
        } catch { /* Foreign native signals are supported without assuming realm identity. */ }
        const owns = (live: Context) => attempt === generation && !attempt.signal.aborted && identity(live).key === captured.key;
        const current = () => { const live = context(); return owns(live) && live.chatMetadata === captured.metadata; };
        try {
          const canRecheckCommands = reviewable ? () => captured.sameCommandScope(context()) : undefined;
          if (await gate('commands', attempt, current, undefined, undefined, canRecheckCommands) && current()) {
            const { chat, chatMetadata } = context();
            const bindingReference = chatMetadata[NS], binding = structuredClone(bindingReference);
            const integrity = chatMetadata.integrity, preset = selectedName(), firstRow = chat?.[0];
            const composer = reviewable && object(args[1]) && !args[1].automatic_trigger ?
              doc?.getElementById?.('send_textarea') as HTMLTextAreaElement | null : null;
            const hadInput = !!composer?.value;
            const result = await next.call(receiver, event, ...args);
            const live = context(), metadata = live.chatMetadata;
            // Native metadata merges keep the bound object. Reloading the saved
            // file parses a new binding, even when its values and chat name match.
            const sameLoad = metadata === chatMetadata || (captured.key !== 'none' && live.chat === chat &&
              metadata.integrity === integrity && metadata[NS] === bindingReference &&
              (object(bindingReference) || (firstRow !== undefined && live.chat?.[0] === firstRow)));
            // A command listener may park the draft, clear the textarea and stop
            // generation. ST normally dispatches input when consuming that empty
            // field. We exit before that line to protect attachments/send_if_empty.
            // Complete only the missing notification. The draft belongs to the
            // listener, and a subsequent edit or chat must never receive it.
            if (hadInput && composer && attempt.signal.aborted && attempt === generation &&
                !disposed && sameLoad && live.chat === chat && identity(live).key === captured.key &&
                doc?.getElementById('send_textarea') === composer && composer.value === '') {
              composer.dispatchEvent(new (doc.defaultView?.Event ?? Event)('input', { bubbles: true }));
            }
            if (owns(live) && sameLoad && same(metadata[NS], binding) && selectedName() === preset) {
              if (caller) commandSignals.set(attempt, caller);
              activeGeneration = { key: captured.key, metadata };
              if (turn && helper === turn) turn.stage = 'commands';
              if (!turn && args[0] === 'normal' && toggle && typeof checked === 'boolean') {
                const proof = nativeProof(args[1]);
                if (proof) toolTurn = { proof, attempt, toggle, checked, edits };
              }
              return result;
            }
          }
          // 1.18/1.19 swallow errors thrown by individual native listeners.
          // Abort the awaited call itself before Generate reads the shared composer
          // or writes attachments, send_if_empty, or a swipe in another chat.
          if (attempt === generation) {
            if (!attempt.signal.aborted) context().stopGeneration();
            if (args[0] !== 'quiet') context().activateSendButtons?.();
          }
          throw Object.assign(Error('本轮生成已取消。'), { name: 'AbortError' });
        } finally {
          if (turn && helper === turn && turn.stage === 'checking') helper = undefined;
          try { caller?.removeEventListener('abort', cancel); } catch { /* An invalid option installed no listener. */ }
          if (captured === checkingChat) checkingChat = undefined;
        }
      }
      const ownsToolPayload = (turn: ToolTurn, payload: Record<string, unknown>) => {
        if (turn.attempt !== generation || turn.attempt.signal.aborted || payload.type !== 'normal' ||
            Object.hasOwn(payload, 'tools') || Object.hasOwn(payload, 'tool_choice') ||
            toolToggle() !== turn.toggle || turn.toggle.checked !== turn.checked || toolEdits !== turn.edits ||
            nativeProof(payload) !== turn.proof) return false;
        try { return host.MieMieMultiplayerLobby?.generationContext?.(payload)?.id === turn.proof.id; }
        catch { return false; }
      };
      async function checkToolRequest(receiver: typeof source, event: string, args: unknown[],
        turn: ToolTurn, payload: Record<string, unknown>) {
        const emission = { turn, deferred: false, repeated: false };
        toolEmissions.set(payload, emission);
        try {
          const result = await next.call(receiver, event, ...args);
          // All existing settings listeners have finished. The callback also
          // rechecks the live payload after the asynchronous preset read.
          if (!emission.deferred) {
            if (host.MieMieMultiplayerLobby?.generationContext?.(payload)?.id === turn.proof.id) throw canceledAuxiliary();
            return result;
          }
          {
            const allowed = await gate('request', turn.attempt, undefined, undefined, () => {
              if (emission.repeated || !ownsToolPayload(turn, payload) ||
                  context().chatCompletionSettings?.function_calling !== true || !turn.proof.approve(payload)) return false;
              usedToolPayloads.set(payload, turn.attempt);
              return true;
            });
            // This is the awaited native emit, outside the individual listener
            // catch. A superseded request must stop without stopping its successor.
            if (!allowed) throw Object.assign(Error('本轮生成已取消。'), { name: 'AbortError' });
          }
          return result;
        } finally { toolEmissions.delete(payload); }
      }
      const firstPromptRow = (messages: unknown) => Array.isArray(messages) ? messages.find(object) : undefined;
      async function observePrompt(receiver: typeof source, event: string, args: unknown[], data: Record<string, unknown>) {
        const completion = event === types.CHAT_COMPLETION_PROMPT_READY;
        if (!completion) {
          const row = firstPromptRow(data.prompt);
          if (row) directPromptRows.delete(row);
        }
        const result = await next.call(receiver, event, ...args);
        const row = firstPromptRow(completion ? data.chat : data.prompt);
        if (row) {
          if (completion) directPromptRows.add(row);
          else {
            directPromptRows.delete(row);
            helperPrompts.delete(row);
            if (auxiliaryTurns.size) {
              const turns = [...auxiliaryTurns.values()].filter(turn =>
                !turn.room && !turn.marker && turn.checked && !turn.started && ownsAuxiliary(turn));
              if (turns.length) helperPrompts.set(row, new Set(turns));
            }
          }
        }
        return result;
      }
      async function dispatchDirectQuiet(receiver: typeof source, event: string, args: unknown[], payload: object) {
        directQuietPayloads.add(payload);
        try { return await next.call(receiver, event, ...args); }
        finally { directQuietPayloads.delete(payload); }
      }
      const emit: typeof source.emit = function (this: typeof source, event, ...args) {
        if (installed && !disposed) {
          if (event === types.GENERATION_AFTER_COMMANDS && args[2] !== true) {
            if (generation.signal.aborted && args[0] === 'normal' && args[2] === false &&
                object(args[1]) && Object.keys(args[1]).length === 0) {
              const candidates = [...auxiliaryTurns].filter(([, attempt]) => !attempt.started && ownsAuxiliary(attempt));
              if (candidates.length) return checkAuxiliaryCommands(this, event, args, candidates);
            }
            return checkCommands(this, event, args);
          }
          const turn = toolTurn, payload = args[0];
          if (types.CHAT_COMPLETION_PROMPT_READY && types.GENERATE_AFTER_DATA && object(payload) &&
              ((event === types.CHAT_COMPLETION_PROMPT_READY && payload.dryRun === false) ||
              (event === types.GENERATE_AFTER_DATA && args[1] === false))) {
            return observePrompt(this, event, args, payload);
          }
          if (event === types.CHAT_COMPLETION_SETTINGS_READY && object(payload)) {
            if (auxiliaryPayloads.has(payload)) return Promise.reject(canceledAuxiliary());
            // Native generateRawData emits PROMPT_READY and calls OpenAI directly.
            // Generate also emits AFTER_DATA before sending. OpenAI filters the
            // array but retains its row objects, so a direct quiet request cannot
            // borrow or cancel the chat turn's generation check.
            if (payload.type === 'quiet') {
              const row = firstPromptRow(payload.messages);
              if (row && directPromptRows.delete(row)) return dispatchDirectQuiet(this, event, args, payload);
            }
            if (payload.type === 'normal' && supersededHelpers.size) {
              const claimed = host.MieMieMultiplayerLobby?.generationContext?.(payload)?.id;
              if (claimed && supersededHelpers.has(claimed)) return Promise.reject(canceledAuxiliary());
            }
            if (payload.type === 'normal' && Array.isArray(payload.messages)) {
              const row = firstPromptRow(payload.messages);
              const fromHelper = row && helperPrompts.get(row);
              if (row && fromHelper) helperPrompts.delete(row);
              for (const [id, attempt] of auxiliaryTurns) {
                if (!attempt.started) continue;
                if (fromHelper?.has(attempt)) return checkAuxiliaryRequest(this, event, args, id, attempt, payload);
                // A prompt template may have processed the input since the
                // commands event. Recheck the assembled payload with the owner.
                if (attempt.room && roomOwns(id, payload)) return checkAuxiliaryRequest(this, event, args, id, attempt, payload);
                if (!attempt.marker || !payload.messages.some(message => object(message) &&
                    typeof message.content === 'string' && message.content.includes(attempt.marker))) continue;
                if (attempt.room) return Promise.reject(canceledAuxiliary());
                return checkAuxiliaryRequest(this, event, args, id, attempt, payload);
              }
              if (fromHelper) return Promise.reject(canceledAuxiliary());
            }
            if (usedToolPayloads.get(payload) === generation)
              return Promise.reject(Object.assign(Error('本轮生成已取消。'), { name: 'AbortError' }));
            const existing = toolEmissions.get(payload);
            if (existing) existing.repeated = true;
            else if (turn?.attempt === generation && payload.type === 'normal' &&
              context().chatCompletionSettings?.function_calling === true)
              return checkToolRequest(this, event, args, turn, payload);
          }
        }
        return next.call(this, event, ...args);
      };
      source.emit = emit;
      const off = [listen('GENERATION_STARTED', (_type, _options, dryRun) => {
          if (dryRun === true) return;
          supersededHelpers.clear();
          helper = undefined; toolTurn = undefined; activeGeneration = undefined; generation.abort(); generation = new AbortController();
        }),
        listen('GENERATION_STOPPED', id => {
          if (typeof id === 'string') {
            if (stoppingAuxiliary.delete(id)) return;
            const auxiliary = auxiliaryTurns.get(id);
            if (auxiliary) {
              releaseAuxiliary(id, auxiliary, false);
              return;
            }
          } else cancelAuxiliary();
          stopWait();
        }), listen('GENERATION_ENDED', () => {
          commandSignals.delete(generation);
          helper = undefined; toolTurn = undefined; activeGeneration = undefined;
        }),
        listenEvent('js_generation_requested', (id, kind, config) => {
          if (helper && helper.id !== id && helper.stage !== 'requested') supersededHelpers.add(helper.id);
          helper = undefined;
          const toggle = streamToggle();
          const marker = object(config) && typeof config.user_input === 'string' ? config.user_input : '';
          const markerId = /^\[[a-z][a-z0-9_-]*:([^\[\]\r\n]+)\]$/i.exec(marker)?.[1];
          if (generation.signal.aborted && typeof host.TavernHelper?.stopGenerationById === 'function' &&
              typeof id === 'string' && id && (kind === 'generate' || kind === 'generateRaw') &&
              object(config) && config.generation_id === id) {
            // Helper emits no native GENERATION_STARTED. The previous chat's
            // canceled signal must stay canceled, without canceling a new round.
            const room = kind === 'generate' && config.should_silence === true && config.should_stream === false && !!marker &&
              roomOwns(id, { messages: [{ role: 'user', content: marker }] });
            const promptMarker = room || markerId === id ? marker : '';
            const ctx = context(), { chat, chatMetadata } = ctx, key = identity(ctx).key, integrity = chatMetadata.integrity;
            // Temporary chats have no filename. Their actual chat array and
            // metadata still delimit their lifetime, as for ordinary sends.
            auxiliaryTurns.set(id, {
              attempt: new AbortController(), marker: promptMarker, room,
              commandsSeen: false, checked: false, started: false,
              matchesChat() {
                const live = context();
                return live.chat === chat && live.chatMetadata === chatMetadata && identity(live).key === key &&
                  live.chatMetadata.integrity === integrity &&
                  (!this.selection || (selectedName() === this.selection.name && same(live.chatMetadata[NS], this.selection.binding)));
              },
            });
          }
          if (host.MieMieMultiplayerLobby?.generationContext && typeof id === 'string' && kind === 'generate' &&
            object(config) && config.generation_id === id && config.should_silence === true && config.should_stream === false &&
            toggle?.checked === true && context().chatCompletionSettings?.stream_openai === true) {
            helper = { id, stage: 'requested', attempt: generation, toggle };
          }
        }),
        listenEvent('js_generation_started', id => {
          const auxiliary = typeof id === 'string' ? auxiliaryTurns.get(id) : undefined;
          if (auxiliary?.checked) auxiliary.started = true;
          if (helper?.stage === 'commands' && helper.id === id) helper.stage = 'started';
          else helper = undefined;
        }),
        listenEvent('js_generation_ended', (_reply, id) => {
          if (typeof id === 'string') { auxiliaryTurns.delete(id); supersededHelpers.delete(id); }
          if (helper?.id === id) helper = undefined;
        }),
        listen('CHAT_COMPLETION_SETTINGS_READY', async payload => {
          if (object(payload) && (auxiliaryPayloads.has(payload) || directQuietPayloads.has(payload))) return;
          const emission = object(payload) ? toolEmissions.get(payload) : undefined;
          if (emission && !emission.deferred && !emission.repeated && toolTurn === emission.turn &&
              object(payload) && ownsToolPayload(emission.turn, payload)) {
            emission.deferred = true;
            toolTurn = undefined;
            return;
          }
          const turn = helper;
          let owned = false;
          if (turn?.stage === 'started' && turn.attempt === generation && object(payload) && payload.type === 'normal') {
            try { owned = host.MieMieMultiplayerLobby?.generationContext?.(payload)?.id === turn.id; }
            catch { /* Unrecognized payloads retain the complete native revision check. */ }
          }
          if (!owned || !turn) return gate('request');
          turn.stage = 'claimed';
          const stillProjected = () => helper === turn && turn.attempt === generation &&
            streamToggle() === turn.toggle && turn.toggle.checked === true && context().chatCompletionSettings?.stream_openai === false;
          try { return await gate('request', generation, undefined, stillProjected); }
          finally { if (helper === turn) helper = undefined; }
        })];
      return () => {
        installed = false;
        helper = undefined; toolTurn = undefined;
        cancelAuxiliary();
        auxiliaryTurns.clear(); supersededHelpers.clear();
        stoppingAuxiliary.clear();
        if (invalidateAuxiliary === cancelAuxiliary) {
          invalidateAuxiliary = undefined;
          hasVerifiedAuxiliary = undefined;
        }
        doc?.removeEventListener?.('change', onToggle, true);
        doc?.removeEventListener?.('input', onToggle, true);
        if (source.emit === emit) {
          if (ownEmit) source.emit = next;
          else Reflect.deleteProperty(source, 'emit');
        }
        off.forEach(fn => fn()); invalidateGeneration(); generation.abort();
      };
    },
    invalidateGeneration,
    dispose() { if (disposed) return; invalidateGeneration(); disposed = true; restoreRenameFetch?.(); restoreRenameObserver?.(); stopBridgeObservation?.(); quietLifetime.abort(); chatLifetime.abort(); generation.abort(); waits.forEach(fn => fn());
      subscriptions.forEach(([event, fn]) => source.removeListener(event, fn)); subscriptions.length = 0; callbacks.clear(); native.clear(); },
  };
}
