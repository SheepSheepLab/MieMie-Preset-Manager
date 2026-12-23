// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { BindingBridgeError, bindingBridgeFilename, type createBindingBridgeTransport } from './binding-bridge-transport';
import type { SettingsReadScope } from './contracts';
import { object, type GlobalBindingSettings } from './preset-binding';

type StoredPreset = Record<string, unknown> & { schemaVersion: 3; kind: 'preset-id'; id: string; name: string; removed?: true; renameTo?: string };
type StoredAlias = Record<string, unknown> & { schemaVersion: 3; kind: 'preset-name'; name: string; id: string;
  generation: number; retired?: true; renamedFrom?: string };
type StoredDefault = Record<string, unknown> & { schemaVersion: 3; kind: 'default'; id: string | null };
type Preset = Readonly<{ id: string; name: string; removed: boolean; renameTo?: string }>;

function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[48][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

const conflict = () => new BindingBridgeError('conflict', '预设登记已改变，请重新读取当前绑定。');
const invalid = () => new BindingBridgeError('format', '预设登记资料无效，原有绑定未改写。');

export function createPresetBridgeRegistry(host: Parameters<typeof bindingBridgeFilename>[0],
  transport: ReturnType<typeof createBindingBridgeTransport>, readLegacy: () => GlobalBindingSettings | undefined,
  confirmRecreated?: (name: string, scope?: SettingsReadScope) => Promise<boolean>) {
  const receipts = new WeakMap<Preset, StoredPreset | undefined>();

  function address(kind: Parameters<typeof bindingBridgeFilename>[1], key: string) {
    const filename = bindingBridgeFilename(host, kind, key);
    if (!filename) throw invalid();
    return filename;
  }

  async function readAlias(name: string, scope?: SettingsReadScope) {
    const value = await transport.read(address('preset-name', name), scope);
    if (value === undefined) return;
    if (value.schemaVersion !== 3 || value.kind !== 'preset-name' || value.name !== name || !isId(value.id)
      || !Number.isSafeInteger(value.generation) || Number(value.generation) < 0
      || (value.retired !== undefined && value.retired !== true)
      || (value.renamedFrom !== undefined && (typeof value.renamedFrom !== 'string' || !value.renamedFrom))) throw invalid();
    return value as StoredAlias;
  }

  async function findById(id: string, scope?: SettingsReadScope): Promise<Preset | undefined> {
    if (!isId(id)) throw invalid();
    const value = await transport.read(address('preset-id', id), scope);
    if (value !== undefined) {
      if (value.schemaVersion !== 3 || value.kind !== 'preset-id' || value.id !== id || typeof value.name !== 'string'
        || !value.name || (value.removed !== undefined && value.removed !== true) || (value.renameTo !== undefined &&
          (typeof value.renameTo !== 'string' || !value.renameTo || value.renameTo === value.name || value.removed === true))) throw invalid();
      const result = Object.freeze({ id, name: value.name, removed: value.removed === true, renameTo: value.renameTo as string | undefined });
      receipts.set(result, value as StoredPreset);
      return result;
    }
    const known = readLegacy()?.bindings[id];
    if (!known) return;
    const result = Object.freeze({ id, name: known.nativeName, removed: known.tombstone === true });
    receipts.set(result, undefined);
    return result;
  }

  async function findRegistered(name: string, alias: StoredAlias | undefined, scope?: SettingsReadScope) {
    if (alias?.retired) return undefined;
    const id = alias?.id ?? Object.entries(readLegacy()?.bindings ?? {})
      .find(([, preset]) => !preset.tombstone && preset.nativeName === name)?.[0];
    if (!id) return undefined;
    const record = await findById(id, scope);
    if (alias && !record) throw conflict();
    return record && !record.removed && record.name === name ? record : undefined;
  }

  async function findByName(name: string, scope?: SettingsReadScope) {
    return findRegistered(name, await readAlias(name, scope), scope);
  }

  async function register(name: string, scope?: SettingsReadScope, fresh = false): Promise<Preset> {
    if (!name) throw invalid();
    let alias = await readAlias(name, scope);
    const existing = await findRegistered(name, alias, scope);
    if (fresh && existing) {
      await rewrite(existing, undefined, scope);
      alias = await readAlias(name, scope);
    }
    else if (existing) return existing;
    if (alias && !alias.retired) {
      const owner = await findById(alias.id, scope);
      // A destination alias staged by a native rename is reserved until the
      // stable record changes names. A stale former name can be reused later.
      if (!owner || !owner.removed && (owner.name === alias.name || owner.name === alias.renamedFrom)) throw conflict();
    }
    const previouslyRegistered = !!alias || Object.values(readLegacy()?.bindings ?? {}).some(preset => preset.nativeName === name);
    if (!fresh && previouslyRegistered && confirmRecreated && !await confirmRecreated(name, scope)) throw conflict();
    const generation = alias ? alias.generation + 1 : 0;
    if (!Number.isSafeInteger(generation)) throw invalid();
    // UUID v8 allocates application-defined bits. Same-name, same-generation
    // registrations converge on the same ID, independently of browser tabs.
    const hash = address('preset-name', JSON.stringify([name, generation])).slice(-69, -5);
    const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    const file = address('preset-id', id);
    const newPreset: StoredPreset = { schemaVersion: 3, kind: 'preset-id', id, name };
    // save already checks this file inside its per-file write queue. In a
    // partial registration the matching ID can exist before its alias does.
    let stable = newPreset;
    try { await transport.save(file, undefined, newPreset, scope); }
    catch (error) {
      if (!(error instanceof BindingBridgeError) || error.kind !== 'conflict') throw error;
      const existing = error.observed;
      if (!existing || existing.schemaVersion !== 3 || existing.kind !== 'preset-id' || existing.id !== id
        || existing.name !== name || existing.removed !== undefined || existing.renameTo !== undefined) throw conflict();
      stable = existing as StoredPreset;
    }
    await transport.save(address('preset-name', name), alias, { schemaVersion: 3, kind: 'preset-name', id, name, generation }, scope);
    const result = Object.freeze({ id, name, removed: false });
    receipts.set(result, stable);
    return result;
  }

  async function rewrite(preset: Preset, name: string | undefined, scope?: SettingsReadScope) {
    if (!receipts.has(preset) || preset.removed) throw conflict();
    const oldAlias = await readAlias(preset.name, scope);
    if (oldAlias && (oldAlias.retired || oldAlias.id !== preset.id)) throw conflict();
    let previous = receipts.get(preset);
    if (previous?.renameTo && previous.renameTo !== name) throw conflict();
    let destination: StoredAlias | undefined;
    if (name !== undefined) {
      if (!name) throw invalid();
      if (name === preset.name) return preset;
      destination = await readAlias(name, scope);
      const prepared = destination?.id === preset.id && destination.renamedFrom === preset.name && !destination.retired;
      if (!prepared && ((destination && !destination.retired) || await findRegistered(name, destination, scope))) throw conflict();
      if (!previous?.renameTo) {
        const staged: StoredPreset = { ...previous, schemaVersion: 3, kind: 'preset-id', id: preset.id, name: preset.name, renameTo: name };
        await transport.save(address('preset-id', preset.id), previous, staged, scope);
        previous = staged;
      }
      if (!prepared) {
        await transport.save(address('preset-name', name), destination, { schemaVersion: 3, kind: 'preset-name', name,
          id: preset.id, generation: destination ? destination.generation + 1 : 0, renamedFrom: preset.name }, scope);
      }
    }
    const next: StoredPreset = { ...previous, schemaVersion: 3, kind: 'preset-id', id: preset.id, name: name ?? preset.name };
    delete next.renameTo;
    if (name === undefined) next.removed = true;
    await transport.save(address('preset-id', preset.id), previous, next, scope);
    await transport.save(address('preset-name', preset.name), oldAlias, { ...oldAlias, schemaVersion: 3, kind: 'preset-name', name: preset.name,
      id: preset.id, generation: oldAlias?.generation ?? 0, retired: true }, scope);
    const result = Object.freeze({ id: next.id, name: next.name, removed: next.removed === true });
    receipts.set(result, next);
    return result;
  }

  function parseDefault(value: Record<string, unknown> | undefined) {
    if (value === undefined) return;
    if (!object(value) || value.schemaVersion !== 3 || value.kind !== 'default' || (value.id !== null && !isId(value.id))) throw invalid();
    return value as StoredDefault;
  }

  return {
    findByName, findById, register,
    rename(preset: Preset, verifiedName: string, scope?: SettingsReadScope) { return rewrite(preset, verifiedName, scope); },
    remove(preset: Preset, scope?: SettingsReadScope) { return rewrite(preset, undefined, scope); },
    async readDefault(scope?: SettingsReadScope) {
      const current = parseDefault(await transport.read(address('default', 'account'), scope));
      return current === undefined ? readLegacy()?.defaultBindingId ?? null : current.id;
    },
    async setDefault(expected: string | null, id: string | null, scope?: SettingsReadScope) {
      if (id !== null && id !== expected && (await findById(id, scope))?.removed !== false) throw conflict();
      await transport.patch(address('default', 'account'), actual => {
        const previous = parseDefault(actual);
        const current = previous === undefined ? readLegacy()?.defaultBindingId ?? null : previous.id;
        if (current !== expected) throw conflict();
        if (current === id) return;
        return { ...previous, schemaVersion: 3, kind: 'default', id };
      }, scope);
    },
  };
}
