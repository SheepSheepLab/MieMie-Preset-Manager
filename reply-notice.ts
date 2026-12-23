// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

import type { PresetTools } from './preset-tools';
import { replyNoticeGroupStyles, replyNoticeProblemRecordStyles, replyNoticeStyles } from './reply-notice-styles';
import { directorSkipNotice, noticeEvent, replyProblem, type CompletedTransfer, type ReplyNoticeItem,
  type NoticeReplyReport, type ReplyNoticeActions } from './reply-notice-data';
import { advanceReplyWidth, canDisplayReplyEvidence, noticeGateEnabled, projectReplyNoticeState, replyNoticeDependencies, visibleReplyReport,
  type NoticeGate, type ReplyNoticeConfiguration, type ReplyNoticeProgress, type ReplyNoticeState } from './reply-notice-state';
import { createReplyNoticeStore } from './reply-notice-store';
import type { PresetHubNoticeEntry, PresetHubNoticeSource } from './hub-notice';
import { nativeWindowAboveCompactNoticeEvent, nativeWindowLayerEvent, nativeWindowShield } from './window-layer';
import { polisherRedoLabel, polisherViewLabel, renderPolisherControls, renderReplyNoticeCard, renderReplyReading, updateReplyNoticeClock, type ReplyNoticeControls } from './reply-notice-view';

const transferListeners = new Set<(item: CompletedTransfer) => void>();

/** Call after the transfer's write and read-back checks have completed successfully. */
export function notifyCompletedTransfer(item: CompletedTransfer) {
  for (const listener of transferListeners) listener(item);
}

type NoticeTools = Pick<PresetTools, 'lastReply' | 'onReplyChange'> &
  Partial<Pick<PresetTools, 'notificationEnabled' | 'noticeScope' | 'legacyNoticeScope' | 'noticeActions' | 'noticeConfiguration'>>;
type History = { items: ReplyNoticeItem[]; seen: Set<string> };
type TerminalProgress = NonNullable<ReplyNoticeProgress['terminal']>;
type TerminalNotice = {progress: ReplyNoticeProgress; timer: number; result?: ReplyNoticeItem};
const noActions: ReplyNoticeActions = {};
const controlPanel = 'reply-controls';
const importance = { running: 4, success: 1, warning: 3, error: 3 };

export interface ReplyNoticeController {
  setHubNoticeSource(source: PresetHubNoticeSource | null, renew?: () => PresetHubNoticeSource | null): void;
  dispose(): void;
}

export function mountReplyNotice(doc: Document, tools: NoticeTools, icon?: string): ReplyNoticeController {
  const host = doc.defaultView!;
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, name: string) {
    const node = doc.createElement(tag);
    node.className = 'mm-reply-' + name;
    return node;
  }
  const style = doc.createElement('style');
  style.textContent = replyNoticeGroupStyles + replyNoticeStyles;
  doc.head.append(style);

  const standalone = element('section', 'standalone-anchor');
  standalone.classList.add('mm-reply-card', 'mm-reply-capsule');
  standalone.setAttribute('aria-label', '咩咩预设管理通知');
  const compact = element('div', 'capsule-compact');
  const shortcuts = element('div', 'capsule-shortcuts');
  shortcuts.hidden = true;
  const trigger = element('button', 'capsule-state');
  trigger.type = 'button';
  trigger.id = 'mm-reply-status';
  trigger.setAttribute('aria-controls', 'mm-reply-standalone-details');
  const live = element('span', 'announcement');
  live.setAttribute('role', 'status');
  live.setAttribute('aria-atomic', 'true');
  const expanded = element('div', 'capsule-details');
  const expandedApps = element('div', 'capsule-apps');
  expanded.id = 'mm-reply-standalone-details';
  expanded.hidden = true;
  expanded.append(expandedApps);
  compact.append(trigger, shortcuts);
  standalone.append(compact, expanded, live);
  let standaloneOpen = false, standaloneKey: string | undefined, readingKey: string | undefined;
  let announced: string | undefined, shortcutsKey: string | undefined;
  let deferredShortcutFocus: string | undefined;
  const hubCards = new Map<HTMLElement, string | undefined>();
  const hubProblemDetails = new Map<HTMLElement, {id: string; scope?: string}>();
  let ending: TerminalNotice | undefined;
  let meter: {id: string; progress: ReplyNoticeProgress; at: number} | undefined;

  const histories = new Map<string, History>();
  const storageWarning = '浏览器未能保存通知记录。本页仍可查看，刷新后可能丢失。';
  const store = createReplyNoticeStore(() => host.localStorage, () => {
    const toast = (host as Window & { toastr?: { warning(message: string): void } }).toastr;
    if (typeof toast?.warning === 'function') toast.warning(storageWarning);
    else console.warn('[咩咩预设管理]', storageWarning);
  });
  const historySession = host.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
  let storedSequence = 0;
  const previews = new Map<string, number>();
  let history: History | undefined;
  let scope: string | undefined;
  let latest: Readonly<NoticeReplyReport> | undefined;
  let configuration: ReplyNoticeConfiguration = {};
  let configurationKey = '';
  let displayGeneration = 0;
  let active: ReplyNoticeItem | undefined;
  let shown: ReplyNoticeItem | undefined;
  let source: PresetHubNoticeSource | null = null;
  let renewSource: (() => PresetHubNoticeSource | null) | undefined;
  const hubTemporary = new Map<string, { scope?: string; gates: readonly NoticeGate[]; report?: Readonly<NoticeReplyReport> }>();
  let hubTask: { id: string; fingerprint: string; completed: boolean } | undefined;
  let hubPanel: string | undefined;
  let protocolFailed = false;
  let frame: number | undefined;
  let topBar: HTMLElement | undefined;
  let launcher: HTMLElement | undefined;
  let detailsTimer: number | undefined;
  let expireTimer: number | undefined, expireAt = 0, expiring: string | undefined;
  let enabled = false, disposed = false;
  let standalonePopoverLane: 'compact' | 'expanded' | undefined;
  let focusWithin = false, hover = false;
  const resize = typeof host.ResizeObserver === 'function' ? new host.ResizeObserver(schedulePosition) : undefined;
  const launcherChanges = typeof host.MutationObserver === 'function' ? new host.MutationObserver(schedulePosition) : undefined;
  const toastChanges = typeof host.MutationObserver === 'function' ? new host.MutationObserver(schedulePosition) : undefined;
  let avoidFailureToast = false;
  let toastStack: HTMLElement | null | undefined;
  let toastOffset = 0;
  function actualScope() {
    return tools.noticeScope ? tools.noticeScope() : 'default';
  }
  function visibleHistory(item: ReplyNoticeItem) {
    return !item.gates?.some(gate => item.report
      ? !canDisplayReplyEvidence(configuration, item.report, gate) : !noticeGateEnabled(configuration, gate));
  }
  function items() {
    const past = history?.items.filter(visibleHistory) ?? [];
    return active ? [active, ...past] : past;
  }
  function find(id?: string) { return id === undefined ? undefined : items().find(item => item.id === id); }
  function current(id?: string) {
    return !disposed && scope !== undefined && scope === actualScope() &&
      (id === undefined || Boolean(find(id)));
  }
  function currentActions(id?: string) {
    if (!enabled || !current(id)) return noActions;
    if (id !== undefined) {
      const actual = tools.lastReply();
      if (!actual || reportId(actual) !== id) return noActions;
    }
    return tools.noticeActions?.() ?? noActions;
  }
  function canCancel(item?: ReplyNoticeItem) {
    if (!enabled || item?.tone !== 'running' || active?.id !== item.id || !current(item.id)) return false;
    const actual = tools.lastReply();
    return Boolean(actual?.cancelWait && reportId(actual) === item.id);
  }
  function cancel(item?: ReplyNoticeItem) {
    if (canCancel(item)) tools.lastReply()?.cancelWait?.();
  }
  function redoForFailure() {
    if (!latest?.workflowFailure?.beforeWrite) return;
    const actions = currentActions();
    if (!actions.running && actions.redo && actions.redoFailureId === latest.notificationId)
      return actions.mode === 'translate' ? '翻译最后回复' : '重做最后回复';
    return undefined;
  }
  function viewState() {
    const state = projectReplyNoticeState(latest, configuration, Date.now(), redoForFailure());
    if (ending) return { ...state, progress: ending.progress };
    if (!active) return state;
    const now = Date.now();
    const progress = state.progress ?? (latest?.noticeFinal === false && active.report
      ? projectReplyNoticeState(active.report, configuration, now).progress : undefined);
    if (!progress) return state;
    const prior = meter?.id === active.id ? meter : undefined;
    const width = prior ? advanceReplyWidth(prior.progress.width, progress.width, now - prior.at) : progress.width;
    const displayed = { ...progress, width };
    meter = { id: active.id, progress: displayed, at: now };
    return { ...state, progress: displayed };
  }
  function settingsKey(config: ReplyNoticeConfiguration, on: boolean) {
    return JSON.stringify([on, config.epochs, config.director?.enabled, config.polisher?.enabled, config.features]);
  }
  function groupControls(): ReplyNoticeControls {
    const expected = scope, owner = source, id = latest && reportId(latest), version = displayGeneration;
    const isCurrent = () => {
      const report = tools.lastReply();
      return enabled && version === displayGeneration && source === owner && scope === expected && current() &&
        id === (report && reportId(report)) &&
        configurationKey === settingsKey(tools.noticeConfiguration?.() ?? {}, tools.notificationEnabled?.() !== false);
    };
    const actions = currentActions();
    const taskCanCancel = canCancel(active);
    const verifiedActions = () => {
      const actual = isCurrent() && currentActions();
      return actual && actual.active ? actual : noActions;
    };
    return {
      active: Boolean(actions.active), mode: actions.mode, sendOriginal: actions.sendOriginal,
      canSetOriginal: Boolean(actions.setSendOriginal), canRedo: Boolean(actions.redo && !(source && actions.running && taskCanCancel)),
      running: actions.running, displayedOriginal: actions.displayedOriginal,
      canView: Boolean(actions.canViewOriginal && actions.swap), canCancel: taskCanCancel,
      setOriginal(next) {
        if (verifiedActions().setSendOriginal?.(next)) updatePresentation();
      },
      redo() { void verifiedActions().redo?.().catch(() => {}); },
      view() { void verifiedActions().swap?.().catch(() => {}); },
      cancel() { if (isCurrent()) cancel(active); },
    };
  }

  const geometry = doc.documentElement;
  function setGeometry() {
    if (!standalone.isConnected || source) return;
    const bounds = compact.getBoundingClientRect();
    const bottom = bounds.bottom + 'px';
    standalone.style.setProperty('--mm-reply-compact-height', bounds.height + 'px');
    // The local values also cover a Hub present without a usable API2 source.
    geometry.style.setProperty('--mm-preset-local-notif-bottom', bottom);
    geometry.style.setProperty('--mm-preset-local-notif-active', '1');
    if (geometry.dataset.mmNotifOwner === 'hub') return;
    geometry.dataset.mmNotifOwner = 'preset';
    geometry.style.setProperty('--mm-notif-bottom', bottom);
    geometry.style.setProperty('--mm-notif-active', '1');
  }
  function clearGeometry() {
    geometry.style.removeProperty('--mm-preset-local-notif-bottom');
    geometry.style.removeProperty('--mm-preset-local-notif-active');
    if (geometry.dataset.mmNotifOwner !== 'preset') return;
    geometry.style.removeProperty('--mm-notif-bottom');
    geometry.style.removeProperty('--mm-notif-active');
    delete geometry.dataset.mmNotifOwner;
  }
  function setToastOffset(offset: number) {
    if (offset === toastOffset) return;
    toastOffset = offset;
    if (offset) standalone.style.setProperty('--mm-reply-toast-offset', offset + 'px');
    else standalone.style.removeProperty('--mm-reply-toast-offset');
  }
  function stopToastAvoidance() {
    if (toastStack) resize?.unobserve(toastStack);
    toastChanges?.disconnect();
    toastStack = undefined;
    avoidFailureToast = false;
    setToastOffset(0);
  }
  function avoidNativeErrorToast(viewportBottom: number) {
    if (!avoidFailureToast) return;
    const stack = doc.getElementById('toast-container');
    if (stack !== toastStack) {
      if (toastStack) resize?.unobserve(toastStack);
      toastStack = stack;
      toastChanges?.disconnect();
      // Toastr creates its stack on the host body and changes visibility inside it.
      toastChanges?.observe(doc.body, { childList: true });
      if (stack) {
        toastChanges?.observe(stack, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
        resize?.observe(stack);
      }
    }
    if (!stack) { setToastOffset(0); return; }
    const row = compact.getBoundingClientRect();
    const top = row.top - toastOffset, bottom = row.bottom - toastOffset;
    const errors = [...stack.children].filter(node => node.classList.contains('toast-error'))
      .map(node => ({ node, bounds: node.getBoundingClientRect() })).sort((a, b) => a.bounds.top - b.bounds.top);
    let offset = 0;
    for (const { node, bounds } of errors) {
      if (!bounds.height || bounds.right <= row.left || bounds.left >= row.right || bounds.bottom <= top + offset || bounds.top >= bottom + offset) continue;
      const style = host.getComputedStyle(node);
      if (style.visibility !== 'visible' || Number(style.opacity) === 0) continue;
      offset = Math.ceil(bounds.bottom + 8 - top);
    }
    setToastOffset(bottom + offset <= viewportBottom ? offset : 0);
  }
  function position() {
    frame = undefined;
    if (!standalone.isConnected) return;
    const viewport = host.visualViewport;
    const width = viewport?.width ?? host.innerWidth;
    const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
    const toolbar = topBar?.getBoundingClientRect();
    standalone.style.left = left + width / 2 + 'px';
    standalone.style.setProperty('--mm-reply-width', Math.max(0, width - 24) + 'px');
    standalone.style.setProperty('--mm-reply-top', Math.max(top, toolbar?.bottom ?? top + 40) + 'px');
    const viewportBottom = top + (viewport?.height ?? host.innerHeight);
    standalone.style.setProperty('--mm-reply-viewport-bottom', viewportBottom + 'px');
    avoidNativeErrorToast(viewportBottom);
    setGeometry();
    positionExpandedContents();
  }
  function positionExpandedContents() {
    const area = standaloneOpen ? expandedApps.getBoundingClientRect() : undefined;
    const orb = launcher?.getBoundingClientRect();
    let left = 0, right = 0;
    if (area && orb?.width && orb.height && orb.right > area.left && orb.left < area.right &&
        orb.bottom > area.top && orb.top < area.bottom) {
      // Only inset this scrollable content. The capsule and dock keep their
      // existing position and the dock may be on either side.
      if (orb.left + orb.right < area.left + area.right) left = orb.right - area.left;
      else right = area.right - orb.left;
    }
    expandedApps.style.setProperty('--mm-reply-dock-left', Math.ceil(left) + 'px');
    expandedApps.style.setProperty('--mm-reply-dock-right', Math.ceil(right) + 'px');
  }
  function schedulePosition() {
    if (!disposed && standalone.isConnected) frame ??= host.requestAnimationFrame(position);
  }
  function observeHost() {
    const next = doc.getElementById('top-settings-holder') ?? doc.getElementById('top-bar') ?? undefined;
    if (next !== topBar) {
      if (topBar) resize?.unobserve(topBar);
      if (next) resize?.observe(next);
      topBar = next;
    }
    const nextLauncher = doc.querySelector<HTMLElement>('[data-miemie-preset-manager-standalone]') ?? undefined;
    if (nextLauncher === launcher) return;
    if (launcher) {
      resize?.unobserve(launcher);
      launcher.removeEventListener('transitionend', schedulePosition);
    }
    launcherChanges?.disconnect();
    launcher = nextLauncher;
    if (launcher) {
      resize?.observe(launcher);
      launcherChanges?.observe(launcher, {attributes: true});
      launcher.addEventListener('transitionend', schedulePosition);
    }
  }
  function positionNativeLayer(reorder = false) {
    if (!standalone.isConnected || typeof standalone.showPopover !== 'function') return;
    const lifted = standalone.matches(':popover-open');
    const native = doc.querySelector(nativeWindowShield + ':popover-open');
    const hub = doc.getElementById('miemie-hub-shell');
    const hubForeground = hub?.dataset.hubForeground === 'true' && !hub.hasAttribute('data-preset-surface');
    const modal = host.CSS?.supports('selector(:modal)') && doc.querySelector('dialog:modal');
    if (!native || hubForeground) {
      if (lifted) standalone.hidePopover();
      standalone.removeAttribute('popover');
      standalonePopoverLane = undefined;
      return;
    }
    if (modal) return;
    const lane = standaloneOpen ? 'expanded' : 'compact';
    if (!reorder && lifted && standalonePopoverLane === lane) return;
    const focused = doc.activeElement as HTMLElement | null;
    if (lifted) standalone.hidePopover();
    standalone.setAttribute('popover', 'manual');
    try {
      standalone.showPopover();
      standalonePopoverLane = lane;
      if (lane === 'compact') doc.dispatchEvent(new host.Event(nativeWindowAboveCompactNoticeEvent));
    } catch { standalone.removeAttribute('popover'); }
    if (focused?.isConnected && standalone.contains(focused)) focused.focus({preventScroll: true});
  }
  const onNativeLayer = () => positionNativeLayer(true);

  function priority(entries: readonly ReplyNoticeItem[]) {
    return [...entries].sort((a, b) => importance[b.tone] - importance[a.tone] || b.time - a.time);
  }
  function stopExpiration() {
    host.clearTimeout(expireTimer);
    expireTimer = undefined;
    if (expiring !== undefined && previews.has(expiring)) previews.set(expiring, Math.max(0, expireAt - Date.now()));
    expiring = undefined;
  }
  function startExpiration(item?: ReplyNoticeItem) {
    const id = item?.id;
    const ms = id !== undefined && item?.tone === 'success' ? previews.get(id) : undefined;
    if (id === expiring && expireTimer !== undefined && !hover && !focusWithin && !standaloneOpen) return;
    stopExpiration();
    if (ms === undefined || id === undefined || hover || focusWithin || standaloneOpen) return;
    const remaining = previews.get(id) ?? ms;
    expiring = id;
    expireAt = Date.now() + remaining;
    expireTimer = host.setTimeout(() => {
      expireTimer = undefined;
      expiring = undefined;
      previews.delete(id);
      updatePresentation();
    }, remaining);
  }
  function dismissPreview(item = shown) {
    if (!item || item.tone === 'running' || !current(item.id)) return;
    previews.delete(item.id);
    setStandaloneOpen(false);
  }
  function hideFallback() {
    stopExpiration();
    stopToastAvoidance();
    if (!standalone.isConnected) return;
    if (standalone.hasAttribute('popover') && standalone.matches(':popover-open')) standalone.hidePopover();
    standalone.removeAttribute('popover');
    standalonePopoverLane = undefined;
    resize?.unobserve(compact);
    resize?.unobserve(expandedApps);
    standalone.remove();
    clearGeometry();
    hover = false;
    focusWithin = false;
    standaloneOpen = false;
    shown = undefined;
    standaloneKey = undefined;
    readingKey = undefined;
    shortcutsKey = undefined;
    deferredShortcutFocus = undefined;
    announced = undefined;
  }
  function summary(item: ReplyNoticeItem) {
    return item.detail ?? '';
  }
  function matchesCurrentProblem(state: ReplyNoticeState, id: string, detail: string, expectedScope = scope) {
    return Boolean(detail && latest && current() && scope === expectedScope && reportId(latest) === id &&
      (state.problem === detail || state.channels.some(channel => channel.problem?.detail === detail)));
  }
  function renderProblemRecord(entry: PresetHubNoticeEntry, document: Document, id: string, expectedScope?: string) {
    const record = document.createElement('div');
    record.className = 'mm-reply-problem-record';
    const style = document.createElement('style');
    style.textContent = replyNoticeProblemRecordStyles;
    const title = document.createElement('strong');
    title.textContent = entry.title ?? '';
    const detail = document.createElement('p');
    detail.textContent = entry.detail ?? '';
    detail.hidden = matchesCurrentProblem(viewState(), id, detail.textContent, expectedScope);
    hubProblemDetails.set(detail, {id, scope: expectedScope});
    record.append(style, title, detail);
    return record;
  }
  function polisherControlsKey(controls: ReplyNoticeControls) {
    return [displayGeneration, controls.active, controls.mode, controls.sendOriginal, controls.running, controls.displayedOriginal,
      controls.canSetOriginal, controls.canRedo, controls.canView];
  }
  function renderStandaloneShortcuts(controls: ReplyNoticeControls) {
    const fingerprint = JSON.stringify(polisherControlsKey(controls));
    if (shortcutsKey === fingerprint) return;
    const previous = doc.activeElement;
    const focused = shortcuts.contains(previous) ? previous?.id : previous === trigger ? deferredShortcutFocus : undefined;
    shortcuts.hidden = !controls.active;
    if (controls.active) shortcuts.replaceChildren(renderPolisherControls(doc, controls));
    else shortcuts.replaceChildren();
    shortcutsKey = fingerprint;
    const replacement = focused && shortcuts.querySelector<HTMLElement>('#' + host.CSS.escape(focused) + ':not(:disabled)');
    deferredShortcutFocus = controls.active && !replacement ? focused : undefined;
    if (focused) (replacement || trigger).focus({preventScroll: true});
  }
  function groupKey(state: ReplyNoticeState, controls: ReplyNoticeControls) {
    return JSON.stringify([
      latest && reportId(latest), state.phase, state.activeChannel,
      state.progress && [state.progress.title, state.progress.retry, state.progress.waiting, state.progress.terminal?.kind],
      state.channels.map(channel => channel.state === 'running' ? { ...channel, elapsedMs: undefined } : channel),
      state.features, state.problem,
      ...polisherControlsKey(controls), controls.canCancel,
    ]);
  }
  function setStandaloneOpen(open: boolean, restore = false) {
    if (open) {
      const record = shown?.stored;
      if (record && !record.legacy) store.markRead(record.scope, record.id);
    }
    standaloneOpen = open;
    updatePresentation();
    if (restore && trigger.isConnected) trigger.focus({preventScroll: true});
  }
  function renderStandalone(state: ReplyNoticeState, controls: ReplyNoticeControls, key: string) {
    if (!enabled || source) { hideFallback(); return; }
    const item = active ?? priority(items()).find(entry => previews.has(entry.id));
    if (!item && !controls.active) { hideFallback(); return; }
    shown = item;
    const progress = active && item === active ? state.progress : undefined;
    const result = item && !progress ? { title: item.title, summary: summary(item), warning: item.tone !== 'success' } : undefined;
    const latestFailure = result && item?.tone === 'error' && item.report?.noticeFinal && latest && item.id === reportId(latest);
    if (progress?.terminal?.kind === 'failed' || latestFailure) avoidFailureToast = true;
    else stopToastAvoidance();
    const heading = progress?.terminal?.title ?? progress?.title ?? result?.title ?? '润色工具';
    const reading = JSON.stringify([item?.id, Boolean(progress), result?.title, result?.summary]);
    if (readingKey !== reading) {
      trigger.replaceChildren(renderReplyReading(doc, progress, result ?? { title: heading }, icon));
      readingKey = reading;
    }
    trigger.setAttribute('aria-label', `查看本轮状态：${[heading, progress?.retry].filter(Boolean).join('，')}`);
    trigger.setAttribute('aria-expanded', String(standaloneOpen));
    renderStandaloneShortcuts(controls);
    const terminal = progress?.terminal;
    const hasOtherContent = controls.active || ending?.result || items().some(entry => entry !== active && previews.has(entry.id));
    const exit = terminal && terminal.kind !== 'failed';
    if (exit && !hasOtherContent) standalone.dataset.progressExit = terminal.kind;
    else delete standalone.dataset.progressExit;
    if (exit) standalone.style.setProperty('--mm-reply-local-exit', terminal.kind === 'complete' ? 'var(--mm-reply-complete-hold)' : 'var(--mm-reply-cancel-hold)');
    else standalone.style.removeProperty('--mm-reply-local-exit');
    const taskCanCancel = controls.canCancel && !(controls.running && controls.canRedo);
    expanded.hidden = !standaloneOpen;
    const fingerprint = key + reading + String(standaloneOpen);
    if (standaloneKey !== fingerprint) {
      const previous = expandedApps.contains(doc.activeElement) ? (doc.activeElement as HTMLElement | null)?.id : undefined;
      const offset = expandedApps.scrollTop;
      expandedApps.replaceChildren();
      if (standaloneOpen) {
        if (item && result?.summary && !matchesCurrentProblem(state, item.id, result.summary)) {
          const message = element('p', 'result-summary');
          message.textContent = result.summary;
          if (result.warning) message.dataset.warning = '';
          expandedApps.append(message);
        }
        const content = renderReplyNoticeCard(doc, state, {...controls, canCancel: taskCanCancel}, false);
        expandedApps.append(content);
        if (result) {
          const dismiss = element('button', 'button');
          dismiss.type = 'button';
          dismiss.textContent = '清除通知';
          dismiss.onclick = () => dismissPreview(item);
          expandedApps.append(dismiss);
        }
        renderHistory();
      }
      standaloneKey = fingerprint;
      if (previous) (expandedApps.querySelector<HTMLElement>('#' + host.CSS.escape(previous) + ':not(:disabled)') ?? trigger).focus({preventScroll: true});
      expandedApps.scrollTop = offset;
    }
    const announcement = item && !terminal ? [reading, heading, progress?.retry].join(':') : undefined;
    if (announced !== announcement && terminal?.kind !== 'canceled') {
      live.textContent = announcement ? [heading, progress?.retry, result?.summary].filter(Boolean).join('，') : '';
      announced = announcement;
    }
    observeHost();
    if (!standalone.isConnected) {
      doc.body.append(standalone);
      resize?.observe(compact);
      resize?.observe(expandedApps);
      position();
    } else schedulePosition();
    positionNativeLayer();
    updateReplyNoticeClock(standalone, state);
    startExpiration(item);
  }
  function renderHistory() {
    if (!scope || !history) return;
    const visible = (item: ReplyNoticeItem) => item.id !== shown?.id && visibleHistory(item);
    const recent = history.items;
    const records = element('details', 'history');
    const label = element('summary', 'history-label');
    label.textContent = '通知记录';
    records.append(label);
    if (store.hasUnpersisted()) {
      const warning = element('p', 'history-storage-warning');
      warning.textContent = storageWarning;
      records.append(warning);
    }
    const currentScope = scope;
    records.addEventListener('toggle', () => {
      if (!records.open || scope !== currentScope || records.querySelector('ul')) return;
      const list = element('ul', 'history-list');
      const more = element('button', 'history-more');
      more.type = 'button';
      more.textContent = '查看更早记录';
      const storedId = (item: ReplyNoticeItem) => JSON.stringify([item.stored?.scope, item.stored?.id]);
      const known = new Set(recent.map(storedId));
      function* allRows() {
        yield* recent.filter(visible);
        for (const item of storedItems(currentScope)) if (!known.has(storedId(item)) && visible(item)) yield item;
      }
      const rows = allRows();
      let next = rows.next();
      const append = () => {
        for (let index = 0; index < 24 && !next.done; index++) {
          const item = next.value;
          const row = element('li', 'history-row');
          row.textContent = [item.title, summary(item)].filter(Boolean).join(' · ');
          list.append(row);
          next = rows.next();
        }
        if (next.done) more.remove();
        if (!list.childElementCount) {
          const empty = element('li', 'history-row');
          empty.textContent = '暂无通知记录';
          list.append(empty);
        }
      };
      more.addEventListener('click', append);
      records.append(list, more);
      append();
    });
    expandedApps.append(records);
  }

  function groupEntry(entry: PresetHubNoticeEntry, state: ReplyNoticeState, controls: ReplyNoticeControls): PresetHubNoticeEntry {
    const version = displayGeneration, owner = source, id = latest && reportId(latest);
    const actions = [...(entry.actions ?? [])];
    const redoLabel = polisherRedoLabel(controls), viewLabel = polisherViewLabel(controls);
    if (controls.active && controls.canSetOriginal) actions.push({ label: '发送原文', run: () => controls.setOriginal(!controls.sendOriginal) });
    if (controls.active && controls.canRedo) actions.push({ label: redoLabel, run: controls.redo });
    if (controls.active && controls.canView) actions.push({ label: viewLabel, run: controls.view });
    if (controls.canCancel && !actions.some(action => action.label === '取消')) actions.push({ label: '取消', run: controls.cancel });
    return {
      ...entry,
      actions,
      renderExpanded(hubEntry, document) {
        const fragment = document.createDocumentFragment();
        if (!enabled || version !== displayGeneration || owner !== source || !current() || id !== (latest && reportId(latest)))
          return fragment;
        const run = (label: string) => hubEntry.actions?.find(action => action.label === label)?.run();
        const rules = document.createElement('style');
        rules.textContent = replyNoticeGroupStyles;
        fragment.append(rules);
        const content = renderReplyNoticeCard(document, state, {
          ...controls,
          setOriginal() { run('发送原文'); },
          redo() { run(redoLabel); },
          view() { run(viewLabel); },
          cancel() { run('取消'); },
        });
        hubCards.set(content, id);
        fragment.append(content);
        return fragment;
      },
    };
  }
  function runningEntry(item: ReplyNoticeItem, state: ReplyNoticeState, controls: ReplyNoticeControls): PresetHubNoticeEntry {
    const progress = state.progress;
    return groupEntry({
      title: progress?.terminal?.title ?? [progress?.title ?? item.title, progress?.retry].filter(Boolean).join(' · '),
      progress: null,
      renderCompact(_entry, document) {
        const reading = renderReplyReading(document, active?.id === item.id ? viewState().progress ?? progress : progress, undefined, icon);
        const fragment = document.createDocumentFragment();
        const rules = document.createElement('style');
        rules.textContent = replyNoticeGroupStyles;
        hubCards.set(reading, item.id);
        fragment.append(rules, reading);
        return fragment;
      },
    }, state, controls);
  }
  function removeHubTask(owner = source) {
    const task = hubTask;
    hubTask = undefined;
    if (task && owner) owner.removeTask(task.id);
  }
  function syncHub(state: ReplyNoticeState, controls: ReplyNoticeControls, key: string, finished?: ReplyNoticeItem) {
    const owner = source;
    if (!owner) return;
    try {
      if (!enabled) {
        removeHubTask(owner);
        if (hubPanel) owner.removePanel(controlPanel);
        hubPanel = undefined;
        return;
      }
      if (finished) {
        const resultScope = scope;
        const problem = finished.tone !== 'success' && finished.report && finished.detail;
        // Explicit fields stop finishTask inheriting the running card or its controls.
        const entry = {
          title: finished.title,
          detail: summary(finished),
          status: finished.tone === 'success' ? 'success' : finished.tone === 'error' ? 'error' : 'pending',
          progress: null,
          actions: [],
          renderExpanded: problem ? (entry, document) => renderProblemRecord(entry, document, finished.id, resultScope) : undefined,
          renderCompact: undefined,
          renderPreview: undefined,
        } satisfies Parameters<PresetHubNoticeSource['finishTask']>[1];
        let recorded: boolean;
        if (hubTask?.id === finished.id && !hubTask.completed) {
          recorded = owner.finishTask(finished.id, entry);
          hubTask = undefined;
        } else recorded = owner.pushTemporary(finished.id, entry);
        if (recorded) {
          hubTemporary.set(finished.id, { scope, gates: finished.gates ?? [], report: finished.report });
          if (hubTemporary.size > 60) hubTemporary.delete(hubTemporary.keys().next().value!);
        }
      }
      if (active) {
        if (active.id !== hubTask?.id) removeHubTask(owner);
        if (hubPanel) {
          owner.removePanel(controlPanel);
          hubPanel = undefined;
        }
        if (!hubTask || hubTask.fingerprint !== key) {
          if (!owner.upsertTask(active.id, runningEntry(active, state, controls))) throw new Error('inactive notice source');
          hubTask = { id: active.id, fingerprint: key, completed: false };
        }
        if (ending?.progress.terminal?.kind === 'complete' && hubTask && !hubTask.completed) {
          const entry = runningEntry(active, state, controls);
          if (!owner.finishTask(active.id, {...entry, status: 'success'}, {retain: true, notify: false}))
            throw new Error('inactive notice source');
          hubTask = { id: active.id, fingerprint: key, completed: true };
        }
      } else {
        removeHubTask(owner);
        if (hubPanel !== key) {
          if (!owner.upsertPanel(controlPanel, groupEntry({ title: '预设工具状态' }, state, controls)))
            throw new Error('inactive notice source');
          hubPanel = key;
        }
      }
    } catch {
      // Keep the host's request/report listeners operating when the optional source fails.
      loseSource();
    }
  }
  function loseSource() {
    const old = source;
    source = null;
    hubTask = undefined;
    hubPanel = undefined;
    hubTemporary.clear();
    hubCards.clear();
    hubProblemDetails.clear();
    if (old) {
      try { old.dispose(); } catch { /* The runtime also revokes the source on cleanup. */ }
      if (!protocolFailed) console.warn('[咩咩预设管理] Hub 通知来源已失效。');
      protocolFailed = true;
    }
  }
  function clearHubTemporary(on: boolean) {
    const owner = source;
    if (!owner || !hubTemporary.size) return;
    if (!owner.removeTemporary) {
      if (on) return;
      removeHubTask(owner);
      owner.dispose();
      source = renewSource?.() ?? null;
      hubPanel = undefined;
      hubTemporary.clear();
      return;
    }
    for (const [id, entry] of hubTemporary) {
      if (on && entry.gates.every(gate => noticeGateEnabled(configuration, gate) &&
          (entry.scope !== scope || !entry.report || canDisplayReplyEvidence(configuration, entry.report, gate)))) continue;
      owner.removeTemporary(id);
      hubTemporary.delete(id);
    }
  }

  function updateClocks(state: ReplyNoticeState) {
    if (standalone.isConnected) updateReplyNoticeClock(standalone, state);
    for (const [node, id] of hubCards) {
      if (!node.isConnected) hubCards.delete(node);
      else if (id === (latest && reportId(latest))) updateReplyNoticeClock(node, state);
    }
  }
  function updatePresentation(finished?: ReplyNoticeItem) {
    if (disposed) return;
    const state = viewState(), controls = groupControls();
    const key = groupKey(state, controls);
    syncHub(state, controls, key, finished);
    for (const [node, record] of hubProblemDetails) {
      if (!node.isConnected) hubProblemDetails.delete(node);
      else node.hidden = matchesCurrentProblem(state, record.id, node.textContent ?? '', record.scope);
    }
    if (finished && !source) previews.set(finished.id, finished.tone === 'success' ? 3200 : Infinity);
    const localControls = source ? controls : groupControls();
    renderStandalone(state, localControls, groupKey(state, localControls));
    updateClocks(state);
    if (active && (source || standalone.isConnected)) {
      detailsTimer ??= host.setInterval(() => updateClocks(viewState()), 500);
    } else {
      host.clearInterval(detailsTimer);
      detailsTimer = undefined;
    }
  }

  function endTerminal() {
    const pending = ending;
    if (!pending) return;
    host.clearTimeout(pending.timer);
    ending = undefined;
    active = undefined;
    meter = undefined;
    return pending.result;
  }

  function showTerminal(kind: TerminalProgress['kind'], report: Readonly<NoticeReplyReport>, result?: ReplyNoticeItem) {
    if (!active || meter?.id !== active.id) return false;
    const expected = active.id;
    const reading = source ? [...hubCards.keys()].find(node => hubCards.get(node) === expected &&
      node.isConnected && node.matches('.mm-reply-reading[data-progress]')) : trigger;
    const track = reading?.querySelector('.mm-reply-progress');
    const fill = track?.firstElementChild;
    const trackWidth = track?.getBoundingClientRect().width;
    const width = trackWidth && fill ? fill.getBoundingClientRect().width / trackWidth : meter.progress.width;
    const problem = kind === 'failed' ? replyProblem(report, redoForFailure()) : undefined;
    const terminal: TerminalProgress = { kind, startedAt: Date.now(),
      title: kind === 'complete' ? '已完成' : problem?.title,
      detail: problem?.httpStatus ? `接口返回 HTTP ${problem.httpStatus}` : undefined };
    const reduced = host.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Hub animates after removing the task. The standalone shell fades before it is removed.
    const hold = kind === 'complete' ? (reduced ? 1020 : 1280) : kind === 'canceled' ? (reduced ? 140 : 220) : (reduced ? 420 : 640);
    const duration = () => hold + (source || kind === 'failed' ? 0 : reduced ? 120 : 220);
    const startedAt = host.performance.now();
    const finish = () => {
      if (ending !== pending) return;
      if (!current(expected) || tools.notificationEnabled?.() === false) { refresh(); return; }
      const remaining = duration() - (host.performance.now() - startedAt);
      if (remaining > 1) pending.timer = host.setTimeout(finish, remaining);
      else updatePresentation(endTerminal());
    };
    active = { ...active, report, tone: kind === 'failed' ? 'error' : 'success' };
    const pending: TerminalNotice = {
      progress: { ...meter.progress, width, overrun: false, terminal },
      result,
      timer: host.setTimeout(finish, duration()),
    };
    ending = pending;
    return true;
  }

  function remember(key: string, content: Omit<ReplyNoticeItem, 'time'>) {
    if (!history || history.seen.has(key)) return undefined;
    history.seen.add(key);
    if (history.seen.size > 120) history.seen.delete(history.seen.values().next().value!);
    const result: ReplyNoticeItem = { ...content, time: Date.now() };
    if (scope) {
      const id = historySession + ':' + result.id;
      result.stored = { scope, id };
      const detail = summary(result);
      store.add(scope, { taskId: id, title: result.title, detail,
        kind: result.tone === 'success' ? 'success' : 'failure' });
    }
    history.items.unshift(result);
    if (history.items.length > 24) {
      const removed = history.items.pop()!;
      previews.delete(removed.id);
    }
    return result;
  }
  function reportId(report: Readonly<NoticeReplyReport>) {
    // The caller assigns a private sequence number per execution. Host IDs and scope
    // values never enter the notification payload.
    return report.notificationId === undefined ? undefined : 'reply-' + report.notificationId;
  }
  function* storedItems(key: string): Generator<ReplyNoticeItem> {
    const oldChat = tools.legacyNoticeScope?.();
    const keys = oldChat && oldChat !== key ? [key, oldChat] : [key];
    for (const { scope: savedScope, item } of store.ordered(keys)) {
      if (item.deleted) continue;
      yield {
        id: 'saved-' + ++storedSequence,
        title: item.title, detail: item.detail,
        tone: item.kind === 'failure' ? 'warning' : 'success',
        gates: item.title === '本轮回复已恢复' ? ['autoRetry'] :
          /^(?:故事导演|导演规划|本轮已跳过故事导演)/.test(item.title) ? ['director'] : /^(?:润色|翻译)/.test(item.title) ? ['polisher'] : undefined,
        time: item.at,
        stored: { scope: savedScope, id: item.taskId, legacy: savedScope !== key },
      };
    }
  }
  function refresh() {
    if (disposed) return;
    const nextScope = actualScope();
    const prior = latest && reportId(latest);
    const nextReport = nextScope === undefined ? undefined : tools.lastReply();
    const id = nextReport && reportId(nextReport);
    const nextEnabled = nextScope !== undefined && tools.notificationEnabled?.() !== false;
    configuration = tools.noticeConfiguration?.() ?? {};
    const nextKey = settingsKey(configuration, nextEnabled);
    const settingsChanged = nextKey !== configurationKey;
    if (settingsChanged || nextScope !== scope || prior !== id) {
      displayGeneration++;
    }
    configurationKey = nextKey;
    if (nextScope !== scope) {
      endTerminal();
      meter = undefined;
      try {
        removeHubTask();
        if (hubPanel) source?.removePanel(controlPanel);
      } catch { loseSource(); }
      hubPanel = undefined;
      active = undefined;
      standaloneOpen = false;
      standaloneKey = undefined;
      deferredShortcutFocus = undefined;
      previews.clear();
      scope = nextScope;
      history = scope === undefined ? undefined : histories.get(scope);
      if (scope !== undefined && !history) {
        history = { items: [], seen: new Set() };
        histories.set(scope, history);
        if (histories.size > 24) histories.delete(histories.keys().next().value!);
      }
    }
    enabled = nextEnabled;
    if (!enabled) {
      previews.clear();
    }
    if (settingsChanged) {
      try { clearHubTemporary(enabled); } catch { loseSource(); }
      for (const item of history?.items ?? []) if (!visibleHistory(item)) previews.delete(item.id);
    }
    latest = nextReport;
    const report = enabled ? visibleReplyReport(latest, configuration) : undefined;
    const canceled = report?.outcome === 'canceled' || report?.workflowResult === 'canceled';
    if (ending && active?.id === id && report && (!ending.result || visibleHistory(ending.result))) {
      updatePresentation();
      return;
    }
    const deferred = endTerminal();
    const progress = report && !report.noticeFinal && projectReplyNoticeState(latest, configuration).progress;
    if (report && id && !canceled && (progress || !report.noticeFinal && active?.id === id)) {
      if (progress) active = { id, title: progress.title, tone: 'running', time: active?.id === id ? active.time : Date.now(), report };
      updatePresentation(deferred);
      return;
    }
    const event = report && noticeEvent(report, canDisplayReplyEvidence(configuration, report, 'autoRetry'), redoForFailure());
    if (event && id && report && event.title !== '本轮已跳过故事导演') {
      const skipped = directorSkipNotice(report);
      // Show just one terminal animation. Preserve both independent diagnoses in history.
      if (skipped) remember(id + '-director', { ...skipped, id: id + '-director', gates: ['director'] });
    }
    const result = event && id && report ? remember(id, {
      ...event, id, report, gates: replyNoticeDependencies(report, event.title),
    }) : undefined;
    const complete = report?.workflowStage ? report.workflowResult === 'complete' : report?.outcome === 'complete';
    const terminal = canceled ? 'canceled' : event?.tone === 'error' ? 'failed' : complete ? 'complete' : undefined;
    if (terminal && report?.noticeFinal && id && active?.id === id && showTerminal(terminal, report, result)) {
      updatePresentation(deferred);
    } else {
      active = undefined;
      meter = undefined;
      updatePresentation(result ?? (enabled && deferred && visibleHistory(deferred) ? deferred : undefined));
    }
  }
  let transferSequence = 0;
  const transfer = (item: CompletedTransfer) => {
    refresh();
    if (!enabled || !current() || (item.scope !== undefined && item.scope !== scope)) return;
    const id = 'transfer-' + ++transferSequence;
    const detail = /^已保存 \d+ 个条目$/.test(item.detail ?? '') ? item.detail : '迁移内容已保存。';
    const result = remember(item.taskId, { id, title: '预设条目迁移已保存', detail, tone: 'success' });
    if (result) updatePresentation(result);
  };

  trigger.onclick = () => {
    deferredShortcutFocus = undefined;
    // Pointer clicks on Safari do not focus a button automatically.
    trigger.focus({preventScroll: true});
    setStandaloneOpen(!standaloneOpen);
  };
  standalone.addEventListener('mouseenter', () => { hover = true; startExpiration(shown); });
  standalone.addEventListener('mouseleave', () => { hover = false; startExpiration(shown); });
  standalone.addEventListener('focusin', () => { focusWithin = true; startExpiration(shown); });
  standalone.addEventListener('focusout', event => {
    if (standalone.contains(event.relatedTarget as Node | null)) return;
    focusWithin = false;
    startExpiration(shown);
  });
  function outsideStandalone(event: PointerEvent) {
    if (event.composedPath().includes(standalone)) return;
    deferredShortcutFocus = undefined;
    if (standaloneOpen) setStandaloneOpen(false);
  }
  function onEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !standaloneOpen || event.defaultPrevented || event.isComposing ||
        event.keyCode === 229 || event.composedPath().some(entry =>
          (entry as Element).matches?.('dialog[open], [aria-modal="true"]'))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) setStandaloneOpen(false, Boolean(doc.activeElement && standalone.contains(doc.activeElement)));
  }
  host.addEventListener('resize', schedulePosition);
  host.visualViewport?.addEventListener('resize', schedulePosition);
  host.visualViewport?.addEventListener('scroll', schedulePosition);
  doc.addEventListener(nativeWindowLayerEvent, onNativeLayer);
  doc.addEventListener('miemie:hub-foreground', onNativeLayer);
  doc.addEventListener('close', onNativeLayer, true);
  doc.addEventListener('pointerdown', outsideStandalone, true);
  doc.addEventListener('keydown', onEscape, true);
  const unsubscribe = tools.onReplyChange(refresh);
  transferListeners.add(transfer);
  refresh();
  return {
    setHubNoticeSource(next, renew) {
      if (disposed || source === next) return;
      const old = source;
      try {
        removeHubTask(old);
        if (hubPanel) old?.removePanel(controlPanel);
      } catch { /* The old session may already be disposed. */ }
      hubPanel = undefined;
      hubTemporary.clear();
      hubCards.clear();
      hubProblemDetails.clear();
      source = next;
      renewSource = renew;
      protocolFailed = false;
      const carriedResult = endTerminal();
      hideFallback();
      updatePresentation(carriedResult);
      if (next) {
        const unresolved = (history?.items ?? []).filter(item => item.tone !== 'success' && previews.has(item.id) && visibleHistory(item));
        for (const item of unresolved.reverse()) {
          updatePresentation(item);
          if (source === next) previews.delete(item.id);
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      transferListeners.delete(transfer);
      endTerminal();
      host.clearInterval(detailsTimer);
      hideFallback();
      hubCards.clear();
      hubProblemDetails.clear();
      try {
        removeHubTask();
        if (hubPanel) source?.removePanel(controlPanel);
      } catch { /* The runtime releases its lease independently. */ }
      source = null;
      resize?.disconnect();
      launcherChanges?.disconnect();
      launcher?.removeEventListener('transitionend', schedulePosition);
      if (frame !== undefined) host.cancelAnimationFrame(frame);
      host.removeEventListener('resize', schedulePosition);
      host.visualViewport?.removeEventListener('resize', schedulePosition);
      host.visualViewport?.removeEventListener('scroll', schedulePosition);
      doc.removeEventListener(nativeWindowLayerEvent, onNativeLayer);
      doc.removeEventListener('miemie:hub-foreground', onNativeLayer);
      doc.removeEventListener('close', onNativeLayer, true);
      doc.removeEventListener('pointerdown', outsideStandalone, true);
      doc.removeEventListener('keydown', onEscape, true);
      style.remove();
      histories.clear();
      previews.clear();
    },
  };
}
