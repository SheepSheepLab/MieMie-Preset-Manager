// SPDX-License-Identifier: GPL-3.0-or-later
import type { LogBlock } from './context-log-content';
import type { Reading } from './prompt-usage';

import type { SafetyRecord } from './safety-analysis';
import type { ReplySlot } from './safety-floor';

export interface InputUsage { inputTokens?: number; cachedTokens?: number }
export interface LogSend {
  ref?: string;
  usage?: InputUsage;
  safety?: SafetyRecord;
  slot?: ReplySlot;
  at: number;
  kind: '发送' | '重新生成' | '滑动生成' | '重试' | '接写';
  model?: string;
  unicode: boolean;
  packet: number;
  total?: Reading;
}
export interface LogRound {
  id: string;
  at: number;
  title: string;
  input?: string;
  sends: LogSend[];
}
export interface LogEntry {
  round: string;
  first: boolean;
  // Transient evidence only. Continuing an older swipe belongs to that
  // version, even when a newer sibling used the same user message.
  continueFrom?: ReplySlot;
  title: string;
  input?: string;
  fallback?: string;
  send: Omit<LogSend, 'packet'>;
  blocks?: LogBlock[];
}
export const recentRounds = 5;
export function updateRounds(previous: LogRound[], event: LogEntry) {
  const rows = [...previous].sort((a,b) => b.at - a.at || b.id.localeCompare(a.id));
  const sameInput = event.input ? rows.find(row => row.input === event.input) : undefined;
  const continuing = event.first && event.send.kind === '接写';
  const origin = continuing && event.continueFrom;
  const matches = origin ? rows.filter(row => row.input === event.input && row.sends.some(({slot}) =>
    slot && slot.stamp === origin.stamp && slot.floor === origin.floor && slot.swipe === origin.swipe)) : [];
  const current = rows.find(row => row.id === event.round) ??
    (matches.length === 1 ? matches[0] : continuing && sameInput === rows[0] ? sameInput : undefined);
  if (!current && !event.first) return; // A delayed retry must not resurrect an evicted round.
  const row: LogRound = current ? { ...current, sends: [...current.sends] } : {
    id: event.round, at: event.send.at, title: event.title || sameInput?.title || event.fallback || event.send.kind,
    input: event.input, sends: [],
  };
  const packet = event.blocks ? row.sends.length : row.sends.at(-1)?.packet;
  if (packet == null) return;
  row.sends.push({ ...event.send, packet });
  const all = [row, ...rows.filter(item => item.id !== row.id)].sort((a,b) => b.at - a.at || b.id.localeCompare(a.id));
  return { row, packet, remove: all.slice(recentRounds), keep: all.slice(0, recentRounds) };
}

type Evidence = Pick<LogSend,'safety'|'slot'>;
interface LogStorage {
  receipt(scope: string, id: string, ref: string, usage?: InputUsage, evidence?: Evidence): Promise<boolean>;
  list(scope: string): Promise<LogRound[]>;
  read(scope: string, id: string, packet: number): Promise<LogBlock[] | undefined>;
  append(scope: string, event: LogEntry): Promise<string | undefined>;
  close(): void;
}
// A retry can reuse the previous packet. Match the dispatch, never "latest",
// even when another tab adds a continuation before usage arrives.
function withReceipt(rows: LogRound[] | undefined, id: string, ref: string, usage?: InputUsage, evidence?: Evidence) {
  const row = rows?.find(item => item.id === id);
  const send = row?.sends.find(item => item.ref === ref);
  if (!rows || !row || !send) return;
  const sends = row.sends.map(item => item === send ? { ...item, ...(usage && {usage}), ...evidence } : item);
  return rows.map(item => item === row ? { ...item, sends } : item);
}
export function volatileLog(): LogStorage {
  const memory = new Map<string, { rows: LogRound[]; data: Map<string, Map<number, LogBlock[]>> }>();
  return {
    async list(scope) { return memory.get(scope)?.rows ?? []; },
    async read(scope,id,packet) { return memory.get(scope)?.data.get(id)?.get(packet); },
    async receipt(scope,id,ref,usage,evidence) {
      const group = memory.get(scope);
      const updated = withReceipt(group?.rows,id,ref,usage,evidence);
      if (!group || !updated) return false;
      group.rows = updated;
      return true;
    },
    async append(scope,event) {
      const group = memory.get(scope) ?? { rows: [], data: new Map() };
      const result = updateRounds(group.rows, event);
      if (!result) return;
      group.rows = result.keep;
      const id = result.row.id;
      if (event.blocks) {
        if (!group.data.has(id)) group.data.set(id, new Map());
        group.data.get(id)!.set(result.packet, event.blocks);
      }
      for (const removed of result.remove) group.data.delete(removed.id);
      memory.set(scope, group);
      return id;
    },
    close() { memory.clear(); },
  };
}

// One small per-chat header, separate bodies. Adding a turn only reads the
// five headers. Eviction and the new packet commit in the same transaction.
export function localLog(factory: IDBFactory): LogStorage {
  let database: Promise<IDBDatabase> | undefined;
  function connect() {
    return database ??= new Promise<IDBDatabase>((resolve,reject) => {
      const req = factory.open('miemie-preset-context-log', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('rounds');
        req.result.createObjectStore('packets');
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); database = undefined; };
        db.onclose = () => { database = undefined; };
        resolve(db);
      };
    });
  }
  async function read<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
    const db = await connect();
    return new Promise<T | undefined>((resolve,reject) => {
      const req = db.transaction(store).objectStore(store).get(key);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
  }
  return {
    async list(scope) { return (await read<LogRound[]>('rounds',scope)) ?? []; },
    read(scope,id,packet) { return read('packets',[scope,id,packet]); },
    async receipt(scope,id,ref,usage,evidence) {
      const db = await connect();
      return new Promise<boolean>((resolve,reject) => {
        const tx = db.transaction('rounds','readwrite');
        const summaries = tx.objectStore('rounds');
        const request = summaries.get(scope);
        let written = false;
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => resolve(written);
        request.onsuccess = () => {
          const updated = withReceipt(request.result,id,ref,usage,evidence);
          if (updated) { summaries.put(updated,scope); written = true; }
        };
      });
    },
    async append(scope, event) {
      const db = await connect();
      return new Promise<string | undefined>((resolve,reject) => {
        const tx = db.transaction(['rounds','packets'],'readwrite');
        const summaries = tx.objectStore('rounds'), packets = tx.objectStore('packets');
        let id: string | undefined;
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => resolve(id);
        const req = summaries.get(scope);
        req.onsuccess = () => {
          try {
            const updated = updateRounds(req.result ?? [],event);
            if (!updated) return;
            id = updated.row.id;
            if (event.blocks) packets.put(event.blocks,[scope,id,updated.packet]);
            summaries.put(updated.keep,scope);
            for (const old of updated.remove) {
              for (const number of new Set(old.sends.map(send => send.packet))) packets.delete([scope,old.id,number]);
            }
          } catch { tx.abort(); }
        };
      });
    },
    close() { void database?.then(db => db.close()).catch(() => {}); database = undefined; },
  };
}
