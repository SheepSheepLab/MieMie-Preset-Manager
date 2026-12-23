// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

type Data = Record<string, unknown>;

export interface GeminiToolCall {
  name: string;
  args?: unknown;
  parts: Data[];
  incomplete: boolean;
}

type Assembly = GeminiToolCall & {
  keys: Set<string>;
  text: string[];
};

const record = (value: unknown): Data | undefined => value && typeof value === 'object' && !Array.isArray(value) ?
  value as Data : undefined;
const isTextPath = (path: unknown) => path === '$.text' || path === '$["text"]' || path === "$['text']";

function textArgument(args: unknown): string | undefined {
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { return; }
  }
  const value = record(args)?.text;
  return typeof value === 'string' ? value : undefined;
}

/** Collect streamed GenerateContent function calls without changing their Parts.
 * Only the reply tools' top-level text argument needs fragment assembly. */
export function collectGeminiToolCalls(parts: readonly Data[]): GeminiToolCall[] {
  const calls: Assembly[] = [];
  const byId = new Map<string, Assembly>();
  const open = new Set<Assembly>();
  for (const part of parts) {
    const fn = record(part.functionCall);
    if (!fn) continue;
    const name = typeof fn.name === 'string' ? fn.name : '';
    const id = fn.id ?? part.id;
    const index = fn.index ?? part.index;
    const idKey = typeof id === 'string' && id ? 'id:' + id : undefined;
    const indexKey = typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 ?
      'index:' + index : undefined;
    const keys = [idKey, indexKey].filter((key): key is string => key !== undefined);
    const fragments = Array.isArray(fn.partialArgs) ? fn.partialArgs.flatMap(fragment => {
      const row = record(fragment);
      return row && isTextPath(row.jsonPath) ? [row] : [];
    }) : [];
    const header = Boolean(name || keys.length) && fn.args === undefined && !Array.isArray(fn.partialArgs);
    const matching = (candidate: Assembly) => !name || !candidate.name || candidate.name === name;
    const identified = idKey ? byId.get(idKey) : undefined;
    let call = identified && matching(identified) ? identified : undefined;
    // Without an ID, attach a fragment only when its target is unambiguous.
    if (!call && indexKey) {
      const indexed = [...open].filter(candidate => candidate.keys.has(indexKey) && matching(candidate) &&
        (!idKey || ![...candidate.keys].some(key => key.startsWith('id:'))));
      if (indexed.length === 1) call = indexed[0];
    }
    if (!call) {
      const possible = [...open].filter(candidate =>
        matching(candidate) && (!keys.length || !candidate.keys.size) && (!header || !name || !candidate.name || keys.length));
      if (possible.length === 1) call = possible[0];
    }
    if (!call) {
      if (!name && !keys.length && fn.args === undefined && !Array.isArray(fn.partialArgs)) continue;
      call = { name, parts: [], incomplete: true, keys: new Set(), text: [] };
      calls.push(call);
    }
    if (name) call.name = name;
    for (const key of keys) call.keys.add(key);
    if (idKey) byId.set(idKey, call);
    const newHeader = call.parts.length === 0 && header;
    call.parts.push(part);
    if (fn.args !== undefined) call.args = fn.args;
    for (const fragment of fragments) {
      if (typeof fragment.stringValue === 'string') call.text.push(fragment.stringValue);
    }
    call.incomplete = fn.willContinue === true ||
      (fn.willContinue === undefined && (newHeader || fragments.some(fragment => fragment.willContinue === true)));
    if (call.incomplete) open.add(call);
    else open.delete(call);
  }
  return calls.map(({ name, args, parts: callParts, incomplete, text }) => {
    let outputArgs = args;
    if (text.length && textArgument(args) === undefined) {
      const joined = text.join('');
      outputArgs = { text: incomplete ? joined.replace(/[\uD800-\uDBFF]$/, '') : joined };
    }
    return { name, parts: callParts, incomplete, args: outputArgs };
  });
}
