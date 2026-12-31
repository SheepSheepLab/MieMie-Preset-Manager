// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

/**
 * Single source of truth for verified SillyTavern host version bounds and
 * version-gated capabilities.
 *
 * When verifying a new SillyTavern 1.x minor release with compatible native
 * contracts, bump `MAX_CLASSIC_ST_MINOR` here rather than duplicating version
 * regexes across adapter/binding/tool modules.
 */
export const MIN_CLASSIC_ST_MINOR = 14;
export const MAX_CLASSIC_ST_MINOR = 20;

export const SUPPORTED_CLASSIC_RANGE = `1.${MIN_CLASSIC_ST_MINOR}.x–1.${MAX_CLASSIC_ST_MINOR}.x`;

export interface HostVersionSource {
  __TAURITAVERN_HOST__?: unknown;
  __TAURI_INTERNALS__?: { invoke?: unknown };
  TavernHelper?: { getTavernVersion?(): string };
}

export interface HostCapabilities {
  version: string | undefined;
  /** Parsed minor for strict `1.<minor>.<patch>` versions within the verified range. */
  supportedMinor: number | undefined;
  /** Parsed minor prefix for `1.<minor>.*` version strings, used for capability predicates. */
  minorPrefix: number | undefined;
  ttFrontend: boolean;
  tauriTavern: boolean;
  classicHost: boolean;
  revisionedSettings: boolean;
  usesGroupFileMetadata: boolean;
  legacyBranchNaming: boolean;
  legacyApplicationEvents: boolean;
  legacyClassicAccount: boolean;
  activeSecretOnly: boolean;
  supportsBindingReceipts: boolean;
  allowsNativeSaveSettingsFallback: boolean;
  usesPresetApplicationPromise: boolean;
  usesTT119ChatTransport: boolean;
  hasGemini119ModelMigrations: boolean;
}

const strictV1Pattern = /^1\.([1-9]\d*)\.\d+$/;
const prefixV1Pattern = /^1\.([1-9]\d*)\./;

export function readHostVersion(host: HostVersionSource): string | undefined {
  return host.TavernHelper?.getTavernVersion?.();
}

export function parseV1MinorPrefix(version: string | undefined): number | undefined {
  if (typeof version !== 'string') return undefined;
  const match = prefixV1Pattern.exec(version);
  return match ? Number(match[1]) : undefined;
}

export function parseSupportedHostMinor(version: string | undefined): number | undefined {
  if (typeof version !== 'string') return undefined;
  const match = strictV1Pattern.exec(version);
  if (!match) return undefined;
  const minor = Number(match[1]);
  return minor >= MIN_CLASSIC_ST_MINOR && minor <= MAX_CLASSIC_ST_MINOR ? minor : undefined;
}

export function supportsGemini3LowThinking(hostVersion = ''): boolean {
  return parseV1MinorPrefix(hostVersion) !== 14;
}

export function resolveHostCapabilities(host: HostVersionSource): HostCapabilities {
  const version = readHostVersion(host);
  const ttFrontend = Boolean(host.__TAURITAVERN_HOST__);
  const tauriTavern = ttFrontend && typeof host.__TAURI_INTERNALS__?.invoke === 'function';
  const classicHost = !ttFrontend;
  const minorPrefix = parseV1MinorPrefix(version);
  const supportedMinor = parseSupportedHostMinor(version);
  const verifiedClassicPrefix = classicHost && minorPrefix !== undefined
    && minorPrefix >= MIN_CLASSIC_ST_MINOR && minorPrefix <= MAX_CLASSIC_ST_MINOR;
  const revisionedSettings = !classicHost && version === '1.19.1';

  return {
    version,
    supportedMinor,
    minorPrefix,
    ttFrontend,
    tauriTavern,
    classicHost,
    revisionedSettings,
    usesGroupFileMetadata: minorPrefix !== 14,
    legacyBranchNaming: minorPrefix === 14 || minorPrefix === 15,
    legacyApplicationEvents: classicHost && minorPrefix !== undefined
      && minorPrefix >= MIN_CLASSIC_ST_MINOR && minorPrefix <= 18,
    legacyClassicAccount: classicHost && minorPrefix !== undefined
      && minorPrefix >= MIN_CLASSIC_ST_MINOR && minorPrefix <= 17,
    activeSecretOnly: minorPrefix !== undefined
      && minorPrefix >= MIN_CLASSIC_ST_MINOR && minorPrefix <= 17,
    supportsBindingReceipts: minorPrefix === 18
      || (verifiedClassicPrefix && minorPrefix >= 19),
    allowsNativeSaveSettingsFallback: revisionedSettings || verifiedClassicPrefix,
    usesPresetApplicationPromise: verifiedClassicPrefix && minorPrefix >= 19,
    usesTT119ChatTransport: !classicHost && minorPrefix === 19,
    hasGemini119ModelMigrations: minorPrefix !== undefined && minorPrefix >= 19,
  };
}
