// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { BINDING_NAMESPACE, nativeChatFilename, object, type ChatIdentity } from './preset-binding';

export interface NativeChatBindingReceipt { chatKey: string; integrity: string; legacyBinding: unknown }

function nativeSaveHeader(body: string, chat: Exclude<ChatIdentity, { kind: 'none' }>): unknown {
  const prefix = chat.kind === 'single'
    ? /^\{"ch_name":"(?:[^"\\]|\\.)*","file_name":("(?:[^"\\]|\\.)*"),"chat":\[/.exec(body)
    : /^\{"id":("(?:[^"\\]|\\.)*"|\d+),"chat":\[/.exec(body);
  if (!prefix || String(JSON.parse(prefix[1])) !== chat.filename || (chat.kind === 'single' &&
    !body.endsWith(`,"avatar_url":${JSON.stringify(chat.avatar)},"force":false}`))) return undefined;
  const start = prefix[0].length;
  if (body[start] !== '{') return undefined;
  // Native serializes its metadata header first. Stop at the end of that
  // object and leave the outgoing chat messages unparsed.
  let depth = 0, quoted = false;
  for (let index = start; index < body.length; index++) {
    const character = body[index];
    if (quoted && character === '\\') { index++; continue; }
    if (character === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    if (character === '{') depth++;
    if (character === '}' && --depth === 0) return JSON.parse(body.slice(start, index + 1));
  }
  return undefined;
}

export function observeNativeChatBindingReceipts(host: Pick<Window, 'fetch' | 'location'>,
  getChat: () => ChatIdentity, onReceipt: (receipt: NativeChatBindingReceipt) => void,
  hasReceipt?: (key: string) => boolean, onRename?: (to: string) => void,
  onReadMetadata?: (metadata: Record<string, unknown>, chatKey: string, latest: boolean) => void,
  onSave?: ReturnType<typeof createNativeReplySaves>['sent']): () => void {
  const fetch = host.fetch;
  const origin = new URL(host.location.href).origin;
  let listening = true, issued = 0;
  const fileReads = new Map<string, { latest: number; pending: number }>();

  function fromRequest(input: RequestInfo | URL, init?: RequestInit) {
    if (!listening || typeof input !== 'string' || init?.method !== 'POST' || typeof init.body !== 'string') return;
    try {
      const url = new URL(input, host.location.href);
      if (url.origin !== origin || url.search || url.hash) return;
      const chat = getChat();
      if (chat.kind === 'none') return;
      if ((chat.kind === 'single' && url.pathname === '/api/chats/save' || chat.kind === 'group' && url.pathname === '/api/chats/group/save') &&
        hasReceipt && !hasReceipt(chat.key)) {
        const header = nativeSaveHeader(init.body, chat);
        if (header) return { chat, header };
        return;
      }
      if (url.pathname !== '/api/chats/get' && url.pathname !== '/api/chats/group/get' && url.pathname !== '/api/chats/rename') return;
      const body: unknown = JSON.parse(init.body);
      if (!object(body)) return;
      if (url.pathname === '/api/chats/rename' && onRename && body.original_file === chat.filename + '.jsonl' &&
        (chat.kind === 'single' ? body.is_group === false && body.avatar_url === chat.avatar : body.is_group === true))
        return { chat, rename: true };
      const nativeRead = input === url.pathname;
      if (chat.kind === 'single' && url.pathname === '/api/chats/get' && body.avatar_url === chat.avatar && body.file_name === chat.filename) return { chat, nativeRead };
      if (chat.kind === 'group' && url.pathname === '/api/chats/group/get' && String(body.id) === chat.filename) return { chat, nativeRead };
    } catch { /* The host may be between two native chat scopes. */ }
    return undefined;
  }

  function digest(header: unknown, chat: ChatIdentity) {
    const metadata = object(header) ? header.chat_metadata : undefined;
    if (object(metadata) && typeof metadata.integrity === 'string' && metadata.integrity)
      onReceipt({ chatKey: chat.key, integrity: metadata.integrity, legacyBinding: structuredClone(metadata[BINDING_NAMESPACE]) });
  }

  const wrapped: typeof fetch = async (input, init) => {
    const matched = fromRequest(input, init);
    const operation = matched ? ++issued : 0;
    const forward = () => {
      const request = fetch.call(host, input, init);
      if (listening && input === '/api/chats/save') onSave?.(init, request);
      return request;
    };
    if (!matched) return forward();
    const { chat, header, rename, nativeRead } = matched;
    let requests: { latest: number; pending: number } | undefined;
    if (nativeRead) {
      requests = fileReads.get(chat.key) ?? { latest: operation, pending: 0 };
      requests.latest = operation; requests.pending++;
      fileReads.set(chat.key, requests);
    }
    let finished = false;
    const finish = () => {
      if (!requests || finished) return;
      finished = true;
      if (--requests.pending === 0 && fileReads.get(chat.key) === requests) fileReads.delete(chat.key);
    };
    let response: Response;
    try { response = await forward(); }
    catch (error) { finish(); throw error; }
    if (!response.ok || !listening) { finish(); return response; }
    try {
      if (header) {
        if (operation === issued && getChat().key === chat.key) digest(header, chat);
        return response;
      }
      const parse = response.json.bind(response);
      response.json = async () => {
        try {
          const data: unknown = await parse();
          try {
            if (listening && nativeRead && Array.isArray(data)) {
              const metadata = object(data[0]) ? data[0].chat_metadata : undefined;
              if (object(metadata)) onReadMetadata?.(metadata, chat.key, requests?.latest === operation);
            }
            if (listening && operation === issued && getChat().key === chat.key) {
              if (rename && object(data) && data.ok === true && typeof data.sanitizedFileName === 'string' && data.sanitizedFileName) {
                const parsed = JSON.parse(chat.key) as string[];
                const name = nativeChatFilename(data.sanitizedFileName + '.jsonl');
                onRename?.(JSON.stringify([parsed[0], parsed[1], name]));
              } else if (Array.isArray(data)) {
                // Inspect the original parse before ST may supply a temporary integrity.
                digest(data[0], chat);
              }
            }
          } catch { /* Observation never changes the native request outcome. */ }
          return data;
        } finally { finish(); }
      };
    } catch { finish(); /* Some hosts return non-extensible response objects. */ }
    return response;
  };
  host.fetch = wrapped;
  return () => {
    listening = false;
    fileReads.clear();
    if (host.fetch === wrapped) host.fetch = fetch;
  };
}

/** Only carry the host status. A save response can contain private text. */
export class NativeReplySaveError extends Error {
  constructor(readonly status: number) {
    super(status ? '酒馆保存聊天失败（HTTP ' + status + '）。' : '保存聊天时网络连接中断。');
  }
}

// saveChatConditional waits for the current native save only briefly. Do not
// launch a second one into that window. Keep no request bodies or responses.
export function createNativeReplySaves() {
  type Witness = (body: string, result: Promise<number>) => void;
  const pending = new Set<Promise<number>>();
  const listeners = new Set<Witness>();
  function sent(init: RequestInit | undefined, response: Promise<Response>) {
    if (init?.method !== 'POST') return;
    const status = response.then(r => r.ok ? 200 : r.status, () => 0);
    pending.add(status);
    void status.then(() => pending.delete(status));
    if (typeof init.body === 'string') for (const listener of listeners) {
      try { listener(init.body, status); } catch { /* Fall back to the saved message. */ }
    }
  }
  async function save(chat: ChatIdentity, message: object, submit: () => Promise<void> | void, signal: AbortSignal) {
    while (pending.size && !signal.aborted) await Promise.all(pending);
    signal.throwIfAborted();
    let receipt: Promise<number> | undefined;
    const observe: Witness = (body, status) => {
      if (chat.kind !== 'single' || signal.aborted ||
        !body.startsWith('{"ch_name":' + JSON.stringify(chat.characterName) + ',"file_name":' + JSON.stringify(chat.filename) + ',"chat":[')) return;
      // Verify one exact final row, including the swipe, without parsing history.
      if (body.endsWith(',' + JSON.stringify(message) + '],"avatar_url":' + JSON.stringify(chat.avatar) + ',"force":false}')) receipt = status;
    };
    const release = () => { listeners.delete(observe); };
    listeners.add(observe);
    signal.addEventListener('abort', release, { once: true });
    try {
      await submit();
      if (!receipt) return false;
      const status = await receipt;
      signal.throwIfAborted();
      if (status !== 200) throw new NativeReplySaveError(status);
      return true;
    } finally {
      release();
      signal.removeEventListener('abort', release);
    }
  }
  return { sent, save };
}
