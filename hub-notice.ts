// SPDX-License-Identifier: GPL-3.0-or-later

type NoticeResult = 'success' | 'error' | 'pending';

export type PresetHubNoticeEntry = {
  title?: string;
  detail?: string;
  progress?: number | null;
  actions?: {label: string; run(): unknown}[];
  renderCompact?(entry: PresetHubNoticeEntry, document: Document): Node;
  renderExpanded?(entry: PresetHubNoticeEntry, document: Document): Node;
  renderPreview?(entry: PresetHubNoticeEntry, document: Document): Node;
};

export type PresetHubNoticeSource = {
  setForeground(id: string, visible: boolean): boolean;
  upsertTask(id: string, entry: PresetHubNoticeEntry): boolean;
  finishTask(id: string, entry: PresetHubNoticeEntry & {status: NoticeResult}, options?: {
    retain?: boolean;
    notify?: boolean;
    onComplete?(result: {entry: PresetHubNoticeEntry; remove(): boolean}): void;
  }): boolean;
  removeTask(id: string): boolean;
  pushTemporary(id: string, entry: PresetHubNoticeEntry): boolean;
  removeTemporary?(id: string): boolean;
  upsertPanel(id: string, entry: PresetHubNoticeEntry): boolean;
  removePanel(id: string): boolean;
  dispose(): void;
};

export type PresetHubNoticeContext = {
  signal: AbortSignal;
  registerNotifications?(options: {accent: string}): PresetHubNoticeSource | false;
};

const sourceMethods = [
  'setForeground', 'upsertTask', 'finishTask', 'removeTask',
  'pushTemporary', 'upsertPanel', 'removePanel', 'dispose',
] as const;

/** Notification capability is optional for every API2 Session. */
export function registerPresetHubNotices(api: PresetHubNoticeContext, valid: () => boolean) {
  if (api.signal.aborted || !valid()) return null;
  let source: PresetHubNoticeSource | false | undefined;
  try {
    source = api.registerNotifications?.({accent: '#E8BB70'});
    if (source && !api.signal.aborted && valid() &&
        sourceMethods.every(method => typeof source === 'object' && typeof source[method] === 'function')) return source;
  } catch {
    console.warn('[咩咩预设管理] Hub 通知来源不可用，本轮继续使用独立提示。');
  }
  if (source) disposePresetHubNotices(source);
  return null;
}

export function disposePresetHubNotices(source: PresetHubNoticeSource | null) {
  try { source?.dispose?.(); }
  catch { console.warn('[咩咩预设管理] 无法释放旧 Hub 通知来源。'); }
}
