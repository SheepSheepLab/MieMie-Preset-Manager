// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { mergeToolName } from './reply-reliability';

type Packet = Record<string, unknown>;
const object = (value: unknown): Packet | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Packet : undefined;
const rows = (value: unknown): Packet[] => Array.isArray(value) ?
  value.map(object).filter((item): item is Packet => item !== undefined) : [];
const string = (value: unknown) => typeof value === 'string' ? value : '';
const indexOf = (value: unknown, fallback = 0) => typeof value === 'number' ? value : fallback;

const textPropertyPrefix = ['{', '"text"', ':', '"'];

/** Only expose the unambiguous top-level string in our own tool schema. */
function argumentsReader() {
  let pending = '', text = '', prefixPart = 0, prefixOffset = 0, ended = false, invalid = false;
  return {
    get text() { return text.replace(/[\uD800-\uDBFF]$/, ''); },
    get ended() { return ended; },
    complete(value: string) { text = value; ended = true; },
    append(value: string) {
      if (ended || invalid) return;
      let offset = 0;
      while (prefixPart < textPropertyPrefix.length && offset < value.length) {
        const char = value[offset++];
        if (!prefixOffset && /\s/.test(char)) continue;
        const part = textPropertyPrefix[prefixPart];
        if (char !== part[prefixOffset]) { invalid = true; return; }
        if (++prefixOffset === part.length) { prefixPart++; prefixOffset = 0; }
      }
      if (prefixPart < textPropertyPrefix.length) return;
      pending += value.slice(offset);
      let i = 0;
      while (i < pending.length) {
        const char = pending[i];
        if (char === '"') { ended = true; pending = ''; return; }
        if (char !== '\\') {
          if (char.charCodeAt(0) < 32) { invalid = true; return; }
          text += char; i++; continue;
        }
        if (i + 1 === pending.length) break;
        const size = pending[i + 1] === 'u' ? 6 : 2;
        if (i + size > pending.length) break;
        try { text += JSON.parse('"' + pending.slice(i, i + size) + '"') as string; }
        catch { invalid = true; return; }
        i += size;
      }
      pending = pending.slice(i);
    },
  };
}

export function decodeQuotedReplyPrefix(value: string): string | undefined {
  if (!/^\s*"/.test(value) || /[^\u0000-\u007f]/.test(value)) return;
  const reader = argumentsReader();
  reader.append('{"text":' + value);
  return reader.text || undefined;
}

type Entry = { name: string; read: ReturnType<typeof argumentsReader>; fragments: string; closed: boolean };

export function createToolPreview(names: readonly string[]) {
  const entries = new Map<string, Entry>();
  const get = (key: string) => {
    let entry = entries.get(key);
    if (!entry) { entry = { name: '', read: argumentsReader(), fragments: '', closed: false }; entries.set(key, entry); }
    return entry;
  };
  function add(packet: Packet) {
    const choice = rows(packet.choices)[0];
    const msg = object(choice?.delta ?? choice?.message);
    const legacy = object(msg?.function_call);
    for (const [position, tool] of (legacy ? [{ function: legacy, index: 0 }] : rows(msg?.tool_calls)).entries()) {
      const fn = object(tool.function);
      if (!fn) continue;
      const entry = get('open:' + indexOf(tool.index, position));
      const name = string(fn.name);
      if (name) entry.name = mergeToolName(entry.name, name, names);
      const exact = object(fn.arguments)?.text;
      if (typeof exact === 'string') entry.read.complete(exact);
      else entry.read.append(string(fn.arguments));
    }
    const blocks = rows(object(rows(packet.candidates)[0]?.content)?.parts);
    for (const [position, part] of blocks.entries()) {
      const fn = object(part.functionCall);
      if (!fn) continue;
      const name = string(fn.name);
      const rawId = fn.id ?? part.id, rawIndex = fn.index ?? part.index;
      const index = typeof rawIndex === 'number' ? 'index:' + rawIndex : undefined;
      const suffix = typeof rawId === 'string' && rawId ? 'id:' + rawId : index;
      let entry = suffix ? entries.get('google:' + suffix) : undefined;
      if (!entry && !name) {
        const open = [...new Set([...entries].filter(([key, e]) => key.startsWith('google:') && !e.closed).map(([, e]) => e))];
        if (open.length === 1) entry = open[0];
      }
      entry ??= get('google:' + (suffix ?? 'name:' + (name || position)));
      if (suffix) entries.set('google:' + suffix, entry);
      if (name) entry.name = name;
      const whole = object(fn.args)?.text;
      if (typeof whole === 'string') entry.read.complete(whole);
      else if (typeof fn.args === 'string') entry.read.append(fn.args);
      for (const fragment of rows(fn.partialArgs)) {
        if (['$.text', '$["text"]', "$['text']"].includes(String(fragment.jsonPath))) entry.fragments += string(fragment.stringValue);
      }
      entry.closed = fn.willContinue !== true && (fn.args !== undefined ||
        rows(fn.partialArgs).length > 0 && !rows(fn.partialArgs).some(part => part.willContinue === true));
    }
    const index = 'claude:' + indexOf(packet.index);
    const block = object(packet.content_block), delta = object(packet.delta);
    if (block?.type === 'tool_use') {
      const entry = get(index);
      entry.name = string(block.name);
      if (typeof object(block.input)?.text === 'string') entry.read.complete(String(object(block.input)?.text));
    }
    if (delta?.type === 'input_json_delta') entries.get(index)?.read.append(string(delta.partial_json));
    if (packet.type === 'content_block_stop') {
      const entry = entries.get(index);
      if (entry) entry.closed = true;
    }
  }
  return (packet: Packet) => {
    add(packet);
    const variants = [...new Set(entries.values())];
    if (variants.some(entry => entry.name && !names.includes(entry.name))) return undefined;
    let text = '';
    for (const name of names) {
      const matching = variants.filter(entry => entry.name === name);
      if (matching.length !== 1) break;
      const [entry] = matching;
      text += entry.read.text || entry.fragments.replace(/[\uD800-\uDBFF]$/, '');
      if (!entry.read.ended && !entry.closed) break;
    }
    return text;
  };
}

export function replyEvent(source: string, text: string, finish?: 'stop' | 'length') {
  const event = (body: Packet) => 'data: ' + JSON.stringify(body) + '\n\n';
  if (source === 'claude') {
    const delta = text ? event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }) : '';
    return delta + (finish ? event({ type: 'message_delta', delta: { stop_reason: finish === 'stop' ? 'end_turn' : 'max_tokens' } }) +
      event({ type: 'message_stop' }) : '');
  }
  return event(source === 'makersuite' || source === 'vertexai'
    ? { candidates: [{ index: 0, content: text ? { role: 'model', parts: [{ text }] } : undefined,
      finishReason: finish === 'stop' ? 'STOP' : finish === 'length' ? 'MAX_TOKENS' : undefined }] }
    : { choices: [{ index: 0, delta: { content: text }, finish_reason: finish }] });
}

export function replySideband(packet: Packet, source: string) {
  if (packet.error) return;
  if (source === 'makersuite' || source === 'vertexai') {
    const candidate = rows(packet.candidates)[0];
    const thoughts = rows(object(candidate?.content)?.parts).filter(part => part.thought);
    if (thoughts.length || packet.usageMetadata) return {
      ...(packet.usageMetadata ? { usageMetadata: packet.usageMetadata } : {}),
      modelVersion: packet.modelVersion, responseId: packet.responseId,
      candidates: thoughts.length ? [{ index: candidate.index, content: { role: 'model', parts: thoughts } }] : [],
    };
  } else if (source === 'claude' && !Array.isArray(packet.choices)) {
    const block = object(packet.content_block), delta = object(packet.delta);
    if (packet.type === 'message_start' || block?.type === 'thinking' || block?.type === 'redacted_thinking' ||
        ['thinking_delta', 'signature_delta'].includes(String(delta?.type))) return packet;
    if (packet.type === 'message_delta' && packet.usage) return { type: 'message_delta', delta: {}, usage: packet.usage };
  } else {
    const choice = rows(packet.choices)[0], delta = object(choice?.delta);
    const reasoning = delta && Object.fromEntries(Object.entries(delta)
      .filter(([key]) => ['reasoning_content', 'reasoning', 'reasoning_details'].includes(key)));
    if (packet.usage || reasoning && Object.keys(reasoning).length) return {
      id: packet.id, model: packet.model, usage: packet.usage,
      choices: reasoning && Object.keys(reasoning).length ? [{ index: choice.index, delta: reasoning }] : [],
    };
  }
  return undefined;
}
