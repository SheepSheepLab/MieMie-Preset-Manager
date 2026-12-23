// SPDX-License-Identifier: GPL-3.0-or-later
// Native endpoints can return the entire preset directory or chat file.

export class ScopeTimeoutError extends Error {}

export function readRetryAfter(header?: string | null): number | undefined {
  if (!header) return;
  const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : undefined;
}

/** A deadline bounds both headers and body parsing, even for non-cooperative hosts.
 * A null deadline only observes cancellation while awaiting an existing native operation.
 * It cancels our transport; racing a native write only stops waiting, never proves
 * that write failed. Callers must read back before reporting a save outcome. */
export function bounded<T>(work: (signal: AbortSignal, progress: () => void) => Promise<T>, signals: Array<AbortSignal | undefined> = [],
  timeout: number | null = null, label = '酒馆读取'): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort(new Error(`${label}已取消，请重新读取实际状态。`));
  for (const signal of signals) {
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const progress = () => {
    if (controller.signal.aborted || timeout === null) return;
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new ScopeTimeoutError(`${label}超时，请检查连接后重新读取。`)), timeout);
  };
  progress();
  let onAbort!: () => void;
  const canceled = new Promise<never>((_, reject) => {
    onAbort = () => reject(controller.signal.reason);
    if (controller.signal.aborted) onAbort();
    else controller.signal.addEventListener('abort', onAbort, { once: true });
  });
  const operation = controller.signal.aborted ? canceled : Promise.resolve().then(() => {
    controller.signal.throwIfAborted(); return work(controller.signal, progress);
  });
  return Promise.race([operation, canceled]).finally(() => {
    clearTimeout(timer); controller.signal.removeEventListener('abort', onAbort);
    for (const signal of signals) signal?.removeEventListener('abort', abort);
  });
}
