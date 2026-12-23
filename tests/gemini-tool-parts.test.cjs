// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

const test = require('node:test');
const assert = require('node:assert/strict');
const { collectGeminiToolCalls } = require('../.test-build/gemini-tool-parts.js');

const textFragment = (stringValue, willContinue = true) => ({ jsonPath: '$.text', stringValue, willContinue });
const part = (functionCall, extra = {}) => ({ functionCall, ...extra });

test('Gemini assembles text fragments through an anonymous terminal packet', () => {
  const first = part({ name: 'MieMie_reply', willContinue: true }, { thoughtSignature: 'sig' });
  const body = part({ partialArgs: [textFragment('第一段。\n')], willContinue: true });
  const tail = part({ partialArgs: [textFragment('"第二段。"')], willContinue: true });
  const terminal = part({});
  const [call] = collectGeminiToolCalls([first, { thought: true, text: '笔记' }, body, tail, terminal]);
  assert.equal(call.name, 'MieMie_reply');
  assert.deepEqual(call.args, { text: '第一段。\n"第二段。"' });
  assert.equal(call.incomplete, false);
  assert.deepEqual(call.parts, [first, body, tail, terminal]);
  assert.equal(call.parts[0], first);
  assert.equal(first.thoughtSignature, 'sig');
});

test('Gemini keeps only the reply text path and marks an interrupted argument incomplete', () => {
  const first = part({ name: 'MieMie_story', willContinue: true });
  const body = part({ willContinue: true, partialArgs: [
    { jsonPath: '$.meta.text', stringValue: '不可并入正文' },
    { jsonPath: '$["text"]', stringValue: '可恢复的前文\uD83D' },
    { jsonPath: '$.text' },
  ] });
  const [call] = collectGeminiToolCalls([first, body]);
  assert.deepEqual(call.args, { text: '可恢复的前文' });
  assert.equal(call.incomplete, true);
});

test('Gemini matches interleaved calls by unique ID even when names and indexes match', () => {
  const a = part({ id: 'a', index: 0, name: 'MieMie_status', willContinue: true, partialArgs: [textFragment('A')] });
  const b = part({ id: 'b', index: 0, name: 'MieMie_status', willContinue: true, partialArgs: [textFragment('B')] });
  const aEnd = part({ id: 'a', partialArgs: [textFragment('1', false)], willContinue: false });
  const bEnd = part({ id: 'b', partialArgs: [textFragment('2', false)], willContinue: false });
  const calls = collectGeminiToolCalls([a, b, aEnd, bEnd]);
  assert.deepEqual(calls.map(call => call.name), ['MieMie_status', 'MieMie_status']);
  assert.deepEqual(calls.map(call => call.args.text), ['A1', 'B2']);
  assert.deepEqual(calls.map(call => call.parts), [[a, aEnd], [b, bEnd]]);
  assert.ok(calls.every(call => !call.incomplete));
});

test('Gemini tracks indexed fragments and preserves fully materialized arguments', () => {
  const first = part({ name: 'MieMie_think', willContinue: true }, { index: 0 });
  const second = part({ name: 'MieMie_story', willContinue: true }, { index: 1 });
  const body = part({ index: 1, partialArgs: [textFragment('草稿')], willContinue: true });
  const empty = part({ index: 0, partialArgs: [textFragment('', false)], willContinue: false });
  const final = part({ index: 1, args: { text: '草稿已完成。' } });
  const calls = collectGeminiToolCalls([first, second, body, empty, final]);
  assert.deepEqual(calls.map(call => call.args), [{ text: '' }, { text: '草稿已完成。' }]);
  assert.equal(calls[1].args, final.functionCall.args);
  assert.ok(calls.every(call => !call.incomplete));
});

test('Gemini associates a name-only header with an ID first supplied on the argument packet', () => {
  const header = part({ name: 'MieMie_story' });
  const body = part({ id: 'late-id', partialArgs: [textFragment('正文。', false)], willContinue: true });
  const terminal = part({ id: 'late-id' });
  const calls = collectGeminiToolCalls([header, body, terminal]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'MieMie_story');
  assert.deepEqual(calls[0].args, { text: '正文。' });
  assert.equal(calls[0].incomplete, false);
});

test('Gemini leaves distinct complete same-name calls without IDs visible to validation', () => {
  const first = part({ name: 'MieMie_reply', args: { text: '第一项' } });
  const second = part({ name: 'MieMie_reply', args: '{"text":"第二项"}' });
  const calls = collectGeminiToolCalls([first, second]);
  assert.deepEqual(calls.map(call => call.args), [first.functionCall.args, second.functionCall.args]);
  assert.ok(calls.every(call => !call.incomplete));
});
