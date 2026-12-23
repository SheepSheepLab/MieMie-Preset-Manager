// SPDX-License-Identifier: GPL-3.0-or-later
import { estimateBody, type Reading } from './prompt-usage';
import { logBlockTokens, type LogBlock } from './context-log-content';
import type { InputUsage } from './context-log-store';

// A missing counter and an explicit zero carry different information. The
// provider's input is the only valid denominator, never the local log total.
export function cacheMetrics(usage?: InputUsage) {
  const count = (n?: number) => n != null && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  const input = count(usage?.inputTokens), hit = count(usage?.cachedTokens);
  const conflict = input != null && hit != null && hit > input;
  const miss = !conflict && input != null && hit != null ? input - hit : undefined;
  const rate = !conflict && input && hit != null ? hit / input : undefined;
  return { input, hit, miss, rate, conflict };
}

export function cachePercent(rate?: number) {
  if (rate == null) return '—';
  if (rate > 0 && rate < .001) return '<0.1%';
  if (rate < 1 && rate > .999) return '>99.9%';
  return Math.round(rate * 1000) / 10 + '%';
}

function matchingUnits(a: string, b: string) {
  const length = Math.min(a.length, b.length);
  let i = 0;
  while (i < length && a.charCodeAt(i) === b.charCodeAt(i)) ++i;
  if (i && /[\ud800-\udbff]/.test(a[i-1])) --i;
  return i;
}

// Compare the same message projection that the player can inspect. Source
// labels, local token counts and picker state are not part of the prompt.
// Binary attachments and tool arguments have deliberately been left out.
export function compareLogPrefix(before: LogBlock[], after: LogBlock[]) {
  const shared: Reading = { value: 0 };
  const sections = [0,0,0,0,0];
  const add = (block: LogBlock, tokens: Reading) => {
    shared.value += tokens.value;
    if (tokens.estimate) shared.estimate = true;
    sections[block.section] += tokens.value;
  };
  let index = 0, offset = 0, opaque = false;
  let reason: 'same'|'added'|'ended'|'role'|'text' = 'same';
  for (; index < Math.max(before.length,after.length); index++) {
    const a = before[index], b = after[index];
    if (!a || !b) { reason = b ? 'added' : 'ended'; break; }
    if (a.role !== b.role || a.name !== b.name || !!a.nested !== !!b.nested) { reason = 'role'; break; }
    if (a.text !== b.text) {
      reason = 'text';
      offset = matchingUnits(a.text,b.text);
      if (offset) add(b,estimateBody(b.text.slice(0,offset)));
      break;
    }
    if (!opaque && /〔(?:媒体|图片|视频|音频|附件|结构化内容|调用 )/.test(b.text)) opaque = true;
    add(b,logBlockTokens(b));
  }
  return { shared, sections, index, offset, reason, opaque };
}

// A window for the two-line preview only. The original text is never modified.
export function previewChange(block: LogBlock | undefined, offset: number, roleChanged: boolean) {
  if (!block) return { leading: '', changed: '已到末尾' };
  const text = block.text;
  let start = Math.max(0,offset - 16), end = Math.min(text.length,offset + 36);
  if (start && /[\udc00-\udfff]/.test(text[start])) --start;
  if (end < text.length && /[\udc00-\udfff]/.test(text[end])) ++end;
  const visible = (s: string) => s.replace(/\n/g,'↵').replace(/\r/g,'␍').replace(/\t/g,'⇥').replace(/ /g,'·');
  return {
    leading: (start ? '…' : '') + visible(text.slice(start,offset)),
    changed: (roleChanged ? [block.nested && '工具内',block.role,block.name].filter(Boolean).join(' / ') + '　' : '') +
      (visible(text.slice(offset,end)) || (text ? '〔段尾〕' : '〔空消息〕')) + (end < text.length ? '…' : ''),
  };
}
