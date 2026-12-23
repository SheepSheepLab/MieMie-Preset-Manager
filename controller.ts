// Copyright (C) 2026 louisSSR, SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

import { NativePresetDraftError, NativePresetSaveRejectedError, type LoadedPresetView, type ManagerController, type ManagerState, type PresetAdapter,
  type PresetSelection, type PromptPatch, type RawPreset, type RoomPresetEdit, type RoomPresetHost, type Snapshot, type SourcePreset } from './contracts';
import { newPresetId } from './preset-id';
import * as model from './model';
import { patchParameters, missingParameterDefaults, miemieReplyDefault } from './preset-parameters';
import { attachPresetRegex, boundRegexCount } from './preset-regex';
import type { PresetBindingService } from './chat-preset-coordinator';
import { BridgeSelectionError } from './binding-bridge-transport';
import { createMigrationController } from './migration-controller';
import { EDITOR_KEYS as editableKeys } from './prompt-editor-fields';
import { notifyCompletedTransfer } from './reply-notice';


export function createController(adapter: PresetAdapter, binding?: PresetBindingService, noticeScope?: () => string | undefined,
  lobby?: () => RoomPresetHost | undefined): ManagerController {
  const state: ManagerState = { snapshot: null, recovery: null, pendingRaw: null, dirty: false, conflict: false, localRevision: 0,
    busy: false, error: '', category: '全部', draft: null, parametersDraft: null, migrationDraft: null };
  const listeners = new Set<() => void>();
  const pendingMigrations = new Map<string, Map<string, unknown> | null>();
  const pendingMigrationSources = new Map<SourcePreset, Map<string, Map<string, unknown> | null>>();
  let pendingMigrationScope: string | undefined;
  let disposed = false, refreshEpoch = 0, refreshAfter = false, forceRefreshAfter = false;
  let observed: Snapshot | null = null;
  let activeReload: AbortController | undefined;
  let managerOpen = false;
  let openingPreview: LoadedPresetView | undefined;
  let previewEpoch: number | undefined;
  let loadedSelection: PresetSelection | undefined;
  let passive: { attempt: AbortController; scope: number | undefined; epoch: number; read: Promise<Snapshot>;
    result?: Promise<void>; changed: boolean } | undefined;
  const notify = () => { if (!disposed) listeners.forEach(fn => fn()); };
  const message = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重新读取后重试。';
  const snapshot = () => { if (!state.snapshot) throw Error('预设尚未读取。'); return state.snapshot; };
  const selectionSnapshot = () => {
    if (state.dirty && binding?.detachedDraft) return state.snapshot;
    const applied = binding?.selectionSnapshot?.();
    return applied && applied.name !== state.snapshot?.name ? applied : state.snapshot;
  };
  function loadedPreview() {
    const target = binding?.state.targetName;
    return !target || openingPreview?.name === target ? openingPreview : undefined;
  }
  function presetSelection() {
    const applying = binding?.savingSelection;
    if (applying) return applying;
    const preview = loadedPreview();
    if (preview) return preview;
    const snapshot = selectionSnapshot();
    if (!snapshot) return null;
    const current = adapter.listLoadedPresets?.();
    if (current?.name !== snapshot.name) return snapshot;
    if (loadedSelection?.name !== current.name || loadedSelection.names.length !== current.names.length ||
      loadedSelection.names.some((name, index) => name !== current.names[index])) loadedSelection = current;
    return loadedSelection;
  }
  const currentRaw = () => state.pendingRaw ?? snapshot().raw;
  // Only the index lives beyond the edit. Never keep an old preset alive
  // or reuse a row if a reload moved the entry.
  let editIndex = -1;
  function changedEntry() {
    const draft = state.draft;
    if (!draft) return false;
    const raw = currentRaw(), row = raw.prompts?.[editIndex];
    const original = row?.identifier === draft.id ? row : model.definitions(raw).find(p => p.identifier === draft.id);
    return !!original && Object.entries(draft.patch).some(([key, value]) => !same(original[key], value));
  }
  let categorizedPrompts: RawPreset['prompts'] | undefined;
  let categories = new Map<string, string>();
  function promptCategories(prompts: RawPreset['prompts']) {
    if (categorizedPrompts !== prompts) {
      categories = model.categoriesFor(prompts);
      categorizedPrompts = prompts;
    }
    return categories;
  }
  const sameRaw = (a: RawPreset, b: RawPreset) => {
    // Compare JSON trees without serializing full Prompt bodies; shared unchanged
    // subtrees are skipped. No shared references are introduced inside either tree.
    const pairs: Array<[unknown, unknown]> = [[a, b]];
    while (pairs.length) {
      const [left, right] = pairs.pop()!;
      if (left === right) continue;
      if (!left || !right || typeof left !== 'object' || typeof right !== 'object'
        || Array.isArray(left) !== Array.isArray(right)) return false;
      if (Array.isArray(left) && Array.isArray(right) && left.length !== right.length) return false;
      const l = left as Record<string, unknown>, r = right as Record<string, unknown>;
      const keys = Object.keys(l);
      if (keys.length !== Object.keys(r).length) return false;
      for (const key of keys) { if (!Object.hasOwn(r, key)) return false; pairs.push([l[key], r[key]]); }
    }
    return true;
  };
  const same = (a: unknown, b: unknown) => a === b || (a !== null && b !== null &&
    typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
  function updateDirty() {
    state.dirty = state.pendingRaw !== null || changedEntry() ||
      Boolean(state.parametersDraft && Object.entries(state.parametersDraft.patch).some(([key, value]) => !same(currentRaw()[key], value))) ||
      Boolean(state.migrationDraft && (state.migrationDraft.batchDirty || state.migrationDraft.content !== (state.migrationDraft.baseline ?? '') ||
        Object.entries(state.migrationDraft.patch ?? {}).some(([key,value]) => !same(state.migrationDraft!.baselinePrompt?.[key],value))));
  }
  function accept(next: Snapshot, verifiedNow = true) {
    model.validatePreset(next.raw); model.group(next.raw, next.activeGroupId);
    if (state.snapshot?.name !== next.name) { state.category = '全部'; state.draft = null; state.parametersDraft = null; }
    state.snapshot = next;
    openingPreview = undefined;
    if (verifiedNow) binding?.acceptRead?.(next);
  }
  function observe(next: Snapshot) {
    const before = state.snapshot;
    if (before && before.revision !== next.revision && migration.state.open && migration.adoptSnapshot(next)) return;
    if (state.dirty && before && (next.name !== before.name || next.revision !== before.revision ||
      String(next.activeGroupId) !== String(before.activeGroupId))) {
      model.validatePreset(next.raw); model.group(next.raw, next.activeGroupId);
      observed = next; state.conflict = true;
      state.error = '酒馆预设已被外部修改或切换。未保存内容仍保留；请重新读取实际状态，避免覆盖外部数据。';
      return;
    }
    accept(next);
  }
  function cancelPassive() {
    passive?.attempt.abort();
    passive = undefined;
  }
  function activePassive() {
    return passive?.scope === binding?.state.epoch && passive?.epoch === refreshEpoch ? passive : undefined;
  }
  function readDisplay(signal?: AbortSignal) {
    return adapter.readForDisplay?.(signal) ?? adapter.read(signal);
  }
  async function refresh(notification = false) {
    if (disposed) return;
    if (state.busy) { refreshAfter = true; if (!notification) forceRefreshAfter = true; return; }
    if (state.dirty && state.snapshot && binding?.detachedDraft) {
      // A native preset change in the same chat does not discard a private editor.
      if (!adapter.matchesDraftSource?.(state.snapshot)) {
        state.conflict = true;
        state.error = '正在编辑的预设已修改、重命名或删除。草稿已保留，请核对后再保存。';
        notify();
      }
      return;
    }
    const previous = activePassive();
    if (notification && previous?.result) { previous.changed = true; return previous.result; }
    cancelPassive();
    const epoch = ++refreshEpoch;
    const attempt = new AbortController();
    const job: NonNullable<typeof passive> = { attempt, epoch, scope: binding?.state.epoch, changed: false,
      read: Promise.resolve().then(() => readDisplay(attempt.signal)) };
    passive = job;
    job.result = (async () => {
      let confirmed: Snapshot | undefined;
      try {
        const next = await job.read;
        if (disposed || activePassive() !== job) return;
        observe(next); confirmed = next;
        if (!state.conflict) state.error = '';
        notify();
      } catch (error) {
        if (!disposed && activePassive() === job) {
          if (state.dirty) state.conflict = true;
          state.error = binding && error instanceof NativePresetDraftError ? NativePresetDraftError.mismatch : message(error);
          notify();
        }
      } finally {
        if (passive === job) {
          passive = undefined;
          if (job.changed && !disposed && epoch === refreshEpoch && job.scope === binding?.state.epoch &&
              !coveredNotifications(confirmed)) void refresh(true);
        }
      }
    })();
    return job.result;
  }
  function adoptVerifiedBinding() {
    const confirmed = binding?.selectionSnapshot?.();
    if (!confirmed || confirmed.nativeSwitchesDiffer || !adapter.coversNotifications?.(confirmed)) return false;
    observe(confirmed);
    if (!state.conflict) state.error = '';
    notify();
    return true;
  }
  const viewStillMatches = (snapshot: Snapshot) => snapshot.loadedOnly ? adapter.matchesLoadedPreset?.(snapshot)
    : adapter.matchesAppliedPreset?.(snapshot);
  function useLoadedDisplay() {
    const bound = binding?.selectionSnapshot?.();
    if (state.conflict || (binding && !bound)) return false;
    // A current native view can reuse an earlier verified baseline. Each
    // action still checks its own current state before applying or writing.
    const loaded = [state.snapshot, bound].find(snapshot => snapshot && (!bound || snapshot.name === bound.name)
      && (!snapshot.nativeSwitchesDiffer || snapshot.loadedOnly) && viewStillMatches(snapshot));
    if (!loaded) {
      if (!bound || !adapter.readLoadedForDisplay || !adapter.captureAppliedPreset) return false;
      // A late binding receipt can arrive after the player adjusted the live
      // model or parameters. Reuse the same view as when opening the editor.
      // Never promote this display-only snapshot to a write receipt.
      let local: Snapshot;
      try { local = adapter.captureAppliedPreset(bound.name); }
      catch { return false; }
      if (binding?.selectionSnapshot?.() !== bound || !sameRaw(bound.raw, local.raw) || !viewStillMatches(local)) return false;
      accept(local, false);
      state.error = '';
      if (managerOpen) { openingPreview = local; previewEpoch = binding.state.epoch; }
      notify();
      return true;
    }
    const changed = state.snapshot !== loaded || !!state.error;
    if (state.snapshot !== loaded && !loaded.nativeSwitchesDiffer) accept(loaded, false);
    state.error = '';
    if (changed) notify();
    return true;
  }
  async function refreshAfterBinding() {
    if (disposed || state.busy || state.dirty || (binding && binding.state.status !== 'ready') || adoptVerifiedBinding()
      || (!activePassive() && useLoadedDisplay())) return;
    await (activePassive()?.result ?? refresh());
  }
  function coveredNotifications(confirmed: Snapshot | undefined) {
    if (forceRefreshAfter || !confirmed) return false;
    try {
      // A native selection can cover view refresh only. Its generation and
      // write paths still require their own disk receipts.
      return confirmed.loadedOnly ? adapter.matchesLoadedPreset?.(confirmed) === true
        : adapter.coversNotifications?.(confirmed) === true || adapter.matchesAppliedPreset?.(confirmed) === true;
    } catch { return false; }
  }
  const readActual = () => adapter.read();
  async function finishBusy(confirmed?: Snapshot, readBack: (() => Promise<Snapshot>) | null = readActual) {
    while (refreshAfter && !disposed) {
      if (coveredNotifications(confirmed)) { refreshAfter = false; break; }
      const read = readBack ?? (forceRefreshAfter ? readActual : undefined);
      refreshAfter = false; forceRefreshAfter = false;
      if (!read) break;
      try {
        const current = await read();
        if (!disposed) {
          observe(current); confirmed = current;
        }
      } catch (error) { if (!disposed) { if (state.dirty) state.conflict = true; if (!state.error) state.error = message(error); } }
    }
    state.busy = false; notify();
  }
  function cleanRequired() {
    if (!state.dirty && !state.conflict) return true;
    state.error = '请先保存修改或重新读取实际状态，再进行预设操作。'; notify(); return false;
  }
  async function runOperation(action: () => Promise<Snapshot>, readBack: (() => Promise<Snapshot>) | null) {
    if (disposed || state.busy || !cleanRequired()) return;
    state.busy = true; state.error = ''; refreshEpoch++; state.draft = null; state.parametersDraft = null; notify();
    let confirmed: Snapshot | undefined;
    let recoveryRead = readBack;
    try {
      const next = await action();
      if (disposed) return;
      if (next.nativeSwitchesDiffer) state.snapshot = null;
      else accept(next);
      confirmed = next;
    } catch (error) {
      if (!disposed) {
        if (error instanceof BridgeSelectionError) {
          recoveryRead = null;
          if (error.recovered) { observe(error.recovered); confirmed = error.recovered; }
        }
        state.error = message(error);
        if (recoveryRead) {
          try { const actual = await recoveryRead(); if (!disposed) { observe(actual); confirmed = actual; } } catch { /* Preserve original error. */ }
        }
      }
    } finally { await finishBusy(confirmed, recoveryRead); }
  }
  function run(action: (expected: Snapshot) => Promise<Snapshot>, start?: Snapshot | null, readBack = readActual) {
    return runOperation(() => {
      const before = start ?? snapshot();
      state.recovery = { name: before.name, raw: model.clone(before.raw) };
      return action(before);
    }, readBack);
  }
  function clearPendingMigrations() {
    pendingMigrations.clear();
    pendingMigrationSources.clear();
  }
  function stage(next: RawPreset) {
    state.pendingRaw = sameRaw(next, snapshot().raw) ? null : next;
    if (!state.pendingRaw) clearPendingMigrations();
    state.localRevision++; updateDirty();
    if (!state.conflict) state.error = '';
    notify();
  }
  function stageMigration(next: RawPreset, capturedScope: string | undefined, source: SourcePreset) {
    if (!pendingMigrations.size) pendingMigrationScope = capturedScope;
    else if (pendingMigrationScope !== capturedScope) pendingMigrationScope = undefined;
    const previous = new Map(model.definitions(currentRaw()).map(prompt => [prompt.identifier, prompt]));
    const sourceEdits = pendingMigrationSources.get(source) ?? new Map<string, Map<string, unknown> | null>();
    for (const prompt of model.definitions(next)) {
      const prior = previous.get(prompt.identifier);
      if (!prior) {
        pendingMigrations.set(prompt.identifier, null); sourceEdits.set(prompt.identifier, null); continue;
      }
      if (prior === prompt) continue;
      const fields = pendingMigrations.get(prompt.identifier);
      const edits = sourceEdits.get(prompt.identifier) ?? new Map<string, unknown>();
      for (const key of new Set([...Object.keys(prior), ...Object.keys(prompt)])) {
        if (!same(prior[key], prompt[key])) edits.set(key, prompt[key]);
      }
      if (edits.size && sourceEdits.get(prompt.identifier) !== null) sourceEdits.set(prompt.identifier, edits);
      if (fields === null || !edits.size) continue;
      pendingMigrations.set(prompt.identifier, new Map([...fields ?? [], ...edits]));
    }
    if (sourceEdits.size) pendingMigrationSources.set(source, sourceEdits);
    stage(next);
  }
  function migrationSourcesForSave(before: RawPreset, next: RawPreset) {
    if (!pendingMigrationSources.size) return [];
    const original = new Map(model.definitions(before).map(prompt => [prompt.identifier, prompt]));
    const edited = new Map(model.definitions(next).map(prompt => [prompt.identifier, prompt]));
    return [...pendingMigrationSources].filter(([, edits]) => [...edits].some(([id, fields]) => {
      const prompt = edited.get(id), prior = original.get(id);
      if (!prompt) return false;
      if (fields === null) return !prior;
      return [...fields].some(([key, value]) => same(prompt[key], value) && !same(prior?.[key], value));
    })).map(([source]) => source);
  }
  function savedMigrationCount(before: RawPreset, after: RawPreset) {
    if (!pendingMigrations.size) return 0;
    const previous = new Map(model.definitions(before).map(prompt => [prompt.identifier, prompt]));
    return model.definitions(after).filter(prompt => {
      const fields = pendingMigrations.get(prompt.identifier);
      if (fields === null) return true; // Newly inserted by migration.
      const prior = previous.get(prompt.identifier);
      return fields && prior && [...fields].some(([key, value]) =>
        same(prompt[key], value) && !same(prior[key], value));
    }).length;
  }
  async function patch(mutate: (raw: RawPreset, current: Snapshot) => RawPreset) {
    if (disposed || state.busy) return;
    try { const next = mutate(currentRaw(), snapshot()); model.validatePreset(next); stage(next); }
    catch (error) { state.error = message(error); notify(); }
  }
  function editedRaw() {
    const draft = state.draft, parameters = state.parametersDraft;
    let next = currentRaw();
    if (draft) {
      if (draft.revision !== snapshot().revision) throw Error('打开编辑窗口后预设已改变，草稿已保留。');
      next = model.patchPrompt(next, draft.id, draft.patch);
    }
    if (parameters) {
      if (parameters.revision !== snapshot().revision) throw Error('打开参数设置后预设已改变，草稿已保留。');
      next = patchParameters(next, parameters.patch);
    }
    return next;
  }
  function cancelChanges() {
    if (disposed || state.busy) return;
    migration.close(true); state.migrationDraft = null;
    clearPendingMigrations();
    const needsRead = state.conflict;
    state.pendingRaw = null; state.draft = null; state.parametersDraft = null; state.dirty = false; state.conflict = false;
    state.localRevision++; state.error = '';
    refreshEpoch++;
    if (observed) { accept(observed); observed = null; }
    notify();
    // Cancellation never writes an old backup over current host data.
    if (needsRead) void refresh();
    else if (binding?.state.status === 'ready' && binding.state.appliedName !== state.snapshot?.name) void refreshAfterBinding();
  }
  async function reload(discardManagerEdits: boolean, nativeDraft?: NativePresetDraftError) {
    if (disposed || state.busy || (!discardManagerEdits && (state.dirty || !adapter.restoreSavedPreset))) return;
    const attempt = new AbortController(), chat = binding?.state.chat.key, epoch = binding?.state.epoch;
    let restoring = false;
    const isCurrent = () => !disposed && !attempt.signal.aborted && chat === binding?.state.chat.key
      && (restoring || epoch === binding?.state.epoch);
    const off = binding?.subscribe(() => { if (!isCurrent()) attempt.abort(); });
    activeReload = attempt;
    state.busy = true; refreshEpoch++; notify();
    let confirmed: Snapshot | undefined;
    let restored = false;
    try {
      let next: Snapshot;
      try {
        if (nativeDraft) throw nativeDraft;
        next = await (adapter.readForReload?.({ signal: attempt.signal, isCurrent }) ?? adapter.read(attempt.signal));
      } catch (error) {
        if (!isCurrent() || !(error instanceof NativePresetDraftError) || !adapter.restoreSavedPreset) throw error;
        next = await adapter.restoreSavedPreset(error.presetName, { signal: attempt.signal, isCurrent, evidence: error,
          onApplying() { restoring = true; } });
        restored = true;
      }
      if (!isCurrent()) throw Error('重读期间聊天已改变，请重新读取。');
      if (disposed) return;
      model.validatePreset(next.raw); model.group(next.raw, next.activeGroupId);
      if (discardManagerEdits) {
        migration.close(true); state.migrationDraft = null;
        clearPendingMigrations();
        state.pendingRaw = null; state.draft = null; state.parametersDraft = null; state.dirty = false;
        state.localRevision++;
      }
      state.conflict = false; observed = null; accept(next); confirmed = next; state.error = '';
    } catch (error) {
      if (!disposed && activeReload === attempt) state.error = `${state.dirty ? '重新读取失败，管理器内的未保存修改仍保留' : '重新读取失败'}：${message(error)}`;
    }
    finally {
      off?.();
      if (activeReload === attempt) {
        activeReload = undefined;
        await finishBusy(confirmed);
      }
    }
    return confirmed && !state.error ? { restored } : undefined;
  }
  function cancelOpen() {
    managerOpen = false;
    openingPreview = undefined;
  }
  async function prepareOpen() {
    managerOpen = true;
    if (disposed || state.busy || state.dirty || state.conflict || state.draft || state.parametersDraft) return;
    if (useLoadedDisplay() && state.snapshot) return;
    if (!adapter.readLoadedForDisplay) return;
    try {
      // No verified route. Preview the loaded preset without promoting it
      // to a write baseline. A real chat change still invalidates this view.
      const preview = adapter.readLoadedForDisplay();
      if (preview) {
        model.validatePreset(preview.raw); model.group(preview.raw, preview.activeGroupId);
        openingPreview = preview;
        previewEpoch = binding?.state.epoch;
        state.snapshot = null;
        notify();
      }
    } catch (error) {
      if (!state.error) { state.error = message(error); notify(); }
    }
  }
  // The lobby owns the end of the actual turn, including its save. Keep the
  // manager usable while waiting. No timer, extra send or replay of clicks.
  type PendingTurn = { chat: string; name: string; edit?: RoomPresetEdit; writing?: Promise<void>;
    nativeChoice?: (name: string) => Promise<void> };
  let pendingTurn: PendingTurn | undefined;
  function clearTurn() {
    pendingTurn = undefined;
    delete state.nextPreset;
    delete state.savedForTurn;
  }
  const sameTurn = (turn: PendingTurn) => !disposed && pendingTurn === turn && turn.chat === binding?.state.chat.key &&
    adapter.selectedName?.() === turn.name;
  function roomTurn() {
    if (pendingTurn && sameTurn(pendingTurn)) return pendingTurn;
    const room = lobby?.();
    if (!room?.afterPresetTurn || room.hostPresetTurn === false || !binding) return;
    const name = adapter.selectedName?.();
    if (!name) return;
    const turn: PendingTurn = {chat: binding.state.chat.key, name};
    if (!room.afterPresetTurn(async current => {
      try {
        if (turn.writing) await turn.writing;
        if (!current() || !sameTurn(turn)) return;
        if (turn.edit) {
          const updated = await turn.edit.apply(() => current() && sameTurn(turn));
          if (!updated || !sameTurn(turn)) return;
          binding.acceptTurnEdit?.(updated);
          if (state.snapshot?.name === turn.name && !state.dirty && !state.draft && !state.parametersDraft) accept(updated);
        }
        const next = state.nextPreset;
        if (next && current() && sameTurn(turn)) {
          clearTurn();
          if (turn.nativeChoice) await turn.nativeChoice(next);
          else if (state.dirty && binding.selectBehindDraft) await binding.selectBehindDraft(next);
          else await selectNow(next);
        }
      } catch (error) {
        if (!disposed && turn.chat === binding.state.chat.key && (!pendingTurn || pendingTurn === turn)) state.error = message(error);
      } finally {
        if (pendingTurn === turn) clearTurn();
        notify();
      }
    })) return;
    return pendingTurn = turn;
  }
  function saveChanges() {
    if (disposed || state.busy || !state.dirty) return Promise.resolve();
    const turn = adapter.saveForTurn && !binding?.detachedDraft ? roomTurn() : undefined;
    const task = saveEditor(turn);
    if (turn) turn.writing = task;
    else lobby?.()?.trackPresetChange?.(task);
    return task;
  }
  async function saveEditor(turn?: PendingTurn) {
    if (disposed || state.busy || !state.dirty) return;
    if (state.migrationDraft) { state.error = '请先确认或取消迁移对比，再统一保存。'; notify(); return; }
    if (state.conflict) { state.error = '存在外部修改冲突，请重新读取实际状态。未保存内容没有被覆盖。'; notify(); return; }
    let next: RawPreset;
    try { next = editedRaw(); model.validatePreset(next); }
    catch (error) { state.error = message(error); notify(); return; }
    const before = snapshot();
    const separate = binding?.detachedDraft;
    const transferScope = pendingMigrationScope;
    state.busy = true; state.error = ''; refreshEpoch++; notify();
    let confirmed: Snapshot | undefined;
    let transferred = 0;
    const transferBelongsHere = !noticeScope || (transferScope !== undefined && noticeScope() === transferScope);
    try {
      state.recovery = { name: before.name, raw: model.clone(before.raw) };
      const changed = !sameRaw(next, before.raw);
      if (separate && !adapter.matchesDraftSource?.(before)) throw Error('草稿对应的预设已改变，未覆盖。');
      const sources = changed ? migrationSourcesForSave(before.raw, next) : undefined;
      // The new preset can already be live while its chat receipt settles.
      // Use it only for the editor after saving, never to authorize a write to A.
      const liveName = separate && adapter.selectedName?.();
      const applied = separate ? binding?.selectionSnapshot?.() ??
        (liveName && liveName !== before.name ? adapter.captureAppliedPreset?.(liveName) : undefined) : undefined;
      const anchor = applied?.name === before.name && sameRaw(applied.raw, before.raw) ? applied : before;
      let detachedRaw: RawPreset | undefined;
      if (applied && applied.name !== before.name && adapter.saveDetached) {
        const chat = binding?.state.chat.key;
        detachedRaw = changed ? await adapter.saveDetached(before, next,
          () => !disposed && binding?.state.chat.key === chat && adapter.selectedName?.() === applied.name, sources) : before.raw;
        confirmed = applied;
      } else if (changed && turn && adapter.saveForTurn) {
        turn.edit = await adapter.saveForTurn(anchor, next, turn.edit?.original ?? anchor, () => sameTurn(turn), sources);
        confirmed = turn.edit.saved;
        if (sameTurn(turn)) {
          state.savedForTurn = true;
          binding?.acceptTurnEdit?.(confirmed);
        }
      } else confirmed = changed ? await adapter.save(anchor, next, sources) : anchor;
      if (!detachedRaw && (confirmed.name !== before.name || String(confirmed.activeGroupId) !== String(before.activeGroupId)))
        throw Error('保存时酒馆已切换预设，已保留草稿。');
      const savedRaw = detachedRaw ?? confirmed.raw;
      if (disposed) return;
      model.validatePreset(savedRaw); model.group(savedRaw, before.activeGroupId);
      const expectedRaw = changed ? adapter.prepareSave?.(before.name, next) ?? next : next;
      if (!sameRaw(savedRaw, expectedRaw))
        throw Error('保存确认期间酒馆预设被外部修改或切换，未保存内容已保留，请核对实际状态。');
      state.pendingRaw = null; state.draft = null; state.parametersDraft = null; state.dirty = false; state.conflict = false; observed = null;
      state.localRevision++;
      accept(confirmed);
      if (changed) transferred = savedMigrationCount(before.raw, savedRaw);
      clearPendingMigrations();
    } catch (error) {
      if (!disposed) {
        state.error = `保存修改失败：${message(error)}`;
        // Keep the local session on failure. Read actual host state, never issue a
        // compensating write or silently rebase local patches onto another revision.
        if (!separate && !(error instanceof NativePresetSaveRejectedError)) {
          try { const actual = await adapter.read(); if (!disposed) observe(actual); } catch { /* Keep local work and original error. */ }
        }
      }
    } finally { await finishBusy(confirmed); }
    if (transferred && !disposed && transferBelongsHere && (!noticeScope || noticeScope() === transferScope)) notifyCompletedTransfer({
      scope: transferScope, taskId: 'preset-migration:' + newPresetId(), title: '预设条目迁移已保存', detail: `已保存 ${transferred} 个条目`,
    });
  }
  const unsubscribe = adapter.subscribe?.(source => {
    if (source === 'preset') {
      cancelPassive();
      if (openingPreview) { openingPreview = undefined; notify(); }
    }
    if (binding && binding.state.status !== 'ready' && !state.dirty && !state.busy) return;
    // A delayed settings broadcast after typing into a native control must
    // not replace an open editor with a strict directory read. The original
    // receipt still guards the changed fields before and after actual writes.
    if (source && (managerOpen || state.dirty) && !state.busy && !state.conflict && state.snapshot &&
        adapter.keepsOpenEditor?.(state.snapshot)) {
      if (source === 'preset') notify();
      return;
    }
    if (source === 'settings' && !state.busy && !state.conflict && state.snapshot &&
      (!state.error || (binding?.usesBindingBridge && state.snapshot.loadedOnly))) {
      // SETTINGS_UPDATED is also sent for unrelated preferences. A local edit
      // only depends on the source preset and the values it would reapply.
      // The visible view can have a newer runtime receipt than the
      // binding (for example after unbinding the API). Don't turn an unchanged
      // preview or an untouched editor into an implicit directory refresh.
      if ((state.dirty || (managerOpen && state.snapshot.loadedOnly) ||
           binding?.selectionSnapshot?.()?.revision === state.snapshot.revision) && viewStillMatches(state.snapshot)) return;
    }
    if (source === 'settings' && binding?.usesBindingBridge && !managerOpen && !state.busy && !state.dirty && !state.conflict &&
      !state.draft && !state.parametersDraft && !state.migrationDraft) {
      // The binding service independently receives native invalidations. Let
      // opening the inactive view use the current native preview or receipt.
      cancelPassive(); refreshEpoch++;
      if (state.snapshot || openingPreview) {
        state.snapshot = null; openingPreview = undefined; notify();
      }
      return;
    }
    void refresh(true);
  });
  const offBinding = binding?.subscribe(change => {
    if (change === 'switch-chat') clearTurn();
    // A pending re-read is not a submitted save. Drop its ownership now,
    // even if the old host request cannot honor abort immediately.
    if (change === 'switch-chat' && activeReload) {
      activeReload.abort();
      activeReload = undefined;
      state.busy = refreshAfter = forceRefreshAfter = false;
      state.error = '';
    }
    if (change === 'switch-chat' && !state.busy &&
        (state.dirty || state.draft || state.parametersDraft || state.migrationDraft || migration.state.open)) {
      // Only a different native chat abandons uncommitted edits. An operation
      // already submitted keeps its own receipt, cancellation and recovery.
      cancelPassive();
      refreshEpoch++;
      observed = null;
      clearPendingMigrations();
      state.pendingRaw = null; state.draft = null; state.parametersDraft = null; state.migrationDraft = null;
      state.dirty = false; state.conflict = false; state.error = ''; state.localRevision++;
      if (migration.state.open || migration.state.batch) migration.close('discard');
    }
    if (passive && passive.scope !== binding.state.epoch) cancelPassive();
    if (openingPreview && previewEpoch !== binding.state.epoch) {
      openingPreview = undefined;
      if (managerOpen && !state.dirty && !state.busy) void prepareOpen();
    }
    notify();
    if (binding.state.status !== 'ready' || state.busy || state.dirty) return;
    const verified = binding.selectionSnapshot?.();
    if (!state.snapshot || state.snapshot.name !== binding.state.appliedName ||
        (verified && state.snapshot.revision !== verified.revision)) void refreshAfterBinding();
  });
  const migration = createMigrationController(adapter, binding, {
    state, snapshot, accept, raw: currentRaw, revision: () => `${state.snapshot?.revision ?? ''}:${state.localRevision}`,
    notify, dirty: updateDirty, captureChatScope: () => noticeScope?.(), stage: stageMigration,
  });
  function selectNow(name: string) {
    const expected = selectionSnapshot(), applied = binding?.selectionSnapshot?.();
    const preview = loadedPreview();
    if (!state.snapshot && preview && !(applied && viewStillMatches(applied))) {
      const selectLoaded = binding?.prepareLoadedSelection?.(name, preview);
      if (selectLoaded) return runOperation(selectLoaded, null);
      state.error = '当前对话预设尚未确认，请重新读取后再切换。'; notify(); return Promise.resolve();
    }
    // Selection acts on the active chat, not a persisted copy of its body.
    const before = expected?.loadedOnly && viewStillMatches(expected) ? expected
      : applied && expected?.name === applied.name ? applied : expected;
    return run(s => adapter.select(name, s), before, () => readDisplay());
  }
  const controller: ManagerController = {
    state, binding, migration, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }, refresh, saveChanges, cancelChanges,
    prepareOpen, cancelOpen, refreshAfterBinding,
    async reload() { await reload(true); },
    revision() { return `${state.snapshot?.revision ?? ''}:${state.localRevision}`; },
    rows(allCategories = false) {
      const display = binding?.savingSelection ?? state.snapshot ?? loadedPreview();
      if (!display) return [];
      const raw = state.pendingRaw ?? display.raw;
      const rows = model.rowsFor(raw, display.activeGroupId, promptCategories(raw.prompts));
      return allCategories || state.category === '全部' ? rows : rows.filter(r => r.category === state.category);
    },
    categories() {
      const display = binding?.savingSelection ?? state.snapshot ?? loadedPreview();
      if (!display) return ['全部', '未分类'];
      const raw = state.pendingRaw ?? display.raw;
      return ['全部', ...new Set([...promptCategories(raw.prompts).values()].filter(c => !['全部', '未分类'].includes(c))), '未分类'];
    },
    category(name) { state.category = name; notify(); },
    presetSelection,
    loadedPreview,
    previewChoices() {
      const preview = loadedPreview();
      if (state.snapshot || !preview) return undefined;
      const applied = binding?.selectionSnapshot?.();
      if (applied && viewStillMatches(applied)) return undefined;
      return new Set(binding?.previewChoices?.(preview));
    },
    deferNativePreset(name, apply) {
      const turn = roomTurn();
      if (!turn) return false;
      turn.nativeChoice = apply;
      state.nextPreset = name === turn.name ? undefined : name;
      notify();
      return true;
    },
    select(name) {
      if (state.busy && !state.dirty && !state.conflict && !disposed) {
        const applied = binding?.selectWhileSaving?.(name);
        if (applied) return applied;
      }
      if (disposed || state.busy || !cleanRequired()) return Promise.resolve();
      const turn = roomTurn();
      if (turn) {
        turn.nativeChoice = undefined;
        state.nextPreset = name === turn.name ? undefined : name;
        state.error = ''; notify();
        return Promise.resolve();
      }
      const task = selectNow(name);
      lobby?.()?.trackPresetChange?.(task);
      return task;
    },
    async importText(filename, text, scripts, catalogImport) {
      if (!cleanRequired()) return;
      return run(async s => {
        const origin = binding?.state.chat.key;
        let raw = adapter.prepareImport ? await adapter.prepareImport(model.parsePresetJSON(text)) : model.parsePreset(text);
        if (disposed || origin !== binding?.state.chat.key) throw Error('准备文件期间已切换聊天，未导入预设。');
        if (scripts) raw = attachPresetRegex(raw, scripts);
        const maxReply = miemieReplyDefault(raw);
        if (maxReply !== undefined) raw = { ...raw, openai_max_tokens: maxReply };
        return adapter.create(s, model.uniqueName(filename.replace(/\.json$/i, '').trim() || '导入预设', s.names), raw, catalogImport);
      }, undefined, catalogImport ? () => adapter.readForDisplay?.() ?? readActual() : readActual);
    },
    async readBoundRegexCount(name, signal) {
      signal.throwIfAborted();
      const current = state.snapshot;
      if (!(current??loadedPreview()??adapter.listLoadedPresets?.())?.names.includes(name)) return undefined;
      if (name === current?.name) return boundRegexCount(current.raw);
      const source = adapter.readLoadedPresetByName?.(name) ?? await adapter.readPresetByName?.(name, signal);
      signal.throwIfAborted();
      return source ? boundRegexCount(source.raw) : undefined;
    },
    canBindRegex(name) {
      return Boolean(adapter.appendSavedRegex && name!==state.snapshot?.name &&
        name!==adapter.listLoadedPresets?.()?.name || adapter.bindRegex && state.snapshot && !state.dirty && !state.conflict && !state.busy);
    },
    bindRegex(name, scripts) {
      if(adapter.appendSavedRegex && name!==state.snapshot?.name && name!==adapter.listLoadedPresets?.()?.name)
        return adapter.appendSavedRegex(name,scripts);
      return run(s => {
        if (!adapter.bindRegex) throw Error('当前酒馆未提供预设正则绑定能力，可以仅下载文件。');
        return adapter.bindRegex(s, name, scripts);
      });
    },
    async exportText() {
      if (disposed) throw Error('预设管理已关闭。');
      // Match the name shown in the picker, even when the chat file receipt
      // for a newly applied choice is still outstanding. Never export a draft.
      const displayed = binding?.savingSelection ?? loadedPreview() ?? state.snapshot;
      if (adapter.exportSavedPreset) return adapter.exportSavedPreset(displayed?.name);
      const saved = displayed ?? await adapter.read();
      return { name: saved.name, text: JSON.stringify(saved.raw, null, 2) };
    },
    exportRecovery() {
      if (!state.recovery) throw Error('本次运行还没有操作前备份。');
      return { name: `${state.recovery.name} 操作前备份`, text: JSON.stringify(state.recovery.raw, null, 2) };
    },
    copyPreset() { return run(s => adapter.create(s, model.uniqueName(s.name, s.names, true), model.clone(s.raw))); },
    newPreset(name) { return run(async s => {
      const origin = binding?.state.chat.key;
      const raw=adapter.readDefaultPreset?await adapter.readDefaultPreset():model.clone(s.raw);
      if (disposed || origin !== binding?.state.chat.key) throw Error('加载模板期间已切换聊天，未新建预设。');
      return adapter.create(s, model.uniqueName(name, s.names), raw);
    }); },
    renamePreset(name) {
      // The adapter has already reconciled any uncertain write receipt. Show
      // the actual native selection without a second directory download.
      return run(s => adapter.rename(s, name.trim()), undefined, async () => {
        const current = adapter.selectedName?.();
        return current && adapter.captureAppliedPreset ? adapter.captureAppliedPreset(current) : readActual();
      });
    },
    deletePreset() { return run(s => adapter.remove(s)); },
    edit(id) {
      if (disposed || state.busy || state.parametersDraft || migration.state.open || state.migrationDraft) return;
      try {
        const s = snapshot(), raw = currentRaw(), p = model.prompt(raw,id);
        if (!p || !model.editable(p)) throw Error('该条目不可编辑。');
        editIndex = raw.prompts.indexOf(p);
        const values: PromptPatch = {};
        for (const key of editableKeys) if (model.editorValue(key, p[key]))
          (values as Record<string, unknown>)[key] = typeof p[key] === 'object' ? model.clone(p[key]) : p[key];
        state.draft = { id, patch: values, revision: s.revision }; updateDirty(); if (!state.conflict) state.error = ''; notify();
      } catch (error) { state.error = message(error); notify(); }
    },
    draft(patch) {
      if (!state.draft || state.busy) return;
      // Strings are immutable. Copy mutable choices without serializing a
      // long textarea on every input or composition update.
      const dirty = state.dirty;
      const next = { ...state.draft.patch, ...patch };
      if (patch.injection_trigger) next.injection_trigger = model.clone(patch.injection_trigger);
      state.draft.patch = next;
      updateDirty();
      // The open form already owns its current values. The background
      // controls and binding coordinator only need dirty transitions.
      if (dirty !== state.dirty) notify();
    },
    cancelEdit() { if (state.busy) return; state.draft = null; updateDirty(); notify(); },
    async saveEdit() {
      if (disposed || state.busy || !state.draft) return;
      try { const next = editedRaw(); state.draft = null; stage(next); }
      catch (error) { state.error = message(error); notify(); }
    },
    editParameters() {
      if (disposed || state.busy || state.draft || state.parametersDraft || migration.state.open || state.migrationDraft) return;
      try { state.parametersDraft = { patch: {}, revision: snapshot().revision }; notify(); }
      catch (error) { state.error = message(error); notify(); }
    },
    draftParameters(patch) {
      if (state.parametersDraft && !state.busy) {
        state.parametersDraft.patch = { ...state.parametersDraft.patch, ...model.clone(patch) };
        updateDirty(); notify();
      }
    },
    cancelParameters() { if (state.busy) return; state.parametersDraft = null; updateDirty(); notify(); },
    async saveParameters() {
      if (disposed || state.busy || !state.parametersDraft) return;
      try { let next = editedRaw(); next = patchParameters(next, missingParameterDefaults(next)); state.parametersDraft = null; stage(next); }
      catch (error) { state.error = message(error); notify(); }
    },
    addPrompt() { return patch((raw, s) => model.addPrompt(raw, s.activeGroupId, newPresetId())); },
    copyPrompt(id) { return patch((raw, s) => model.copyPrompt(raw, s.activeGroupId, id, newPresetId())); },
    toggle(id) { return patch((raw, s) => model.togglePrompt(raw, s.activeGroupId, id)); },
    detach(id) { return patch((raw, s) => model.detachPrompt(raw, s.activeGroupId, id)); },
    attach(id) { return patch((raw, s) => model.attachPrompt(raw, s.activeGroupId, id)); },
    deletePrompt(id) { return patch((raw, s) => model.deletePrompt(raw, id, s.activeGroupId)); },
    async move(id, beforeId, expectedRevision, results) {
      if (disposed || state.busy) return;
      try {
        const target = snapshot();
        if (controller.revision() !== expectedRevision && !expectedRevision.startsWith(target.revision + ':'))
          throw Error('拖动目标预设已改变，本次排序未提交。');
        // The current group owns the order. Search may narrow its slots, never widen them.
        const visible = controller.rows().filter(row => row.attached && (!results || results.has(row.prompt.identifier)))
          .map(row => row.prompt.identifier);
        const moved=model.movePrompt(currentRaw(),target.activeGroupId,id,beforeId,visible);
        if (moved!==currentRaw()) stage(moved);
      } catch (error) { state.error = message(error); notify(); }
    },
    dispose() {
      cancelOpen(); cancelPassive(); if (disposed) return; activeReload?.abort(); activeReload = undefined; migration.dispose(); disposed = true; refreshEpoch++; offBinding?.(); unsubscribe?.(); adapter.dispose?.(); listeners.clear(); state.draft = null; state.parametersDraft = null; state.migrationDraft = null; state.pendingRaw = null; state.dirty = false; state.recovery = null; observed = null; },
  };
  return controller;
}
