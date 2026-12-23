// SPDX-License-Identifier: GPL-3.0-or-later

export type RetryScope = 'main' | 'director' | 'polisher';
export type VertexPolicy = 'native' | 'global' | 'smart';
export interface RetryScopeSettings {
  vertexPolicy?: VertexPolicy;
  keyRotation: boolean;
  backupEnabled: boolean;
  keyIds: string[];
  profileIds: string[];
}
export type RetryRouting = Partial<Record<RetryScope, RetryScopeSettings>>;
export type RetryChoice = { id: string; name: string };
export interface RetryCatalog {
  current: RetryChoice; profiles: RetryChoice[]; keys: RetryChoice[]; keyNote?: string;
  prepareTest(profileId?: string): (signal: AbortSignal) => Promise<RetryTestResult>;
}
export interface RetryTestResult { ok: boolean; summary: string }

export const retryScopes = [['main', '主 API'], ['director', '故事导演'], ['polisher', '润色工具']] as const;

function references(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))] : [];
}

export function normalizeRetryRouting(value: unknown): RetryRouting | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const routing: RetryRouting = {};
  for (const [scope] of retryScopes) {
    const candidate = (value as Record<string, unknown>)[scope];
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const saved = candidate as Record<string, unknown>;
    routing[scope] = { keyRotation: saved.keyRotation === true, backupEnabled: saved.backupEnabled === true,
      ...(saved.vertexPolicy === 'global' || saved.vertexPolicy === 'native' || saved.vertexPolicy === 'smart'
        ? { vertexPolicy: saved.vertexPolicy } : {}),
      keyIds: references(saved.keyIds), profileIds: references(saved.profileIds) };
  }
  return Object.keys(routing).length ? routing : undefined;
}

export function scopeSettings(routing: RetryRouting | undefined, scope: RetryScope): RetryScopeSettings {
  return routing?.[scope] ?? { keyRotation: false, backupEnabled: false, keyIds: [], profileIds: [] };
}
