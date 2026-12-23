// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { createIcon, type IconName } from './icons';
import type { PresetTools } from './preset-tools';
import { createParameterPresentation } from './parameter-presentation';
import { createWorkflowActivation } from './workflow-activation';
import { mountWorkflowConnection } from './workflow-connection-view';
import { mountActionCapsule } from './action-capsule';
import { dataObject, isDirectorPrompt, workflowNames, type WorkflowKind, type WorkflowLane, type WorkflowPrompt } from './workflow-settings';
import { installOriginalPanelStyles, mountOriginalPanel, type OriginalPanel, type OriginalPanelBridge, type OriginalPanelChrome } from './workflow-legacy/panels/index.cjs';

const directorLibraries = [['plannings', 'planning'], ['requirements', 'requirement'], ['writers', 'writer']] as const;
const rows = (value: unknown) => Array.isArray(value) ? value.map(dataObject) : [];
const text = (value: unknown) => typeof value === 'string' ? value : '';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function mountWorkflowPanels(panel: HTMLElement, frame: HTMLElement, tools: PresetTools,
  activePreset: () => string | undefined, prepareOpen: () => void,
  createChrome: (label: string, icon: IconName, subtitle: string, back: () => void) => OriginalPanelChrome,
  showError: (error: unknown) => void) {
  const doc = panel.ownerDocument, store = tools.workflows!;
  const host = doc.defaultView as Window & typeof globalThis;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, css = '') => {
    const node = doc.createElement(tag);
    node.className = css;
    return node;
  };
  const entries = el('div', 'mm-preset-settings-entries mm-workflow-entries');
  const layer = el('div', 'mm-modal-layer mm-workflow-layer');
  layer.hidden = true;
  layer.tabIndex = -1;
  panel.append(layer);
  const removeStyles = installOriginalPanelStyles(doc);
  const motionPreference = host.matchMedia('(prefers-reduced-motion: reduce)');
  let connectionView: ReturnType<typeof mountWorkflowConnection> | undefined;
  let session: {
    view: OriginalPanel; preset: string; role?: string; button: HTMLButtonElement;
    motion: ReturnType<typeof createParameterPresentation>; closing: boolean;
  } | undefined;

  function current() {
    const name = activePreset();
    return name && name === tools.presetName() ? name : undefined;
  }
  function set(preset: string, changes: Parameters<PresetTools['setSettings']>[0]) {
    if (current() !== preset) throw Error('当前预设已切换，请重新打开工具。');
    if (!tools.setSettings(changes, preset)) throw Error('浏览器无法保存本次更改。');
    update();
  }
  function bridge(kind: WorkflowKind, preset: string, role: string | undefined): OriginalPanelBridge {
    const prefs = () => tools.settings(preset);
    const report = () => tools.lastReply(preset);
    const diagnostic = () => {
      const reply = report(), trace = tools.workflowDiagnostic?.(kind, preset);
      const sameWorkflow = reply?.workflowStage === kind ||
        (kind === 'director' ? Boolean(reply?.directorAttempts) : Boolean(reply?.polisherAttempts));
      if (!trace && !sameWorkflow) return;
      const status = (sameWorkflow ? reply?.settingIssues?.find(item => item.setting === workflowNames[kind])?.problem ??
        (reply?.workflowResult === 'error' ? reply.failure : undefined) ??
        (reply?.workflowResult === 'canceled' ? '已取消' : reply?.phase ? '请求处理中…' : '请求已完成') : undefined);
      const { request, response, attempt, ...details } = trace?.trace ?? {};
      if (kind === 'director') return { ...details, status, preset, planningRules: trace?.planningRules,
        contextFilter: trace?.contextFilter, expertRequest: request, expertResponse: response, report: trace?.report,
        handoff: trace?.handoff, writerMessages: trace?.writerMessages };
      return { status, processing: trace?.trace ? { ...details, status, attempt, request, response } : undefined,
        outgoing: trace?.outgoing };
    };
    const check = () => {
      if (current() !== preset || tools.workflowRole?.() !== role) throw Error('当前预设或角色已切换，请重新打开工具。');
    };
    const settings = () => {
      const library = store.library();
      if (kind === 'director') {
        const selected = new Set(store.selectedDirector(prefs()).map(item => item.id));
        return { ...Object.fromEntries(directorLibraries.map(([group, lane]) => [group,
          library.filter(item => item.lane === lane).map(({ id, name, content }) => ({ id, name, content, enabled: selected.has(id) }))])) };
      }
      const old = store.rolePreferences(role);
      const selected = store.selectedPolisher(prefs(), role);
      return {
        config: { protectedTags: store.protectedTags() },
        cards: role ? { [role]: { ...old, selectedPromptId: selected?.id ?? null,
          sendOriginal: prefs().sendPolisherOriginal ?? old.sendOriginal === true } } : {},
        library: library.filter(item => !isDirectorPrompt(item)).map(item => ({ id: item.id, mode: item.lane,
          name: item.name, data: { target: item.target ?? '简体中文', rules: item.content } })),
      };
    };
    const replaceVariables: OriginalPanelBridge['replaceVariables'] = value => {
      check();
      if (kind === 'director') {
        const written = directorLibraries.flatMap(([group, lane]) => rows(value[group]).map(item => ({
          id: text(item.id), name: text(item.name).trim() || '未命名要求', content: text(item.content), lane, enabled: item.enabled === true,
        })));
        store.replacePanelLibrary(kind, written);
        const ids = written.filter(item => item.enabled).map(item => item.id);
        if (!same(ids, store.selectedDirector(prefs()).map(item => item.id))) set(preset, { directorPrompts: ids });
        return;
      }
      const next = dataObject(dataObject(value.cards)[role ?? '']);
      const written: WorkflowPrompt[] = rows(value.library).map(item => ({
        id: text(item.id), name: text(item.name), lane: text(item.mode) as WorkflowLane,
        target: text(dataObject(item.data).target), content: text(dataObject(item.data).rules),
      }));
      store.replacePanelLibrary(kind, written);
      store.setProtectedTags(text(dataObject(value.config).protectedTags));
      if (!role) return;
      const old = store.rolePreferences(role), patch: Record<string, unknown> = {};
      for (const field of ['terms', 'prePrompt', 'postPrompt']) {
        if (Object.hasOwn(next, field) && !same(next[field], old[field])) patch[field] = next[field];
      }
      if (Object.keys(patch).length) store.saveRolePreferences(role, patch);
      const selected = text(next.selectedPromptId), previous = store.selectedPolisher(prefs(), role)?.id ?? '';
      if (selected !== previous || (next.selectedPromptId === null && prefs().polisherPrompt))
        set(preset, { polisherPrompt: selected });
    };
    return {
      host, hostLayer: layer,
      connectionTab(page) {
        if (!page) { connectionView?.leave(); return; }
        connectionView ??= mountWorkflowConnection(page, kind, store, check);
        connectionView.refresh();
      },
      preset: () => tools.workflowPreset?.() ?? { prompts: [] },
      card: () => role,
      backup: () => {
        const item = tools.workflowBackup?.();
        return item && { ...item, processed: item.processed ?? (item.expected === item.source ? undefined : item.expected) };
      },
      diagnostic,
      clearDiagnostic: () => tools.clearWorkflowDiagnostic?.(kind),
      importPrompts: data => { check(); return store.importPrompts(data, kind); },
      settings, replaceVariables,
      process: () => tools.processPolisher?.(),
      restore: () => tools.restorePolisher?.(true),
    };
  }

  const controls = (Object.keys(workflowNames) as WorkflowKind[]).map(kind => {
    const icon = kind === 'director' ? 'clapperboard' : 'polish';
    const card = el('div', 'mm-workflow-entry');
    card.dataset.workflow = kind;
    const badge = el('span', 'mm-settings-entry-icon');
    badge.append(createIcon(doc, icon));
    const label = el('span', 'mm-settings-entry-label');
    label.textContent = workflowNames[kind];
    const toggle = el('button', 'mm-toggle mm-workflow-entry-toggle');
    toggle.type = 'button';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', '自动运行' + workflowNames[kind]);
    const canvas = el('canvas', 'mm-workflow-entry-charge');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.hidden = true;
    const motion = createWorkflowActivation(host, kind, card, badge, canvas,
      () => card.isConnected && !panel.hidden && !panel.inert && !frame.inert && !doc.hidden && !motionPreference.matches);
    let presetScope: string | undefined, roleScope: string | undefined, writing = false;
    toggle.onclick = () => {
      const preset = current();
      if (!preset || panel.hidden || panel.inert || frame.inert) return;
      const activate = tools.settings(preset)[kind] !== true;
      writing = true;
      try {
        set(preset, { [kind]: activate });
        if (preset === current() && (tools.settings(preset)[kind] === true) === activate) motion.play(activate);
      } catch (error) { showError(error); }
      finally { writing = false; }
    };
    const open = el('button', 'mm-button mm-workflow-entry-edit');
    open.type = 'button';
    open.setAttribute('aria-label', '编辑' + workflowNames[kind]);
    open.setAttribute('aria-haspopup', 'dialog');
    open.append(badge, label);
    open.onclick = () => {
      const preset = current(), role = tools.workflowRole?.();
      if (!preset || session || panel.hidden || panel.inert || frame.inert) return;
      settleActivations();
      prepareOpen();
      try {
        const view = mountOriginalPanel(kind, bridge(kind, preset, role),
          () => createChrome(workflowNames[kind], icon, preset, () => { close(); }));
        const actions = view.panel.querySelector<HTMLElement>('.mm-tool-dialog-actions')!;
        const tabs = view.panel.querySelector<HTMLElement>('nav.mm-workflow-tabs') ?? undefined;
        view.panel.classList.add('mm-capsule-surface');
        view.panel.append(mountActionCapsule(actions, tabs));
        for (const section of view.panel.querySelectorAll('[role=tabpanel]')) section.classList.add('mm-capsule-scroll');
        for (const footer of view.panel.querySelectorAll<HTMLElement>('.sp-editor-footer,.mt-editor-actions')) {
          const surface = footer.parentElement!;
          surface.classList.add('mm-capsule-surface');
          surface.querySelector('.sp-editor-body,.mt-editor-body')?.classList.add('mm-capsule-scroll');
          footer.querySelector('[data-sp-planning-template-close],[data-template-close]')?.classList.add('mm-dock-back');
          footer.querySelector('[data-sp-planning-close],[data-sp-requirement-close],[data-sp-writer-close]')?.classList.add('mm-secondary');
          surface.append(mountActionCapsule(footer));
        }
        const motion = createParameterPresentation(host, layer, card, 'entry');
        const opened = { view, preset, role, button: open, motion, closing: false };
        session = opened;
        layer.dataset.workflow = kind;
        layer.hidden = false;
        frame.inert = true;
        view.title.focus({ preventScroll: true });
        void motion.run(view.panel, true).then(() => {
          if (session === opened && !opened.closing && doc.activeElement === layer)
            view.title.focus({ preventScroll: true });
        });
      } catch (error) { showError(error); }
    };
    card.append(open, toggle, canvas);
    entries.append(card);
    function paint(preset: string | undefined, role: string | undefined, active: boolean) {
      if (presetScope !== preset || roleScope !== role || (!writing && card.dataset.enabled !== String(active))) motion.settle();
      presetScope = preset;
      roleScope = role;
      open.disabled = toggle.disabled = !preset;
      card.dataset.enabled = String(active);
      toggle.setAttribute('aria-checked', String(active));
      toggle.title = active ? '已启用，点击停用' : '未启用，点击启用';
    }
    return { kind, paint, settle: motion.settle };
  });
  function update() {
    const name = current(), role = tools.workflowRole?.();
    if (session && (session.preset !== name || session.role !== role)) close(false);
    const settings = name ? tools.settings(name) : undefined;
    for (const { kind, paint } of controls) paint(name, role, settings?.[kind] === true);
  }
  function settleActivations() {
    for (const { settle } of controls) settle();
  }
  function reducedMotionChanged() {
    if (motionPreference.matches) settleActivations();
  }
  motionPreference.addEventListener('change', reducedMotionChanged);
  function visibilityChanged() {
    if (doc.hidden) settleActivations();
  }
  doc.addEventListener('visibilitychange', visibilityChanged);
  function close(restoreFocus = true) {
    settleActivations();
    const opened = session;
    if (!opened) return false;
    if (restoreFocus && (opened.closing || opened.view.dismissEditor())) return true;
    connectionView?.leave();
    connectionView = undefined;
    const finish = () => {
      if (session !== opened) return;
      session = undefined;
      opened.motion.dispose();
      opened.view.dispose();
      layer.hidden = true;
      delete layer.dataset.workflow;
      frame.inert = false;
      if (restoreFocus && !panel.hidden && !panel.inert) opened.button.focus({ preventScroll: true });
    };
    if (!restoreFocus) finish();
    else {
      opened.closing = true;
      void opened.motion.run(opened.view.panel, false).then(finish);
    }
    return true;
  }
  layer.addEventListener('click', event => {
    if (event.target === layer || (event.target as HTMLElement | null)?.parentElement === layer) close();
  });
  const unlisten = tools.onReplyChange(() => { update(); session?.view.refresh(); });
  update();
  return {
    entries, close, update,
    finishMotion: reducedMotionChanged,
    get moving() { return Boolean(layer.dataset.parameterMotion); },
    activeSurface: () => session?.view.surface(),
    dispose() {
      unlisten();
      motionPreference.removeEventListener('change', reducedMotionChanged);
      doc.removeEventListener('visibilitychange', visibilityChanged);
      close(false);
      removeStyles();
      layer.remove();
    },
  };
}
