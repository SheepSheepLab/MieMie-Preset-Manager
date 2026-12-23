// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const test = require('node:test');
const { createBindingBridgeTransport, BindingBridgeError, bindingBridgeFilename } = require('../.test-build/binding-bridge-transport.js');

test('the pinned native SHA-256 provides stable ASCII files on an ordinary HTTP host', () => {
  const { createHash } = require('node:crypto');
  const host = { location: { href: 'http://localhost:8000/' }, SillyTavern: { libs: {
    sha256: value => createHash('sha256').update(value).digest('hex'),
  } } };
  const key = JSON.stringify(['group', 'room-id', '花园 / 😀']);
  const filename = bindingBridgeFilename(host, 'chat', key);
  assert.match(filename, /^miemie-preset-binding-chat-[a-f0-9]{64}\.json$/);
  assert.equal(bindingBridgeFilename(host, 'chat', key), filename);
  assert.notEqual(bindingBridgeFilename(host, 'preset-name', key), filename);
  assert.notEqual(bindingBridgeFilename(host, 'chat', key + 'b'), filename);
  assert.equal(bindingBridgeFilename({}, 'chat', key), undefined);
});

function fixture() {
  const files = new Map(), calls = [];
  const host = { location: { href: 'http://localhost:8000/' }, fetch: async (url, init) => {
    const target = new URL(url);
    assert.equal(target.origin, 'http://localhost:8000');
    const name = target.pathname.split('/').at(-1);
    calls.push({ path: target.pathname, method: init.method, cache: init.cache });
    if (init.method === 'GET') return files.has(name) ? Response.json(files.get(name)) : new Response('', { status: 404 });
    assert.equal(target.pathname, '/api/files/upload');
    assert.equal(new Headers(init.headers).get('X-CSRF-Token'), 'fixture');
    const body = JSON.parse(init.body);
    files.set(body.name, JSON.parse(Buffer.from(body.data, 'base64').toString('utf8')));
    return Response.json({ path: 'user/files/' + body.name });
  } };
  return { host, files, calls, transport: createBindingBridgeTransport(host, () => ({ 'X-CSRF-Token': 'fixture' })) };
}

const one = 'miemie-preset-binding-chat-a.json', two = 'miemie-preset-binding-chat-b.json';
const intent = { schemaVersion: 3, name: '示例 ✨', id: 'synthetic-binding' };
const uploads = calls => calls.filter(call => call.method === 'POST').length;

test('the native bridge writes known independent files only when their records change', async () => {
  const { transport, calls, files } = fixture();
  assert.equal(await transport.read(one), undefined);
  await Promise.all([transport.save(one, undefined, intent), transport.save(two, undefined, { ...intent, name: 'other' })]);
  assert.deepEqual(await transport.read(one), intent);
  assert.equal(files.get(two).name, 'other');
  assert.equal(uploads(calls), 2);
  await transport.save(one, intent, { ...intent });
  assert.equal(uploads(calls), 2);
  await assert.rejects(transport.save(one, undefined, { ...intent, name: 'stale' }), e => e instanceof BindingBridgeError && e.kind === 'conflict');
  assert.equal(uploads(calls), 2);
  assert(calls.filter(call => call.method === 'GET').every(call => call.cache === 'no-store'));
  assert(calls.every(call => /^(\/user\/files\/|\/api\/files\/upload$)/.test(call.path)));
});

test('two in-flight saves for one bridge record compare their original base separately', async () => {
  const { transport, calls, files } = fixture();
  const competing = { ...intent, name: 'second' };
  const results = await Promise.allSettled([transport.save(one, undefined, intent), transport.save(one, undefined, competing)]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].status, 'rejected');
  assert.equal(results[1].reason.kind, 'conflict');
  assert.equal(uploads(calls), 1);
  assert.deepEqual(files.get(one), intent);
});

test('a lost upload response is read back and a known refusal never retries writing', async () => {
  const { host, transport, calls, files } = fixture();
  const fetch = host.fetch;
  host.fetch = async (url, init) => {
    const response = await fetch(url, init);
    if (init.method === 'POST') throw new TypeError('response lost');
    return response;
  };
  await transport.save(one, undefined, intent);
  assert.equal(uploads(calls), 1);
  assert.deepEqual(files.get(one), intent);

  let refusals = 0;
  host.fetch = (url, init) => init.method === 'POST'
    ? (refusals++, Promise.resolve(new Response('', { status: 403 }))) : fetch(url, init);
  await assert.rejects(transport.save(two, undefined, intent), e => e.kind === 'rejected' && e.status === 403);
  assert.equal(refusals, 1);
  assert.equal(files.has(two), false);
});

test('write success superseded before readback exposes the actual winner without repeating the write', async () => {
  const { host, transport, calls, files } = fixture();
  const winner = { ...intent, id: 'winner' };
  const fetch = host.fetch;
  host.fetch = async (url, init) => {
    const response = await fetch(url, init);
    if (init.method === 'POST') files.set(one, winner);
    return response;
  };
  await assert.rejects(transport.save(one, undefined, intent), e => e.kind === 'superseded' && e.observed.id === 'winner');
  assert.equal(uploads(calls), 1);
  await assert.rejects(transport.save(one, undefined, intent), e => e.kind === 'conflict');
  assert.equal(uploads(calls), 1);
  assert.equal(files.get(one).id, 'winner');
});

test('stale operation scope, malformed records and unrelated filenames cannot trigger a bridge write', async () => {
  const { files, transport, calls } = fixture();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(transport.save(one, undefined, intent, { signal: controller.signal, isCurrent: () => false }));
  await assert.rejects(transport.read('unrelated.json'), /绑定文件名/);
  files.set(one, ['not a record']);
  await assert.rejects(transport.save(one, undefined, intent), e => e.kind === 'format');
  assert.equal(uploads(calls), 0);
});

test('a first preset registration uses one stable ID preflight plus its receipt and preserves partial extended records', async () => {
  const { createHash } = require('node:crypto');
  const { createPresetBridgeRegistry } = require('../.test-build/preset-bridge-registry.js');
  const {host,files,calls,transport} = fixture();
  host.SillyTavern = { libs: {sha256: value => createHash('sha256').update(value).digest('hex')} };
  const make = () => createPresetBridgeRegistry(host, transport, () => undefined);
  const name = '新登记的预设';
  const first = await make().register(name);
  const stable = bindingBridgeFilename(host, 'preset-id', first.id);
  const alias = bindingBridgeFilename(host, 'preset-name', name);
  const stableReads = () => calls.filter(row => row.path.endsWith(stable)).length;
  assert.equal(stableReads(), 2);
  assert.equal(uploads(calls), 2);
  const record = {...files.get(stable), extension: { value: '未修改' }};
  files.set(stable, record);
  files.delete(alias);
  calls.length = 0;
  const registry = make();
  const resumed = await registry.register(name);
  assert.equal(resumed.id,first.id);
  assert.equal(stableReads(), 1);
  assert.equal(uploads(calls), 1);
  assert.deepEqual(files.get(stable), record);
  await registry.rename(resumed, '新名称');
  assert.deepEqual(files.get(stable).extension,record.extension);
  for (const other of [{id:'incorrect'}, {removed:true}, {name:'别的名称'}, {renameTo:'改名进行中'}]) {
    files.delete(alias);
    files.set(stable, {...record,...other});
    calls.length = 0;
    await assert.rejects(make().register(name), e => e.kind === 'conflict');
    assert.equal(uploads(calls), 0);
    assert.equal(stableReads(), 1);
  }
});

function defaultsFixture() {
  const { createHash } = require('node:crypto');
  const { createPresetBridgeRegistry } = require('../.test-build/preset-bridge-registry.js');
  const f=fixture();
  f.host.SillyTavern={libs:{sha256:value=>createHash('sha256').update(value).digest('hex')}};
  const registry=createPresetBridgeRegistry(f.host,f.transport,()=>undefined);
  return {...f,registry,key:bindingBridgeFilename(f.host,'default','account')};
}

test('changing the default reads the relation once before submitting and once to confirm',async t=>{
  const {registry,key,calls,files}=defaultsFixture();
  const p=await registry.register('first'),q=await registry.register('next');
  const initial={schemaVersion:3,kind:'default',id:p.id,extra:{untouched:[1,2]}};
  files.set(key,initial);
  calls.length=0;
  await registry.setDefault(p.id,q.id);
  assert.deepEqual(files.get(key),{...initial,id:q.id});
  const flow=calls.filter(row=>row.path.endsWith(key)||row.method==='POST').map(row=>row.method);
  t.diagnostic(JSON.stringify(flow));
  assert.deepEqual(flow,['GET','POST','GET']);
  calls.length=0;
  await registry.setDefault(q.id,q.id);
  assert.deepEqual(calls.map(row=>row.method),['GET']);
  calls.length=0;
  await registry.setDefault(q.id,null);
  assert.deepEqual(calls.map(row=>row.method),['GET','POST','GET']);
  assert.deepEqual(files.get(key),{...initial,id:null});
});

test('default patch preserves conflicts, invalid data, cancellation and per-file order',async()=>{
  const {registry,key,calls,files,host}=defaultsFixture();
  const p=await registry.register('first'),q=await registry.register('next');
  calls.length=0;
  files.set(key,{schemaVersion:3,kind:'default',id:'invalid'});
  await assert.rejects(registry.setDefault(null,q.id),e=>e.kind==='format');
  files.set(key,{schemaVersion:3,kind:'default',id:p.id});
  await assert.rejects(registry.setDefault(null,q.id),e=>e.kind==='conflict');
  assert.equal(uploads(calls),0);
  const fetch=host.fetch;
  let current=true;
  host.fetch=async(url,init)=>{
    const res=await fetch(url,init);
    if(url.endsWith(key))current=false;
    return res;
  };
  await assert.rejects(registry.setDefault(p.id,q.id,{isCurrent:()=>current}),e=>e.kind==='scope');
  assert.equal(uploads(calls),0);
  host.fetch=fetch;
  const results=await Promise.allSettled([registry.setDefault(p.id,q.id),registry.setDefault(p.id,null)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.kind,'conflict');
  assert.equal(uploads(calls),1);
  assert.notEqual(files.get(key).id,p.id);
});

test('a default changed after submission must never be reported as a confirmed default',async()=>{
  const {registry,key,calls,files,host}=defaultsFixture();
  const p=await registry.register('first'),q=await registry.register('next');
  const fetch=host.fetch;
  calls.length=0;
  host.fetch=async(url,init)=>{
    const res=await fetch(url,init);
    if(init.method==='POST')files.set(key,{schemaVersion:3,kind:'default',id:q.id});
    return res;
  };
  await assert.rejects(registry.setDefault(null,p.id),e=>e.kind==='superseded'&&e.observed.id===q.id);
  assert.equal(uploads(calls),1);
  assert.equal(files.get(key).id,q.id);
});
