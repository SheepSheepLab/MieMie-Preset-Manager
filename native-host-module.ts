// SPDX-License-Identifier: GPL-3.0-or-later
// Tavern Helper runs this bundle in a child realm. Ordinary import() there would
// initialize another copy of SillyTavern's modules, with an empty secret_state.
type NativeModulePath = '/script.js' | '/scripts/group-chats.js' | '/scripts/secrets.js' | '/scripts/openai.js' | '/scripts/textgen-settings.js' | '/scripts/tauri/chat/transport.js' | '/scripts/user.js';
export async function hostModule(host: Window, path: NativeModulePath) {
  const base = host.location?.href;
  if (!base) return undefined;
  try {
    const url = new URL(path, base);
    if (typeof window !== 'undefined' && host === window) return await import(/* webpackIgnore: true */ url.href);
    const realm = host as Window & { Function?: FunctionConstructor };
    if (!realm.Function) return undefined;
    // The function source is fixed. Only the URL of a bundled native module is passed as data.
    const load = realm.Function('url', 'return import(url)') as (url: string) => Promise<unknown>;
    return await load(url.href);
  } catch { return undefined; }
}
