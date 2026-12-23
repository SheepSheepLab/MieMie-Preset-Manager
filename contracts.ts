// Copyright (C) 2026 louisSSR
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

import type { LauncherAppearance } from './launcher-appearance';
import type { PresetRegex } from './preset-regex';

/** Native JSON stays authoritative. Unknown keys at every level are retained. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type NativePrompt = { identifier: string; name?: string; role?: string; content?: string; system_prompt?: boolean; marker?: boolean; injection_position?: number; injection_depth?: number; injection_order?: number; injection_trigger?: string[]; forbid_overrides?: boolean; [key: string]: unknown };
export type OrderEntry = { identifier: string; enabled: boolean; [key: string]: unknown };
export type OrderGroup = { character_id: string | number; order: OrderEntry[]; [key: string]: unknown };
export type RawPreset = { prompts: NativePrompt[]; prompt_order: OrderGroup[]; [key: string]: unknown };
export type Snapshot = { name: string; names: string[]; raw: RawPreset; activeGroupId: string | number; revision: string;
  version?: string; nativeSwitchesDiffer?: true; loadedOnly?: true };
export type PresetSelection = Pick<Snapshot, 'name' | 'names'>;
/** Already loaded in the native UI. Has no revision and cannot be used as a write baseline. */
export type LoadedPresetView = Pick<Snapshot, 'name' | 'names' | 'raw' | 'activeGroupId'>;
/** Saved source only; never a native application/generation receipt. */
export type SourcePreset = { name: string; raw: RawPreset; activeGroupId: string | number; fingerprint: string; uses?: readonly {id:string;insert:boolean}[] };
export class NativePresetDraftError extends Error {
  static readonly mismatch = '酒馆正在使用的预设内容与保存的版本不一致。';
  constructor(public readonly presetName: string) {
    super('原生界面有未保存修改。请重新打开预设管理或点击重新读取，以已保存的预设为准。');
  }
}
export class NativePresetSaveRejectedError extends Error {
  constructor(status: number) { super(`酒馆拒绝保存预设（HTTP ${status}）。`); }
}
export interface SettingsReadScope { signal?: AbortSignal; isCurrent(): boolean }
export type CatalogImportStage = 'checking' | 'saving' | 'verifying' | 'retrying' | 'applying' | 'binding';
export interface CatalogImport {
  onStage(stage: CatalogImportStage): void;
  isCurrent?(): boolean;
  signal?: AbortSignal;
}
export interface PresetSelectionScope {
  signal: AbortSignal;
  isCurrent(): boolean;
  onApplying?(): void;
}
/** A saved file and its still pending, chat-scoped runtime update. */
export interface RoomPresetEdit {
  original: Snapshot;
  saved: Snapshot;
  apply(current: () => boolean): Promise<Snapshot | undefined>;
}
export interface RoomPresetHost {
  readonly hostPresetTurn?: boolean;
  afterPresetTurn?(apply: (current: () => boolean) => Promise<void>): boolean;
  trackPresetChange?(task: Promise<unknown>): void;
}
export interface PresetAdapter {
  read(signal?: AbortSignal): Promise<Snapshot>;
  readForReload?(scope: SettingsReadScope, renamedTo?: (missingName: string) => Promise<string | undefined>): Promise<Snapshot>;
  /** A passive read that can complete over a continuously progressing link. */
  readForDisplay?(signal?: AbortSignal): Promise<Snapshot>;
  listLoadedPresets?(): PresetSelection | undefined;
  selectedName?(): string;
  exportSavedPreset?(name?: string): { name: string; text: string };
  readLoadedForDisplay?(): LoadedPresetView | undefined;
  /** Detached native source for preview. Confirm with readPresetByName before accepting a migration. */
  readLoadedPresetByName?(name: string): SourcePreset;
  matchesLoadedPreset?(snapshot: Snapshot): boolean;
  /** Compare only the saved object underpinning an editor during an external native selection. */
  matchesDraftSource?(snapshot: Snapshot): boolean;
  /** A local editor may retain its baseline. This never authorizes a write. */
  keepsOpenEditor?(snapshot: Snapshot): boolean;
  captureAppliedPreset?(name: string): Snapshot;
  selectLoaded?(name: string, expected: Snapshot | LoadedPresetView, scope: PresetSelectionScope): Promise<Snapshot>;
  readSelectionBindingSettings?(snapshot: Snapshot, scope: SettingsReadScope): Promise<string>;
  /** Confirm the current preset for native generation, including supported live switches in its revision. */
  readForGeneration?(signal?: AbortSignal, scope?: SettingsReadScope): Promise<Snapshot>;
  readBindingSettings?(scope: SettingsReadScope): Promise<string | undefined>;
  confirmedBindingDirectory?(scope: SettingsReadScope): Promise<Snapshot | undefined>;
  /** Compare two verified receipts for the Helper's temporary full-reply stream projection. */
  matchesHelperStreamProjection?(before: Snapshot, after: Snapshot): boolean;
  matchesNativeToolProjection?(before: Snapshot, after: Snapshot): boolean;
  /** A temporary directory read failure, never a rejected or conflicting state. */
  isTransientReadError?(error: unknown): boolean;
  /** Server cooldown, in milliseconds, during a recoverable read failure. */
  readRetryAfter?(error: unknown): number | undefined;
  /** Explicit user entry only: reapply the saved preset if native inputs have diverged. */
  restoreSavedPreset?(expectedName: string, scope?: PresetSelectionScope & { evidence?: NativePresetDraftError }): Promise<Snapshot>;
  /** Stock host template for new presets, independent of installed presets. */
  readDefaultPreset?(): Promise<RawPreset>;
  /** Convert stock legacy prompt fields into a separate, writable import copy. */
  prepareImport?(value: unknown): Promise<RawPreset>;
  readPresetByName?(name: string, signal?: AbortSignal): Promise<SourcePreset>;
  /** Disk-confirmed directory in native list order; unsupported formats are excluded separately. */
  directory?(scope?: SettingsReadScope): Promise<{
    names: string[]; supported: string[];
    supports?(name: string): boolean;
    firstSupported?(except?: string): string | undefined;
  }>;
  select(name: string, expected: Snapshot, stillCurrent?: () => boolean, scope?: PresetSelectionScope): Promise<Snapshot>;
  /** Shape an explicitly saved preset for the host's on-disk naming convention. */
  prepareSave?(name: string, raw: RawPreset): RawPreset;
  save(expected: Snapshot, next: RawPreset, migrationSources?: readonly SourcePreset[], scope?: PresetSelectionScope): Promise<Snapshot>;
  /** A draft of a previously selected preset updates that file only. */
  saveDetached?(expected: Snapshot, next: RawPreset, current: () => boolean, sources?: readonly SourcePreset[]): Promise<RawPreset>;
  saveForTurn?(expected: Snapshot, next: RawPreset, original: Snapshot, current: () => boolean,
    migrationSources?: readonly SourcePreset[]): Promise<RoomPresetEdit>;
  create(expected: Snapshot, name: string, raw: RawPreset, catalogImport?: CatalogImport): Promise<Snapshot>;
  appendSavedRegex?(name:string,scripts:readonly PresetRegex[]):Promise<void>;
  bindRegex?(expected: Snapshot, name: string, scripts: readonly PresetRegex[]): Promise<Snapshot>;
  rename(expected: Snapshot, name: string): Promise<Snapshot>;
  remove(expected: Snapshot, receipt?: SettingsReadScope): Promise<Snapshot>;
  /** True only when this exact verified read covers every notification and host state is still unchanged. */
  coversNotifications?(snapshot: Snapshot): boolean;
  /** Read-only generation fallback when the same verified native preset is still applied. */
  matchesAppliedPreset?(snapshot: Snapshot): boolean;
  subscribe?(callback: (source?: 'settings' | 'preset') => void): () => void;
  dispose?(): void;
}
export type PromptPatch = Partial<Pick<NativePrompt, 'name' | 'role' | 'content' | 'injection_position' | 'injection_depth' | 'injection_order' | 'injection_trigger' | 'forbid_overrides'>>;
export type Row = { ambiguity?: string; prompt: NativePrompt; enabled: boolean; attached: boolean; category: string; editable: boolean; copyable: boolean; detachable: boolean; deletable: boolean; toggleable: boolean };
export interface ManagerState { snapshot: Snapshot | null; recovery: { name: string; raw: RawPreset } | null;
  nextPreset?: string; savedForTurn?: boolean;
  /** Local session; confirmed snapshot and host revision never become a draft baseline. */
  pendingRaw: RawPreset | null; dirty: boolean; conflict: boolean; localRevision: number;
  busy: boolean; error: string; category: string;
  draft: { id: string; patch: PromptPatch; revision: string } | null;
  parametersDraft: { patch: import('./preset-parameters').ParameterPatch; revision: string } | null;
  migrationDraft: { content: string; baseline: string | undefined; patch?: PromptPatch; baselinePrompt?: NativePrompt; batchDirty?: boolean } | null;
}
export interface ManagerController {
  migration: import('./migration-controller').MigrationController;
  binding?: import('./chat-preset-coordinator').PresetBindingService;
  state: ManagerState;
  subscribe(fn: () => void): () => void;
  refresh(): Promise<void>;
  refreshAfterBinding?(): Promise<void>;
  prepareOpen(): Promise<void>;
  cancelOpen?(): void;
  /** Explicit confirmed discard-and-reload; subscription refresh never discards edits. */
  reload(): Promise<void>;
  /** The preset picker can use a verified binding while the editing snapshot is unavailable. */
  presetSelection?(): PresetSelection | null;
  loadedPreview?(): LoadedPresetView | undefined;
  previewChoices?(): ReadonlySet<string> | undefined;
  revision(): string;
  saveChanges(): Promise<void>;
  cancelChanges(): void;
  rows(allCategories?: boolean): Row[];
  categories(): string[];
  category(name: string): void;
  select(name: string): Promise<void>;
  deferNativePreset?(name: string, apply: (name: string) => Promise<void>): boolean;
  importText(name: string, text: string, scripts?: readonly PresetRegex[], catalogImport?: CatalogImport): Promise<void>;
  readBoundRegexCount(name: string, signal: AbortSignal): Promise<number | undefined>;
  canBindRegex?(name:string):boolean;
  bindRegex(name: string, scripts: readonly PresetRegex[]): Promise<void>;
  exportText(): Promise<{ name: string; text: string }>;
  exportRecovery(): { name: string; text: string };
  copyPreset(): Promise<void>;
  newPreset(name: string): Promise<void>;
  renamePreset(name: string): Promise<void>;
  deletePreset(): Promise<void>;
  edit(id: string): void;
  draft(patch: PromptPatch): void;
  cancelEdit(): void;
  saveEdit(): Promise<void>;
  editParameters(): void;
  draftParameters(patch: import('./preset-parameters').ParameterPatch): void;
  cancelParameters(): void;
  saveParameters(): Promise<void>;
  addPrompt(): Promise<void>;
  copyPrompt(id: string): Promise<void>;
  toggle(id: string): Promise<void>;
  detach(id: string): Promise<void>;
  attach(id: string): Promise<void>;
  deletePrompt(id: string): Promise<void>;
  move(id: string, beforeId: string | null, expectedRevision: string, results?: ReadonlySet<string>): Promise<void>;
  dispose(): void;
}
export interface ManagerView {
  panel: HTMLElement;
  readonly launcherAppearance?: LauncherAppearance;
  open(): void;
  /** Local hiding for lifecycle cleanup; user actions go through the installed route. */
  close(): void;
  requestBack?(source?: string): boolean;
  ownsEvent?(event: Event): boolean;
  setCloseHandler(handler: (() => unknown) | null): void;
  /** Visual ownership only; never alters the local edit session. */
  setPresentation?(mode: 'local' | 'native' | 'hub'): void;
  dispose(): void;
}
