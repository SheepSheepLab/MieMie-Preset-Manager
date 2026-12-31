// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  MAX_CLASSIC_ST_MINOR,
  MIN_CLASSIC_ST_MINOR,
  parseSupportedHostMinor,
  parseV1MinorPrefix,
  resolveHostCapabilities,
  SUPPORTED_CLASSIC_RANGE,
  supportsGemini3LowThinking,
} from '../host-compat';

const repoRoot = path.resolve(__dirname, '..', '..');

function makeHost(version: string | undefined, extra: Record<string, unknown> = {}) {
  return {
    TavernHelper: version === undefined ? undefined : { getTavernVersion: () => version },
    ...extra,
  };
}

test('parseSupportedHostMinor enforces verified 1.x minor bounds strictly', () => {
  assert.equal(SUPPORTED_CLASSIC_RANGE, `1.${MIN_CLASSIC_ST_MINOR}.x–1.${MAX_CLASSIC_ST_MINOR}.x`);
  for (let minor = MIN_CLASSIC_ST_MINOR; minor <= MAX_CLASSIC_ST_MINOR; minor++) {
    assert.equal(parseSupportedHostMinor(`1.${minor}.0`), minor);
    assert.equal(parseSupportedHostMinor(`1.${minor}.12`), minor);
  }
  for (const invalid of [
    undefined,
    '',
    `1.${MIN_CLASSIC_ST_MINOR - 1}.0`,
    `1.${MAX_CLASSIC_ST_MINOR + 1}.0`,
    '2.0.0',
    '1.019.0',
    '1.19',
    '1.19.0-beta',
    '1.19.0 ',
  ]) {
    assert.equal(parseSupportedHostMinor(invalid), undefined, String(invalid));
  }
});

test('resolveHostCapabilities derives monotonic capabilities from verified bounds', () => {
  const v14 = resolveHostCapabilities(makeHost('1.14.0'));
  assert.equal(v14.supportedMinor, 14);
  assert.equal(v14.usesGroupFileMetadata, false);
  assert.equal(v14.legacyBranchNaming, true);
  assert.equal(v14.legacyClassicAccount, true);
  assert.equal(v14.legacyApplicationEvents, true);
  assert.equal(v14.activeSecretOnly, true);
  assert.equal(v14.supportsBindingReceipts, false);
  assert.equal(v14.allowsNativeSaveSettingsFallback, true);
  assert.equal(v14.usesPresetApplicationPromise, false);
  assert.equal(v14.hasGemini119ModelMigrations, false);
  assert.equal(supportsGemini3LowThinking('1.14.9'), false);

  const v18 = resolveHostCapabilities(makeHost('1.18.0'));
  assert.equal(v18.usesGroupFileMetadata, true);
  assert.equal(v18.legacyBranchNaming, false);
  assert.equal(v18.legacyClassicAccount, false);
  assert.equal(v18.legacyApplicationEvents, true);
  assert.equal(v18.activeSecretOnly, false);
  assert.equal(v18.supportsBindingReceipts, true);
  assert.equal(v18.usesPresetApplicationPromise, false);
  assert.equal(v18.hasGemini119ModelMigrations, false);
  assert.equal(supportsGemini3LowThinking('1.18.0'), true);

  for (let minor = 19; minor <= MAX_CLASSIC_ST_MINOR; minor++) {
    const cap = resolveHostCapabilities(makeHost(`1.${minor}.0`));
    assert.equal(cap.supportedMinor, minor);
    assert.equal(cap.classicHost, true);
    assert.equal(cap.legacyApplicationEvents, false);
    assert.equal(cap.supportsBindingReceipts, true);
    assert.equal(cap.allowsNativeSaveSettingsFallback, true);
    assert.equal(cap.usesPresetApplicationPromise, true);
    assert.equal(cap.hasGemini119ModelMigrations, true);
    assert.equal(cap.usesTT119ChatTransport, false);
  }

  const nextUnsupported = resolveHostCapabilities(makeHost(`1.${MAX_CLASSIC_ST_MINOR + 1}.0`));
  assert.equal(nextUnsupported.supportedMinor, undefined);
  assert.equal(nextUnsupported.supportsBindingReceipts, false);
  assert.equal(nextUnsupported.allowsNativeSaveSettingsFallback, false);
  assert.equal(nextUnsupported.usesPresetApplicationPromise, false);
});

test('resolveHostCapabilities preserves TauriTavern host semantics', () => {
  const tt18 = resolveHostCapabilities(makeHost('1.18.0', { __TAURITAVERN_HOST__: true }));
  assert.equal(tt18.classicHost, false);
  assert.equal(tt18.supportsBindingReceipts, true);
  assert.equal(tt18.allowsNativeSaveSettingsFallback, false);
  assert.equal(tt18.usesPresetApplicationPromise, false);

  const tt190 = resolveHostCapabilities(makeHost('1.19.0', { __TAURITAVERN_HOST__: {} }));
  assert.equal(tt190.classicHost, false);
  assert.equal(tt190.revisionedSettings, false);
  assert.equal(tt190.supportsBindingReceipts, false);
  assert.equal(tt190.allowsNativeSaveSettingsFallback, false);
  assert.equal(tt190.usesTT119ChatTransport, true);

  const tt191 = resolveHostCapabilities(makeHost('1.19.1', {
    __TAURITAVERN_HOST__: { kind: 'desktop' },
    __TAURI_INTERNALS__: { invoke() {} },
  }));
  assert.equal(tt191.tauriTavern, true);
  assert.equal(tt191.revisionedSettings, true);
  assert.equal(tt191.allowsNativeSaveSettingsFallback, true);
  assert.equal(tt191.usesTT119ChatTransport, true);
  assert.equal(tt191.supportsBindingReceipts, false);

  const undefinedFlag = resolveHostCapabilities(makeHost('1.19.0', { __TAURITAVERN_HOST__: undefined }));
  assert.equal(undefinedFlag.classicHost, true);
  assert.equal(parseV1MinorPrefix(undefined), undefined);
});

test('no production TypeScript module duplicates getTavernVersion or hardcoded ST 1.14+ range regexes outside host-compat.ts', () => {
  const rootFiles = fs.readdirSync(repoRoot)
    .filter(name => name.endsWith('.ts') && !name.endsWith('.d.ts') && !name.endsWith('.test.ts') && name !== 'host-compat.ts');
  for (const name of rootFiles) {
    const content = fs.readFileSync(path.join(repoRoot, name), 'utf8');
    assert.equal(/\bgetTavernVersion\b/.test(content), false, `${name} should read host version via host-compat.ts`);
    assert.equal(/\/\^1\\\.\(\?:?14\|15/.test(content), false, `${name} should not duplicate ST version range regexes`);
    assert.equal(/\.startsWith\(['"]1\.1[4-9]\./.test(content), false, `${name} should use capability flags from host-compat.ts`);
  }
});
