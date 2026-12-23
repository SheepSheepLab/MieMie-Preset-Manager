// Copyright (C) 2026 SheepSheepLab
// Header adapted from MieMie Story Director
// (commit 90e23f85803b6b07d91bcda2a08ed94c6474ec9b).
// SPDX-License-Identifier: GPL-3.0-or-later
// Presentation only. Never reads or changes controller, draft or preset state.
interface CharacterHeaderContext {
  groupId?: unknown;
  characterId?: string | number;
  characters?: Record<string | number, { name?: string } | undefined>;
  eventTypes?: Record<string, string>;
  eventSource?: {
    on(event: string, callback: () => void): unknown;
    removeListener(event: string, callback: () => void): unknown;
  };
}

/** Match the official Director/Polisher current-character header, read-only. */
export function mountCharacterHeader(host: Window, label: HTMLElement) {
  const source = host as Window & { SillyTavern?: { getContext(): CharacterHeaderContext } };
  let disposed = false, events: CharacterHeaderContext['eventSource'], names: string[] = [];
  function unbind() {
    for (const name of names) events?.removeListener(name,refresh);
    names = []; events = undefined;
  }
  function refresh() {
    if (disposed) return;
    let context: CharacterHeaderContext | undefined;
    try { context = source.SillyTavern?.getContext(); } catch { /* Host not ready; header only. */ }
    const character = !context?.groupId && context?.characterId !== undefined ? context.characters?.[context.characterId] : undefined;
    const text = character ? `当前角色：${character.name || context!.characterId}` : '请打开单人角色聊天';
    if (label.textContent !== text) label.textContent = text;
    label.title = text;
    const next = context?.eventSource;
    const nextNames = [...new Set(['CHAT_CHANGED','CHARACTER_EDITED','CHARACTER_RENAMED'].map(key => context?.eventTypes?.[key]).filter((name): name is string => !!name))];
    if (next !== events || nextNames.join('\0') !== names.join('\0')) {
      unbind();
      if (next && typeof next.on === 'function' && typeof next.removeListener === 'function') {
        events = next; names = nextNames;
        for (const name of names) events.on(name,refresh);
      }
    }
  }
  refresh();
  return { refresh, dispose() { if (disposed) return; disposed = true; unbind(); } };
}
