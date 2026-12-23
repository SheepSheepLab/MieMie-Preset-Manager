// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { NativePresetDraftError, type LoadedPresetView, type PresetAdapter, type SettingsReadScope, type Snapshot } from './contracts';
import { BindingVerificationError, NativeReadError, type BindingHost, type ChatBindingWriteReceipt, type GlobalSelectionPreflight, type HostEvent } from './chat-binding-host';
import { bounded } from './async-scope';
import { DirectoryReadError } from './st-adapter';
import type { BindingBridgeSession } from './binding-bridge-session';
import { BindingBridgeError, BridgeSelectionError, type BindingWriteScope } from './binding-bridge-transport';
import { parseGlobal, parseChat, register, renamed, resolve, same, syncDirectory,
  type GlobalBindingSettings, type BindingState, type ChatIdentity } from './preset-binding';

export interface PresetBindingService {
  readonly state: BindingState; readonly adapter: PresetAdapter;
  readonly usesBindingBridge?: boolean;
  /** The editor still owns its original saved object while chat routing advances. */
  readonly detachedDraft?: boolean;
  /** Locally applied to this chat. Persistence has its own receipt. */
  readonly savingSelection?: Snapshot;
  selectWhileSaving?(name: string): Promise<void> | undefined;
  selectBehindDraft?(name: string): Promise<void>;
  subscribe(fn: (change?: 'switch-chat') => void): () => void;
  start(): Promise<void>; reconcile(): Promise<void>; setDefault(): Promise<void>;
  awaitCurrent?(signal?: AbortSignal): Promise<void>;
  pendingNativeDraft?(): NativePresetDraftError | undefined;
  previewChoices?(view: LoadedPresetView): string[];
  prepareLoadedSelection?(name: string, view: LoadedPresetView): (() => Promise<Snapshot>) | undefined;
  acceptRead?(snapshot: Snapshot): void;
  acceptTurnEdit?(snapshot: Snapshot): void;
  selectionSnapshot?(): Snapshot | undefined;
  /** Explicitly bind this chat to today's default; never establish dynamic inheritance. */
  followDefault(): Promise<void>;
  workChanged(): void; dispose(): void;
}
interface LocalSession { dirty: boolean; busy: boolean }
type BridgedChat = NonNullable<Awaited<ReturnType<BindingBridgeSession['load']>>>;
type BridgeAccount = Awaited<ReturnType<BindingBridgeSession['account']>>;
interface OperationReadback {
  scope(): SettingsReadScope;
  record(scope: SettingsReadScope): void;
  verify(): Promise<void>;
}
export function createPresetBinding(adapter: PresetAdapter, host: BindingHost,
  session: () => LocalSession, bridge?: BindingBridgeSession): PresetBindingService {
  const state: BindingState = { chat: { kind: 'none', key: 'none' }, mode: 'no-chat', status: 'starting',
    targetName: null, defaultName: null, appliedName: null, error: '', epoch: 0, operation: 0 };
  const lifetime = new AbortController(), listeners = new Set<(change?: 'switch-chat') => void>();
  let settings: GlobalBindingSettings | null = null, initialized = false, disposed = false;
  let initializing: Promise<void> | undefined;
  let pending = false, scheduled = false, ownOperation = false, writingGlobal = false;
  let directoryDirty = true, reloadGlobal = false, renamePending = false;
  let legacyChatRouteEpoch: number | undefined;
  let renameReceipt: HostEvent | null = null;
  let announcedRename: HostEvent | undefined;
  function clearAnnouncedRename() {
    announcedRename = undefined;
    if (renamePending) { renamePending = false; resumeChoiceWaiters(); }
  }
  const deletedPresets = new Map<string, string | undefined>();
  let confirmed: { snapshot: Snapshot; binding: unknown; nativeEpoch: number; chat?: ChatBindingWriteReceipt } | null = null;
  let nativeEpoch = 0, tail: Promise<unknown> = Promise.resolve();
  let operationReceipt: { snapshot: Snapshot; chatKey: string; chat?: { write: ChatBindingWriteReceipt;
    epoch: number; nativeEpoch: number; operation: number; command: number; writes: number } } | undefined;
  let intent: { name: string; key: string; serial?: number; complete: boolean; origin?: ReturnType<BindingHost['currentChat']> } | null = null;
  let permit: { chat: string; epoch: number; nativeEpoch: number; selectionCommand?: number } | null = null;
  const preparingWith = (id: number) => permit?.selectionCommand === id;
  let savingSelection: { snapshot: Snapshot; current(): boolean; select(name: string): Promise<void> } | undefined;
  const appliedWhileSaving = () => savingSelection?.current() ? savingSelection.snapshot : undefined;
  let priorDirty = false, priorBusy = false;
  let detachedDraft = false;
  const holdsRoute = () => session().dirty && !detachedDraft;
  let initialChoice: { key: string; id: string | null; branchPreset?: string } | null = null;
  let failure: unknown, generationFailure: string | null = '';
  let failedScope: SettingsReadScope | undefined;
  let nativeChoice = new AbortController();
  let automaticTarget: string | undefined;
  let ownsScopedApply: ((event: HostEvent) => boolean) | undefined;
  let ownsPermissionReload: (() => boolean) | undefined;
  let commandEpoch = 0;
  let sameScopeReconciliations = 0, scopeInvalidations = 0;
  let bindingWrites = 0;
  let passiveDisk: AbortController | undefined;
  let receivingNativeChoice: (() => boolean) | undefined;
  function cancelPassiveRead() {
    // A newer choice can supersede a read, but aborting an already dispatched
    // write cannot undo it. Finish that receipt for this exact record only.
    if (!receivingNativeChoice?.()) passiveDisk?.abort();
  }
  let wakeRecovery: (() => void) | undefined;
  let bridged: BridgedChat | undefined;
  let bridgeAccount: BridgeAccount | undefined;
  let settingsFromBridge = false;
  let legacyAccountState: 'unseen' | 'unconfirmed-write' | 'confirmed' = 'unseen';
  let legacyDefault: BridgeAccount['defaultPreset'];
  let legacyBoundPreset: BridgedChat['boundPreset'];
  const notify = (change?: 'switch-chat') => { if (!disposed) listeners.forEach(fn => fn(change)); };
  const alive = () => { if (disposed) throw Error('预设绑定服务已停用。'); };
  function fail(error: unknown) {
    failure = error;
    failedScope = error instanceof NativePresetDraftError ? diskScope() : undefined;
    permit = null; confirmed = null; state.status = 'error';
    state.error = error instanceof NativePresetDraftError ? NativePresetDraftError.mismatch
      : error instanceof Error ? error.message : '无法确认对话预设，请重新读取。'; notify();
  }
  function generationFailureReason(error: unknown) {
    if (error instanceof DirectoryReadError || error instanceof NativeReadError || error instanceof BindingVerificationError)
      return error.message;
    if (error instanceof NativePresetDraftError) return '酒馆正在使用的预设内容与保存的版本不一致';
    return '未能核实本轮使用的对话预设';
  }
  function bridgeMatches(entry: BridgedChat | undefined): entry is BridgedChat {
    const receipt = entry && host.currentNativeChatBindingReceipt?.();
    return !!receipt && receipt.chatKey === entry?.chatKey && receipt.integrity === entry.nativeIntegrity;
  }
  function currentChat(): ReturnType<BindingHost['currentChat']> {
    const current = host.currentChat();
    return bridgeMatches(bridged) && bridged.chatKey === current.identity.key
      ? { ...current, binding: structuredClone(bridged.chat.binding ?? undefined) } : current;
  }
  function adoptBridge(entry: BridgedChat): boolean {
    if (!bridgeMatches(entry) || !entry.target || entry.target.removed || !adoptAccount(entry)) return false;
    settings!.bindings[entry.target.id] = { nativeName: entry.target.name };
    if (entry.chat.binding && entry.chat.binding.presetBindingId !== entry.target.id) {
      const removed = settings!.bindings[entry.chat.binding.presetBindingId];
      if (removed) removed.tombstone = true;
    }
    bridged = entry;
    captureChat();
    return true;
  }
  function adoptAccount(account: BridgeAccount): boolean {
    if (!account.defaultPreset || account.defaultPreset.removed) return false;
    const loaded = parseGlobal(host.readLoadedGlobal?.());
    // A failed native save may leave our attempted creation in extensionSettings until reload.
    if (loaded && legacyAccountState === 'unseen') legacyAccountState = 'confirmed';
    const legacy = loaded ?? { schemaVersion: 2 as const, revision: 0, defaultBindingId: null, bindings: {} };
    const preset = account.defaultPreset;
    settings = { ...legacy, bindings: { ...legacy.bindings, [preset.id]: { nativeName: preset.name } }, defaultBindingId: preset.id };
    bridgeAccount = account;
    settingsFromBridge = true;
    legacyDefault = undefined; legacyBoundPreset = undefined;
    return true;
  }
  function commandScope(): SettingsReadScope {
    const epoch = state.epoch, command = commandEpoch, key = host.currentChat().identity.key;
    return { signal: lifetime.signal, isCurrent: () => !disposed && command === commandEpoch && epoch === state.epoch &&
      key === host.currentChat().identity.key };
  }
  function bridgeAvailable() {
    return bridge && (host.currentChat().identity.kind === 'none' ? bridgeAccount !== undefined : bridgeMatches(bridged));
  }
  async function bridgeBindingBefore(scope: SettingsReadScope, checkDefault = true) {
    if (!bridge || !bridgeAvailable() || host.currentChat().identity.kind === 'none') return undefined;
    const entry = !checkDefault && bridgeMatches(bridged) ? await bridge.readSelection(bridged, scope) : await bridge.load(scope);
    if (!entry || !same(entry.chat.binding ?? undefined, currentChat().binding) || (checkDefault && entry.defaultId !== bridgeAccount?.defaultId))
      throw new BindingVerificationError('另一设备已更新预设绑定，请核对实际状态。');
    return entry;
  }
  async function bindBridgeCreated(result: Snapshot, scope: SettingsReadScope, before: BridgedChat | undefined) {
    if (!bridge || !bridgeAvailable() || !scope.isCurrent() || host.selectedName() !== result.name)
      throw new BindingVerificationError('预设已保存，但聊天或所选预设已改变，未改写绑定。');
    const created = await bridge.registry.register(result.name, scope, true);
    if (before) {
      let defaults = await bridge.account(scope);
      if (defaults.defaultPreset?.removed) {
        const replacement = (await directory(scope)).first();
        if (!replacement) throw new BindingVerificationError('未能确认删除后可用的默认预设。');
        const preset = await bridge.setDefault(defaults.defaultId, replacement, scope);
        defaults = { defaultId: preset.id, defaultPreset: preset };
      }
      if (!adoptBridge(await bridge.set({ ...before, ...defaults }, result.name, scope)))
        throw new BindingVerificationError('未能确认新预设的聊天绑定。');
    } else {
      await bridge.registry.setDefault(bridgeAccount!.defaultId, created.id, scope);
      adoptAccount({ defaultId: created.id, defaultPreset: created }); captureChat();
    }
  }
  function captureChat(newLoad = false, branchPreset?: string) {
    const current = currentChat();
    if (newLoad || current.identity.key !== state.chat.key) {
      if (current.identity.key !== state.chat.key) initialChoice = null;
      state.epoch++; state.chat = current.identity; permit = null; intent = null; confirmed = null; operationReceipt = undefined;
      wakeRecovery?.();
    }
    if (settings) {
      const stored = parseChat(current.binding);
      Object.assign(state, resolve(settings, current.identity, stored));
      if (state.mode === 'initializing' && !initialChoice) {
        // A branch gets a one-time selection, never a live link. The parent's
        // effective preset may differ from the legacy ID copied by the host.
        const id = branchPreset ? Object.entries(settings.bindings).find(([, preset]) =>
          !preset.tombstone && preset.nativeName === branchPreset)?.[0] : settings.defaultBindingId;
        initialChoice = { key: current.identity.key, id: id ?? null, branchPreset };
      }
      const captured = initialChoice?.id ? settings.bindings[initialChoice.id] : undefined;
      const fallback = legacyDefault && !legacyDefault.removed ? legacyDefault.name : undefined;
      if (fallback) {
        state.defaultName = fallback;
        if (state.mode === 'missing') state.targetName = fallback;
      }
      if (state.mode === 'initializing') {
        const selected = captured?.tombstone ? undefined : captured?.nativeName;
        const branch = !captured?.tombstone && initialChoice?.branchPreset;
        state.targetName = branch ? selected ?? branch : fallback ?? selected ?? state.defaultName;
      }
      if (legacyBoundPreset && stored?.chatKey === current.identity.key && stored.presetBindingId === legacyBoundPreset.id) {
        state.mode = legacyBoundPreset.removed ? 'missing' : 'bound';
        state.targetName = legacyBoundPreset.removed ? state.defaultName : legacyBoundPreset.name;
      }
    }
    return current;
  }
  const validChat = (target: ChatIdentity) => !disposed && currentChat().identity.key === target.key;
  function diskScope(signal?: AbortSignal): SettingsReadScope {
    const chat = currentChat().identity.key, selected = host.selectedName(), epoch = state.epoch,
      native = nativeEpoch, invalidations = scopeInvalidations, reconciliations = sameScopeReconciliations,
      writes = bindingWrites, command = commandEpoch;
    return { signal, isCurrent: () => !signal?.aborted && !disposed && !session().busy && !holdsRoute() && epoch === state.epoch &&
      native === nativeEpoch && invalidations === scopeInvalidations && reconciliations === sameScopeReconciliations &&
      writes === bindingWrites && command === commandEpoch && chat === currentChat().identity.key && selected === host.selectedName() };
  }
  async function directory(scope?: SettingsReadScope) {
    if (!adapter.directory) throw Error('宿主缺少已核验的预设目录能力。');
    const listing = await adapter.directory(scope);
    return {
      names: listing.names,
      supports: listing.supports ?? ((name: string) => listing.supported.includes(name)),
      first: listing.firstSupported ?? ((except?: string) => listing.supported.find(name => name !== except)),
    };
  }
  const readGlobal = async (scope: SettingsReadScope) => host.readGlobal(await adapter.readBindingSettings?.(scope));
  const readForGeneration = (signal?: AbortSignal, scope?: SettingsReadScope) => adapter.readForGeneration?.(signal, scope) ?? adapter.read(signal);
  const readBackSettings = (currentDiskScope?: () => SettingsReadScope, record?: OperationReadback['record']) => currentDiskScope && adapter.readBindingSettings
    ? async () => {
      const scope = currentDiskScope();
      try {
        const result = await adapter.readBindingSettings!(scope);
        if (result !== undefined) record?.(scope);
        return result;
      }
      catch (error) {
        // The write still needs its native readback even when the new UI/chat
        // supersedes this passive read's scope before the response returns.
        if (scope.isCurrent() && !(record && adapter.isTransientReadError?.(error))) throw error;
        return undefined;
      }
    } : undefined;
  async function persist(next: GlobalBindingSettings, currentDiskScope?: () => SettingsReadScope, record?: OperationReadback['record'],
    selection?: GlobalSelectionPreflight) {
    if (!settings) throw Error('绑定设置尚未初始化。');
    if (settingsFromBridge) throw new BindingVerificationError('已载预设绑定不能直接写入旧酒馆账户。');
    if (same(next, settings)) return;
    next.revision = settings.revision + 1; writingGlobal = true; bindingWrites++;
    try { await host.writeGlobal(settings, next, readBackSettings(currentDiskScope, record), selection); alive(); settings = next; }
    finally { writingGlobal = false; }
  }
  async function registerChoice(name: string, fresh = false, readback?: OperationReadback, selection?: GlobalSelectionPreflight) {
    if (!settings) throw Error('绑定尚未初始化。');
    const next = structuredClone(settings), id = register(next, name, fresh);
    await persist(next, readback?.scope, readback?.record, selection); return id;
  }
  async function saveChoice(target: ChatIdentity, expected: unknown, id: string, stillCurrent?: () => boolean, verified?: ChatBindingWriteReceipt) {
    const epoch = state.epoch;
    if (!validChat(target)) throw Error('对话已改变，未向新对话迁移绑定。');
    let receipt: void | ChatBindingWriteReceipt = undefined;
    if (target.kind === 'none') {
      const next = structuredClone(settings!); next.defaultBindingId = id; await persist(next);
    } else {
      bindingWrites++;
      receipt = await host.writeChat(target, expected, { schemaVersion: 2, presetBindingId: id, chatKey: target.key }, stillCurrent, verified);
    }
    if (!validChat(target) || epoch !== state.epoch) throw Error('保存期间对话已改变，请重新读取当前对话。');
    return receipt;
  }
  async function bindSelection(name: string, current: ReturnType<typeof captureChat>, fresh = false, stillCurrent?: () => boolean,
    readback?: OperationReadback, selection?: GlobalSelectionPreflight, verified?: ChatBindingWriteReceipt) {
    const requireCurrent = () => {
      if (stillCurrent?.() === false) throw Error('预设已保存，但聊天或预设已切换，未改写当前聊天的绑定。');
    };
    requireCurrent();
    if (current.identity.kind !== 'none') {
      const knownSettings = settings;
      const id = await registerChoice(name, fresh, readback, selection);
      requireCurrent();
      await readback?.verify();
      requireCurrent();
      return saveChoice(current.identity, current.binding, id, stillCurrent, settings === knownSettings ? verified : undefined);
    }
    if (!settings || !validChat(current.identity)) throw Error('对话或全局绑定状态已改变，请重新读取。');
    const epoch = state.epoch;
    const next = structuredClone(settings);
    next.defaultBindingId = register(next, name, fresh);
    await persist(next, readback?.scope, readback?.record, selection);
    requireCurrent();
    await readback?.verify();
    if (epoch !== state.epoch || !validChat(current.identity)) throw Error('保存期间对话已改变，请重新读取当前对话。');
  }
  function confirmApplied(snapshot: Snapshot, binding: unknown, chat?: ChatBindingWriteReceipt | void) {
    if (state.mode === 'bound' && initialChoice?.branchPreset) initialChoice = null;
    confirmed = { snapshot, binding, nativeEpoch, chat: chat || undefined };
    failure = undefined;
    state.appliedName = snapshot.name; state.status = 'ready'; state.error = ''; notify();
  }
  async function initializeFromLoaded(scope: SettingsReadScope): Promise<boolean> {
    if (!host.readLoadedGlobal || !host.verifyChat || !adapter.captureAppliedPreset || !adapter.matchesLoadedPreset
      || host.nativeBusy() || reloadGlobal || renamePending) return false;
    const current = currentChat();
    if (current.identity.kind === 'none') return false;
    try {
      const loaded = parseGlobal(host.readLoadedGlobal());
      if (!loaded || Object.keys(loaded.chatRenames ?? {}).length) return false;
      const { mode, targetName, defaultName } = resolve(loaded, current.identity, parseChat(current.binding));
      const selection = adapter.listLoadedPresets?.();
      if (mode !== 'bound' || !targetName || !defaultName || selection?.name !== targetName) return false;
      const names = new Set(selection.names);
      if (Object.values(loaded.bindings).some(record => !record.tombstone && !names.has(record.nativeName))) return false;
      if (defaultName !== targetName && !adapter.readLoadedPresetByName?.(defaultName)) return false;
      const snapshot = adapter.captureAppliedPreset(targetName);
      if (snapshot.nativeSwitchesDiffer || !adapter.matchesLoadedPreset(snapshot)) return false;
      const chat = await host.verifyChat(current.identity, current.binding);
      if (!scope.isCurrent() || host.nativeBusy() || !same(host.readLoadedGlobal(), loaded)
        || !same(currentChat().binding, current.binding) || !adapter.matchesLoadedPreset(snapshot)) return false;

      // The host has already loaded this account and applied this preset. The
      // chat file verifies its binding; this path performs no account repair.
      settings = loaded; legacyAccountState = 'confirmed'; initialized = true; directoryDirty = false;
      captureChat(); pending = false;
      confirmApplied(snapshot, current.binding, chat);
      return true;
    } catch { return false; }
  }
  async function settleBridgeAccount(entry: BridgeAccount, scope: SettingsReadScope) {
    if (!bridge || entry.defaultId !== null || !scope.isCurrent()) return entry;
    const name = host.selectedName(), loaded = adapter.listLoadedPresets?.();
    if (!loaded || loaded.name !== name || !loaded.names.includes(name) || !adapter.readLoadedPresetByName?.(name)) return entry;
    const isCurrent = () => scope.isCurrent() && !host.nativeBusy() && host.selectedName() === name;
    if (!isCurrent()) return entry;
    // A first account default records the selected preset identity. Actual
    // application still has to match the native runtime before we mark ready.
    const preset = await bridge.setDefault(null, name, { ...scope, isCurrent });
    return { defaultId: preset.id, defaultPreset: preset };
  }
  async function establishBridge(scope: SettingsReadScope, reload: boolean) {
    if (!bridge || !scope.isCurrent()) return false;
    const current = host.currentChat();
    if (current.identity.kind === 'none') {
      const saved = reload || !bridgeAccount ? await bridge.account(scope) : bridgeAccount;
      const defaults = await settleBridgeAccount(await repairBridgeDirectory(saved, scope), scope);
      if (!scope.isCurrent() || !adoptAccount(defaults)) return false;
      bridged = undefined;
      captureChat();
      return true;
    }
    if (reload && !host.currentNativeChatBindingReceipt?.()) await host.readNativeChatBindingReceipt?.(scope.signal);
    const branchPreset = initialChoice?.key === current.identity.key ? initialChoice.branchPreset : undefined;
    let createdFor: BridgeAccount | undefined;
    if (scope.isCurrent() && current.binding === undefined && host.hasUnboundNativeHeader?.()) {
      // The first native metadata save makes ST's new integrity durable.
      // Use the branch choice or the bridge default, avoiding a second V2 global
      // registry and an unnecessary read and rewrite of every setting.
      const account = await settleBridgeAccount(await repairBridgeDirectory(await bridge.account(scope), scope), scope);
      if (!scope.isCurrent()) return false;
      if (account.defaultPreset && !account.defaultPreset.removed && host.hasUnboundNativeHeader()) {
        const first = branchPreset ? await bridge.registry.register(branchPreset, scope) : account.defaultPreset;
        await host.writeChat(current.identity, undefined, {
          schemaVersion: 2, presetBindingId: first.id, chatKey: current.identity.key,
        }, () => scope.isCurrent() && host.hasUnboundNativeHeader!());
        if (!scope.isCurrent()) return false;
        if (!host.currentNativeChatBindingReceipt?.())
          throw new BindingVerificationError('酒馆尚未确认本次聊天标识，未重复写入绑定。');
        createdFor = account;
      }
    }
    let entry = !reload && bridgeMatches(bridged) ? bridged : await bridge.load(scope, createdFor);
    if (!entry || !scope.isCurrent()) return false;
    if (reload && await repairBridgeDirectory(entry, scope, entry.boundPreset) !== entry) entry = await bridge.load(scope);
    if (!entry || !scope.isCurrent()) return false;
    if (entry.defaultId === null) {
      const defaults = await settleBridgeAccount(entry, scope);
      entry = { ...entry, ...defaults, target: entry.target ?? defaults.defaultPreset };
    }
    if (!entry.target || entry.target.removed || !entry.defaultPreset || entry.defaultPreset.removed) return false;
    if (!entry.boundPreset || entry.boundPreset.removed) {
      if (entry.chat.binding && entry.chat.source !== 'legacy-foreign' && !entry.boundPreset) return false;
      const checkCopy = entry.chat.source === 'legacy-foreign' && host.verifyCopy;
      if (entry.chat.source === 'legacy-foreign' && !checkCopy) return false;
      const first = !entry.boundPreset && branchPreset ? branchPreset : entry.target.name;
      entry = await bridge.set(entry, first, scope, checkCopy
        ? () => checkCopy(current.identity, current.binding) : undefined);
    }
    return scope.isCurrent() && adoptBridge(entry);
  }
  async function commitBridgedNativeChoice(scope: SettingsReadScope) {
    const chosen = intent, entry = bridged;
    if (!bridge || !chosen?.complete || chosen.key !== state.chat.key || host.selectedName() !== chosen.name) return;
    if (!adapter.listLoadedPresets?.()?.names.includes(chosen.name)) return;
    const epoch = state.epoch;
    const sameRecord = () => !disposed && !scope.signal?.aborted && epoch === state.epoch &&
      host.currentChat().identity.key === chosen.key && (entry ? bridgeMatches(entry) : state.chat.kind === 'none');
    const saving: BindingWriteScope = {
      signal: scope.signal,
      isCurrent: () => receivingNativeChoice === sameRecord ? sameRecord() :
        scope.isCurrent() && intent === chosen && host.selectedName() === chosen.name,
      onBindingSubmitted() { receivingNativeChoice = sameRecord; },
    };
    try {
      if (bridgeMatches(entry)) {
        const saved = await bridge.set(entry, chosen.name, saving);
        if (!saving.isCurrent() || !adoptBridge(saved)) throw new BindingVerificationError('原生切换期间聊天已改变。');
        if (saved.chat !== entry.chat && saved.chat.writeOutcome === 'superseded') {
          // A concurrent device won after submission. Never rebase an older
          // local click on a remote choice the player has not seen.
          intent = null;
          permit = null;
        } else if (intent && intent !== chosen && intent.key === chosen.key && intent.origin) {
          // Only our own completed write moved this choice's baseline.
          intent.origin = currentChat();
        }
      } else if (state.chat.kind === 'none' && bridgeAccount) {
        const preset = await bridge.setDefault(bridgeAccount.defaultId, chosen.name, saving);
        if (!saving.isCurrent()) throw new BindingVerificationError('原生切换期间默认预设已改变。');
        adoptAccount({ defaultId: preset.id, defaultPreset: preset }); captureChat();
      }
      if (intent === chosen) intent = null;
    } finally { receivingNativeChoice = undefined; }
  }
  async function prepareLegacyBridgeFallback(scope: SettingsReadScope) {
    if (!bridge || host.currentNativeChatBindingReceipt?.() || host.currentChat().identity.kind === 'none' || !scope.isCurrent()) return;
    const current = host.currentChat(), stored = parseChat(current.binding);
    const actual = await bridge.account(scope);
    legacyDefault = actual.defaultPreset?.removed ? undefined : actual.defaultPreset;
    legacyBoundPreset = stored?.chatKey === current.identity.key ? await bridge.registry.findById(stored.presetBindingId, scope) : undefined;
    if (settingsFromBridge) reloadGlobal = true;
    bridged = undefined;
  }
  async function initialize(currentDiskScope: () => SettingsReadScope) {
    const scope = currentDiskScope();
    if (await establishBridge(scope, true)) { initialized = true; directoryDirty = false; return; }
    await prepareLegacyBridgeFallback(scope);
    if (await initializeFromLoaded(scope)) return;
    if (!scope.isCurrent()) throw new BindingVerificationError('启动核对期间聊天或预设已改变。');
    await initializeLegacy(currentDiskScope, scope);
    directoryDirty = true; captureChat(); initialized = true;
  }
  async function initializeLegacy(currentDiskScope: () => SettingsReadScope, scope: SettingsReadScope, requireSaved = false) {
    const checkedBinding = await readGlobal(scope);
    let saved = parseGlobal(checkedBinding);
    alive();
    if (!saved) {
      if (requireSaved || legacyAccountState === 'confirmed') {
        settings = null;
        throw new BindingVerificationError('新版全局绑定被移除，请重新读取。');
      }
      const listing = await directory(scope);
      const hasTarget = listing.supports(host.selectedName()) || listing.first() !== undefined;
      const actual = hasTarget ? await readForGeneration(undefined, scope) : null;
      if (actual && !listing.supports(actual.name)) throw Error('当前预设未通过安全读取。');
      if (!scope.isCurrent()) throw new BindingVerificationError('核对期间聊天或预设已改变。');
      const next: GlobalBindingSettings = { schemaVersion: 2, revision: 1, defaultBindingId: null, bindings: {} };
      if (actual) next.defaultBindingId = register(next, actual.name);
      legacyAccountState = 'unconfirmed-write';
      writingGlobal = true; bindingWrites++;
      // The initial binding, directory and selected preset came from the same
      // request. Only revisioned hosts may reuse it. A write changes the scope, so
      // confirmation still comes from a separate native read after the save.
      const selection = adapter.readBindingSettings
        ? { isCurrent: currentDiskScope().isCurrent, checkedBinding } : undefined;
      try { await host.writeGlobal(undefined, next, readBackSettings(currentDiskScope), selection); alive(); saved = next; }
      finally { writingGlobal = false; }
    }
    // Preserve the bridge state if native preset validation or the first V2 write fails.
    settings = saved;
    settingsFromBridge = false;
    legacyAccountState = 'confirmed';
  }
  async function ensureInitialized(currentDiskScope: () => SettingsReadScope) {
    if (initialized) return;
    initializing ??= initialize(currentDiskScope).finally(() => { initializing = undefined; });
    await initializing;
  }
  async function synchronizeDirectory(currentDiskScope?: () => SettingsReadScope, deletion?: SettingsReadScope) {
    if (!settings || renamePending) throw Error('原生重命名尚未完成，请完成后重新读取。');
    const listing = await directory(deletion ?? currentDiskScope?.()); alive(); const next = structuredClone(settings);
    if (renameReceipt?.oldName && renameReceipt.name && !listing.names.includes(renameReceipt.oldName)
      && listing.supports(renameReceipt.name)) renamed(next, renameReceipt.oldName, renameReceipt.name);
    const savedDefault = next.defaultBindingId && next.bindings[next.defaultBindingId];
    const retained = savedDefault && !savedDefault.tombstone && listing.names.includes(savedDefault.nativeName)
      ? savedDefault.nativeName : undefined;
    if (retained !== undefined && !listing.supports(retained))
      throw new BindingVerificationError('已保存的默认预设存在，但未通过酒馆预设结构核对。');
    const fallback = retained ?? listing.first();
    syncDirectory(next, fallback === undefined ? [] : [fallback], listing.names);
    const preflight = deletion && adapter.readBindingSettings
      ? { isCurrent: deletion.isCurrent, readSettings: () => adapter.readBindingSettings!(deletion) } : undefined;
    await persist(next, currentDiskScope, undefined, preflight); renameReceipt = null; directoryDirty = false;
  }
  async function retireBridgePreset(preset: NonNullable<Awaited<ReturnType<BindingBridgeSession['registry']['findByName']>>>,
    getReplacement: () => Promise<string | undefined>, scope: SettingsReadScope) {
    if (!bridge) return;
    const saved = await bridge.account(scope);
    const replacement = saved.defaultId === preset.id ? await getReplacement() : undefined;
    await bridge.registry.remove(preset, scope);
    if (saved.defaultId !== preset.id) return;
    if (replacement) await bridge.setDefault(preset.id, replacement, scope);
    else await bridge.registry.setDefault(preset.id, null, scope);
  }
  async function repairBridgeDirectory(account: BridgeAccount, scope: SettingsReadScope,
    target?: NonNullable<BridgedChat['boundPreset']>): Promise<BridgeAccount> {
    if (!bridge || !scope.isCurrent() || renamePending || renameReceipt) return account;
    const names = adapter.listLoadedPresets?.();
    if (!names) return account;
    const fallback = account.defaultPreset;
    const missing = [fallback, target?.id !== fallback?.id ? target : undefined]
      .filter(preset => preset && !preset.removed && !names.names.includes(preset.name));
    if (!fallback?.removed && !missing.length) return account;
    const listing = await directory(scope);
    for (const preset of missing) {
      if (!preset || listing.names.includes(preset.name)) continue;
      const entry = await bridge.registry.findById(preset.id, scope);
      if (!entry || entry.removed || entry.name !== preset.name) continue;
      if (entry.renameTo) {
        if (!listing.supports(entry.renameTo)) throw new BindingVerificationError('原生重命名结果尚未确认。');
        await bridge.registry.rename(entry, entry.renameTo, scope);
      } else await retireBridgePreset(entry, async () => listing.first(), scope);
    }
    if (fallback?.removed) {
      const name = listing.first();
      if (name) await bridge.setDefault(fallback.id, name, scope);
      else await bridge.registry.setDefault(fallback.id, null, scope);
    }
    return bridge.account(scope);
  }
  async function applyBridgeDirectoryEvents(scope: SettingsReadScope) {
    if (!bridge || !bridgeAccount || renamePending) return;
    const renamedPreset = renameReceipt;
    if (renamedPreset?.oldName && renamedPreset.name) {
      const original = await bridge.registry.findByName(renamedPreset.oldName, scope);
      const listing = await directory(scope);
      if (scope.isCurrent() && renameReceipt === renamedPreset) {
        if (original && !listing.names.includes(renamedPreset.oldName) && listing.supports(renamedPreset.name))
          await bridge.registry.rename(original, renamedPreset.name, scope);
        if (renameReceipt === renamedPreset) renameReceipt = null;
      }
    }
    for (const [name, expectedId] of deletedPresets) {
      if (!scope.isCurrent()) return;
      const original = await bridge.registry.findByName(name, scope);
      const loaded = adapter.listLoadedPresets?.();
      if (original && (expectedId === original.id || !expectedId && loaded && !loaded.names.includes(name))) {
        await retireBridgePreset(original, async () => (await directory(scope)).first(name), scope);
      }
      if (scope.isCurrent() && deletedPresets.get(name) === expectedId) deletedPresets.delete(name);
    }
  }
  async function applyLoadedLegacyRoute() {
    if (legacyChatRouteEpoch !== state.epoch || !settings || reloadGlobal || renamePending || renameReceipt || intent ||
      legacyAccountState !== 'confirmed' || !host.matchesLoadedLegacyBindings?.(settings) || !host.verifyChat) return false;
    let current = captureChat();
    const target = state.targetName, known = settings;
    const firstId = state.mode === 'initializing' && initialChoice?.key === current.identity.key &&
      (initialChoice.branchPreset || current.binding === undefined && initialChoice.id === known.defaultBindingId)
      ? initialChoice.id : null;
    // Group metadata is verified by the host adapter against its own file or
    // group record. That changes the chat check, not the preset directory.
    if (current.identity.kind === 'none' || (!firstId && state.mode !== 'bound') || !target || !state.defaultName ||
      Object.keys(known.chatRenames ?? {}).length) return false;
    if (firstId && (known.bindings[firstId]?.nativeName !== target || known.bindings[firstId]?.tombstone)) return false;
    const names = new Set(adapter.listLoadedPresets?.()?.names);
    if (Object.values(known.bindings).some(item => !item.tombstone && !names.has(item.nativeName))) return false;
    if (state.defaultName !== target && !adapter.readLoadedPresetByName?.(state.defaultName)) return false;
    const epoch = state.epoch;
    const stillBound = () => epoch === state.epoch && !reloadGlobal && !renamePending && !intent &&
      !pending && !holdsRoute() && !session().busy && settings === known && host.matchesLoadedLegacyBindings!(known);
    // The confirmed account already names the default. A first assignment
    // changes only this chat. writeChat checks its previous value and reads
    // the saved value back, including on a lost save response.
    if (firstId) {
      if (!adapter.readLoadedPresetByName?.(target) || !stillBound()) return false;
      if (current.binding !== undefined) await host.verifyCopy?.(current.identity, current.binding);
      if (!stillBound()) return false;
      const write = await saveChoice(current.identity, current.binding, firstId, stillBound);
      current = captureChat();
      if (!stillBound() || state.targetName !== target || !write?.covers(current.identity, current.binding)) return false;
    } else {
      await host.verifyChat(current.identity, current.binding);
      if (!stillBound()) return false;
    }
    const result = await applyLoadedTarget(current, target, stillBound);
    if (!result) return false;
    directoryDirty = false;
    return true;
  }
  async function flush(currentDiskScope: () => SettingsReadScope) {
    // Yield when a newer event supersedes the current pass. This also lets
    // user cancellation and native completion events run during a burst.
    let replay = false;
    while (pending) {
      if (replay) await new Promise<void>(resolve => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve(); };
        channel.port2.postMessage(null);
      });
      replay = true;
      alive();
      if (session().busy) return;
      if (holdsRoute()) { state.status = 'paused-dirty'; notify(); return; }
      pending = false;
      const passChat = currentChat().identity.key, passNative = nativeEpoch, passEpoch = state.epoch;
      try {
      await host.waitNativeIdle(); alive();
      // The completion event can queue a new pass while this one is waiting.
      // Consume the settled intent once, with the newest chat and scope.
      if (pending) continue;
      if (bridge && host.nativeChatRenamePending?.()) return;
      if (renameReceipt || deletedPresets.size) await applyBridgeDirectoryEvents(currentDiskScope());
      if (bridge && !renamePending && !renameReceipt) {
        const scope = currentDiskScope();
        const established = await establishBridge(scope, reloadGlobal || directoryDirty);
        if (!scope.isCurrent()) { pending = true; continue; }
        if (established) {
          await commitBridgedNativeChoice(scope);
          // Keep the verified write as the next baseline without applying the
          // previous selection over a newer native click.
          if (!scope.isCurrent()) { pending = true; continue; }
          if (await applyBridgeTarget(bridged)) {
            if (!pending) { reloadGlobal = false; directoryDirty = false; operationReceipt = undefined; }
            continue;
          }
          if (pending || session().busy || holdsRoute()) continue;
          throw new BindingVerificationError('当前预设的原生应用尚未确认。');
        }
        if (reloadGlobal || directoryDirty || settingsFromBridge) await prepareLegacyBridgeFallback(scope);
        if (!scope.isCurrent()) { pending = true; continue; }
      }
      if (legacyChatRouteEpoch === state.epoch) {
        try { if (await applyLoadedLegacyRoute()) continue; }
        finally { if (legacyChatRouteEpoch === passEpoch) legacyChatRouteEpoch = undefined; }
        if (pending) continue;
      }
      if (reloadGlobal) {
        const scope = currentDiskScope();
        await initializeLegacy(currentDiskScope, scope, !legacyDefault || !settingsFromBridge);
        reloadGlobal = false; directoryDirty = true;
      }
      if (renamePending) { pending = true; return; }
      if (directoryDirty) await synchronizeDirectory(currentDiskScope);
      let current = captureChat(); const epoch = state.epoch, observed = nativeEpoch;
      const inherited = parseChat(current.binding), receipt = settings?.chatRenames?.[current.identity.key];
      if (receipt) {
        if (inherited?.chatKey === receipt.fromKey && inherited.presetBindingId === receipt.presetBindingId) {
          await saveChoice(current.identity, current.binding, receipt.presetBindingId);
          current = captureChat();
        } else if (inherited?.chatKey !== current.identity.key) throw Error('聊天重命名回执与文件不一致，未改写绑定。');
        const next = structuredClone(settings!); delete next.chatRenames![current.identity.key];
        if (!Object.keys(next.chatRenames!).length) delete next.chatRenames;
        await persist(next);
      }
      await host.verifyCopy?.(current.identity, current.binding);
      if (!validChat(current.identity) || epoch !== state.epoch) { pending = true; continue; }
      let actual: Snapshot;
      const receiptFromOperation = operationReceipt;
      operationReceipt = undefined;
      const alreadyBound = current.identity.kind === 'none' || state.mode === 'bound';
      let nativeChoiceReceipt: Snapshot | undefined;
      if (state.mode === 'bound' && intent?.complete && intent.key === current.identity.key &&
        observed === nativeEpoch && !host.nativeBusy() && intent.name === host.selectedName() &&
        Object.values(settings?.bindings ?? {}).some(binding => !binding.tombstone && binding.nativeName === intent?.name)) {
        // A registered native drawer choice has already run the original
        // picker. Verify the applied state and let the chat transaction read
        // its own metadata. Unknown or incomplete choices retain disk recovery.
        try { nativeChoiceReceipt = adapter.captureAppliedPreset?.(intent.name); }
        catch { /* Let the disk reconciliation diagnose the mismatched live state. */ }
      }
      try {
        // A completed native choice can confirm this binding and the applied UI.
        // Writes still require their own independent disk evidence.
        actual = alreadyBound && !intent && receiptFromOperation?.chatKey === current.identity.key &&
          receiptFromOperation.snapshot.name === state.targetName &&
          (receiptFromOperation.snapshot.loadedOnly ? adapter.matchesLoadedPreset?.(receiptFromOperation.snapshot)
            : adapter.coversNotifications?.(receiptFromOperation.snapshot))
          ? receiptFromOperation.snapshot : nativeChoiceReceipt ?? await readForGeneration(undefined, currentDiskScope());
      }
      catch (error) {
        if (!validChat(current.identity) || epoch !== state.epoch || observed !== nativeEpoch) { pending = true; continue; }
        throw error;
      }
      if (!validChat(current.identity) || epoch !== state.epoch || observed !== nativeEpoch || host.nativeBusy()) { pending = true; continue; }
      if (holdsRoute() || session().busy) { pending = true; continue; }
      // Only completed native selection intent, captured in the same chat outside
      // the CHAT_CHANGED lifecycle, may update a binding. Our own apply is not intent.
      const command = commandEpoch, operation = state.operation;
      let choice: void | ChatBindingWriteReceipt = undefined;
      if (intent?.complete && intent.key === current.identity.key && intent.name === actual.name) {
        const chosen = intent; const id = await registerChoice(actual.name);
        if (intent !== chosen || observed !== nativeEpoch || !validChat(current.identity)) { pending = true; continue; }
        choice = await saveChoice(current.identity, current.binding, id, () => intent === chosen &&
          observed === nativeEpoch && epoch === state.epoch && validChat(current.identity));
        if (intent === chosen) intent = null;
        current = captureChat();
      }
      const target = state.targetName;
      if (!target) throw Error('没有可用默认预设，请先在酒馆创建或选择可用预设后重新读取。');
      const binding = parseChat(current.binding);
      if (current.identity.kind !== 'none' && (binding?.chatKey !== current.identity.key || state.mode === 'missing')) {
        // New chat and confirmed deletion fallback both become durable bindings.
        // The first selection is captured before the asynchronous write; old chat work
        // cannot be committed to a different identity.
        const original = state.mode === 'initializing' && initialChoice?.id;
        const id = (legacyDefault && !legacyDefault.removed && legacyDefault.name === target) ||
          (state.mode === 'initializing' && initialChoice?.branchPreset === target && !original)
          ? await registerChoice(target) : original && !settings!.bindings[original]?.tombstone ? original : settings!.defaultBindingId!;
        choice = await saveChoice(current.identity, current.binding, id);
        current = captureChat();
      }
      // writeChat already read the target back. Its receipt only covers the
      // same live load and metadata object, never an independent future send.
      const justVerified = choice && epoch === state.epoch && observed === nativeEpoch &&
        command === commandEpoch && operation === state.operation && choice.covers(current.identity, current.binding);
      const chat = receiptFromOperation?.chat;
      const covered = chat && actual === receiptFromOperation.snapshot && chat.epoch === epoch && chat.nativeEpoch === observed
        && chat.operation === state.operation && chat.command === commandEpoch && chat.writes === bindingWrites
        && chat.write.covers(current.identity, current.binding);
      const verified = justVerified ? choice : covered ? chat.write :
        current.identity.kind !== 'none' ? await host.verifyChat?.(current.identity, current.binding) : undefined;
      if (!validChat(current.identity) || epoch !== state.epoch || observed !== nativeEpoch) { pending = true; continue; }
      if (actual.name !== state.targetName) {
        ownOperation = true; state.operation++;
        const name = automaticTarget = state.targetName!;
        try {
          const stillCurrent = () => validChat(current.identity) && epoch === state.epoch &&
            !holdsRoute() && !session().busy && state.targetName === name;
          if (adapter.selectLoaded) {
            const application = watchPresetApplication(name, current, '应用期间聊天或预设绑定已改变。');
            try { actual = await adapter.selectLoaded(name, actual, application); }
            finally { application.dispose(); }
          } else {
            actual = await adapter.select(name, actual, () => stillCurrent() && observed === nativeEpoch && !host.nativeBusy(),
              { signal: lifetime.signal, isCurrent: stillCurrent });
          }
        } catch (error) {
          if (!validChat(current.identity) || epoch !== state.epoch || observed !== nativeEpoch || host.nativeBusy() ||
              holdsRoute() || session().busy) { pending = true; continue; }
          throw error;
        } finally { automaticTarget = undefined; ownOperation = false; }
      }
      if (!validChat(current.identity) || epoch !== state.epoch || host.nativeBusy() || actual.name !== state.targetName) { pending = true; continue; }
      if (pending) {
        // PRESET_CHANGED can complete while this pass waits for native apply.
        // Keep its receipt for the queued pass, which still checks native state.
        if (actual === nativeChoiceReceipt) remember(actual, current.identity.key, epoch);
        continue;
      }
      confirmApplied(actual, current.binding, verified);
      } catch (error) {
        // A newer host lifecycle supersedes this pass, including reads aborted
        // during directory/metadata work. Never publish its stale error over B.
        if (!disposed && pending && (currentChat().identity.key !== passChat || state.epoch !== passEpoch || nativeEpoch !== passNative)) continue;
        throw error;
      }
    }
  }
  async function applyBridgeTarget(entry: BridgedChat | undefined, explicit = false): Promise<Snapshot | undefined> {
    const current = captureChat();
    const target = entry?.target?.name ?? (current.identity.kind === 'none' ? bridgeAccount?.defaultPreset?.name : undefined);
    return applyLoadedTarget(current, target, () => !entry || bridgeMatches(entry), explicit);
  }
  async function applyLoadedTarget(current: ReturnType<typeof currentChat>, target: string | null | undefined,
    routeCurrent: () => boolean, explicit = false): Promise<Snapshot | undefined> {
    if (!target || !adapter.captureAppliedPreset || !adapter.matchesLoadedPreset || !adapter.selectLoaded
      || (!explicit && session().busy) || holdsRoute() || host.nativeBusy() || !routeCurrent()) return undefined;
    let applied = adapter.captureAppliedPreset(host.selectedName());
    if (!adapter.matchesLoadedPreset(applied)) return undefined;
    if (applied.name !== target) {
      ownOperation = true; state.operation++;
      const scope = watchPresetApplication(target, current, '应用期间聊天或预设绑定已改变。');
      try {
        applied = await adapter.selectLoaded(target, applied, scope);
        if (!scope.isSelected()) return undefined;
      } finally { scope.dispose(); ownOperation = false; }
    }
    if (!routeCurrent() || !validChat(current.identity) || !same(current.binding, currentChat().binding) || applied.name !== target) return undefined;
    if (!pending) confirmApplied(applied, current.binding);
    return applied;
  }
  function recoveryDelay(error: unknown) {
    if (adapter.isTransientReadError?.(error)) return adapter.readRetryAfter?.(error) ?? 0;
    return host.readRetryDelay?.(error);
  }
  async function reconcileCurrent(commandVersion: number) {
    // All callers share this queue. Each retry starts with fresh evidence so a
    // newer chat or explicit preset choice is never treated as the old attempt.
    while (!disposed && commandVersion === commandEpoch) {
      if (session().busy || holdsRoute()) return;
      const invalidations = scopeInvalidations, reconciliations = sameScopeReconciliations;
      let scope: SettingsReadScope | undefined;
      let attempt: AbortController | undefined;
      const currentDiskScope = () => {
        if (!scope?.isCurrent()) {
          attempt = new AbortController(); passiveDisk = attempt;
          scope = diskScope(attempt.signal);
        }
        return scope;
      };
      try {
        if (!initialized) captureChat();
        // An empty native picker is a valid state. Leave the live parameters
        // alone and never create a binding to an invented preset.
        if (!host.selectedName() && !host.nativeBusy() && adapter.captureAppliedPreset &&
            adapter.listLoadedPresets?.()?.names.length===0) {
          const current=captureChat(), snapshot=adapter.captureAppliedPreset('');
          pending=false; initialized=true; directoryDirty=true; operationReceipt=undefined;
          state.targetName=''; state.defaultName=null;
          state.mode=current.identity.kind==='none'?'no-chat':'missing';
          confirmApplied(snapshot,current.binding);
          return;
        }
        await ensureInitialized(currentDiskScope); await flush(currentDiskScope); return;
      }
      catch (error) {
        const retryAfter = recoveryDelay(error);
        if (commandVersion !== commandEpoch) return;
        // Startup's own pending flag and our own write invalidation are not a
        // newer request. Replaying them on a conflict can spin without yielding.
        const superseded = invalidations !== scopeInvalidations || reconciliations !== sameScopeReconciliations;
        if (superseded && scope && !scope.isCurrent() && pending && !disposed && !session().busy && !holdsRoute()) continue;
        if (retryAfter === undefined || disposed) throw error;
        const delay = Math.max(750, retryAfter);
        pending = true;
        await new Promise<void>(resolve => {
          const clear = () => {
            clearTimeout(timer); lifetime.signal.removeEventListener('abort', clear); wakeRecovery = undefined; resolve();
          };
          const timer = setTimeout(clear, Math.min(delay, 2147483647));
          wakeRecovery = clear;
          lifetime.signal.addEventListener('abort', clear, { once: true });
        });
      } finally { if (passiveDisk === attempt) passiveDisk = undefined; }
    }
  }
  function schedule() {
    if (disposed || scheduled || session().busy) return;
    scheduled = true;
    const commandVersion = commandEpoch;
    tail = tail.then(() => reconcileCurrent(commandVersion)).catch(fail).finally(() => { scheduled = false; });
  }
  function request(sameCommandScope = false, change?: 'switch-chat') {
    if (sameCommandScope) sameScopeReconciliations++;
    else scopeInvalidations++;
    cancelPassiveRead();
    if (!sameCommandScope) permit = null;
    pending = true;
    state.status = holdsRoute() ? 'paused-dirty' : 'reconciling'; notify(change); schedule();
  }
  async function settle(...signals: (AbortSignal | undefined)[]) {
    const waiting = [lifetime.signal, ...signals.filter((signal): signal is AbortSignal => !!signal)];
    for (const signal of waiting) signal.throwIfAborted();
    let cancel!: () => void;
    const stopped = new Promise<never>((_resolve, reject) => {
      cancel = () => reject(waiting.find(signal => signal.aborted)?.reason);
      for (const signal of waiting) signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      for (;;) {
        const job = tail; await Promise.race([job, stopped]); alive();
        for (const signal of waiting) signal.throwIfAborted();
        if (pending && !scheduled && state.status !== 'error' && !renamePending && !holdsRoute() && !session().busy) schedule();
        if (job === tail) return;
      }
    } finally { for (const signal of waiting) signal.removeEventListener('abort', cancel); }
  }
  // A refresh, the intermediate no-chat phase and a rename all keep the editor.
  let lastLoadedChat: string | undefined;
  const unsubscribe = host.subscribe((event): void | Promise<void> => {
    if (disposed) return;
    try {
      if (event.kind === 'chat-renamed' && event.from && event.to) {
        const { from, to } = event;
        if ((lastLoadedChat ?? state.chat.key) === from.key) lastLoadedChat = to.key;
        return command(async () => {
          if (bridge && host.verifyNativeRename) {
            const scope = commandScope(), receipt = await host.verifyNativeRename(from, to);
            if (receipt && await bridge.moveChat(from, to, receipt, scope)) {
              directoryDirty = true;
              return;
            }
          }
          const binding = parseChat(await host.verifyRename?.(from, to));
          if (!binding) return;
          const prior = settings?.chatRenames?.[from.key];
          if (binding.chatKey !== from.key && (prior?.fromKey !== binding.chatKey || prior.presetBindingId !== binding.presetBindingId))
            throw Error('聊天重命名来源没有有效回执，未继承绑定。');
          const next = structuredClone(settings!);
          if (next.chatRenames) delete next.chatRenames[from.key];
          (next.chatRenames ??= {})[to.key] = { fromKey: binding.chatKey, presetBindingId: binding.presetBindingId };
          await persist(next);
        }).then(() => settle()).catch(fail);
      }
      if (event.kind === 'chat') {
        clearAnnouncedRename();
        // Native regex consent can reload the same chat during its own apply.
        // That still invalidates chat proofs, but does not change the directory.
        const permissionRefresh = ownsPermissionReload?.() === true;
        const mayReuse = !!host.matchesLoadedLegacyBindings && !directoryDirty && !reloadGlobal && !settingsFromBridge &&
          state.chat.key !== host.currentChat().identity.key;
        const previous = lastLoadedChat ?? state.chat.key;
        // Native regex consent can reload the same chat before the picker
        // emits PRESET_CHANGED. Keep only that explicit, still-selected choice.
        // Rebuild all permission and generation proofs for the fresh load.
        const choice = intent;
        const branch = event.branch;
        const inherit = branch && !event.transition && branch.sourceKey === previous &&
          !host.nativeChatRenamePending?.() && adapter.listLoadedPresets?.()?.names.includes(branch.preset);
        const live = captureChat(true, inherit ? branch.preset : undefined);
        if (!event.transition && choice?.origin && live.identity.kind !== 'none'
            && choice.key === live.identity.key && choice.name === host.selectedName()
            && choice.origin.integrity === live.integrity && same(choice.origin.binding, live.binding))
          intent = choice;
        const loaded = state.chat.kind !== 'none' && !event.transition;
        const changed = loaded && state.chat.key !== previous && !host.nativeChatRenamePending?.();
        lastLoadedChat = loaded ? state.chat.key : previous;
        legacyChatRouteEpoch = mayReuse ? state.epoch : undefined;
        if (!permissionRefresh) directoryDirty = true;
        request(event.sameCommandScope, changed ? 'switch-chat' : undefined); return;
      }
      if (event.kind === 'settings') { if (!writingGlobal) { reloadGlobal = true; wakeRecovery?.(); request(event.sameCommandScope); } return; }
      if (event.kind === 'directory') {
        if(event.rejectedRename){
          const failed=event.rejectedRename;
          if(failed!==announcedRename)return;
          const applied=renamePending&&failed.name&&host.selectedName()===failed.name;
          clearAnnouncedRename();
          if(applied&&failed.name){
            // A selected new copy with a failed deletion is a normal choice,
            // not proof that the old ID should be assigned to both files.
            intent={name:failed.name,key:state.chat.key,serial:failed.serial,complete:!host.nativeBusy()};
            directoryDirty=true;wakeRecovery?.();request();
          }
          return;
        }
        if (event.rename) {
          // A notification precedes even a rejected save. Do not lock the
          // current chat, discard a selection or rebuild the directory yet.
          clearAnnouncedRename();
          if (event.oldName === host.selectedName()) announcedRename = event;
          return;
        }
        intent = null;
        if (event.renamed) { clearAnnouncedRename(); renameReceipt = event; }
        if (bridgeAccount && event.name && !event.rename && !event.renamed)
          deletedPresets.set(event.name, Object.entries(settings?.bindings ?? {}).find(([, entry]) => !entry.tombstone &&
            entry.nativeName === event.name)?.[0]);
        directoryDirty = true; if (!ownOperation) { wakeRecovery?.(); request(); } return;
      }
      const ourApply = ownOperation && (ownsScopedApply?.(event) ?? (!automaticTarget || event.name === automaticTarget));
      if (event.kind === 'before') {
        if (announcedRename) {
          if (!ourApply && announcedRename.name === event.name) { renamePending = true; announcedRename.serial = event.serial; }
          else clearAnnouncedRename();
        }
        nativeEpoch++; permit = null;
        if (!ourApply && !event.transition) {
          nativeChoice.abort(new BindingVerificationError('等待期间，酒馆重新应用了预设。'));
          nativeChoice = new AbortController(); wakeRecovery?.();
        }
        const loaded = bridgeAccount && !ourApply && state.targetName !== event.name ? adapter.listLoadedPresets?.() : undefined;
        const removedFromPicker = !!loaded && !!state.targetName && !loaded.names.includes(state.targetName);
        if (removedFromPicker) directoryDirty = true;
        intent = !ourApply && !renamePending && !removedFromPicker && !event.transition && (event.chatKey ?? state.chat.key) === state.chat.key
          && event.name ? { name: event.name, key: state.chat.key, serial: event.serial, complete: false, origin: currentChat() } : null;
        if (!ourApply) request(); return;
      }
      nativeEpoch++; permit = null;
      if (!ourApply) {
        if (intent && intent.serial === event.serial && intent.name === event.name) intent.complete = true;
        else if (event.serial === undefined && event.name && !event.transition) intent = { name: event.name, key: state.chat.key, complete: true };
        request();
      }
    } catch (error) { fail(error); }
  });
  // A click on Send may arrive while the native preset selection is still
  // applying. Wait for the actual selection and binding events, never a timer.
  // Read-only work (including preview and export) owns no generation lease.
  let changesInFlight=0;
  const waiters=new Set<()=>void>();
  function resumeChoiceWaiters(){for(const resume of [...waiters])resume();}
  async function waitForChoice(signal:AbortSignal|undefined, choice:AbortSignal) {
    const signals=signal?[signal,choice,lifetime.signal]:[choice,lifetime.signal];
    for (;;) {
      for(const active of signals)active.throwIfAborted();
      if (appliedWhileSaving()) return;
      if (!changesInFlight && !renamePending && !(session().busy && (!confirmed || state.status==='reconciling'||host.nativeBusy()))) return;
      await new Promise<void>(resolve=>{
        const resume=()=>{
          waiters.delete(resume);
          for(const active of signals)active.removeEventListener('abort',resume);
          resolve();
        };
        waiters.add(resume);
        for(const active of signals)active.addEventListener('abort',resume,{once:true});
      });
    }
  }
  // The native picker has already changed this chat's active preset. The
  // small binding record persists that choice for the next visit. Its receipt
  // cannot prove or invalidate the current host selection by itself.
  function appliedForSend() {
    if (appliedWhileSaving()) return true;
    const picked = intent;
    // Legacy metadata writes use the chat file itself and still serialize
    // with generation. Only the independent record can finish in parallel.
    if (!picked?.complete || !picked.origin || !confirmed || !bridgeMatches(bridged) || renamePending || host.nativeBusy()
      || state.status === 'error' || picked.key !== state.chat.key || picked.name !== host.selectedName()) return false;
    const current = currentChat();
    return current.identity.key === picked.key && current.integrity === picked.origin.integrity
      && same(current.binding, picked.origin.binding);
  }
  const offGate = host.installGenerationGate(async (stage, signal, _ownsHelperProjection, acceptRoomRequest) => {
    const choice = nativeChoice.signal, commandAtStart = commandEpoch;
    generationFailure = '';
    try {
      alive();
      const chat = currentChat().identity.key;
      if (stage === 'commands') {
        signal?.throwIfAborted(); choice.throwIfAborted();
        // An explicit native preset change within the same chat must not
        // make its next send depend on the private, uncommitted editor.
        if (holdsRoute() && pending && adapter.matchesDraftSource &&
          (!confirmed || confirmed.nativeEpoch !== nativeEpoch || confirmed.snapshot.name !== host.selectedName())) {
          detachedDraft = true;
          // The previous reconciliation ended while navigation was held by the
          // editor. Resume it even when this send has no need to wait for it.
          request();
        }
        const chosen = intent?.key===chat ? intent.name : undefined;
        const applying = changesInFlight>0 || renamePending || host.nativeBusy() || !!chosen;
        await waitForChoice(signal,choice);
        if (chosen && intent?.origin && bridgeMatches(bridged) && host.nativeBusy()) {
          await bounded(() => host.waitNativeIdle(), [signal, choice, lifetime.signal], null, '原生预设应用');
        }
        if (chat!==currentChat().identity.key || commandAtStart!==commandEpoch) { generationFailure=null; return false; }
        if (detachedDraft && intent && appliedForSend() && state.appliedName !== intent.name) {
          // The editing banner names the live chat preset, not the draft or
          // the old persisted target. Leave targetName and confirmed untouched.
          state.appliedName = intent.name;
          notify();
        }
        const initial = captureChat(), target = state.targetName;
        const savedBinding = state.mode === 'bound' && !applying && !!confirmed;
        if (!appliedForSend() && !holdsRoute() && (state.status !== 'ready' || !confirmed || host.nativeBusy())) {
          if (!scheduled) request();
          await settle(signal, choice);
        }
        if (state.status === 'error') throw failure;
        if (chosen && (chosen!==host.selectedName() || (!appliedForSend() && chosen!==state.targetName)))
          throw new BindingVerificationError('所选预设未能应用到当前对话。');
        if (savedBinding && (!same(initial.binding, currentChat().binding) || state.targetName !== target)) {
          if (commandAtStart !== commandEpoch) { generationFailure = null; return false; }
          throw new BindingVerificationError('等待期间，当前对话的预设绑定发生了变化。');
        }
      }
      if (stage === 'request' && permit && state.status === 'reconciling' && !appliedForSend()) {
        if (permit.selectionCommand !== undefined) await waitForChoice(signal, choice);
        await settle(signal, choice);
      }
      signal?.throwIfAborted();
      const current = currentChat();
      // A send belongs to a chat and its applied preset. Runtime parameters
      // belong to SillyTavern and may change between composing and dispatch.
      const applied = appliedForSend();
      if (chat !== current.identity.key || chat !== state.chat.key || host.nativeBusy()
        || (!applied && (!confirmed || !['ready', 'paused-dirty'].includes(state.status)
          || confirmed.nativeEpoch !== nativeEpoch || !same(current.binding, confirmed.binding)
          || host.selectedName() !== state.targetName || confirmed.snapshot.name !== state.targetName))) {
        throw new BindingVerificationError('当前聊天或绑定预设已改变。');
      }
      if (stage === 'commands') {
        permit = { chat, epoch: state.epoch, nativeEpoch, selectionCommand: appliedWhileSaving() ? commandAtStart : undefined };
      } else if (!permit || permit.chat !== chat || permit.epoch !== state.epoch || permit.nativeEpoch !== nativeEpoch) {
        throw new BindingVerificationError('请求前聊天或绑定预设已改变。');
      } else if (acceptRoomRequest && !acceptRoomRequest()) {
        throw new BindingVerificationError('联机回合已改变，本次请求不再属于当前回合。');
      }
      return true;
    } catch (error) {
      if (!signal?.aborted && !disposed) {
        generationFailure = choice.aborted ? null : generationFailureReason(error);
        if (!choice.aborted && state.status !== 'error') fail(error);
      }
      return false;
    }
  }, () => generationFailure);
  async function command<T>(work: () => Promise<T>, requireInitialized = true): Promise<T> {
    changesInFlight++;
    clearAnnouncedRename();
    commandEpoch++; cancelPassiveRead(); wakeRecovery?.(); permit = null; intent = null; host.invalidateGeneration();
    const applyingCommand = commandEpoch;
    let reconcileAfter = true, completed = false;
    const job = tail.then(async () => {
      alive(); operationReceipt = undefined; ownOperation = true; state.status = 'reconciling'; state.operation++; notify();
      try { if (requireInitialized && !initialized) throw Error('绑定尚未初始化。'); return await work(); }
      catch (error) {
        operationReceipt = undefined;
        if (error instanceof BridgeSelectionError && error.invalidRecord) reconcileAfter = false;
        throw error;
      }
      finally { ownOperation = false; }
    });
    tail = job.catch(fail);
    try {
      const result = await job;
      completed = true;
      return result;
    } finally {
      changesInFlight--;
      // A successful receipt for this exact choice does not invalidate a
      // player request already being prepared with that applied preset.
      if (!disposed && reconcileAfter) request(completed && preparingWith(applyingCommand));
      resumeChoiceWaiters();
    }
  }
  const restoreSavedPreset = adapter.restoreSavedPreset;
  function remember(snapshot: Snapshot, chatKey: string, epoch: number, write?: ChatBindingWriteReceipt | void) {
    if (state.epoch === epoch) operationReceipt = { snapshot, chatKey,
      chat: write ? { write, epoch, nativeEpoch, operation: state.operation, command: commandEpoch, writes: bindingWrites } : undefined };
    return snapshot;
  }
  function watchPresetApplication(name: string, current: ReturnType<typeof captureChat>, error: string, signal?: AbortSignal) {
    const attempt = new AbortController();
    let epoch = state.epoch, applying = false, permissionReload = false;
    let started: HostEvent | undefined, completed = false;
    let wasAllowed = host.presetRegexAllowed?.(name) !== false;
    const sameChat = () => validChat(current.identity) && same(current.binding, currentChat().binding);
    const isCurrent = () => !attempt.signal.aborted && epoch === state.epoch && sameChat();
    const selected = () => host.selectedName() === name;
    const stop = () => attempt.abort(new BindingVerificationError(error));
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
    const ownsApply = (event: HostEvent) => applying && event.name === name && selected() && isCurrent() &&
      (event.kind === 'before' ? !started && event.chatKey === current.identity.key
        : event.kind === 'preset' && !!started && !completed && event.serial === started.serial);
    ownsScopedApply = ownsApply;
    const isPermissionReload = (chatEpoch: number) => !attempt.signal.aborted && applying && !!started &&
      !completed && !wasAllowed && !permissionReload && state.epoch === chatEpoch && sameChat() && selected() &&
      host.presetRegexAllowed?.(name) === true;
    const beforePermissionReload = () => isPermissionReload(epoch);
    ownsPermissionReload = beforePermissionReload;
    const off = host.subscribe(event => {
      if (attempt.signal.aborted) return;
      if (event.kind === 'before') {
        if (ownsApply(event)) started = event;
        else stop();
      } else if (event.kind === 'preset') {
        if (ownsApply(event)) completed = true;
        else stop();
      } else if (event.kind === 'chat') {
        // Native regex approval reloads this chat inside PRESET_CHANGED before
        // its completion listener runs. Only that same-chat reload may advance the scope.
        if (isPermissionReload(epoch + 1)) {
          permissionReload = true;
          epoch = state.epoch;
        } else stop();
      }
    });
    return { signal: attempt.signal, isCurrent, isSelected: () => isCurrent() && selected(),
      onApplying() { applying = true; }, onApplied() { applying = false; },
      retarget(next: string) {
        name = next;
        started = undefined; completed = false; permissionReload = false;
        wasAllowed = host.presetRegexAllowed?.(name) !== false;
      },
      get epoch() { return epoch; },
      dispose() {
        signal?.removeEventListener('abort', stop);
        off();
        if (ownsScopedApply === ownsApply) ownsScopedApply = undefined;
        if (ownsPermissionReload === beforePermissionReload) ownsPermissionReload = undefined;
      } };
  }
  function previewChoices(view: LoadedPresetView) {
    // A changed in-memory source may require a fresh edit baseline. The
    // player can still explicitly choose another loaded preset: selectLoaded
    // rechecks that exact preview and this chat immediately before applying.
    const live = state.status === 'ready' && selectionSnapshot();
    if (live && adapter.selectLoaded && live.name === view.name && !renamePending && !intent)
      return view.names.filter(name => name !== view.name);
    const sameScope = adapter.selectLoaded && host.verifyChat && initialized && state.status === 'error' &&
      failure instanceof NativePresetDraftError && failure.presetName === view.name && failedScope?.isCurrent() &&
      state.mode === 'bound' && !host.nativeBusy() && !reloadGlobal && !directoryDirty && !renamePending &&
      view.name === state.targetName && view.name === host.selectedName();
    if (!sameScope) return [];
    return view.names.filter(name => name !== view.name);
  }
  function prepareLoadedSelection(name: string, view: LoadedPresetView) {
    if (!previewChoices(view).includes(name)) return undefined;
    const current = currentChat(), selectedSettings = settings, selectedEpoch = state.epoch, selectedNative = nativeEpoch;
    // The serialized selection may register the target and publish a newly
    // verified settings object. The pre-apply check still uses the old object.
    const settingsStillCurrent = () => !reloadGlobal && !directoryDirty && !renamePending;
    const stillCurrent = () => settings === selectedSettings && settingsStillCurrent() && validChat(current.identity) &&
      same(current.binding, currentChat().binding) && state.epoch === selectedEpoch &&
      nativeEpoch === selectedNative && host.selectedName() === view.name && !host.nativeBusy();
    return () => choosePreset(name, view, { stillCurrent, settingsStillCurrent });
  }
  function choosePreset(name: string, expected: Snapshot | LoadedPresetView,
    preview?: { stillCurrent(): boolean; settingsStillCurrent(): boolean }) {
    return command(async () => {
      const current = captureChat();
      const operation = state.operation, commandVersion = commandEpoch;
      const error = '选择期间聊天或预设已改变，未修改聊天绑定。';
      if (preview && !preview.stillCurrent()) throw Error(error);
      const scope = watchPresetApplication(name, current, error);
      try {
        const choiceScope = { signal: scope.signal, isCurrent: scope.isCurrent };
        const hasBridgeHeader = !!bridge && !!host.currentNativeChatBindingReceipt?.();
        // A verified sidecar is already the baseline for this exact chat.
        // transport.save compares it to disk immediately before uploading and
        // checks the receipt afterwards. Don't wait for a third copy to apply
        // a different loaded preset. First binds and copies still need identity.
        const known = bridgeMatches(bridged) ? bridged : undefined;
        const changingBound = known?.chat.source === 'bridge' && known.boundPreset && !known.boundPreset.removed &&
          known.boundPreset.name !== name && known.boundPreset.id === known.chat.binding?.presetBindingId && !preview;
        const bridgeChoice = bridge && hasBridgeHeader
          ? changingBound ? known : await (known ? bridge.readSelection(known, choiceScope) : bridge.load(choiceScope)) : undefined;
        if (hasBridgeHeader && !bridgeChoice) throw Error(error);
        const account = bridge && current.identity.kind === 'none' && bridgeAccount
          ? await bridge.account({ signal: scope.signal, isCurrent: scope.isCurrent }) : undefined;
        if (account && account.defaultId !== bridgeAccount?.defaultId) {
          const changed = new BindingBridgeError('conflict', '另一设备已更新默认预设，请核对实际状态。');
          if (adoptAccount(account)) { captureChat(); throw new BridgeSelectionError(changed, false); }
          throw changed;
        }
        if (bridgeChoice && (!bridgeMatches(bridgeChoice) || !same(bridgeChoice.chat.binding ?? undefined, current.binding))) {
          const changed = new BindingBridgeError('conflict', '另一设备已更新当前聊天的预设绑定，请核对实际状态。');
          if (adoptBridge(bridgeChoice)) throw new BridgeSelectionError(changed, false);
          throw changed;
        }
        let verifiedChat: ChatBindingWriteReceipt | void = undefined;
        if (!bridgeChoice && current.identity.kind !== 'none' && host.verifyChat) {
          verifiedChat = await host.verifyChat(current.identity, current.binding);
          if (!scope.isCurrent() || preview?.stillCurrent() === false) throw Error(error);
        }
        const selectLoaded = adapter.selectLoaded;
        const result = selectLoaded ? await selectLoaded(name, expected, scope)
          : 'revision' in expected ? await adapter.select(name, expected, scope.isCurrent, scope) : undefined;
        scope.onApplied();
        const selected = () => scope.isSelected() && preview?.settingsStillCurrent() !== false;
        if (!selected() || result?.name !== name) throw Error(error);
        if (bridge && account) {
          const preset = await bridge.setDefault(account.defaultId, name, { signal: scope.signal, isCurrent: selected });
          if (!selected() || !adoptAccount({ defaultId: preset.id, defaultPreset: preset })) throw Error(error);
          captureChat();
          return remember(result, current.identity.key, scope.epoch);
        }
        if (bridge && bridgeChoice) {
          // Only one write to this chat may be in flight. Let the player
          // reselect locally while that write settles and persist the latest
          // applied choice against the verified receipt, not a stale baseline.
          let latest = result;
          let previous = bridgeChoice;
          let applyingNext: Promise<void> | undefined;
          const sameChat = () => commandVersion === commandEpoch && !renamePending &&
            scope.isCurrent() && bridgeMatches(previous) && preview?.settingsStillCurrent() !== false;
          const offer = () => {
            const appliedEpoch = nativeEpoch;
            const isApplied = () => nativeEpoch === appliedEpoch && !host.nativeBusy() && sameChat() && selected();
            savingSelection = { snapshot: latest, current: isApplied, select(next) {
              if (!selectLoaded || !isApplied() || next === latest.name) return Promise.resolve();
              savingSelection = undefined;
              permit = null;
              host.invalidateGeneration();
              nativeChoice.abort();
              nativeChoice = new AbortController();
              scope.retarget(next);
              const applying = selectLoaded(next, latest, scope).then(snapshot => {
                scope.onApplied();
                if (!selected() || snapshot.name !== next) throw Error(error);
                latest = snapshot;
                offer();
              });
              applyingNext = applying;
              notify();
              // The enclosing command reports and reconciles any failure.
              return applying.catch(() => {});
            }};
            resumeChoiceWaiters();
            notify();
          };
          offer();
          try {
            for (;;) {
              const writing = latest;
              let saved: BridgedChat;
              try {
                saved = await bridge.set(previous, writing.name, { signal: scope.signal, isCurrent: sameChat });
              } finally {
                while (applyingNext) {
                  const applying = applyingNext;
                  applyingNext = undefined;
                  await applying;
                }
              }
              if (!sameChat() || !selected()) throw Error(error);
              const superseded = saved.chat.writeOutcome === 'superseded';
              if (!superseded && latest.name !== writing.name) {
                previous = saved;
                continue;
              }
              if (!adoptBridge(saved)) throw Error(error);
              if (superseded && saved.target?.name !== latest.name) {
                scope.dispose();
                const winner = await applyBridgeTarget(saved, true);
                if (!winner) throw new BindingVerificationError('当前对话已有其他设备保存的绑定，请核对实际状态。');
                return remember(winner, current.identity.key, state.epoch);
              }
              return remember(latest, current.identity.key, scope.epoch);
            }
          } finally { savingSelection = undefined; }
        }
        const readSettings = adapter.readSelectionBindingSettings;
        const preflight = result.loadedOnly && readSettings ? {
          isCurrent: selected,
          readSettings: () => readSettings(result, { signal: scope.signal, isCurrent: selected }),
        } : undefined;
        const write = await bindSelection(result.name, current, false, selected, undefined, preflight, verifiedChat || undefined);
        return remember(result, current.identity.key, scope.epoch, operation === state.operation && commandVersion === commandEpoch ? write : undefined);
      } catch (error) {
        if (!(error instanceof BindingBridgeError)) throw error;
        const invalidRecord = error.kind === 'format' && scope.isCurrent();
        let recovered: Snapshot | undefined;
        if (error.kind === 'rejected' && scope.isCurrent()) {
          scope.dispose();
          try { recovered = await applyBridgeTarget(bridged, true); }
          catch { /* The live scope can still be reconciled after this rejection. */ }
        }
        if (error.kind !== 'rejected' && !invalidRecord) directoryDirty = true;
        throw new BridgeSelectionError(error, invalidRecord, recovered);
      } finally { scope.dispose(); }
    });
  }
  const wrapped: PresetAdapter = { ...adapter,
    // Only an explicit refresh of a missing file needs the current name.
    // Resolve the same stable binding, never infer identity from file contents.
    readForReload: adapter.readForReload && (scope => adapter.readForReload!(scope, async missingName => {
      if (!bridge || !bridgeAvailable() || !scope.isCurrent()) return;
      const selected = bridgeMatches(bridged) ? bridged.target : bridgeAccount?.defaultPreset;
      if (!selected || selected.removed || selected.name !== missingName) return;
      const latest = await bridge.registry.findById(selected.id, scope);
      return scope.isCurrent() && latest && !latest.removed && !latest.renameTo && latest.name !== missingName
        ? latest.name : undefined;
    })),
    restoreSavedPreset: restoreSavedPreset && ((expectedName, scope) => command(async () => {
      const current = captureChat();
      const application = watchPresetApplication(expectedName, current, '重读期间聊天或预设已改变。', scope?.signal);
      try {
        await host.waitNativeIdle();
        const isCurrent = () => application.isCurrent() && scope?.isCurrent() !== false;
        if (!isCurrent()) throw new BindingVerificationError('重读期间聊天或预设已改变。');
        const snapshot = await restoreSavedPreset(expectedName, { signal: application.signal, isCurrent, evidence: scope?.evidence,
          onApplying() { application.onApplying(); scope?.onApplying?.(); } });
        return remember(snapshot, current.identity.key, application.epoch);
      } finally { application.dispose(); }
    }, false)),
    select: (name, expected) => choosePreset(name, expected),
    create: (expected, name, raw, catalogImport) => {
      const origin = currentChat();
      return command(async () => {
        const current = captureChat();
        if (origin.identity.key !== current.identity.key || origin.integrity !== current.integrity ||
            !same(origin.binding, current.binding)) throw new BindingVerificationError('等待创建期间聊天或预设绑定已改变，未写入新文件。');
        const scope = watchPresetApplication(name, current, '导入期间聊天或预设已改变，未继续应用。');
        try {
          const first = !expected.name && !expected.names.length;
          const useBridge = !first && bridgeAvailable();
          const previous = useBridge ? await bridgeBindingBefore(scope, false) : undefined;
          let result = await adapter.create(expected, name, raw, {
            signal: scope.signal, isCurrent: scope.isCurrent,
            onStage(stage) { if (stage === 'applying') scope.onApplying(); catalogImport?.onStage(stage); },
          });
          scope.onApplied();
          // The very first preset needs the same chat guard as every later
          // import. Bootstrap its binding only after a confirmed native apply.
          if (first) {
            initialized = false; directoryDirty = true;
            if (scope.isSelected()) intent = { name: result.name, key: current.identity.key, complete: true };
            return remember(result, current.identity.key, scope.epoch);
          }
          catalogImport?.onStage('binding');
          if (useBridge) {
            await bindBridgeCreated(result, { signal: scope.signal, isCurrent: scope.isSelected }, previous);
            return remember(result, current.identity.key, scope.epoch);
          }
          // Only the legacy whole-account writer needs its own preflight.
          // The preset receipt predates native application and cannot guard that write.
          const preflight: GlobalSelectionPreflight = { isCurrent: scope.isSelected };
          if (!catalogImport) {
            await bindSelection(result.name, current, true, scope.isSelected, undefined, preflight);
            return remember(result, current.identity.key, scope.epoch);
          }
          let postWrite: SettingsReadScope | undefined;
          await bindSelection(result.name, current, true, scope.isSelected, {
            scope() {
              const version = nativeEpoch, operation = commandEpoch, writes = bindingWrites;
              return { signal: scope.signal, isCurrent: () => scope.isSelected() && nativeEpoch === version &&
                commandEpoch === operation && bindingWrites === writes };
            },
            record(scope) { postWrite = scope; },
            async verify() {
              if (!postWrite || !adapter.confirmedBindingDirectory) return;
              let verified: Snapshot | undefined;
              try { verified = await adapter.confirmedBindingDirectory(postWrite); }
              catch (error) { if (!(error instanceof NativePresetDraftError)) throw error; }
              verified ??= await (adapter.readForDisplay?.(scope.signal) ?? adapter.read(scope.signal));
              if (verified.name !== result.name || verified.revision !== result.revision)
                throw new BindingVerificationError('导入后酒馆预设已修改，未覆盖聊天绑定。');
              result = verified;
            },
          }, preflight);
          return remember(result, current.identity.key, scope.epoch);
        } finally { scope.dispose(); }
      });
    },
    save: (expected, raw, migrationSources) => {
      const epoch = state.epoch, initial = currentChat();
      const error = '保存期间聊天或预设已改变。未保存内容仍保留。';
      return command(async () => {
        if (epoch !== state.epoch || !validChat(initial.identity) || !same(initial.binding, currentChat().binding))
          throw new BindingVerificationError(error);
        // Editing this preset never writes the chat. Carry the host's receipt
        // through this save only. Its covers() checks the live chat load, metadata
        // object and binding again in flush. Never use it to authorize a write.
        const before = confirmed;
        const chat = !pending && !migrationSources?.length && state.mode === 'bound' &&
          before?.nativeEpoch === nativeEpoch && before.snapshot.name === expected.name &&
          state.targetName === expected.name && host.selectedName() === expected.name &&
          before.chat?.covers(initial.identity, initial.binding) ? before.chat : undefined;
        const scope = watchPresetApplication(expected.name, initial, error);
        try {
          const result = await adapter.save(expected, raw, migrationSources, scope);
          scope.onApplied();
          if (!scope.isSelected()) throw new BindingVerificationError(error);
          return remember(result, initial.identity.key, scope.epoch, before === confirmed && epoch === scope.epoch ? chat : undefined);
        } finally { scope.dispose(); }
      });
    },
    bindRegex: adapter.bindRegex && ((expected, name, scripts) => command(async () => {
      const chatKey = currentChat().identity.key, epoch = state.epoch;
      return remember(await adapter.bindRegex!(expected, name, scripts), chatKey, epoch);
    })),
    rename: (expected, name) => command(async () => {
      const current = captureChat(), epoch = state.epoch;
      if (bridge && bridgeAvailable()) {
        const scope = commandScope();
        await bridgeBindingBefore(scope);
        const prior = await bridge.registry.findByName(expected.name, scope);
        if (!prior) throw new BindingVerificationError('当前预设登记已改变，请重新读取。');
        const result = await adapter.rename(expected, name);
        if (!scope.isCurrent() || result.names.includes(expected.name) || !result.names.includes(result.name))
          throw new BindingVerificationError('重命名结果未确认。');
        await bridge.registry.rename(prior, result.name, scope);
        if (renameReceipt?.oldName === expected.name && renameReceipt.name === result.name) renameReceipt = null;
        directoryDirty = true;
        return remember(result, current.identity.key, epoch);
      }
      const result = await adapter.rename(expected, name);
      if (!settings || result.names.includes(expected.name) || !result.names.includes(result.name)) throw Error('重命名结果未确认。');
      const next = structuredClone(settings); renamed(next, expected.name, result.name); await persist(next);
      return remember(result, current.identity.key, epoch);
    }),
    remove: expected => command(async () => {
      const current = captureChat(), epoch = state.epoch;
      if (bridge && bridgeAvailable()) {
        const scope = commandScope();
        await bridgeBindingBefore(scope);
        const prior = await bridge.registry.findByName(expected.name, scope);
        if (!prior) throw new BindingVerificationError('当前预设登记已改变，请重新读取。');
        const result = await adapter.remove(expected, scope);
        if (!scope.isCurrent() || result.names.includes(expected.name)) throw new BindingVerificationError('删除结果未确认。');
        await retireBridgePreset(prior, async () => result.names.length ? (await directory(scope)).first() : undefined, scope);
        if (!result.names.length) { bridged=undefined;bridgeAccount=undefined;legacyDefault=undefined;legacyBoundPreset=undefined; }
        deletedPresets.delete(expected.name);
        directoryDirty = true;
        return remember(result, current.identity.key, epoch);
      }
      const deletion = commandScope();
      const result = await adapter.remove(expected, deletion);
      directoryDirty = true; await synchronizeDirectory(undefined, deletion);
      return remember(result, current.identity.key, epoch);
    }),
  };
  function selectionSnapshot(allowPausedDraft = false) {
    if (disposed || !confirmed || host.nativeBusy()) return undefined;
    if (state.status !== 'ready' && !(allowPausedDraft && state.status === 'paused-dirty')) return undefined;
    const current = currentChat();
    if (current.identity.key === state.chat.key && same(current.binding, confirmed.binding)
      && confirmed.nativeEpoch === nativeEpoch && confirmed.snapshot.name === state.targetName
      && confirmed.snapshot.name === host.selectedName()) return confirmed.snapshot;
    return undefined;
  }
  return {
    state, adapter: wrapped, usesBindingBridge: !!bridge,
    get detachedDraft() { return detachedDraft; },
    get savingSelection() { return appliedWhileSaving(); },
    selectWhileSaving(name) {
      if (savingSelection?.current() && savingSelection.snapshot.names.includes(name)) return savingSelection.select(name);
      return undefined;
    },
    async selectBehindDraft(name) {
      // This choice was made while the editor was clean. A draft started
      // afterwards stays with its source just as it does on a native change.
      const source = selectionSnapshot(true);
      if (!source || !session().dirty) throw Error('预设选择已改变，保留了正在编辑的内容。');
      detachedDraft = true;
      try { await choosePreset(name, source); }
      finally { if (host.selectedName() === source.name) detachedDraft = false; }
    },
    previewChoices, prepareLoadedSelection,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    selectionSnapshot: () => selectionSnapshot(),
    acceptTurnEdit(snapshot) {
      // Same chat and preset, no binding write. Carry the new saved receipt
      // through the disk save and the later live prompt update.
      if (confirmed && confirmed.nativeEpoch === nativeEpoch && confirmed.snapshot.name === snapshot.name &&
          host.selectedName() === snapshot.name && state.chat.key === currentChat().identity.key)
        confirmed.snapshot = snapshot;
    },
    acceptRead(snapshot) {
      // The controller may need a newer readback after a native save event.
      // Carry that result into reconciliation instead of fetching it twice.
      if (operationReceipt?.chatKey === state.chat.key && operationReceipt.snapshot.name === snapshot.name)
        operationReceipt.snapshot = snapshot;
    },
    async start() { try { request(); await settle(); } catch (error) { fail(error); } },
    awaitCurrent: signal => settle(signal),
    pendingNativeDraft() {
      if (state.status === 'error' && failure instanceof NativePresetDraftError && failedScope?.isCurrent()) return failure;
      return undefined;
    },
    async reconcile() {
      try {
        operationReceipt = undefined;
        reloadGlobal = initialized; directoryDirty = true; captureChat(); request(); await settle();
      } catch (error) { fail(error); }
    },
    async setDefault() {
      const name=host.selectedName(), chat=currentChat().identity.key;
      if(!name)throw Error('当前没有可设为默认的预设。');
      if(session().dirty && (!confirmed || state.chat.key!==chat || confirmed.snapshot.name!==name || state.targetName!==name))
        throw new BindingVerificationError('聊天或所选预设已改变，已保留原预设的草稿。');
      if (!session().busy && !reloadGlobal && !directoryDirty && !renamePending && !host.nativeBusy()
        && confirmed?.snapshot.name===name && state.defaultName===name && (bridgeAvailable() ||
          host.readLoadedGlobal && same(host.readLoadedGlobal(),settings))) return;
      await command(async () => {
        await host.waitNativeIdle();
        let scope=commandScope();
        const isCurrent=()=>scope.isCurrent() && !host.nativeBusy() && host.selectedName()===name && host.currentChat().identity.key===chat;
        if(!isCurrent())throw new BindingVerificationError('设置默认期间聊天或预设已改变。');
        if (bridge && (bridgeAccount && bridgeAvailable() || legacyDefault)) {
          // A late CHAT_CHANGED for the same file invalidates generation proofs,
          // but need not cancel the player's explicit account default. Follow
          // only consecutive notifications for this exact selection.
          const initial=host.currentChat(), command=commandEpoch, choice=nativeEpoch;
          let epoch=state.epoch;
          const off=host.subscribe(event=>{
            if(event.kind!=='chat'||event.transition||!initial.integrity||epoch+1!==state.epoch||
               command!==commandEpoch||choice!==nativeEpoch||host.nativeBusy()||host.selectedName()!==name)return;
            const live=host.currentChat();
            if(live.identity.key!==chat||initial.integrity!==live.integrity||!same(initial.binding,live.binding))return;
            epoch=state.epoch;
            scope=commandScope();
          });
          try {
            const preset=await bridge.setDefault(legacyDefault?.id ?? bridgeAccount!.defaultId, name, { ...scope, isCurrent });
            if(isCurrent() && session().dirty){
              if(legacyDefault)legacyDefault=preset;
              else adoptAccount({defaultId:preset.id,defaultPreset:preset});
              state.defaultName=name;
            }
            directoryDirty=true;
          } finally { off(); }
          return;
        }
        const current=captureChat(),epoch=state.epoch;
        const actual=confirmed?.snapshot.name===name?confirmed.snapshot:adapter.captureAppliedPreset?.(name)??await adapter.read();
        if(!isCurrent() || actual.name!==name)throw new BindingVerificationError('设置默认期间对话或预设已切换。');
        const next=structuredClone(settings!);
        next.defaultBindingId=register(next,name);
        remember(actual,current.identity.key,epoch);
        await persist(next);
        if(session().dirty && isCurrent())state.defaultName=name;
      });
    },
    followDefault: () => command(async () => {
      if(session().dirty && (state.defaultName!==host.selectedName() || confirmed?.snapshot.name!==state.defaultName ||
          state.chat.key!==host.currentChat().identity.key)) throw Error('切换到另一份默认预设会替换当前草稿，请先保存草稿。');
      const current = captureChat();
      if (current.identity.kind === 'none' || !settings?.defaultBindingId) throw Error('没有可用的聊天或默认预设。');
      if (bridge && bridgeAvailable()) {
        const scope = commandScope(), entry = await bridgeBindingBefore(scope);
        if (!entry?.defaultPreset || entry.defaultPreset.removed) throw new BindingVerificationError('默认预设尚未确认。');
        if (!adoptBridge(await bridge.set(entry, entry.defaultPreset.name, scope))) throw new BindingVerificationError('未能确认当前聊天绑定。');
        return;
      }
      if (bridge && legacyDefault && !legacyDefault.removed) {
        const scope = commandScope(), actual = await bridge.account(scope);
        if (actual.defaultId !== legacyDefault.id) throw new BindingVerificationError('默认预设已改变，请重新读取。');
        const id = await registerChoice(legacyDefault.name);
        await saveChoice(current.identity, current.binding, id, scope.isCurrent);
        return;
      }
      await saveChoice(current.identity, current.binding, settings.defaultBindingId);
    }),
    workChanged() {
      if (disposed) return;
      const local = session(), changed = priorDirty !== local.dirty || priorBusy !== local.busy;
      priorDirty = local.dirty; priorBusy = local.busy;
      if (!local.dirty) detachedDraft = false;
      if (!local.busy) resumeChoiceWaiters();
      if (!changed) return;
      if (local.dirty || local.busy) { scopeInvalidations++; cancelPassiveRead(); wakeRecovery?.(); }
      if (holdsRoute() && state.status === 'ready') { state.status = 'paused-dirty'; notify(); }
      if (!holdsRoute() && !local.busy) {
        if (pending) schedule();
        else if (state.status === 'paused-dirty') { state.status = 'ready'; notify(); }
      }
    },
    dispose() { if (disposed) return; disposed = true; passiveDisk?.abort(); lifetime.abort(); permit = null; unsubscribe(); offGate(); host.dispose(); listeners.clear(); },
  };
}
