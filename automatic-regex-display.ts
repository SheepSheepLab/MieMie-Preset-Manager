// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

type Info = (...args: unknown[]) => unknown;
// Tavern Helper's display-only recovery event. The installed 4.12.2 renderer
// uses it to restore front-end frames after SillyTavern replaces a floor's DOM.
const helperRenderMessage = 'TH_REQUEST_RENDER_MESSAGE';
export interface RegexDisplayContext {
  chat: unknown[];
  chatMetadata?: object;
  mainApi?: string;
  extensionSettings?: Record<string, unknown>;
  getPresetManager?(api: string): { getSelectedPresetName(): string; readPresetExtensionField?(options: { path: string }): unknown };
  eventSource?: { events?: Record<string, unknown[]>; emit?(event: string, ...args: unknown[]): Promise<unknown> };
  t(strings: TemplateStringsArray, ...values: unknown[]): string;
  reloadCurrentChat: () => unknown;
  updateMessageBlock(index: number, message: unknown): unknown;
}
function displayRules(ctx: RegexDisplayContext | undefined): string | undefined {
  if (!ctx?.mainApi || !ctx.extensionSettings || !ctx.getPresetManager) return;
  if (ctx.mainApi !== 'openai' || (Array.isArray(ctx.extensionSettings.disabledExtensions) &&
    ctx.extensionSettings.disabledExtensions.includes('regex'))) return '[]';
  try {
    const manager = ctx.getPresetManager('openai');
    if (!manager?.readPresetExtensionField) return;
    const permissions = ctx.extensionSettings.preset_allowed_regex as { openai?: unknown } | undefined;
    if (!Array.isArray(permissions?.openai) || !permissions.openai.includes(manager.getSelectedPresetName())) return '[]';
    const rules = manager.readPresetExtensionField({ path: 'regex_scripts' });
    return JSON.stringify(Array.isArray(rules) ? rules.filter(rule => rule?.markdownOnly && !rule.disabled) : []);
  } catch { /* Preserve the older host's native notice when its rules cannot be inspected. */ }
  return undefined;
}
/** Only the native, already-authorized preset regex reload notice is deferred.
 * Never suppress permission dialogs, manual changes, or unrelated notifications.
 * Redraw visible messages through ST, without reloading/persisting chat data.
 */
export async function automaticRegexDisplay<T>(host: Window & { toastr?: { info: Info } },
  context: () => RegexDisplayContext | undefined, name: string, valid: () => boolean, action: () => Promise<T>, signal?: AbortSignal, quiet = false): Promise<T> {
  const ctx = context(), toast = host.toastr;
  if (signal?.aborted || !ctx || !toast || typeof toast.info !== 'function' || typeof ctx.t !== 'function' ||
      typeof ctx.reloadCurrentChat !== 'function' || typeof ctx.updateMessageBlock !== 'function' || !Array.isArray(ctx.chat)) return action();
  const isValid = () => { try { return valid(); } catch { return false; } };
  const original = toast.info, notices: unknown[][] = [];
  const before = displayRules(ctx);
  const message = ctx.t`Reload the chat for regex to take effect` + '<br><u>' + ctx.t`Click here to reload immediately` + '</u>';
  const escaped = name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const title = ctx.t`Preset '${escaped}' contains enabled regex scripts`;
  let expired = false, completed = false;
  const replay = () => { for (const args of notices.splice(0)) if (!quiet) original.apply(toast, args); };
  const wrapped: Info = function(...args) {
    const options = args[2];
    if (!expired && args[0] === message && args[1] === title && isValid() && options && typeof options === 'object' &&
        (options as { onclick?: unknown }).onclick === ctx.reloadCurrentChat) { notices.push(args); return undefined; }
    return original.apply(toast, args);
  };
  const restore = () => { if (toast.info === wrapped) toast.info = original; };
  try { toast.info = wrapped; } catch { return action(); }
  if (toast.info !== wrapped) return action();
  const cancel = () => { expired = true; restore(); replay(); };
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = host.setTimeout(() => { expired = true; restore(); replay(); }, 20000);
  try {
    const result = await action();
    restore();
    const next = context();
    const sameLoad = () => {
      const current = context();
      return current?.chat === ctx.chat && current.chatMetadata === ctx.chatMetadata;
    };
    const after = displayRules(next);
    const rulesChanged = before === undefined || after === undefined ? notices.length > 0 : before !== after;
    if (!rulesChanged && notices.length && !signal?.aborted && isValid() && sameLoad()) completed = true;
    if (rulesChanged && !signal?.aborted && isValid() && sameLoad()) {
      const root = host.document.querySelector('#chat');
      const source = ctx.eventSource;
      const helperRecovery = source?.emit && source.events?.[helperRenderMessage]?.length
        ? (index: number) => source.emit!(helperRenderMessage, index) : undefined;
      // An older Helper can render these frames without offering recovery.
      // Let its native reload notice handle those floors.
      if (!helperRecovery && root?.querySelector?.('.TH-render iframe,.TH-streaming iframe')) return result;
      // Do not disturb a message currently being edited or an unknown host layout.
      if (root && ![...root.querySelectorAll<HTMLElement>('.mes_edit_textarea,.mes_reasoning_edit_textarea')].some(node => node.getClientRects().length > 0)) {
        try {
          const nodes = [...root.querySelectorAll<HTMLElement>('.mes[mesid]')];
          let safe = true;
          for (let i = 0; i < nodes.length; i++) {
            const index = Number(nodes[i].getAttribute('mesid'));
            if (!isValid() || !sameLoad() || !Number.isSafeInteger(index) || index < 0 || !ctx.chat[index]) { safe = false; break; }
            // Native media formatting can normalize its argument. Preserve the raw message.
            const message = ctx.chat[index] as { mes?: unknown };
            const opening = index === 0 ? message.mes : undefined;
            // Native messageFormatting can expand first-message macros in the live row.
            // A preset display refresh should leave that row unchanged.
            let rendering: unknown;
            try { rendering = ctx.updateMessageBlock(index, structuredClone(message)); }
            finally {
              if (index === 0 && opening !== undefined && message.mes !== opening && ctx.chat[0] === message) message.mes = opening;
            }
            await rendering;
            if (isValid() && sameLoad()) await helperRecovery?.(index);
            if (i % 16 === 15) await new Promise<void>(resolve => host.setTimeout(resolve, 0));
          }
          completed = safe && isValid() && sameLoad();
        } catch { /* Display refresh is optional; replay the native notice on failure. */ }
      }
    }
    return result;
  } finally {
    host.clearTimeout(timer); signal?.removeEventListener('abort', cancel); restore();
    if (!completed) replay();
  }
}
