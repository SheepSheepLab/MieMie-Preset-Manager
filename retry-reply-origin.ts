// SPDX-License-Identifier: GPL-3.0-or-later
import { replyPacketHasContent, replyProblemPacket } from './reply-reliability';

type Data = Record<string, unknown>;
const data = (v: unknown): Data => v && typeof v === 'object' ? v as Data : {};
const rows = (v: unknown): Data[] => Array.isArray(v) ? v.map(data) : [];
export interface RetryOrigin {
  source: string;
  model: string;
  valid(): boolean;
  signature?: string;
  tools: Map<string,string>;
  hasTools?: boolean;
}
export function captureRetryOrigin(origin: RetryOrigin, packet: Data) {
  if (replyProblemPacket(packet)) return false;
  const candidate = rows(packet.candidates)[0];
  const parts = rows(data(candidate?.content ?? packet.responseContent).parts);
  for (const part of parts) {
    const call = data(part.functionCall);
    if (part.functionCall) origin.hasTools = true;
    if (typeof part.thoughtSignature !== 'string' || !part.thoughtSignature) continue;
    if (typeof part.text === 'string') origin.signature = part.thoughtSignature;
    if (typeof call.id === 'string') origin.tools.set(call.id,part.thoughtSignature);
  }
  const choice = rows(packet.choices)[0];
  const message = data(choice?.delta ?? choice?.message);
  for (const field of rows(message.reasoning_details)) {
    if (field.type !== 'reasoning.encrypted' || typeof field.data !== 'string' || !field.data) continue;
    if (typeof field.id === 'string') origin.tools.set(field.id,field.data);
    if (typeof field.id !== 'string' || !/^(?:tool_|call_)/.test(field.id)) origin.signature = field.data;
  }
  origin.hasTools ||= !!rows(message.tool_calls).length || data(packet.content_block).type === 'tool_use' ||
    data(packet.delta).type === 'input_json_delta' || rows(packet.content).some(p => p.type === 'tool_use');
  return !!(origin.hasTools || origin.signature || replyPacketHasContent(packet));
}

interface NativeMessage {
  mes?: string; is_user?: boolean; is_system?: boolean; swipe_id?: number;
  extra?: Record<string,unknown>; swipe_info?: { extra?: Record<string,unknown> }[];
}
// Created from the same native generation's CHAT_COMPLETION_SETTINGS_READY event.
// Native MESSAGE_RECEIVED and TOOL_CALLS_PERFORMED fire inside saveReply/ToolManager's
// write transaction. Let that operation save this metadata with the new message.
export function bindRetryOrigin(chat: NativeMessage[], type: unknown, historyEnd?: number) {
  const editing = type === 'continue' || type === 'swipe';
  const index = editing ? chat.length - 1 : type === 'regenerate' && historyEnd !== undefined ? historyEnd : chat.length;
  const anchor = chat[index-1], previous = chat[index], oldText = previous?.mes, oldSwipe = previous?.swipe_id;
  let origin: RetryOrigin | undefined, assistant: NativeMessage | undefined, toolWritten = false;
  function apply(extra: Data, tool = false) {
    if (!origin) return;
    extra.api = origin.source;
    extra.model = origin.model;
    if (!tool && origin.signature) extra.reasoning_signature = origin.signature;
  }
  return {
    select(next?: RetryOrigin) { origin = next; },
    received(id: number, kind: unknown) {
      if (!origin?.valid() || index < 0 || id !== index || chat[index-1] !== anchor || ['quiet','impersonate'].includes(String(type)) ||
          kind === 'first_message') return;
      const msg = chat[id];
      if (!msg || msg.is_user || msg.is_system || !msg.mes?.trim() || msg.mes.trim() === '...' || !msg.extra) return;
      if (editing && (msg !== previous || msg.mes === oldText && msg.swipe_id === oldSwipe)) return;
      if (type === 'continue' && msg.swipe_id !== oldSwipe) return;
      if (!editing && previous && msg === previous && msg.mes === oldText) return;
      if (assistant && msg !== assistant) return;
      assistant = msg;
      apply(msg.extra);
      const selected = msg.swipe_info?.[msg.swipe_id ?? 0];
      if (selected?.extra) apply(selected.extra);
      return !origin.hasTools;
    },
    performed(invocations: unknown) {
      if (toolWritten || !origin?.valid() || !origin.hasTools || !Array.isArray(invocations) || !invocations.length ||
          index < 0 || chat[index-1] !== anchor) return;
      const id = chat.length - 1, msg = chat[id];
      if (id !== index && !(id === index + 1 && chat[index] === assistant) || !msg?.is_system || msg.is_user ||
          msg.extra?.tool_invocations !== invocations || msg === previous) return;
      apply(msg.extra,true);
      for (const invocation of rows(invocations)) {
        const signature = typeof invocation.id === 'string' && origin.tools.get(invocation.id);
        if (signature) invocation.signature = signature;
      }
      toolWritten = true;
      return true;
    }
  };
}
