// SPDX-License-Identifier: GPL-3.0-or-later
export type LimitKind = 'rpm' | 'tpm' | 'minute' | 'daily' | 'billing' | 'capacity';
export const limitLabel: Record<LimitKind, string> = {
  rpm: '每分钟请求数已达上限', tpm: '每分钟 Token 已达上限', minute: '触发短时限流',
  daily: '今日额度已用完', billing: '配额或账单受限', capacity: '服务暂时繁忙',
};
type Data = Record<string, unknown>;
const list = (value: unknown): Data[] =>
  Array.isArray(value) ? value.filter(v => v && typeof v === 'object') : [];
const daily = /per[ _-]?(?:day|24h)|daily|\brpd\b|每日配额|每天|当日额度/i;
const minute = /per[ _-]?minute|\b(?:tpm|rpm)\b|每分钟/i;
const second = /per[ _-]?second|\b(?:rps|tps)\b|每秒/i;
const billing = /insufficient[_ -](?:quota|credits?|balance)|(?:out of|exhausted)[_ -]credits?|credits?[_ -]exhausted|billing[_ -](?:not[_ -]enabled|hard[_ -]limit|disabled)|prepay|\bbalance (?:is )?(?:low|too low|exhausted|insufficient)|spend.?cap|per[ _-]?(?:week|month|year)|余额不足|账单受限/i;

// Some providers send the same generic "check your plan and billing" message
// for both short rate windows and exhausted accounts. Prefer the violation ID.
export function quotaKind(error: Data | undefined, message: string, delayed: boolean): LimitKind | undefined {
  const code = [error?.type, error?.code].join(' ');
  const limits = list(error?.details).flatMap(detail => list(detail.violations));
  const dimensions = limits.map(v => [v.quotaId, v.quotaMetric].join(' ')).join(' ');
  if (daily.test(dimensions) || daily.test(code)) return 'daily';
  if (billing.test(code) || billing.test(dimensions) || billing.test(message)) return 'billing';
  const detail = minute.test(dimensions) || second.test(dimensions) ? dimensions : message;
  if (daily.test(detail)) return 'daily';
  if (minute.test(detail)) {
    if (/token|\btpm\b|词元/i.test(detail)) return 'tpm';
    if (/request|\brpm\b|请求/i.test(detail)) return 'rpm';
    return 'minute';
  }
  if (second.test(detail)) return 'minute';
  if (!delayed && /exceeded your current quota/i.test(message)) return 'billing';
  if (/resource_exhausted/i.test(String(error?.status)) && /high demand|busy|overload|capacity|稍后再试|繁忙/i.test(message))
    return 'capacity';
  return;
}

// A ceiling on the spacing between attempts, never on the operation itself.
export function retryBackoff(failures: number) {
  const ceiling = Math.min(60000, 1000 * 2 ** Math.min(Math.max(0, failures - 1), 6));
  return Math.round(ceiling * (0.75 + Math.random() * 0.25));
}
