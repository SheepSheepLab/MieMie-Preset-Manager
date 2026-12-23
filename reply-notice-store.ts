// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

export interface ReplyNoticeEvent {
  taskId: string;
  title: string;
  detail: string;
  kind: 'success' | 'failure' | 'recovered';
}

export interface ReplyNoticeEntry extends ReplyNoticeEvent {
  at: number;
  unread: boolean;
  deleted?: boolean;
}

const legacyKey = 'miemie_preset_manager_reply_notices_v1';
const prefix = 'miemie_preset_manager_reply_notice_v2:';
const orderPrefix = 'miemie_preset_manager_reply_order_v2:';
const scopePrefix = (scope: string) => prefix + JSON.stringify(scope) + ':';
const recordKey = (scope: string, id: string) => scopePrefix(scope) + id;
function valid(entry: unknown): entry is ReplyNoticeEntry {
  if (!entry || typeof entry !== 'object') return false;
  const value = entry as Partial<ReplyNoticeEntry>;
  return typeof value.taskId === 'string' && typeof value.title === 'string' && typeof value.detail === 'string' &&
    typeof value.at === 'number' && Number.isFinite(value.at) && Math.abs(value.at) <= 8640000000000000 &&
    typeof value.unread === 'boolean';
}

export function createReplyNoticeStore(storage: () => Storage, onWriteFailure?: () => void) {
  let legacy: Map<string, Map<string, ReplyNoticeEntry>> | undefined;
  type Flags = Partial<Pick<ReplyNoticeEntry, 'unread' | 'deleted'>>;
  type Change = { scope: string; seed: ReplyNoticeEntry; insert: boolean; flags: Flags };
  const pending = new Map<string, Change>();

  function previous(scope: string) {
    if (!legacy) {
      const decoded = new Map<string, Map<string, ReplyNoticeEntry>>();
      try {
        const pairs: unknown = JSON.parse(storage().getItem(legacyKey) ?? '[]');
        if (Array.isArray(pairs)) for (const pair of pairs) {
          if (Array.isArray(pair) && typeof pair[0] === 'string' && Array.isArray(pair[1]))
            decoded.set(pair[0], new Map(pair[1].filter(valid).map(entry => [entry.taskId, entry])));
        }
        legacy = decoded;
      } catch { /* Retry on a later operation if storage is temporarily inaccessible. */ }
    }
    return legacy?.get(scope);
  }
  function durable(key: string) {
    const raw = storage().getItem(key);
    if (raw === null) return;
    try {
      const item: unknown = JSON.parse(raw);
      if (valid(item)) return item;
    } catch { /* Ignore only this malformed record. */ }
    return undefined;
  }
  function lookup(scope: string, id: string) {
    const key = recordKey(scope, id), change = pending.get(key);
    let existing: ReplyNoticeEntry | undefined;
    try { existing = durable(key); } catch { /* Keep this tab's unsaved changes. */ }
    existing ??= previous(scope)?.get(id);
    return change ? { ...(existing ?? change.seed), ...change.flags } : existing;
  }
  function persist(local: Storage, key: string, change: Change, existing?: ReplyNoticeEntry) {
    const item = existing ?? previous(change.scope)?.get(change.seed.taskId);
    if (!item && !change.insert) return;
    if (!item || Object.keys(change.flags).length) {
      const result = { ...(item ?? change.seed), ...change.flags };
      // An index without a body is harmless if the quota is reached between writes.
      if (!item) local.setItem(orderPrefix + JSON.stringify([change.scope, result.at, result.taskId]), '1');
      local.setItem(key, JSON.stringify(result));
    }
  }
  function save(scope: string, item: ReplyNoticeEntry, flags: Flags, insert = false) {
    const key = recordKey(scope, item.taskId), previousChange = pending.get(key);
    const warned = pending.size > 0;
    const edit: Change = previousChange
      ? { ...previousChange, flags: { ...previousChange.flags, ...flags } }
      : { scope, seed: item, insert, flags };
    pending.set(key, edit);
    try {
      const local = storage();
      persist(local, key, edit, previousChange ? durable(key) : insert ? undefined : item);
      pending.delete(key);
      for (const [other, change] of pending) {
        persist(local, other, change, durable(other));
        pending.delete(other);
      }
    } catch {
      if (!warned) onWriteFailure?.();
    }
  }
  function* ordered(scopes: readonly string[]) {
    const slots = new Map<string, { scope: string; id: string; at?: number }>();
    const scoped = new Map(scopes.map(scope => [scopePrefix(scope), scope]));
    const orderStarts = scopes.map(scope => orderPrefix + '[' + JSON.stringify(scope) + ',');
    function locate(scope: string, id: string, at?: number) {
      const key = recordKey(scope, id);
      if (at !== undefined || !slots.has(key)) slots.set(key, { scope, id, at });
    }
    for (const scope of scopes) for (const item of previous(scope)?.values() ?? []) locate(scope, item.taskId, item.at);
    try {
      const local = storage();
      for (let index = 0, size = local.length; index < size; index++) {
        const key = local.key(index);
        if (key && orderStarts.some(start => key.startsWith(start))) {
          let meta: unknown;
          try { meta = JSON.parse(key.slice(orderPrefix.length)); } catch { continue; }
          if (Array.isArray(meta) && scopes.includes(meta[0]) && Number.isFinite(meta[1]) && typeof meta[2] === 'string')
            locate(meta[0], meta[2], meta[1]);
        } else if (key?.startsWith(prefix)) {
          for (const [start, scope] of scoped) if (key.startsWith(start)) locate(scope, key.slice(start.length));
        }
      }
    } catch { /* The current page can still read its legacy and pending history. */ }
    for (const [key, change] of pending) {
      if (scopes.includes(change.scope) && slots.get(key)?.at === undefined) locate(change.scope, change.seed.taskId, change.seed.at);
    }
    // Existing v2 records created before the paging index remain readable.
    const sorted = [...slots.values()];
    for (const slot of sorted) if (slot.at === undefined) slot.at = lookup(slot.scope, slot.id)?.at;
    sorted.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    for (const slot of sorted) {
      const item = lookup(slot.scope, slot.id);
      if (item) yield { scope: slot.scope, item };
    }
  }
  function markRead(scope: string, taskId?: string) {
    if (taskId !== undefined) {
      const item = lookup(scope, taskId);
      if (item?.unread) save(scope, item, { unread: false });
      return;
    }
    for (const { item } of ordered([scope])) if (item.unread) save(scope, item, { unread: false });
  }
  return {
    ordered, markRead,
    list: (scope: string) => Array.from(ordered([scope]), row => row.item).filter(item => !item.deleted),
    hasUnpersisted: () => pending.size > 0,
    add(scope: string, event: ReplyNoticeEvent) {
      if (lookup(scope, event.taskId)) return false;
      save(scope, { ...event, at: Date.now(), unread: true }, {}, true);
      return true;
    },
    setDeleted(scope: string, taskId: string, deleted: boolean) {
      const item = lookup(scope, taskId);
      if (item && !!item.deleted !== deleted) save(scope, item, { deleted });
    },
  };
}
