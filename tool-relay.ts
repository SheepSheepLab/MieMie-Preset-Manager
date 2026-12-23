// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

type Fields = Record<string, unknown>;
type YamlParser = { parse(source: string): unknown };

const toolPostProcessing = new Map([
  ['merge', 'merge_tools'], ['claude', 'merge_tools'], ['semi', 'semi_tools'],
  ['strict', 'strict_tools'], ['single', 'strict_tools'],
]);
const toolFields = new Set(['messages', 'tools', 'tool_choice']);

function withoutToolFields(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const entries = Object.entries(value);
  const kept = entries.filter(([key]) => !toolFields.has(key));
  return kept.length === entries.length ? value : Object.fromEntries(kept);
}

function protectInclude(value: unknown): unknown {
  if (!Array.isArray(value)) return withoutToolFields(value);
  const rows = value.map(withoutToolFields);
  return rows.some((row, index) => !Object.is(row, value[index])) ? rows : value;
}

function protectExclude(value: unknown): unknown {
  if (Array.isArray(value)) {
    // The server uses each array item as an object key.
    const kept = value.filter(key => !toolFields.has(String(key)));
    return kept.length === value.length ? value : kept;
  }
  if (typeof value === 'string' && toolFields.has(value)) return [];
  return withoutToolFields(value);
}

/** Keep SillyTavern's server-side transforms from discarding this request's tool exchange. */
export async function protectNativeToolRelay(request: Fields, host: Window, packed: boolean): Promise<void> {
  const originalMode = request.custom_prompt_post_processing;
  const mode = packed && typeof originalMode === 'string' ? toolPostProcessing.get(originalMode) : undefined;
  const changes: Fields = {};
  if (mode) changes.custom_prompt_post_processing = mode;

  if (request.chat_completion_source === 'custom') {
    let yaml: YamlParser | undefined;
    for (const [key, protect] of [
      ['custom_include_body', protectInclude], ['custom_exclude_body', protectExclude],
    ] as const) {
      const original = request[key];
      if (typeof original !== 'string' || !original.trim()) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(original);
      } catch {
        if (!yaml) {
          try {
            const { yaml: parser } = await import(/* webpackIgnore: true */ new URL('lib.js', host.location.href).href) as
              { yaml: YamlParser };
            if (typeof parser?.parse !== 'function') throw Error();
            yaml = parser;
          } catch {
            throw Error('无法检查自定义接口的附加参数。请刷新酒馆，再重试工具调用。');
          }
        }
        // The native server ignores invalid YAML in these two fields.
        try { parsed = yaml.parse(original); } catch { continue; }
      }
      const safe = protect(parsed);
      if (!Object.is(safe, parsed)) changes[key] = JSON.stringify(safe);
    }
  }

  Object.assign(request, changes);
}
