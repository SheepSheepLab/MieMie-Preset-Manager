// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

type SwipeSelection = { swipe_id?: number; swipes?: string[] };
type SwipeDetails = { send_date?: unknown; gen_started?: unknown; gen_finished?: unknown; extra?: unknown };
type SwipeMessage = SwipeSelection & SwipeDetails & {
  mes?: string;
  is_user?: boolean;
  is_system?: boolean;
  swipe_info?: SwipeDetails[];
  toJSON?: () => unknown;
};

export function isPendingNativeSwipe<T extends SwipeSelection>(message: T): message is T & Required<SwipeSelection> {
  return Array.isArray(message.swipes) && message.swipes.length > 0 && message.swipe_id === message.swipes.length;
}

function lastAssistant(chat?: unknown[]): SwipeMessage | undefined {
  const message = chat?.at(-1) as SwipeMessage | undefined;
  return message && typeof message.mes === 'string' && !message.is_user && !message.is_system ? message : undefined;
}

function existingSwipe(message: SwipeMessage) {
  if (!isPendingNativeSwipe(message)) return;
  const index = message.swipe_id - 1;
  const mes = message.swipes[index], info = message.swipe_info?.[index];
  if (typeof mes !== 'string') return;
  return {
    swipe_id: index, mes,
    ...(info && {
      send_date: info.send_date, gen_started: info.gen_started, gen_finished: info.gen_finished,
      extra: info.extra,
    }),
  };
}

const views = new WeakMap<SwipeMessage, { users: number; serialize: () => unknown }>();

export async function saveMetadataWithSwipeSnapshot(ctx: { chat?: unknown[]; saveMetadata(): Promise<void> }, signal: AbortSignal) {
  signal.throwIfAborted();
  const message = lastAssistant(ctx.chat);
  if (!message) return ctx.saveMetadata();
  let view = views.get(message);
  if (!view) {
    if ('toJSON' in message || !Object.isExtensible(message)) return ctx.saveMetadata();
    const serialize = () => {
      const stable = existingSwipe(message);
      return stable ? { ...message, ...stable } : message;
    };
    view = { users: 0, serialize };
    // The native metadata save waits for the chat lock before JSON.stringify.
    // Resolve the slot during serialization without changing the live selection.
    Object.defineProperty(message, 'toJSON', { configurable: true, writable: true, value: serialize });
    views.set(message, view);
  }
  const active = view;
  active.users++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    signal.removeEventListener('abort', releaseDetachedMessage);
    if (--active.users === 0) {
      views.delete(message);
      if (message.toJSON === active.serialize) delete message.toJSON;
    }
  };
  const releaseDetachedMessage = () => {
    // Aborting our wait cannot interrupt the native save. Keep protecting an
    // active message until the host finishes, and release one already replaced.
    if (!ctx.chat?.includes(message)) release();
  };
  signal.addEventListener('abort', releaseDetachedMessage, { once: true });
  try {
    await ctx.saveMetadata();
  } finally {
    release();
  }
}

export function restoreSavedNativeSwipe(chat?: unknown[]) {
  const message = lastAssistant(chat);
  if (!message) return;
  const stable = existingSwipe(message);
  // The old metadata save left the previous reply intact and only selected a
  // nonexistent slot. Require that exact shape before altering loaded data.
  if (!stable || message.mes !== stable.mes) return;
  Object.assign(message, structuredClone(stable));
  return message;
}
