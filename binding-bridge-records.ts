// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { BindingBridgeError, bindingBridgeFilename, type createBindingBridgeTransport } from './binding-bridge-transport';
import type { SettingsReadScope } from './contracts';
import { object, parseChat, type ChatBinding } from './preset-binding';
import { newPresetId } from './preset-id';
import type { NativeChatBindingReceipt } from './native-chat-binding-receipt';

type ChatRecord = { schemaVersion: 3; kind: 'chat'; chatKey: string; nativeIntegrity: string; presetBindingId: string; changeId: string; retired?: true };
type ChatRead = {
  source: 'bridge' | 'legacy' | 'legacy-foreign' | 'unbound';
  binding: ChatBinding | null;
  writeOutcome?: 'saved' | 'superseded';
};

const isId = (value: unknown): value is string => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[48][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

function parseRecord(value: unknown, key: string, integrity: string): ChatRecord {
  if (!object(value) || value.schemaVersion !== 3 || value.kind !== 'chat' || value.chatKey !== key || value.nativeIntegrity !== integrity
    || !isId(value.presetBindingId) || !isId(value.changeId) || (value.retired !== undefined && value.retired !== true)) {
    throw new BindingBridgeError('format', '保存的预设绑定与当前对话不一致。');
  }
  return { ...value, schemaVersion: 3, kind: 'chat', chatKey: key, nativeIntegrity: integrity,
    presetBindingId: value.presetBindingId, changeId: value.changeId };
}

export function createChatBindingRecords(host: Parameters<typeof bindingBridgeFilename>[0],
  transport: ReturnType<typeof createBindingBridgeTransport>) {
  const receipts = new WeakMap<ChatRead, { name: string; key: string; integrity: string; value?: ChatRecord; binding: ChatBinding | null }>();

  function observed(name: string, key: string, integrity: string, value: ChatRecord | undefined,
    legacy?: ChatBinding | null, writeOutcome?: ChatRead['writeOutcome']): ChatRead {
    const binding: ChatBinding | null = value ? value.retired ? null : { schemaVersion: 2, chatKey: key, presetBindingId: value.presetBindingId } : legacy ?? null;
    const source = value && !value.retired ? 'bridge' : !binding ? 'unbound' : binding.chatKey === key ? 'legacy' : 'legacy-foreign';
    const result: ChatRead = { source, binding: structuredClone(binding), writeOutcome };
    receipts.set(result, { name, key, integrity, value, binding });
    return result;
  }

  async function read(header: NativeChatBindingReceipt, scope?: SettingsReadScope): Promise<ChatRead> {
    const { chatKey: key, integrity, legacyBinding } = header;
    if (!key || key === 'none' || !integrity) throw new BindingBridgeError('format', '对话文件身份尚未确认。');
    const name = bindingBridgeFilename(host, 'chat', JSON.stringify([key, integrity]));
    if (!name) throw new BindingBridgeError('format', '当前酒馆未提供预设绑定文件所需的原生能力。');
    const value = await transport.read(name, scope);
    return value === undefined ? observed(name, key, integrity, undefined, parseChat(legacyBinding))
      : observed(name, key, integrity, parseRecord(value, key, integrity));
  }

  async function set(previous: ChatRead, id: string, scope?: SettingsReadScope,
    verifiedSource?: () => Promise<void>): Promise<ChatRead> {
    const receipt = receipts.get(previous);
    if (!receipt || !isId(id)) throw new BindingBridgeError('format', '没有核对过这份聊天绑定。');
    scope?.signal?.throwIfAborted();
    if (scope?.isCurrent() === false) throw new BindingBridgeError('scope', '当前聊天已改变。');
    const { name, key, integrity, binding, value } = receipt;
    if (binding && binding.chatKey !== key) {
      if (!verifiedSource) throw new BindingBridgeError('conflict', '需要确认对话来源，不能继承旧对话的绑定。');
      await verifiedSource();
    } else if (binding?.presetBindingId === id) return previous;
    const next: ChatRecord = { ...value, schemaVersion: 3, kind: 'chat', chatKey: key, nativeIntegrity: integrity,
      presetBindingId: id, changeId: newPresetId() };
    delete next.retired;
    try { await transport.save(name, value, next, scope); }
    catch (error) {
      if (!(error instanceof BindingBridgeError) || error.kind !== 'superseded' || scope?.signal?.aborted || scope?.isCurrent() === false) throw error;
      const winner = parseRecord(error.observed, key, integrity);
      return observed(name, key, integrity, winner, undefined, 'superseded');
    }
    return observed(name, key, integrity, next, undefined, 'saved');
  }

  async function retire(previous: ChatRead, scope?: SettingsReadScope) {
    const receipt = receipts.get(previous);
    if (!receipt || !receipt.binding || receipt.binding.chatKey !== receipt.key) return;
    const { name, key, integrity, binding, value } = receipt;
    if (value?.retired) return;
    await transport.save(name, value, { ...value, schemaVersion: 3, kind: 'chat', chatKey: key, nativeIntegrity: integrity,
      presetBindingId: binding.presetBindingId, changeId: newPresetId(), retired: true }, scope);
  }

  return { read, set, retire };
}
