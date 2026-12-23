// SPDX-License-Identifier: GPL-3.0-or-later
import type { WorkflowChatMessage } from './preset-workflows';
import type { LogRound } from './context-log-store';

// Do not write IDs into ST messages. A position alone (especially the last
// message) isn't evidence, since ST reuses it for a new generation.
export interface ReplySlot { floor: number; swipe: number; stamp: string }
type Times = { gen_started?:unknown; gen_finished?:unknown; send_date?:unknown };
function clock(v: unknown) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && /^[\d TtZz:.,+-]+$/.test(v)) {
    if (/^\d+$/.test(v)) return Number(v);
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : undefined;
  }
  if (v && typeof v === 'object' && Object.prototype.toString.call(v) === '[object Date]') return Date.prototype.getTime.call(v);
  return undefined;
}
function stamp(info?: Times) {
  if (!info) return;
  const a = clock(info.gen_started), b = clock(info.gen_finished);
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return;
  return a + '/' + b + '/' + (clock(info.send_date) ?? '');
}
function slotStamp(msg: WorkflowChatMessage, swipe: number) {
  if ((msg.swipe_id ?? 0) === swipe) return stamp(msg) ?? stamp(msg.swipe_info?.[swipe]);
  return stamp(msg.swipe_info?.[swipe]);
}
export function replySlot(chat: WorkflowChatMessage[], floor: number): ReplySlot | undefined {
  const message = chat[floor];
  if (!message || message.is_user || message.is_system || message.mes === '...') return;
  const swipe = message.swipe_id ?? 0;
  const key = slotStamp(message,swipe);
  return key ? {floor,swipe,stamp:key} : undefined;
}

// Resolve on demand, once for all requested rows. Copied messages, missing
// swipes and moved slots don't silently inherit someone else's metadata.
export function liveSlots(chat: WorkflowChatMessage[], rows: LogRound[]) {
  const wanted = new Map<string,ReplySlot|null>();
  for (const {sends} of rows) for (const {slot} of sends) {
    if (slot) wanted.set(slot.stamp,wanted.has(slot.stamp) ? null : slot);
  }
  const unique = new Set<string>();
  if (wanted.size) for (let floor=0;floor<chat.length;floor++) {
    const msg = chat[floor];
    if (!msg || msg.is_user || msg.is_system) continue;
    const length = Math.max(1,msg.swipes?.length ?? 0,msg.swipe_info?.length ?? 0);
    for (let swipe=0;swipe<length;swipe++) {
      const key = slotStamp(msg,swipe);
      const link = key && wanted.get(key);
      if (!link) continue;
      if (link.floor !== floor || link.swipe !== swipe) {
        unique.delete(link.stamp);
        wanted.set(link.stamp,null);
      } else unique.add(link.stamp);
    }
  }
  return unique;
}
