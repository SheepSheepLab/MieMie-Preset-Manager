// Copyright (C) 2026 louisSSR
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

import { createSTAdapter } from './st-adapter';
import { createController } from './controller';
import { createManagerView } from './ui';
import { disposeObsidianCapsules } from './capsule-optics';
import { ICON } from './product-icon';
import { startDualMode } from './dual-mode';
import type { ManagerController, ManagerView, PresetAdapter } from './contracts';
import { createBindingHost } from './chat-binding-host';
import { createBindingBridgeSession } from './binding-bridge-session';
import { createPresetBinding, type PresetBindingService } from './chat-preset-coordinator';
import { createPresetTools, type PresetTools } from './preset-tools';
import { mountPendingPresetSend } from './pending-preset-send';
import { mountReplyNotice, type ReplyNoticeController } from './reply-notice';
import type { WorkflowBridge } from './workflow-settings';

declare const $: (callback: () => void) => void;
declare const getVariables: NonNullable<WorkflowBridge['getVariables']>;
declare const getPreset: NonNullable<WorkflowBridge['getPreset']>;
declare const refreshOneMessage: NonNullable<WorkflowBridge['refreshOneMessage']>;
declare const setChatMessages: NonNullable<WorkflowBridge['setChatMessages']>;
declare const formatAsTavernRegexedString: (text: string, source: 'ai_output', destination: 'prompt', options: { depth: number }) => string;
/** Tavern Helper script iframe: all product DOM belongs to the host document. */
function startPresetManager() {
  const host = window.parent as Window & Record<string, any>;
  if (host.__MieMiePresetManagerSource && !host.__MieMiePresetManagerSource.disposed) return;
  let dual: ReturnType<typeof startDualMode>;
  function startupFailure(error: unknown) {
    void dual.dispose();
    const message = error instanceof Error ? error.message : '初始化失败。';
    const notice = host.document.createElement('div');
    notice.style.cssText = 'position:fixed;right:16px;bottom:100px;z-index:2147483000;max-width:340px;padding:16px;background:#291932;color:#fff;border:1px solid #dfc4fa;border-radius:16px;font:14px system-ui';
    notice.textContent = `咩咩预设管理：${message}`;
    const close = host.document.createElement('button');
    close.textContent = '关闭';
    close.onclick = () => notice.remove();
    notice.append(close);
    host.document.documentElement.append(notice);
  }
  dual = startDualMode(host, window, async signal => {
    let controller: ManagerController | undefined, view: ManagerView | undefined, adapter: PresetAdapter | undefined;
    let binding: PresetBindingService | undefined, offWork: (() => void) | undefined;
    let releasePicker: (() => void) | undefined;
    let tools: PresetTools | undefined, notice: ReplyNoticeController | undefined;
    const pendingSend = mountPendingPresetSend(host.document);
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      signal.removeEventListener('abort', dispose);
      offWork?.();
      releasePicker?.();
      pendingSend.dispose();
      notice?.dispose();
      view?.dispose();
      disposeObsidianCapsules(host.document);
      tools?.dispose();
      binding?.dispose();
      if (controller) controller.dispose();
      else adapter?.dispose?.();
    };
    signal.addEventListener('abort', dispose, {once:true});
    try {
      adapter = await createSTAdapter(host, {
        rename: (oldName, newName) => tools?.renameSettings(oldName, newName),
        remove: name => tools?.deleteSettings(name),
      });
      if (disposed) {
        adapter.dispose?.();
        throw signal.reason;
      }
      const bindingHost = createBindingHost(host, message => tools?.notify(message, 'error', [{
        setting: '对话预设', problem: message, solution: '', blocking: true, noticeFact: 'binding',
      }], 'binding'), { observeNativeBindingHeaders: true, showPendingSendCancel: pendingSend.show });
      const inspectDirectory = adapter.directory;
      const bridge = createBindingBridgeSession(host, bindingHost, () => host.SillyTavern.getContext().getRequestHeaders(),
        async (name, scope) => (await inspectDirectory?.(scope))?.supported.includes(name) === true);
      binding = createPresetBinding(adapter, bindingHost, () => controller?.state ?? { dirty: false, busy: false }, bridge);
      tools = createPresetTools(host, {
        getVariables: typeof getVariables === 'function' ? getVariables : undefined,
        getPreset: typeof getPreset === 'function' ? getPreset : undefined,
        setChatMessages: typeof setChatMessages === 'function' ? setChatMessages : undefined,
        refreshOneMessage: typeof refreshOneMessage === 'function' ? refreshOneMessage : undefined,
        saveReply: bindingHost.saveReply,
        readChatFile: signal => bindingHost.readCurrentChatFile(signal),
        formatMessage: typeof formatAsTavernRegexedString === 'function' ?
          (text, depth) => formatAsTavernRegexedString(text, 'ai_output', 'prompt', { depth }) : undefined,
      });
      notice = mountReplyNotice(host.document, tools, ICON);
      controller = createController(binding.adapter, binding, tools.noticeScope, () => host.__miemieMultiplayerLobbyV1);
      // ST sets the selected name before OAI_PRESET_CHANGED_BEFORE, and applies
      // the remaining fields even if that event rejects. Defer the actual
      // dropdown gesture at its source, only inside this host's live turn.
      const picker = host.document.querySelector<HTMLSelectElement>('#settings_preset_openai');
      if (picker) {
        const deferChoice = (event: Event) => {
          if (event.target !== picker || !host.__miemieMultiplayerLobbyV1?.hostPresetTurn) return;
          const ctx = host.SillyTavern.getContext();
          const previous = ctx.chatCompletionSettings?.preset_settings_openai;
          const name = picker.selectedOptions[0]?.textContent;
          if (!previous || !name || previous === name) return;
          const presets = ctx.getPresetManager('openai');
          const original = presets.findPreset(previous);
          if (original == null) return;
          const chosen = picker.value;
          picker.value = original;
          const accepted = controller?.deferNativePreset?.(name, async next => {
            const target = presets.findPreset(next);
            if (target == null) throw Error(`「${next}」已被删除或改名，本次没有切换预设。`);
            presets.selectPreset(target);
            await bindingHost.waitNativeIdle();
          });
          if (accepted) event.stopImmediatePropagation();
          else picker.value = chosen;
        };
        picker.addEventListener('change', deferChoice, true);
        releasePicker = () => picker.removeEventListener('change', deferChoice, true);
      }
      offWork = controller.subscribe(() => binding?.workChanged());
      view = createManagerView(host, controller, tools);
      const manager = controller;
      void binding.start().then(() => {
        if (!disposed) return manager.refreshAfterBinding?.() ?? manager.refresh();
        return undefined;
      }).catch(error => { if (!disposed) startupFailure(error); });
      return {view, setHubNoticeSource(next, renew) {
        notice!.setHubNoticeSource(next, renew);
        pendingSend.setSource(next);
      }, dispose};
    } catch (error) {
      if (!disposed) startupFailure(error);
      dispose();
      throw error;
    }
  });
}

// Tavern Helper can load our script before its optional iframe libraries.
// Keep its normal ready hook when present. Native readiness is sufficient.
if (typeof $ === 'function') $(startPresetManager);
else if (document.readyState !== 'loading') startPresetManager();
else {
  const cancel = () => document.removeEventListener('DOMContentLoaded', ready);
  function ready() {
    window.removeEventListener('pagehide', cancel);
    startPresetManager();
  }
  document.addEventListener('DOMContentLoaded', ready, { once: true });
  window.addEventListener('pagehide', cancel, { once: true });
}
