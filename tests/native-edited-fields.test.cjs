// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert/strict');
const { patchPrompt } = require('../.test-build/model.js');
const { patchParameters } = require('../.test-build/preset-parameters.js');

const raw = {
  prompts: [{ identifier: 'main', name: 'Main', role: 'system', content: 'keep', future: { keep: true } }],
  prompt_order: [{ character_id: 100001, order: [{ identifier: 'main', enabled: true }] }],
  extensions: { keep: 'data' }, top_p: 0.925,
};

for (const [name, patch] of [
  ['Workers AI temperature', {temperature: 5}],
  ['native numeric reply length', {openai_max_tokens: 131072}],
]) test('native edited field preserves ' + name + ' and unrelated values', () => {
  const before = structuredClone(raw);
  assert.deepEqual(patchParameters(raw, patch), { ...before, ...patch });
  assert.deepEqual(raw, before);
});

for (const [name, patch] of [
  ['empty prompt title', {name: ''}],
  ['whitespace prompt title', {name: '   '}],
  ['absolute injection at native maximum depth', {injection_depth: 10000}],
  ['native injection order', {injection_order: 10001}],
  ['signed fractional injection order', {injection_order: -1.5}],
]) test('native edited field preserves ' + name + ' by identifier', () => {
  const before = structuredClone(raw);
  assert.deepEqual(patchPrompt(raw, 'main', patch), { ...before, prompts: [{ ...before.prompts[0], ...patch }] });
  assert.deepEqual(raw, before);
});

test('native edited fields still reject non-numbers, precision loss and malformed patches', () => {
  // ST 1.18 sorts injection_order numerically (including fractional values);
  // only message positions and token counts here must be whole numbers.
  assert.throws(() => patchParameters(raw, {openai_max_tokens:1.5}));
  for (const depth of [1.5, -1]) assert.throws(() => patchPrompt(raw, 'main', {injection_depth:depth}));
  for (const value of [null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => patchParameters(raw, {openai_max_tokens:value}));
    for (const field of ['injection_order','injection_depth']) {
      assert.throws(() => patchPrompt(raw,'main',{[field]:value}));
    }
  }
  assert.throws(() => patchPrompt(raw, 'main', {name:42}));
  assert.throws(() => patchParameters(raw, {temperature:Infinity}));
});
