import type { WorkflowKind } from '../../workflow-settings';

export interface OriginalPanelBridge {
  host: Window & typeof globalThis;
  hostLayer: HTMLElement;
  connectionTab(page?: HTMLElement): void;
  preset(): unknown;
  card(): string | undefined;
  backup(): { source: string; processed?: string; expected: string } | undefined;
  diagnostic(): object | undefined;
  clearDiagnostic(): void;
  importPrompts(data: unknown): number;
  settings(): object;
  replaceVariables(value: Record<string, unknown>): void;
  process(): Promise<void> | undefined;
  restore(): Promise<string | undefined> | undefined;
}
export interface OriginalPanelChrome {
  head: HTMLElement;
  title: HTMLHeadingElement;
  actions: HTMLElement;
}
export interface OriginalPanel {
  title: HTMLHeadingElement;
  panel: HTMLElement;
  surface(): HTMLElement;
  dismissEditor(): boolean;
  refresh(): void;
  dispose(): void;
}
export function installOriginalPanelStyles(doc: Document): () => void;
export function mountOriginalPanel(kind: WorkflowKind, embedded: OriginalPanelBridge,
  makeChrome: () => OriginalPanelChrome): OriginalPanel;
