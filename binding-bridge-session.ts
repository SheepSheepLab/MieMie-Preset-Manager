// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { BindingBridgeError, bindingBridgeFilename, createBindingBridgeTransport } from './binding-bridge-transport';
import { createChatBindingRecords } from './binding-bridge-records';
import type { BindingHost } from './chat-binding-host';
import type { SettingsReadScope } from './contracts';
import { parseGlobal, type ChatIdentity } from './preset-binding';
import { createPresetBridgeRegistry } from './preset-bridge-registry';

export function createBindingBridgeSession(windowHost: Window, bindingHost: BindingHost, getRequestHeaders: () => HeadersInit,
  confirmRecreated?: (name: string, scope?: SettingsReadScope) => Promise<boolean>) {
  const host = windowHost as Window & Parameters<typeof bindingBridgeFilename>[0];
  if (!bindingHost.currentNativeChatBindingReceipt || !bindingHost.readLoadedGlobal || !bindingBridgeFilename(host, 'default', 'account')) return undefined;
  const transport = createBindingBridgeTransport(host, getRequestHeaders);
  const chatRecords = createChatBindingRecords(host, transport);
  const registry = createPresetBridgeRegistry(host, transport, () => parseGlobal(bindingHost.readLoadedGlobal?.()) ?? undefined, confirmRecreated);

  async function account(scope: SettingsReadScope) {
    const defaultId = await registry.readDefault(scope);
    return { defaultId, defaultPreset: defaultId ? await registry.findById(defaultId, scope) : undefined };
  }

  type Account = Awaited<ReturnType<typeof account>>;
  type ChatRead = Awaited<ReturnType<typeof chatRecords.read>>;

  // Only reuse reads made by this operation. A subsequent chat visit must
  // still see independent changes from another device.
  async function readBound(scope: SettingsReadScope, createdFor?: Account, observed?: ChatRead) {
    const header = bindingHost.currentNativeChatBindingReceipt?.();
    if (!header) return undefined;
    const current = () => {
      const live = bindingHost.currentNativeChatBindingReceipt?.();
      return scope.isCurrent() && live?.chatKey === header.chatKey && live.integrity === header.integrity;
    };
    const actualScope = { signal: scope.signal, isCurrent: current };
    const [chat, defaultId] = await Promise.all([
      observed ?? chatRecords.read(header, actualScope),
      createdFor ? createdFor.defaultId : registry.readDefault(actualScope),
    ]);
    const targetId = chat.source === 'legacy-foreign' ? undefined : chat.binding?.presetBindingId;
    const [defaultPreset, other] = await Promise.all([
      createdFor ? createdFor.defaultPreset : defaultId ? registry.findById(defaultId, actualScope) : undefined,
      targetId && targetId !== defaultId ? registry.findById(targetId, actualScope) : undefined,
    ]);
    const boundPreset = targetId === defaultId ? defaultPreset : other;
    const target = boundPreset && !boundPreset.removed ? boundPreset : defaultPreset;
    if (!current()) throw new BindingBridgeError('scope', '当前聊天已改变，旧预设绑定检查已停止。');
    return { chatKey: header.chatKey, nativeIntegrity: header.integrity, chat, target, boundPreset, defaultId, defaultPreset };
  }

  function load(scope: SettingsReadScope, createdFor?: Account) {
    return readBound(scope, createdFor);
  }

  async function readSelection(snapshot: NonNullable<Awaited<ReturnType<typeof load>>>, scope: SettingsReadScope) {
    const isCurrent = () => {
      const live = bindingHost.currentNativeChatBindingReceipt?.();
      return scope.isCurrent() && live?.chatKey === snapshot.chatKey && live.integrity === snapshot.nativeIntegrity;
    };
    const header = bindingHost.currentNativeChatBindingReceipt?.();
    if (!header || !isCurrent()) return undefined;
    const chat = await chatRecords.read(header, { signal: scope.signal, isCurrent });
    // An existing chat selection only changes that relation. Refresh its
    // account default only when reconciliation needs the newly observed state.
    if (chat.binding?.presetBindingId !== snapshot.chat.binding?.presetBindingId || chat.binding?.chatKey !== snapshot.chat.binding?.chatKey)
      return readBound({ signal: scope.signal, isCurrent }, undefined, chat);
    return { ...snapshot, chat };
  }

  async function set(snapshot: NonNullable<Awaited<ReturnType<typeof load>>>, name: string, scope: SettingsReadScope,
    verifiedSource?: () => Promise<void>) {
    const isCurrent = () => {
      const live = bindingHost.currentNativeChatBindingReceipt?.();
      return scope.isCurrent() && live?.chatKey === snapshot.chatKey && live.integrity === snapshot.nativeIntegrity;
    };
    const actionScope = { ...scope, isCurrent };
    if (!isCurrent()) throw new BindingBridgeError('scope', '当前聊天已改变，未保存预设绑定。');
    const registered = await registry.register(name, actionScope);
    const chat = await chatRecords.set(snapshot.chat, registered.id, actionScope, verifiedSource);
    const winner = chat.binding?.presetBindingId;
    const applied = winner === registered.id ? registered : winner ? await registry.findById(winner, actionScope) : undefined;
    if (!isCurrent() || !applied || applied.removed) throw new BindingBridgeError('scope', '无法确认当前聊天获胜的预设绑定。');
    return { ...snapshot, chat, boundPreset: applied, target: applied };
  }

  async function setDefault(expected: string | null, name: string, scope: SettingsReadScope) {
    const preset = await registry.register(name, scope);
    await registry.setDefault(expected, preset.id, scope);
    return preset;
  }

  async function moveChat(from: ChatIdentity, to: ChatIdentity,
    receipt: NonNullable<Awaited<ReturnType<NonNullable<BindingHost['verifyNativeRename']>>>>, scope: SettingsReadScope) {
    if (from.kind === 'none' || to.kind === 'none' || from.key === to.key || receipt.chatKey !== to.key) return false;
    const previous = await chatRecords.read({ ...receipt, chatKey: from.key }, scope);
    if (previous.source === 'legacy-foreign') return false;
    if (!previous.binding) return true;
    const target = await registry.findById(previous.binding.presetBindingId, scope);
    const next = await chatRecords.read(receipt, scope);
    if (next.source === 'bridge') {
      // The destination may already be owned by a different device. Its
      // current binding is authoritative once the original file is absent.
      await chatRecords.retire(previous, scope);
      return true;
    }
    if (!target || target.removed) return false;
    await chatRecords.set(next, target.id, scope, async () => {
      if (next.binding?.chatKey !== from.key) throw new BindingBridgeError('conflict', '聊天重命名来源没有有效回执，未继承绑定。');
    });
    await chatRecords.retire(previous, scope);
    return true;
  }

  return { load, readSelection, set, account, setDefault, moveChat, registry };
}

export type BindingBridgeSession = NonNullable<ReturnType<typeof createBindingBridgeSession>>;
