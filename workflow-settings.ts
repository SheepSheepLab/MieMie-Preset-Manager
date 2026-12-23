// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { DEFAULT_PROMPT_LIBRARIES, withDefaultPrompts } from './workflow-legacy/director-defaults.cjs';
import { DEFAULT_RULES, WUXIA_EXAMPLE } from './workflow-legacy/polisher.cjs';

export type WorkflowKind = 'director' | 'polisher';
export type WorkflowLane = 'planning' | 'requirement' | 'writer' | 'polish' | 'translate';
export interface WorkflowPrompt { id: string; lane: WorkflowLane; name: string; content: string; target?: string; builtin?: boolean }
export interface WorkflowConnection { profileId?: string }
export interface WorkflowBackup { scope: string; id: number; swipe: number; nativeStamp?: string; source: string; expected: string; processed?: string; protectedTags?: string[] }
export interface WorkflowPreferences {
  director?: boolean;
  polisher?: boolean;
  directorPrompts?: string[];
  polisherPrompt?: string;
  sendPolisherOriginal?: boolean;
}
type Data = Record<string, unknown>;
type Scope = { type: 'extension'; extension_id: string };
export interface WorkflowBridge {
  getVariables?(scope: Scope): unknown;
  getPreset?(name: 'in_use'): unknown;
  setChatMessages?(messages: Array<{ message_id: number; message: string }>, options: { refresh: 'affected' }): Promise<void> | void;
  refreshOneMessage?(id: number): Promise<void> | void;
  saveReply?(message: object, save: (writeNow?: () => Promise<void>) => Promise<void> | void, signal: AbortSignal): Promise<boolean>;
  /** Returns undefined when a temporary read failure can be retried. */
  readChatFile?(signal: AbortSignal): Promise<unknown[] | undefined>;
  formatMessage?(text: string, depth: number): string;
}
export const workflowNames: Record<WorkflowKind, string> = { director: '故事导演', polisher: '润色工具' };
export const workflowLanes: Record<WorkflowLane, string> = {
  planning: '导演规划', requirement: '最高指令', writer: '主模型提示词', polish: '润色', translate: '翻译',
};
export const isDirectorPrompt = (entry: WorkflowPrompt) => !['polish', 'translate'].includes(entry.lane);
export const isWorkflowLane = (value: unknown): value is WorkflowLane =>
  typeof value === 'string' && Object.hasOwn(workflowLanes, value);
const rootKey = 'miemie_preset_manager_workflows_v1';
const legacyIds: Record<WorkflowKind, string> = { director: 'meeme_story_planner_v1', polisher: 'meeme_translation_v1' };
export const dataObject = (value: unknown): Data => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};
const text = (value: unknown) => typeof value === 'string' ? value : '';
const directorGroups = [
  ['plannings', 'planning'], ['requirements', 'requirement'], ['writers', 'writer'],
] as const;
const builtins: WorkflowPrompt[] = [
  ...directorGroups.flatMap(([group, lane]) => DEFAULT_PROMPT_LIBRARIES[group]
    .map(({ id, name, content }) => ({ id, lane, name, content, builtin: true }))),
  { id: 'meeme-builtin-translation', lane: 'translate', name: '翻译示例', content: DEFAULT_RULES, target: '简体中文', builtin: true },
  { id: 'meeme-builtin-polish', lane: 'polish', name: '润色示例', content: WUXIA_EXAMPLE, target: '简体中文', builtin: true },
];
function readConnection(input: unknown): WorkflowConnection {
  const id = text(dataObject(input).profileId);
  return id ? { profileId: id } : {};
}

function readPrompt(value: unknown): WorkflowPrompt | undefined {
  const item = dataObject(value);
  const id = text(item.id), name = text(item.name).trim(), content = text(item.content);
  if (!id || !name || !isWorkflowLane(item.lane) || typeof item.content !== 'string') return;
  const target = item.lane === 'polish' || item.lane === 'translate' ? text(item.target).trim() || '简体中文' : undefined;
  return { id, name, content, lane: item.lane, target };
}

function readBackup(value: unknown): value is WorkflowBackup {
  const b = dataObject(value);
  return typeof b.scope === 'string' && Number.isSafeInteger(b.id) && Number.isSafeInteger(b.swipe) &&
    typeof b.source === 'string' && typeof b.expected === 'string';
}

export function normalizeWorkflowPreferences(value: Data): WorkflowPreferences {
  const result: WorkflowPreferences = {};
  if (value.director === true) result.director = true;
  if (value.polisher === true) result.polisher = true;
  if (Array.isArray(value.directorPrompts))
    result.directorPrompts = [...new Set(value.directorPrompts.filter((id): id is string => typeof id === 'string'))];
  if (typeof value.polisherPrompt === 'string') result.polisherPrompt = value.polisherPrompt;
  if (typeof value.sendPolisherOriginal === 'boolean') result.sendPolisherOriginal = value.sendPolisherOriginal;
  return result;
}

export function createWorkflowStore(host: Pick<Window, 'localStorage' | 'crypto'>, bridge: WorkflowBridge) {
  let serial = 0;
  const newId = () => host.crypto?.randomUUID?.() ??
    'workflow-' + Date.now().toString(36) + '-' + (++serial).toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  let saved: Data = {}, director: Data = {}, polisher: Data = {};
  try { saved = dataObject(JSON.parse(host.localStorage.getItem(rootKey) ?? 'null')); } catch { /* In-memory session. */ }
  try {
    if (bridge.getVariables)
      director = withDefaultPrompts({ getVariables: bridge.getVariables }).getVariables({ type: 'extension', extension_id: legacyIds.director });
  } catch { /* The library still starts with the bundled defaults. */ }
  try { polisher = dataObject(bridge.getVariables?.({ type: 'extension', extension_id: legacyIds.polisher })); } catch { /* Optional migration. */ }

  const migrated: unknown[] = [];
  const directorDefault: string[] = [];
  for (const [group, lane] of directorGroups) {
    const entries = Array.isArray(director[group]) ? director[group] : DEFAULT_PROMPT_LIBRARIES[group];
    for (const entry of entries) {
      const prompt = dataObject(entry);
      migrated.push({ ...prompt, lane });
      if (prompt.enabled === true && typeof prompt.id === 'string') directorDefault.push(prompt.id);
    }
  }
  for (const value of Array.isArray(polisher.library) ? polisher.library : []) {
    const entry = dataObject(value), contents = dataObject(entry.data);
    migrated.push({ id: entry.id, name: entry.name, content: contents.rules, target: contents.target, lane: entry.mode });
  }
  const choices = Array.isArray(saved.library) ? saved.library : migrated;
  let custom = choices.map(readPrompt).filter((entry): entry is WorkflowPrompt =>
    Boolean(entry && !builtins.some(item => item.id === entry.id)));
  custom = [...new Map(custom.map(entry => [entry.id, entry])).values()];
  const defaultDirectorIds = Array.isArray(saved.directorDefault) ? saved.directorDefault.filter((item): item is string =>
    typeof item === 'string') : [...new Set(directorDefault)];
  const rawConnections = dataObject(saved.connections);
  let connections = {
    director: readConnection(rawConnections.director),
    polisher: readConnection(rawConnections.polisher),
  };
  const legacyConfig = dataObject(polisher.config);
  let roles = { ...dataObject(polisher.cards), ...dataObject(saved.roles) };
  let protectedTags = text(saved.protectedTags ?? legacyConfig.protectedTags);
  let backups = (Array.isArray(saved.backups) ? saved.backups : Array.isArray(polisher.backups) ?
    polisher.backups : [polisher.backup]).filter(readBackup);
  function save() {
    try {
      host.localStorage.setItem(rootKey, JSON.stringify({ library: custom, connections, protectedTags, backups, roles, directorDefault: defaultDirectorIds }));
      return true;
    } catch { return false; }
  }
  function library() { return [...custom, ...builtins]; }
  function selectedDirector(prefs: WorkflowPreferences) {
    const entries = new Map(library().filter(isDirectorPrompt).map(entry => [entry.id, entry]));
    return (prefs.directorPrompts ?? defaultDirectorIds).flatMap(id => {
      const entry = entries.get(id);
      return entry ? [entry] : [];
    });
  }
  function rolePreferences(card?: string) {
    return card ? dataObject(roles[card]) : {};
  }
  function selectedPolisher(prefs: WorkflowPreferences, card?: string) {
    const old = rolePreferences(card);
    const legacySelection = Object.hasOwn(old, 'selectedPromptId') ? text(old.selectedPromptId) :
      text(dataObject(old.selections)[text(old.mode) || 'translate']) ||
      (old.mode === 'translate' ? 'meeme-builtin-translation' : 'meeme-builtin-polish');
    const selection = prefs.polisherPrompt ?? legacySelection;
    return library().find(entry => entry.id === selection && !isDirectorPrompt(entry));
  }
  function writeConnection(kind: WorkflowKind, next: WorkflowConnection) {
    const previous = connections;
    connections = { ...connections, [kind]: next };
    if (!save()) { connections = previous; throw Error('浏览器无法保存接口设置。'); }
  }
  // A profile is a reference. Its address, model and credential stay in Connection Manager.
  function selectProfile(kind: WorkflowKind, id: string) {
    if (!id || connections[kind].profileId === id) return;
    writeConnection(kind, { profileId: id });
  }
  function savePrompt(input: Omit<WorkflowPrompt, 'id'> & { id?: string }) {
    const id = input.id ?? newId();
    if (builtins.some(item => item.id === id)) throw Error('请复制内置提示词后编辑。');
    const entry = readPrompt({ ...input, id });
    if (!entry) throw Error('请填写有效的提示词名称和内容。');
    const previous = custom;
    custom = custom.some(item => item.id === id) ? custom.map(item => item.id === id ? entry : item) : [entry, ...custom];
    if (!save()) { custom = previous; throw Error('浏览器无法保存提示词。'); }
    return entry;
  }
  function replacePanelLibrary(kind: WorkflowKind, items: WorkflowPrompt[]) {
    const seen = new Set<string>();
    const next = items.flatMap(item => {
      if (builtins.some(entry => entry.id === item.id)) return [];
      const entry = readPrompt(item);
      if (!entry || seen.has(entry.id) || isDirectorPrompt(entry) !== (kind === 'director'))
        throw Error('提示词格式无效，未保存本次更改。');
      seen.add(entry.id);
      return [entry];
    });
    const previous = custom;
    const current = custom.filter(entry => isDirectorPrompt(entry) === (kind === 'director'));
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    custom = [...custom.filter(entry => isDirectorPrompt(entry) !== (kind === 'director')), ...next];
    if (!save()) { custom = previous; throw Error('浏览器无法保存提示词。'); }
  }
  function deletePrompt(id: string) {
    if (builtins.some(item => item.id === id)) throw Error('内置提示词可以关闭。');
    const previous = custom;
    custom = custom.filter(item => item.id !== id);
    if (!save()) { custom = previous; throw Error('浏览器无法保存提示词。'); }
  }
  function movePrompt(id: string, target: string) {
    const from = custom.findIndex(item => item.id === id);
    const to = custom.findIndex(item => item.id === target);
    if (from < 0 || to < 0 || from === to) return;
    const previous = custom;
    custom = [...custom];
    const [item] = custom.splice(from, 1);
    custom.splice(to, 0, item);
    if (!save()) { custom = previous; throw Error('浏览器无法保存条目顺序。'); }
  }
  function importPrompts(input: unknown, kind: WorkflowKind, expectedLane?: WorkflowLane) {
    const value = dataObject(input);
    if (value.version !== 1) throw Error('提示词文件版本不兼容。');
    let incoming: unknown[];
    if (value.format === 'miemie-workflow-prompts' && Array.isArray(value.entries)) incoming = value.entries;
    else if (kind === 'polisher' && value.format === 'meeme-prompt')
      incoming = [{ lane: value.mode, name: value.name, content: value.rules, target: value.target }];
    else if (kind === 'director' && value.type === 'meeme-director-requirements' && Array.isArray(value.entries)) {
      const lane = directorGroups.find(([group]) => group === (value.library ?? 'requirements'))?.[1];
      incoming = value.entries.map(item => ({ ...dataObject(item), lane }));
    } else throw Error('提示词文件格式不兼容。');
    if (!incoming.length) throw Error('文件中没有可导入的提示词。');
    const imported = incoming.map(item => {
      const prompt = readPrompt({ ...dataObject(item), id: newId() });
      if (!prompt || isDirectorPrompt(prompt) !== (kind === 'director')) throw Error('文件中有无效或属于其他工具的条目。');
      if (value.format !== 'miemie-workflow-prompts' && expectedLane && prompt.lane !== expectedLane) throw Error('请选择与当前提示词分类相符的文件。');
      return prompt;
    });
    const previous = custom;
    custom = [...imported, ...custom];
    if (!save()) { custom = previous; throw Error('浏览器无法保存导入的提示词。'); }
    return imported.length;
  }
  function rememberBackup(backup: WorkflowBackup) {
    const previous = backups;
    backups = [...backups.filter(item => item.scope !== backup.scope || item.id !== backup.id || item.swipe !== backup.swipe ||
      item.nativeStamp !== backup.nativeStamp), backup];
    if (!save()) { backups = previous; throw Error('无法保存原文备份，已保留当前正文。'); }
  }
  function retainBackups(scope: string, retain: (entry: WorkflowBackup) => boolean) {
    const previous = backups;
    const next = backups.filter(entry => entry.scope !== scope || retain(entry));
    if (next.length === backups.length) return;
    backups = next;
    if (!save()) backups = previous;
  }
  return {
    library, selectedDirector, selectedPolisher, rolePreferences, savePrompt, replacePanelLibrary, deletePrompt, movePrompt, importPrompts,
    selectProfile, connection: (kind: WorkflowKind): WorkflowConnection => ({ ...connections[kind] }),
    protectedTags: () => protectedTags,
    saveRolePreferences(card: string, value: Data) {
      const previous = roles;
      roles = { ...roles, [card]: { ...rolePreferences(card), ...value } };
      if (!save()) { roles = previous; throw Error('浏览器无法保存角色润色设置。'); }
    },
    setProtectedTags(value: string) {
      if (value === protectedTags) return;
      const previous = protectedTags;
      protectedTags = value;
      if (!save()) { protectedTags = previous; throw Error('浏览器无法保存保护标签。'); }
    },
    backupsFor: (scope: string) => backups.filter(item => item.scope === scope),
    backup: (scope: string, id: number, swipe: number) => backups.filter(item => item.scope === scope && item.id === id && item.swipe === swipe).at(-1),
    rememberBackup,
    retainBackups,
  };
}

export type WorkflowStore = ReturnType<typeof createWorkflowStore>;
