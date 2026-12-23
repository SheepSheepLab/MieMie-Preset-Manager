// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

const storageKey = 'miemie_preset_reply_timings';
// Bounded recent observations for the median, never a limit on models or requests.
const maxKeys = 24;
const maxSamples = 7;
const validDuration = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function createReplyTimings(loadStorage: () => Pick<Storage, 'getItem' | 'setItem'> | undefined) {
  let samples: Map<string, number[]> | undefined;
  function records() {
    if (samples) return samples;
    let value: unknown;
    try { value = JSON.parse(loadStorage()?.getItem(storageKey) ?? '[]'); } catch { /* Session storage is optional. */ }
    const rows = Array.isArray(value) ? value.filter(row => Array.isArray(row) &&
      typeof row[0] === 'string' && Array.isArray(row[1])) : [];
    samples = new Map(rows.slice(-maxKeys).map(([key, saved]: [string, unknown[]]) => [
      key, saved.filter(validDuration).slice(-maxSamples),
    ]));
    return samples;
  }
  return {
    estimate(key: string) {
      const sorted = [...(records().get(key) ?? [])].sort((a, b) => a - b);
      if (sorted.length < 2) return undefined;
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    },
    record(key: string, duration: number) {
      if (!validDuration(duration)) return;
      const list = records();
      const recent = [...(list.get(key) ?? []), duration].slice(-maxSamples);
      list.delete(key);
      list.set(key, recent);
      if (list.size > maxKeys) list.delete(list.keys().next().value!);
      try { loadStorage()?.setItem(storageKey, JSON.stringify([...list])); } catch { /* Keep session estimates. */ }
    },
  };
}

export function replyTimingKey(source: string, model = '', streaming?: boolean): string {
  return JSON.stringify([source, model, streaming ?? null]);
}
