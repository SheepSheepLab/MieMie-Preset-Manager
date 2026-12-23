// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { bounded } from './async-scope';
import type { SettingsReadScope, Snapshot } from './contracts';
import { object, same } from './preset-binding';

type BridgeRecord = Record<string, unknown>;
export type BindingWriteScope = SettingsReadScope & { onBindingSubmitted?(): void };
type Failure = 'format' | 'rejected' | 'read' | 'conflict' | 'superseded' | 'unconfirmed' | 'scope';
type RecordKind = 'chat' | 'preset-id' | 'preset-name' | 'default';
type HostHash = { SillyTavern?: { libs?: { sha256?: (value: string) => string } } };

export class BindingBridgeError extends Error {
  constructor(public readonly kind: Failure, message: string, public readonly status?: number,
    public readonly observed?: BridgeRecord) { super(message); }
}

export class BridgeSelectionError extends Error {
  constructor(cause: BindingBridgeError, readonly invalidRecord: boolean, readonly recovered?: Snapshot) { super(cause.message, { cause }); }
}

export function bindingBridgeFilename(host: HostHash, kind: RecordKind, key: string): string | undefined {
  const sha256 = host.SillyTavern?.libs?.sha256;
  if (typeof sha256 !== 'function') return;
  const digest = sha256(JSON.stringify(['miemie-preset-binding-v3', kind, key]));
  return /^[a-f0-9]{64}$/.test(digest) ? `miemie-preset-binding-${kind}-${digest}.json` : undefined;
}

function filePath(name: string): string {
  if (!/^miemie-preset-binding-[a-z0-9][a-z0-9-]*\.json$/.test(name) || name.length > 255) {
    throw new BindingBridgeError('format', '预设绑定文件名无效。');
  }
  return `user/files/${name}`;
}

function requireCurrent(scope?: SettingsReadScope) {
  scope?.signal?.throwIfAborted();
  if (scope?.isCurrent() === false) throw new BindingBridgeError('scope', '当前对话或预设已改变，绑定操作已停止。');
}

function encodeRecord(json: string): string {
  return btoa(Array.from(new TextEncoder().encode(json), byte => String.fromCharCode(byte)).join(''));
}

/** Uses the account's native file endpoints. Account and record identity are supplied by the caller. */
export function createBindingBridgeTransport(host: Pick<Window, 'fetch' | 'location'>, getRequestHeaders: () => HeadersInit) {
  const pending = new Map<string, Promise<void>>();
  const endpoint = new URL('api/files/upload', host.location.href);

  async function read(name: string, scope?: SettingsReadScope): Promise<BridgeRecord | undefined> {
    const url = new URL(filePath(name), host.location.href);
    requireCurrent(scope);
    return bounded(async signal => {
      let response: Response;
      try {
        response = await host.fetch(url.href, { method: 'GET', cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal });
      } catch {
        requireCurrent(scope);
        throw new BindingBridgeError('read', '无法读取当前账号的预设绑定。');
      }
      requireCurrent(scope);
      if (response.status === 404) return undefined;
      if (!response.ok) throw new BindingBridgeError('read', `无法读取当前账号的预设绑定（HTTP ${response.status}）。`, response.status);
      let record: unknown;
      try { record = await response.json(); }
      catch { throw new BindingBridgeError('format', '酒馆返回的预设绑定文件无法解析。'); }
      requireCurrent(scope);
      if (!object(record)) throw new BindingBridgeError('format', '酒馆返回的预设绑定文件不是记录。');
      return record;
    }, [scope?.signal], null, '预设绑定读取');
  }

  async function write(name: string, next: BridgeRecord, json: string, scope?: BindingWriteScope): Promise<void> {
    const path = filePath(name);
    requireCurrent(scope);
    let acknowledged = false;
    try {
      acknowledged = await bounded(async signal => {
        requireCurrent(scope);
        const request = host.fetch(endpoint.href, { method: 'POST', headers: getRequestHeaders(),
          body: JSON.stringify({ name, data: encodeRecord(json) }), cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal });
        if (next.kind === 'chat' || next.kind === 'default') scope?.onBindingSubmitted?.();
        const response = await request;
        if (response.status >= 400 && response.status < 500)
          throw new BindingBridgeError('rejected', `酒馆拒绝保存预设绑定（HTTP ${response.status}）。`, response.status);
        if (!response.ok) return false;
        const receipt: unknown = await response.json();
        return object(receipt) && (receipt.path === path || receipt.path === '/' + path);
      }, [scope?.signal], null, '预设绑定保存');
    } catch (error) {
      if (error instanceof BindingBridgeError && error.kind === 'rejected') throw error;
    }
    requireCurrent(scope);
    const saved = await read(name, scope).catch(error => {
      requireCurrent(scope);
      throw new BindingBridgeError('unconfirmed', '未能回读本次预设绑定，保存结果尚未确认。',
        error instanceof BindingBridgeError ? error.status : undefined);
    });
    if (!same(saved, next)) {
      throw new BindingBridgeError(acknowledged && saved ? 'superseded' : 'unconfirmed', acknowledged && saved
        ? '预设绑定写入后已被另一操作更新。' : '预设绑定保存结果尚未确认，请重新读取。', undefined, saved);
    }
  }

  function prepare(next: BridgeRecord) {
    const json = JSON.stringify(next), desired: unknown = JSON.parse(json);
    if (!object(desired)) throw new BindingBridgeError('format', '预设绑定必须是 JSON 记录。');
    return { json, desired };
  }

  // Read inside the file queue so the validator and the patch see the very
  // same record, including fields this version of the manager doesn't own.
  async function enqueue(name: string, update: (actual: BridgeRecord | undefined) => ReturnType<typeof prepare> | undefined,
    scope?: SettingsReadScope): Promise<void> {
    filePath(name); requireCurrent(scope);
    const operation = (pending.get(name) ?? Promise.resolve()).then(async () => {
      const actual = await read(name, scope);
      requireCurrent(scope);
      const next = update(actual);
      if (next) await write(name, next.desired, next.json, scope);
    });
    const tail = operation.catch(() => undefined);
    pending.set(name, tail);
    try { await operation; }
    finally { if (pending.get(name) === tail) pending.delete(name); }
  }

  async function save(name: string, expected: BridgeRecord | undefined, next: BridgeRecord, scope?: SettingsReadScope): Promise<void> {
    filePath(name); requireCurrent(scope);
    const baseline = structuredClone(expected), prepared = prepare(next);
    return enqueue(name, actual => {
      if (same(actual, prepared.desired)) return;
      if (!same(actual, baseline)) throw new BindingBridgeError('conflict', '预设绑定已被其他设备修改，请重新读取。', undefined, actual);
      return prepared;
    }, scope);
  }

  function patch(name: string, update: (actual: BridgeRecord | undefined) => BridgeRecord | undefined,
    scope?: SettingsReadScope): Promise<void> {
    return enqueue(name, actual => {
      const next = update(actual);
      return next === undefined ? undefined : prepare(next);
    }, scope);
  }

  return { read, save, patch };
}
