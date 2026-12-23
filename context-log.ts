// SPDX-License-Identifier: GPL-3.0-or-later
import { modelLabel, observeSafety, safetyHeader, type SafetyStart, type SendReceipt } from './safety-analysis';
import { replySlot, liveSlots, type ReplySlot } from './safety-floor';
import { hostModule } from './native-host-module';
import type { WorkflowChat } from './preset-workflows';
import { logSources, logText, logTotal, projectDispatch, type Dispatch, type NativeMessages } from './context-log-content';
import { localLog, volatileLog, type InputUsage, type LogEntry, type LogRound, type LogSend } from './context-log-store';

type Chat = WorkflowChat & { chatMetadata?: Record<string, unknown> };
export type ContextLog = ReturnType<typeof createContextLog>;
export type LogList = { scope: string; rows: LogRound[]; temporary: boolean; issue?: string };
export type LogReceipt = { ref: string; usage: InputUsage };
type LogListener = (receipt?: LogReceipt) => void;

export function chatLogKey(ctx?: Chat) {
  if (!ctx?.chatId) return '';
  const group = ctx.groupId;
  if (group != null && group !== '') return JSON.stringify(['group',String(group),ctx.chatId]);
  const avatar = ctx.characterId != null && ctx.characters?.[Number(ctx.characterId)]?.avatar;
  if (!avatar) return '';
  // A branch can inherit the parent's metadata. Include the actual file too.
  return JSON.stringify(['character',avatar,ctx.chatId,ctx.chatMetadata?.integrity ?? null]);
}

export function createContextLog(host: Window, context: () => Chat | undefined) {
  let disk: ReturnType<typeof localLog> | undefined;
  const memory = volatileLog();
  const listeners = new Set<LogListener>();
  const issues = new Set<string>();
  let disposed = false, sequence = 0, generation = 0;
  const inFlight = new Set<string>();
  let active: { valid():boolean; stop():void; received(index:number,kind:unknown):boolean; ended():void } | undefined;
  function begin() {
    ++generation;
    active = undefined;
  }
  let users: Promise<unknown> | undefined;
  let pending = Promise.resolve();
  const key = () => chatLogKey(context());
  const changed = (receipt?: LogReceipt) => {
    for (const fn of listeners) { try { fn(receipt); } catch { /* Independent views. */ } }
  };
  async function storage(chat: string) {
    let account: string | undefined;
    try {
      const api = await (users ??= hostModule(host, '/scripts/user.js')) as {
        accountsEnabled?: boolean; currentUser?: { handle?: string }; getCurrentUserHandle?(): string;
      } | undefined;
      // In single-account mode ST deliberately skips /api/users/me. In
      // multi-account mode never fall back to a different user's handle.
      account = api?.currentUser?.handle || (api?.accountsEnabled === false ? api.getCurrentUserHandle?.() : undefined);
      if (account && host.indexedDB) disk ??= localLog(host.indexedDB);
    } catch { /* Blocked browser storage or a host without accounts. */ }
    const scope = JSON.stringify([account || null,chat]);
    return { scope, store: account && disk && !issues.has(scope) ? disk : memory };
  }

  // This closure is owned by a single confirmed native generation. The request
  // driver may invoke it several times, independent of response/stream events.
  function observe(ctx: Chat | undefined, type: unknown, original: { raw: string; before: number } | undefined,
    manager?: NativeMessages, activated?: unknown[], continueFrom?: ReplySlot) {
    try {
      const chat = chatLogKey(ctx);
      const turn = generation;
      if (!chat || !ctx) return;
      let i = ctx.chat.length - 1;
      while (i >= 0 && (!ctx.chat[i].is_user || ctx.chat[i].is_system)) --i;
      const last = ctx.chat[i];
      // An opening swipe can be followed by several manual continuations
      // before the player has written a first message.
      const input = JSON.stringify([i,last?.send_date ?? null]);
      const title = original && i >= original.before ? original.raw : '';
      const kind = type === 'swipe' ? '滑动生成' : type === 'regenerate' ? '重新生成' : type === 'continue' ? '接写' : '发送';
      const fallback = last?.mes || '';
      const heading = title || (!last ? kind : '');
      const snapshot = { messages: manager?.messages, serviceSettings: manager?.serviceSettings, overriddenPrompts: manager?.overriddenPrompts };
      let sources: ReturnType<typeof logSources> | undefined;
      let round = '', previous: { messages: unknown[]; total: ReturnType<typeof logTotal> } | undefined;
      return (packet: Dispatch, start?: SafetyStart): SendReceipt | undefined => {
        if (disposed) return;
        const at = Date.now();
        const head = start && safetyHeader(start);
        const ref = at + '-' + String(++sequence).padStart(8,'0') + '-' + Math.random().toString(36).slice(2);
        let saved: { scope: string; id: string; store: ReturnType<typeof localLog> } | undefined;
        // No awaited work in the request path. The transport's private, parsed
        // message arrays are immutable; retries create a new array on changes.
        pending = pending.then(async () => {
          const { scope, store } = await storage(chat);
          const first = !round;
          if (first) round = ref;
          const send: Omit<LogSend,'packet'> = { ref, at, model: modelLabel(packet.model), unicode: packet.unicode, ...(head && {safety:head}),
            kind: packet.continuation ? '接写' : first ? kind : '重试' };
          const blocks = () => projectDispatch(packet, sources ??= logSources(snapshot,activated));
          const entry: LogEntry = { round, first, input, continueFrom, title: first ? logText(heading) : '',
            fallback: first && !heading ? logText(fallback) : '', send,
            blocks: packet.messages === previous?.messages ? undefined : blocks() };
          // Store a small per-send summary outside the request path. An
          // unchanged retry reuses both the body and its count.
          const total = entry.blocks ? logTotal(entry.blocks) : previous!.total;
          send.total = total;
          let writer = store;
          try {
            round = await writer.append(scope,entry) ?? round;
          } catch {
            issues.add(scope);
            writer = memory;
            round = await writer.append(scope,{ ...entry, first: true, title: logText(heading),
              fallback: logText(fallback), blocks: entry.blocks ?? blocks() }) ?? round;
          }
          saved = { scope, id: round, store: writer };
          previous = { messages: packet.messages, total };
          if (chat === key()) changed();
        }).catch(() => { /* A log entry can never fail the player's send. */ });
        function commit(usage?: InputUsage, patch?: Pick<LogSend,'safety'|'slot'>) {
          if (disposed) return;
          const input = usage && (usage.inputTokens != null || usage.cachedTokens != null)
            ? {inputTokens:usage.inputTokens,cachedTokens:usage.cachedTokens} : undefined;
          if (!input && !patch) return;
          pending = pending.then(async () => {
            if (saved && await saved.store.receipt(saved.scope,saved.id,ref,input,patch) && chat === key())
              changed(input ? {ref,usage:input} : undefined);
          }).catch(() => { /* A failed receipt cannot change the player's request. */ });
        }
        if (!start) return usage => commit(usage);
        let result: LogSend['safety'], stopped = false, received = false;
        inFlight.add(ref);
        const observer = observeSafety(start,(safety,usage) => {
          inFlight.delete(ref);
          result = stopped ? {...safety,ending:'stopped'} : safety;
          commit(usage,{safety:result});
        });
        const chatData = ctx.chat, meta = ctx.chatMetadata;
        const valid = () => {
          const now = context();
          return generation === turn && now?.chat === chatData && now.chatMetadata === meta && chatLogKey(now) === chat;
        };
        if (valid()) active = {
          valid,
          received(index,kind) {
            // saveReply calls a non-streamed continuation appendFinal, and
            // turns regenerate into normal after removing the original reply.
            const sameKind = kind === type || (type === 'continue' && (kind === 'append' || kind === 'appendFinal')) ||
              (type === 'regenerate' && kind === 'normal');
            if (received || !sameKind || !Number.isSafeInteger(index) || index !== chatData.length-1) return false;
            const slot = replySlot(chatData,index);
            if (!slot) return false;
            received = true;
            commit(undefined,{slot});
            return true;
          },
          stop() {
            if (stopped || result?.ending === 'complete' && !received) return;
            stopped = true;
            if (!result) observer.end('stopped');
            else if (result.ending === 'aborted' || result.ending === 'incomplete' || result.ending === 'unobserved')
              commit(undefined,{safety:{...result,ending:'stopped'}});
          },
          ended() { if (!result) observer.end('unobserved'); },
        };
        return Object.assign((usage: InputUsage) => observer.end('complete',usage),{safety:observer});
      };
    } catch { return; }
  }

  return {
    observe, key, changed, begin,
    observing(ref?: string) { return ref != null && inFlight.has(ref); },
    received(index: number,kind: unknown) {
      try { if (active?.valid()) active.received(index,kind); } catch { /* Optional link. */ }
    },
    stop() {
      try { if (active?.valid()) active.stop(); } catch { /* Native Stop always wins. */ }
      active = undefined;
    },
    ended() {
      const sending = active;
      // ST's streaming path emits ENDED immediately before MESSAGE_RECEIVED
      // and emits STOPPED after canceling its fetch. Never infer user intent.
      queueMicrotask(() => { if (active === sending) sending?.ended(); });
    },
    positions(scope: string,rows: LogRound[]) {
      const ctx = context();
      return ctx && scope === chatLogKey(ctx) ? liveSlots(ctx.chat,rows) : new Set<string>();
    },
    async list(): Promise<LogList> {
      const chat = key();
      if (!chat) return { scope: '', rows: [], temporary: false, issue: '打开一段聊天，就能查看它的发送记录。' };
      await pending;
      const { scope, store } = await storage(chat);
      let rows: LogRound[];
      try { rows = await store.list(scope); }
      catch { issues.add(scope); rows = await memory.list(scope); }
      return { scope: chat, rows, temporary: store === memory || issues.has(scope) };
    },
    async read(chat: string, id: string, packet: number) {
      if (!chat || chat !== key()) return;
      const { scope, store } = await storage(chat);
      const blocks = await store.read(scope,id,packet);
      return chat === key() ? blocks : undefined;
    },
    subscribe(fn: LogListener) { listeners.add(fn); return () => listeners.delete(fn); },
    dispose() {
      disposed = true;
      begin();
      inFlight.clear();
      listeners.clear();
      void pending.finally(() => { memory.close(); disk?.close(); });
    },
  };
}

// The three views share only scoped identifiers. They do not keep a second
// copy of the journal or fetch any packets merely to switch tabs.
export type RequestSelection = ReturnType<typeof requestSelection>;
export function requestSelection() {
  let scope = '';
  return {
    row:'', attempt:-1, candidate:0,
    // A continuation may update an older swipe. Keep the five original
    // rounds in log order, but initially show the most recent actual send.
    current(rows: LogRound[]) {
      const selected = this.row && rows.find(r => r.id === this.row);
      return selected || rows.reduce<LogRound | undefined>((best,r) =>
        !best || (r.sends.at(-1)?.at ?? r.at) > (best.sends.at(-1)?.at ?? best.at) ? r : best, undefined);
    },
    choose(row:string,attempt=-1) {
      this.row = row;
      this.attempt = attempt;
      this.candidate = 0;
    },
    sync(chat:string) {
      if (scope !== chat || !chat) this.choose('');
      scope = chat;
    },
  };
}
