// Offline demonstration adapter only. The playable host paths have their own contracts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

test('offline preview can delete the last preset, reject stale writes and create from an empty list', async () => {
  const source = fs.readFileSync(require.resolve('../preview.ts'), 'utf8');
  const start = source.indexOf('const sample: RawPreset');
  const end = source.indexOf('let controller: ManagerController;', start);
  assert.ok(start >= 0 && end > start);
  const code = ts.transpileModule(source.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
  const adapter = new Function(code.outputText + '\nreturn adapter;')();
  const first = await adapter.read();
  const second = await adapter.remove(first);
  assert.equal(second.names.length, 1);
  const empty = await adapter.remove(second);
  assert.equal(empty.name, '');
  assert.deepEqual(empty.names, []);
  assert.deepEqual(empty.raw, {});
  assert.deepEqual(await adapter.read(), empty);
  await assert.rejects(adapter.save(second, second.raw), /预览状态已改变/);
  await assert.rejects(adapter.remove(empty), /没有可删除/);
  const initial = await adapter.readDefaultPreset();
  const created = await adapter.create(empty, '重建', initial);
  assert.deepEqual(created.raw, initial);
  assert.deepEqual(created.names, ['重建']);
  assert.equal(created.name, '重建');
});
