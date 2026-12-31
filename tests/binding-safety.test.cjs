// SPDX-License-Identifier: GPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert/strict');
const { bindingNativeHost, NS } = require('./helpers/binding-native-host.cjs');
const { createBindingHost } = require('../.test-build/chat-binding-host.js');
const { createPresetBinding } = require('../.test-build/chat-preset-coordinator.js');
const { createBindingBridgeSession } = require('../.test-build/binding-bridge-session.js');
const { bindingBridgeFilename } = require('../.test-build/binding-bridge-transport.js');
const { createSTAdapter } = require('../.test-build/st-adapter.js');
const { MAX_CLASSIC_ST_MINOR } = require('../.test-build/host-compat.js');
const { createController } = require('../.test-build/controller.js');
const { noticeFailure } = require('../.test-build/reply-notice-data.js');
const { saveMetadataWithSwipeSnapshot } = require('../.test-build/native-swipe.js');
const core = require('../.test-build/preset-binding.js');
const turn = () => new Promise(resolve => setImmediate(resolve));
async function until(fn) { for(let i=0;i<1000;i++){ if(fn())return; await turn(); } throw Error('Fixture did not settle'); }
test('native binding confirms the preset before the notification captures its request scope', async t => {
  const f = await bindingNativeHost('1.18.0');
  const host = createBindingHost(f.host);
  t.after(() => { host.dispose(); f.cleanup(); });
  const order = [];
  const sourceEmit = f.events.emit;
  f.events.on('commands', () => { order.push('notice'); });
  const remove = host.installGenerationGate(async stage => {
    await turn();
    order.push(stage);
    return true;
  }, () => undefined);
  await f.events.emit('start', 'normal', {}, false);
  await f.events.emit('commands', 'normal', {}, false);
  assert.deepEqual(order, ['commands', 'notice']);
  await f.events.emit('commands', 'normal', {}, true);
  assert.deepEqual(order, ['commands', 'notice', 'notice']);
  remove();
  assert.equal(f.events.emit,sourceEmit);
});

test('the native generation guard transparently delegates unrelated emissions and preserves an existing wrapper', async t => {
  const f=await bindingNativeHost('1.19.0'), nativeEmit=f.events.emit;
  const receipt=Promise.resolve('original result'), captured=[];
  const previous=function(event,...args){
    if(event==='already-wrapped' || (event==='commands'&&args[2]===true)){
      captured.push({receiver:this,args:[event,...args]});return receipt;
    }
    return nativeEmit.call(this,event,...args);
  };
  f.events.emit=previous;
  const host=createBindingHost(f.host);
  t.after(()=>{host.dispose();f.cleanup();});
  const off=host.installGenerationGate(async()=>true,()=>undefined);
  const payload={};
  assert.equal(f.events.emit('already-wrapped',payload),receipt);
  assert.equal(f.events.emit('commands','normal',payload,true),receipt);
  assert.deepEqual(captured.map(x=>x.args),[['already-wrapped',payload],['commands','normal',payload,true]]);
  assert.ok(captured.every(x=>x.receiver===f.events));
  off();
  assert.equal(f.events.emit,previous);
});

test('the focused chat readback distinguishes temporary native errors from rejected reads', async t => {
  const f = await bindingNativeHost('1.18.0');
  const host = createBindingHost(f.host);
  t.after(() => { host.dispose(); f.cleanup(); });
  const fetch = f.host.fetch;
  const signal = new AbortController().signal;
  f.host.fetch = async () => ({ok: false, status: 503});
  assert.equal(await host.readCurrentChatFile(signal), undefined);
  f.host.fetch = async () => { throw new TypeError('synthetic fetch failure'); };
  assert.equal(await host.readCurrentChatFile(signal), undefined);
  f.host.fetch = async () => ({ok: false, status: 403});
  await assert.rejects(host.readCurrentChatFile(signal), /无法回读/);
  f.host.fetch = fetch;
  assert.ok(Array.isArray(await host.readCurrentChatFile(signal)));
});

test('global binding readback retries a temporary native response without another write', async t => {
  const f = await bindingNativeHost('1.18.0');
  const host = createBindingHost(f.host);
  t.after(() => { host.dispose(); f.cleanup(); });
  const fetch = f.host.fetch;
  const saved = { schemaVersion: 2, revision: 1, defaultBindingId: null, bindings: {} };
  let postSaveReads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get' && f.controls.settingsSaved && ++postSaveReads === 1)
      return Promise.resolve(new Response('', { status: 503 }));
    return fetch(url, init);
  };
  await host.writeGlobal(undefined, saved);
  assert.equal(f.controls.settingsSaved, 1);
  assert.equal(postSaveReads, 2);
  assert.deepEqual(f.diskGlobal()[NS], saved);
});

test('global binding waits for one slow native save before reading back', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = await bindingNativeHost('1.18.0');
  const { deferred } = require('./helpers/st-native-host.cjs');
  const entered = deferred(), committed = deferred();
  const save = f.host.SillyTavern.getContext().saveSettingsDebounced;
  f.host.TavernHelper.builtin.saveSettings = async () => {
    entered.resolve(); await committed.promise; save();
  };
  const host = createBindingHost(f.host), fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };
  t.after(() => { committed.resolve(); host.dispose(); f.cleanup(); });
  const saved = { schemaVersion: 2, revision: 1, defaultBindingId: null, bindings: {} };
  const write = host.writeGlobal(undefined, saved);
  void write.catch(() => {});
  await entered.promise;
  try {
    t.mock.timers.tick(24000);
    await turn();
    assert.equal(reads, 1);
    assert.equal(f.controls.settingsSaved, 0);
  } finally { committed.resolve(); }
  await write;
  assert.equal(reads, 2);
  assert.equal(f.controls.settingsSaved, 1);
  assert.deepEqual(f.diskGlobal()[NS], saved);
});

test('an uncommitted global binding is reported without asking the native helper to save again', async t => {
  const f = await bindingNativeHost('1.18.0');
  let invoked = 0;
  f.host.TavernHelper.builtin.saveSettings = async () => { invoked++; throw new Error('synthetic native rejection'); };
  const host = createBindingHost(f.host);
  t.after(() => { host.dispose(); f.cleanup(); });
  const intended = { schemaVersion: 2, revision: 1, defaultBindingId: null, bindings: {} };
  await assert.rejects(host.writeGlobal(undefined, intended), /磁盘尚未读到本次全局预设绑定/);
  assert.equal(invoked, 1);
  assert.equal(f.diskGlobal()[NS], undefined);
  assert.equal(f.controls.settingsSaved, 0);
});

test('stopping the binding host does not replay an active native settings save or read after disposal', async t => {
  const f = await bindingNativeHost('1.18.0');
  const { deferred } = require('./helpers/st-native-host.cjs');
  const entered = deferred(), release = deferred();
  const nativeSave = f.host.SillyTavern.getContext().saveSettingsDebounced;
  let saves = 0, reads = 0;
  f.host.TavernHelper.builtin.saveSettings = async () => { saves++; entered.resolve(); await release.promise; nativeSave(); };
  const fetch = f.host.fetch;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };
  const host = createBindingHost(f.host);
  t.after(() => { release.resolve(); host.dispose(); f.cleanup(); });
  const intended = { schemaVersion: 2, revision: 1, defaultBindingId: null, bindings: {} };
  const pending = host.writeGlobal(undefined, intended);
  void pending.catch(() => {});
  await entered.promise;
  host.dispose();
  await assert.rejects(pending, /保存结果尚未确认/);
  release.resolve();
  await turn();
  assert.equal(saves, 1);
  assert.equal(reads, 1);
  assert.deepEqual(f.diskGlobal()[NS], intended, 'the original native call can still commit');
});

test('a final binding failure shows the verified reason and whether the main request was sent', () => {
  const notice=noticeFailure({failureFact:'binding',noticeLevel:'error',outcome:'error',attempts:0,settingIssues:[{
    noticeFact:'binding',blocking:true,setting:'对话预设',problem:'无法回读酒馆数据（HTTP 403）。',solution:'',
  }]});
  assert.equal(notice.detail,'无法回读酒馆数据（HTTP 403），本轮主请求未发送。');
});

async function setup(t,version,preconfigure) {
  const f = await bindingNativeHost(version); preconfigure?.(f);
  const adapter = await createSTAdapter(f.host), host = createBindingHost(f.host);
  let controller; const binding = createPresetBinding(adapter,host,()=>controller?.state??{dirty:false,busy:false});
  controller=createController(binding.adapter,binding); const off=controller.subscribe(()=>binding.workChanged());
  t.after(()=>{off();binding.dispose();controller.dispose();f.cleanup();});
  await binding.start(); await controller.refresh();
  const settle=async()=>{await until(()=>['ready','error','paused-dirty'].includes(binding.state.status));await turn();await controller.refresh();};
  return {...f,adapter,hostAdapter:host,binding,controller,settle};
}

async function setupBridge(t, { existing = true, legacy = true, nativeDraft = false, version = '1.18.0', unbound = false } = {}) {
  const f = await bindingNativeHost(version);
  fixtureRuntimeSwitches(f);
  if (unbound) f.live.bind_preset_to_connection = false;
  if (nativeDraft) {
    f.records.get('A').impersonation_prompt = 'saved A';
    f.presets[f.names.A].impersonation_prompt = 'saved A';
    f.live.impersonation_prompt = 'unsaved native A';
  }
  const { createHash } = require('node:crypto');
  f.host.SillyTavern.libs = { sha256: value => createHash('sha256').update(value).digest('hex') };
  f.host.SillyTavern.getContext().eventTypes.CHARACTER_EDITED = 'character-edited';
  f.host.SillyTavern.getContext().eventTypes.ITEMIZED_PROMPTS_SAVED = 'itemized-saved';
  const idA = '23000000-0000-4000-8000-000000000001', idB = '23000000-0000-4000-8000-000000000002';
  if (legacy) f.globals[NS] = { schemaVersion: 2, revision: 1, defaultBindingId: idA,
    bindings: { [idA]: { nativeName: 'A' }, ...(existing ? { [idB]: { nativeName: 'B' } } : {}) } };
  f.setDiskGlobal(f.globals);
  const key = JSON.stringify(['single', 'synthetic.png', 'one']);
  const old = { schemaVersion: 2, presetBindingId: idA, chatKey: key };
  if (legacy) { f.files.get('single:one')[NS] = old; f.metadata.get('single:one')[NS] = structuredClone(old); }
  const fetch = f.host.fetch, files = new Map(), requests = [], bridgeTest = { beforeUpload: undefined, rejectUpload: false };
  f.host.fetch = (url, init) => {
    const path = new URL(url, 'http://native-contract.invalid').pathname;
    requests.push(path);
    if (path === '/api/files/upload') {
      if (bridgeTest.rejectUpload) return Promise.resolve(new Response('', { status: 403 }));
      const { name, data } = JSON.parse(init.body);
      const next = JSON.parse(Buffer.from(data, 'base64'));
      files.set(name, bridgeTest.beforeUpload?.(next) ?? next);
      const response = Response.json({ path: 'user/files/' + name });
      return bridgeTest.receipt ? bridgeTest.receipt(next, init.signal).then(() => response) : Promise.resolve(response);
    }
    if (path.startsWith('/user/files/')) {
      bridgeTest.onRead?.(path);
      const value = files.get(path.split('/').at(-1));
      return Promise.resolve(value ? Response.json(value) : new Response('', { status: 404 }));
    }
    return fetch(new URL(url, 'http://native-contract.invalid').href, init);
  };
  const adapter = await createSTAdapter(f.host), host = createBindingHost(f.host, undefined, { observeNativeBindingHeaders: true });
  async function startNativeLoad(kind = 'single', filename = 'one') {
    const group = kind === 'group';
    return f.host.fetch('/api/chats/' + (group ? 'group/get' : 'get'), { method: 'POST',
      body: JSON.stringify(group ? {id: filename} : { file_name: filename, avatar_url: 'synthetic.png' }) });
  }
  const loadNative = async (kind, filename) => (await startNativeLoad(kind, filename)).json();
  await loadNative();
  const bridge = createBindingBridgeSession(f.host, host, () => f.host.SillyTavern.getContext().getRequestHeaders());
  let c;
  const binding = createPresetBinding(adapter, host, () => c.state, bridge);
  c = createController(binding.adapter, binding);
  const off = c.subscribe(() => binding.workChanged());
  t.after(() => { off(); binding.dispose(); c.dispose(); f.cleanup(); });
  await binding.start(); await c.refreshAfterBinding();
  return { ...f, c, binding, hostAdapter: host, loadNative, startNativeLoad, idA, idB, key, old, files, requests, bridgeTest, nativeFiles: f.files };
}

test('native binding receipt hooks are restricted to the verified host contracts', async t => {
  for (const [version, tauri, observed, loaded] of [
    ['1.17.0', false, false, false], ['1.18.0', true, true, false],
    ['1.19.0', true, false, false], ['1.20.0', false, true, true],
    ['1.20.0', true, false, false], [`1.${MAX_CLASSIC_ST_MINOR + 1}.0`, false, false, false],
  ]) {
    const f = await bindingNativeHost('1.18.0');
    f.host.TavernHelper.getTavernVersion = () => version;
    if (tauri) f.host.__TAURITAVERN_HOST__ = true;
    const nativeFetch = f.host.fetch;
    const host = createBindingHost(f.host, undefined, { observeNativeBindingHeaders: true });
    t.after(() => { host.dispose(); f.cleanup(); });
    assert.equal(f.host.fetch !== nativeFetch, observed, version + ' observed');
    assert.equal(Boolean(host.currentNativeChatBindingReceipt), observed, version + ' receipts');
    assert.equal(Boolean(host.readLoadedGlobal), loaded, version + ' loaded account');
  }
});

for (const version of ['1.18.0', '1.19.0']) for (const existing of [true, false]) {
  test(`${version} the normal bound native choice stores ${existing ? 'one relation' : 'two registry records and one relation'} through the bridge`, async t => {
    const f = await setupBridge(t, { existing, version });
    const { c, binding, requests, old, files, key, idB } = f;
    requests.length = 0;
    await c.select('B'); await binding.awaitCurrent();
    assert.equal(binding.state.appliedName, 'B');
    assert.equal(c.state.error, '');
    assert.equal(requests.filter(p => p === '/api/files/upload').length, existing ? 1 : 3);
    if (existing) assert.equal(requests.filter(p => p.startsWith('/user/files/')).length, 5);
    assert.deepEqual(requests.filter(p => p.startsWith('/api/settings/') || p.startsWith('/api/chats/')), []);
    const relation = [...files.values()].find(file => file.kind === 'chat');
    assert.equal(relation.chatKey, key);
    assert.equal(relation.nativeIntegrity, f.nativeFiles.get('single:one').integrity);
    assert.equal(relation.presetBindingId, existing ? idB : [...files.values()].find(file => file.kind === 'preset-id').id);
    assert.deepEqual(f.nativeFiles.get('single:one')[NS], old);
    assert.equal(f.controls.metadataSaved.length, 0);
    assert.equal(f.controls.settingsSaved, 0);
  });
}

test('a fresh account and a chat with a native file header establish the initial default without V2 writes', async t => {
  const f = await setupBridge(t, { legacy: false });
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.binding.state.defaultName, 'A');
  assert.equal(f.binding.state.appliedName, 'A');
  const records = [...f.files.values()];
  assert.equal(records.length, 4);
  assert.equal(records.find(record => record.kind === 'default').id, records.find(record => record.kind === 'chat').presetBindingId);
  assert.equal(f.requests.filter(path => path.startsWith('/api/settings/') || path === '/api/chats/save').length, 0);
  assert.equal(f.nativeFiles.get('single:one')[NS], undefined);
});

test('a fresh account with unsaved native runtime values can preview and intentionally choose without a directory read', async t => {
  const f = await setupBridge(t, { legacy: false, nativeDraft: true });
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.live.impersonation_prompt, 'unsaved native A');
  await f.c.prepareOpen();
  assert.equal(f.c.state.snapshot.name, 'A');
  assert.equal(f.live.impersonation_prompt, 'unsaved native A');
  f.requests.length = 0;
  await f.c.select('B'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'B');
  assert.equal(f.requests.filter(path => path.startsWith('/api/settings/') || path.startsWith('/api/chats/')).length, 0);
});

test('a first legacy binding with native edits remains usable across a native reapplication', async t => {
  const f = await setupBridge(t, { legacy: false, nativeDraft: true });
  delete f.nativeFiles.get('single:two').integrity;
  f.setChat('single', 'two');
  await f.loadNative('single', 'two');
  await f.changeChat('single', 'two');
  await f.binding.awaitCurrent();
  await f.binding.reconcile();
  assert.equal(f.binding.state.status, 'ready');
  const initialBinding = structuredClone(f.diskGlobal()[NS]);
  await f.manual('A');
  await f.binding.reconcile();
  assert.equal(f.binding.state.status, 'ready', f.binding.state.error);
  assert.equal(f.binding.state.appliedName, 'A');
  const saved = f.diskGlobal()[NS];
  assert.deepEqual(saved, initialBinding);
  assert.equal(saved.bindings[saved.defaultBindingId].nativeName, 'A');
  assert.equal(f.nativeFiles.get('single:two')[NS].presetBindingId, saved.defaultBindingId);
});

for (const version of ['1.18.0', '1.19.0']) test(version + ' a confirmed legacy account removed on another device is never recreated after visiting a bridged chat', async t => {
  const f = await setupBridge(t, { version });
  delete f.nativeFiles.get('single:two').integrity;
  f.setChat('single', 'two');
  await f.loadNative('single', 'two');
  await f.changeChat('single', 'two');
  await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status, 'ready');
  f.setChat('single', 'one');
  await f.loadNative();
  await f.changeChat('single', 'one');
  await f.binding.awaitCurrent();
  const writes = f.controls.settingsSaved;
  const chatWrites = f.controls.metadataSaved.length;
  delete f.globals[NS];
  f.setDiskGlobal(f.globals);
  f.setChat('single', 'two');
  await f.loadNative('single', 'two');
  await f.changeChat('single', 'two');
  await f.binding.reconcile();
  assert.match(f.binding.state.error, /全局绑定被移除/);
  assert.equal(f.diskGlobal()[NS], undefined);
  assert.equal(f.controls.settingsSaved, writes);
  assert.equal(f.controls.metadataSaved.length, chatWrites);
});

test('an unacknowledged first legacy write left in native memory does not become evidence of a deleted account', async t => {
  const f = await setupBridge(t, { legacy: false });
  delete f.nativeFiles.get('single:two').integrity;
  f.faults.globalSave = true;
  f.setChat('single', 'two'); await f.loadNative('single', 'two'); await f.changeChat('single', 'two');
  await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status, 'error');
  assert.ok(f.globals[NS]);
  assert.equal(f.diskGlobal()[NS], undefined);
  f.setChat('single', 'one'); await f.loadNative(); await f.changeChat('single', 'one');
  await f.binding.awaitCurrent();
  f.faults.globalSave = false;
  delete f.globals[NS]; // Native reload accepts the actual disk state after the failed save.
  f.setChat('single', 'two'); await f.loadNative('single', 'two'); await f.changeChat('single', 'two');
  await f.binding.reconcile();
  assert.equal(f.binding.state.status, 'ready', f.binding.state.error);
  assert.ok(f.diskGlobal()[NS]);
  assert.ok(f.nativeFiles.get('single:two')[NS]);
});

for (const version of ['1.18.0', '1.19.0']) test(version + ' matching V2 data starts read-only; native drawer, default and group chat use independent records', async t => {
  const f = await setupBridge(t, { version });
  assert.equal(f.files.size, 0);
  f.requests.length = 0;
  await f.manual('B'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'B');
  await f.binding.setDefault(); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.defaultName, 'B');
  f.setChat('group', 'two'); await f.loadNative('group', 'two'); await f.changeChat('group', 'two'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'B');
  const relations = [...f.files.values()].filter(record => record.kind === 'chat');
  assert.equal(relations.length, 2);
  assert.deepEqual(relations.map(record => JSON.parse(record.chatKey)[0]).sort(), ['group', 'single']);
  assert(relations.every(record => record.presetBindingId === f.idB));
  assert.equal(f.requests.filter(path => path.startsWith('/api/settings/') || path.endsWith('/save')).length, 0);
  assert.equal(f.nativeFiles.get('group:two')[NS], undefined);
  assert.deepEqual(f.nativeFiles.get('single:one')[NS], f.old);
});

test('bridge gives the native copy the current default while preserving the independently changed original', async t => {
  const f = await setupBridge(t);
  await f.c.select('B'); await f.binding.awaitCurrent();
  const replica = structuredClone(f.nativeFiles.get('single:one'));
  f.nativeFiles.set('single:two', replica);
  f.metadata.set('single:two', structuredClone(replica));
  f.setChat('single', 'two'); await f.loadNative('single', 'two'); await f.changeChat('single', 'two'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'A');
  const byFile = Object.fromEntries([...f.files.values()].filter(record => record.kind === 'chat')
    .map(record => [JSON.parse(record.chatKey)[2], record]));
  assert.equal(byFile.one.nativeIntegrity, byFile.two.nativeIntegrity);
  assert.equal(byFile.one.presetBindingId, f.idB);
  assert.equal(byFile.two.presetBindingId, f.idA);
  assert.deepEqual(f.nativeFiles.get('single:two')[NS], f.old);
  assert.equal(f.controls.metadataSaved.length, 0);
});

async function visitBranchFile(f, kind, name) {
  f.setChat(kind, name);
  await f.loadNative?.(kind, name);
  await f.changeChat(kind, name);
}
async function openBranch(f, name, { checkpoint = false, newIntegrity = false, parent = f.current().filename,
    kind = f.current().kind, emit = true } = {}) {
  const source = f.current(), key = kind + ':' + name;
  const metadata = structuredClone(f.metadata.get(source.kind + ':' + source.filename));
  metadata.main_chat = parent;
  if (newIntegrity) metadata.integrity = 'new-' + name;
  (f.nativeFiles ?? f.files).set(key, structuredClone(metadata));
  f.metadata.set(key, metadata);
  if (emit) {
    const get = f.host.SillyTavern.getContext;
    const rows = [{extra: checkpoint ? {} : {branches: ['older', name]}}, {extra:{}}];
    f.host.SillyTavern.getContext = () => ({...get(), chat: rows});
    try {
      await f.events.emit('itemized-saved', {chatId: name});
      await f.events.emit('itemized-saved', {chatId: source.filename}); // native clearChat
    } finally { f.host.SillyTavern.getContext = get; }
  }
  await visitBranchFile(f, kind, name);
}

for (const version of ['1.18.0', '1.19.0']) for (const legacy of [true, false])
  test('native branch inherits the active preset before its first send and then owns it: ' + version + ' legacy=' + legacy, async t => {
    const f = await setupBridge(t, { legacy, version });
    await f.c.select('B'); await f.binding.awaitCurrent();
    const child = 'one - Branch #1', nested = 'one - Branch #2';
    const root = structuredClone(f.nativeFiles.get('single:one'));
    f.requests.length = 0;
    await openBranch(f, child, { newIntegrity: version === '1.19.0' });
    await f.generate();
    assert.deepEqual(f.controls.sent.map(s => s.prompts[0].content), ['B']);
    assert.equal(f.binding.state.defaultName, 'A');
    assert.equal(f.binding.state.appliedName, 'B');
    assert.deepEqual(f.requests.filter(p => p === '/api/chats/get' || p === '/api/settings/get'), ['/api/chats/get']);
    await f.c.select('A'); await f.binding.awaitCurrent();
    await openBranch(f, nested, { newIntegrity: true }); await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName, 'A');
    await f.manual('B'); await f.binding.awaitCurrent();
    for (const [file, expected] of [['one','B'],[child,'A'],[nested,'B'],['two','A'],['one','B']]) {
      await visitBranchFile(f, 'single', file); await f.binding.awaitCurrent();
      assert.equal(f.binding.state.appliedName, expected, file);
    }
    assert.deepEqual(f.nativeFiles.get('single:one'), root);
    assert.equal(f.controls.metadataSaved.length, 0);
  });

test('native branch uses the immediate parent in a group and keeps the group default independent', async t => {
  const f = await setupBridge(t, { legacy:false });
  await visitBranchFile(f,'group','one'); await f.binding.awaitCurrent();
  await f.manual('B'); await f.binding.awaitCurrent();
  await openBranch(f,'one - Branch #1'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName,'B');
  assert.equal(f.binding.state.defaultName,'A');
  await visitBranchFile(f,'single','one'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName,'A');
});

test('native branch receipt excludes a named checkpoint, a stale parent, another group and an unrelated chat', async t => {
  const f = await setupBridge(t, {legacy:false});
  await f.c.select('B'); await f.binding.awaitCurrent();
  for (const [i, options] of [{checkpoint:true}, {parent:'another'}, {kind:'group'}].entries()) {
    await openBranch(f, 'one - Branch #' + (i+1), options); await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName, 'A', JSON.stringify(options));
    await visitBranchFile(f, 'single', 'one'); await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName, 'B');
  }
  await visitBranchFile(f,'single','three'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName,'A');
});

test('native branch uses the latest parent selection even when its copied metadata belongs to a grandparent', async t => {
  const f = await setupBridge(t);
  await openBranch(f, 'one - Branch #1'); await f.binding.awaitCurrent();
  await f.c.select('B'); await f.binding.awaitCurrent();
  f.requests.length = 0;
  await openBranch(f, 'one - Branch #2'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'B');
  assert.equal(f.binding.state.defaultName, 'A');
  assert.equal(f.requests.filter(path => path === '/api/chats/get').length, 1);
  const byFile = Object.fromEntries([...f.files.values()].filter(v => v.kind === 'chat')
    .map(v => [JSON.parse(v.chatKey)[2],v.presetBindingId]));
  assert.equal(byFile['one - Branch #2'], f.idB);
  assert.equal(byFile['one - Branch #1'], f.idB);
  assert.equal(f.nativeFiles.get('single:one')[NS].presetBindingId, f.idA);
});

test('native branch does not carry a pending selection into an immediately opened unrelated chat', async t => {
  const f = await setupBridge(t, { legacy:false });
  await f.c.select('B'); await f.binding.awaitCurrent();
  await openBranch(f,'one - Branch #1');
  await visitBranchFile(f,'single','two'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName,'A');
  assert.equal(f.binding.state.defaultName,'A');
  await visitBranchFile(f,'single','one'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName,'B');
});

test('native branch without itemized events inherits only from the identified metadata parent', async t => {
  const f = await setup(t,'1.18.0', fixtureRuntimeSwitches);
  await f.controller.select('B'); await f.binding.awaitCurrent();
  const parent = structuredClone(f.files.get('single:one')[NS]);
  const reads = [], fetch = f.host.fetch;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/chats/get') reads.push(JSON.parse(init.body).file_name);
    return fetch(url, init);
  };
  await openBranch(f,'one - Branch #1',{emit:false}); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName,'B');
  assert.deepEqual(reads, ['one - Branch #1','one - Branch #1'], 'check and confirm destination only');
  assert.equal(f.files.get('single:one - Branch #1')[NS].presetBindingId,parent.presetBindingId);
  assert.equal(f.files.get('single:one - Branch #1')[NS].chatKey, f.binding.state.chat.key);
  assert.deepEqual(f.files.get('single:one')[NS],parent);
  await visitBranchFile(f,'single','one'); await f.binding.awaitCurrent();
  reads.length = 0;
  await openBranch(f,'ordinary checkpoint',{emit:false}); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName,'A');
  assert.ok(reads.includes('one'), 'unverified copies retain source checks');
});

test('renaming and deleting the bridged preset preserves its ID or retires it, and a new same-named file receives a new ID', async t => {
  const f = await setupBridge(t);
  await f.c.select('B'); await f.binding.awaitCurrent();
  await f.c.renamePreset('B saved'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'B saved');
  assert.equal([...f.files.values()].find(record => record.kind === 'preset-id' && record.id === f.idB).name, 'B saved');
  await f.c.deletePreset(); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'A');
  assert.equal([...f.files.values()].find(record => record.kind === 'preset-id' && record.id === f.idB).removed, true);
  await f.c.newPreset('B saved'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'B saved');
  assert.notEqual([...f.files.values()].find(record => record.kind === 'chat').presetBindingId, f.idB);
  assert.equal(f.controls.settingsSaved, 0);
  assert.equal(f.controls.metadataSaved.length, 0);
});

test('winning simultaneous same-chat bridge write is applied instead of reporting the superseded native choice', async t => {
  const f = await setupBridge(t);
  f.bridgeTest.beforeUpload = next => next.kind === 'chat' ? { ...next, presetBindingId: f.idA,
    changeId: '23000000-0000-4000-8000-000000000099' } : next;
  f.requests.length = 0;
  await f.c.select('B'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'A');
  assert.equal(f.c.state.snapshot.name, 'A');
  assert.equal(f.c.state.error, '');
  assert.equal(f.requests.filter(path => path === '/api/files/upload').length, 1);
  assert.equal(f.requests.filter(path => path.startsWith('/api/settings/') || path.startsWith('/api/chats/')).length, 0);
});

test('a visible external sidecar change before selecting does not get overwritten or reuploaded', async t => {
  const f = await setupBridge(t);
  await f.c.select('B'); await f.binding.awaitCurrent();
  const [path, previous] = [...f.files].find(([, record]) => record.kind === 'chat');
  f.files.set(path, { ...previous, presetBindingId: f.idA, changeId: '23000000-0000-4000-8000-000000000099' });
  f.requests.length = 0;
  await f.c.select('A'); await f.binding.awaitCurrent();
  assert.equal(f.files.get(path).presetBindingId, f.idA);
  assert.equal(f.requests.filter(path => path === '/api/files/upload').length, 0);
  assert.equal(f.binding.state.appliedName, 'A');
});

test('a binding file addressed to this chat with another chat identity is rejected without any preset recovery read', async t => {
  const f = await setupBridge(t);
  const integrity = f.nativeFiles.get('single:one').integrity;
  const address = bindingBridgeFilename(f.host, 'chat', JSON.stringify([f.key, integrity]));
  const foreign = { schemaVersion: 3, kind: 'chat', chatKey: JSON.stringify(['single', 'synthetic.png', 'two']),
    nativeIntegrity: f.nativeFiles.get('single:two').integrity, presetBindingId: f.idB, changeId: '23000000-0000-4000-8000-000000000099' };
  f.files.set(address, foreign);
  await f.c.prepareOpen();
  f.requests.length = 0;
  await f.c.select('B'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status, 'error');
  assert.equal(f.live.preset_settings_openai, 'A');
  assert.match(f.c.state.error, /保存的预设绑定与当前对话不一致/);
  assert.deepEqual(f.requests, ['/user/files/' + address]);
  assert.deepEqual(f.files.get(address), foreign);
  assert.deepEqual(f.nativeFiles.get('single:one')[NS], f.old);
});

test('an explicit refusal of a bridge upload restores the prior native preset without a full-directory read', async t => {
  const f = await setupBridge(t);
  await f.c.prepareOpen();
  f.bridgeTest.rejectUpload = true;
  f.requests.length = 0;
  await f.c.select('B'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'A');
  assert.equal(f.live.preset_settings_openai, 'A');
  assert.equal(f.files.size, 0);
  assert.deepEqual(f.requests.filter(path => path.startsWith('/api/')), ['/api/files/upload']);
  assert.match(f.c.state.error, /拒绝保存预设绑定/);
  await f.events.emit('settings'); await turn();
  assert.deepEqual(f.requests.filter(path => path.startsWith('/api/')), ['/api/files/upload']);
  assert.match(f.c.state.error, /拒绝保存预设绑定/);
  f.bridgeTest.rejectUpload = false;
  await f.c.select('B'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'B');
  assert.equal(f.c.state.error, '');
  assert.deepEqual(f.requests.filter(path => path.startsWith('/api/')), ['/api/files/upload', '/api/files/upload']);
  f.live.impersonation_prompt = 'true native change after recovery';
  await f.events.emit('settings'); await until(() => f.requests.includes('/api/settings/get'));
});

for (const version of ['1.18.0', '1.19.0']) test(version + ' verified native chat rename transfers the bridge and retires the old address', async t => {
  const f = await setupBridge(t, { version });
  await f.c.select('B'); await f.binding.awaitCurrent();
  const pending = f.hostAdapter.nativeChatRenamePending;
  f.hostAdapter.nativeChatRenamePending = () => f.current().filename === 'two';
  const saved = structuredClone(f.nativeFiles.get('single:one'));
  f.nativeFiles.set('single:two', saved); f.nativeFiles.delete('single:one');
  f.metadata.set('single:two', structuredClone(saved));
  f.setChat('single', 'two'); await f.loadNative('single', 'two'); await f.changeChat('single', 'two');
  f.hostAdapter.nativeChatRenamePending = pending;
  await f.events.emit('chat-renamed', { avatarId: 'synthetic.png', oldFileName: 'one.jsonl', newFileName: 'two.jsonl' });
  await f.binding.awaitCurrent();
  const records = [...f.files.values()].filter(record => record.kind === 'chat');
  assert.equal(records.find(record => JSON.parse(record.chatKey)[2] === 'one').retired, true);
  assert.equal(records.find(record => JSON.parse(record.chatKey)[2] === 'two').presetBindingId, f.idB);
  assert.equal(f.binding.state.appliedName, 'B');
  assert.equal(f.controls.metadataSaved.length, 0);
  assert.equal(f.controls.settingsSaved, 0);
  assert.deepEqual(f.nativeFiles.get('single:two')[NS], f.old);
});

test('an old chat without saved native integrity keeps the V2 safe write path and respects the new account default', async t => {
  const f = await setupBridge(t);
  await f.c.select('B'); await f.binding.awaitCurrent();
  await f.binding.setDefault(); await f.binding.awaitCurrent();
  delete f.nativeFiles.get('single:two').integrity;
  assert.equal(f.metadata.get('single:two').integrity, 'synthetic-two');
  f.setChat('single', 'two'); await f.loadNative('single', 'two'); await f.changeChat('single', 'two'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.binding.state.defaultName, 'B');
  assert.equal(f.binding.state.appliedName, 'B');
  assert.equal(f.nativeFiles.get('single:two')[NS].presetBindingId, f.idB);
  assert.equal([...f.files.values()].filter(record => record.kind === 'chat').length, 1);
});

for (const version of ['1.18.0', '1.19.0']) test(version + ' a native chat load with a mismatched live header never falls back to the full directory or changes either chat', async t => {
  const f = await setupBridge(t, { version });
  await f.c.select('B'); await f.binding.awaitCurrent();
  const actual = structuredClone(f.nativeFiles.get('single:two'));
  f.metadata.set('single:two', { ...actual, integrity: f.nativeFiles.get('single:one').integrity });
  f.setChat('single', 'two'); await f.loadNative('single', 'two');
  f.requests.length = 0;
  await f.changeChat('single', 'two'); await f.binding.awaitCurrent();
  assert.deepEqual(f.requests.filter(path => path.startsWith('/api/settings/') || path === '/api/chats/save' || path === '/api/files/upload'), []);
  assert.equal(f.live.preset_settings_openai, 'B');
  assert.equal(f.binding.state.status, 'error');
  f.metadata.set('single:two', structuredClone(actual));
  await f.loadNative('single', 'two'); await f.changeChat('single', 'two'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.binding.state.appliedName, 'A');
  assert.deepEqual(f.nativeFiles.get('single:two'), actual);
});

test('an overlapping single-chat native load uses the originally parsed header and needs no probing or wrong binding', async t => {
  const f = await setupBridge(t);
  await f.c.select('B'); await f.binding.awaitCurrent();
  const [fromOther] = await f.loadNative('single', 'one');
  f.setChat('single', 'two');
  f.metadata.set('single:two', fromOther.chat_metadata);
  f.requests.length = 0;
  await f.changeChat('single', 'two'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status, 'error');
  assert.deepEqual(f.requests.filter(path => path.startsWith('/api/')), []);
  assert.equal(f.live.preset_settings_openai, 'B');
  const [real] = await f.loadNative('single', 'two');
  f.metadata.set('single:two', real.chat_metadata);
  f.requests.length = 0;
  await f.changeChat('single', 'two'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.binding.state.appliedName, 'A');
  assert.deepEqual(f.requests.filter(path => path.startsWith('/api/') && path !== '/api/files/upload'), []);
  assert.equal(f.nativeFiles.get('single:two')[NS], undefined);
});

test('a verified native character refresh recovers the late chat when no second CHAT_CHANGED follows', async t => {
  const f = await setupBridge(t);
  const keyB = JSON.stringify(['single', 'synthetic.png', 'two']);
  f.nativeFiles.get('single:two')[NS] = { schemaVersion: 2, presetBindingId: f.idB, chatKey: keyB };
  f.setChat('single', 'two'); const late = await f.startNativeLoad('single', 'two');
  f.setChat('single', 'one'); await f.loadNative();
  const [header] = await late.json();
  f.metadata.set('single:one', header.chat_metadata);
  f.requests.length = 0;
  await f.changeChat('single', 'one'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status, 'error');
  assert.equal(f.binding.state.appliedName, 'A');
  f.setChat('single', 'two'); f.metadata.set('single:two', header.chat_metadata);
  await f.events.emit('character-edited', { detail: { id: 0, character: { avatar: 'wrong.png' } } });
  assert.equal(f.binding.state.chat.key, f.key);
  const event = { detail: { id: 0, character: { avatar: 'synthetic.png' } } };
  await f.events.emit('character-edited', event); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.chat.key, keyB);
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.binding.state.appliedName, 'B');
  const confirmedTraffic = [...f.requests];
  await f.events.emit('character-edited', event); await f.binding.awaitCurrent();
  assert.deepEqual(f.requests, confirmedTraffic);
  assert.deepEqual(confirmedTraffic.filter(path => path.startsWith('/api/')), []);
});

test('a clean closed bridge view drops an obsolete snapshot on a native settings notification without a directory read', async t => {
  const f = await setupBridge(t);
  await f.c.prepareOpen(); f.c.cancelOpen();
  f.live.impersonation_prompt = 'unsaved native settings changed';
  f.requests.length = 0;
  await f.events.emit('settings'); await turn();
  assert.deepEqual(f.requests.filter(path => path.startsWith('/api/settings/')), []);
  assert.equal(f.c.state.snapshot, null);
  await f.c.prepareOpen();
  assert.equal(f.c.loadedPreview().name, 'A');
  assert.equal(f.live.impersonation_prompt, 'unsaved native settings changed');
  assert.deepEqual(f.requests.filter(path => path.startsWith('/api/settings/')), []);
});

test('a bridged window with an editor preserves the draft and cancels the old scope on an actual native preset change', async t => {
  const f = await setupBridge(t);
  await f.c.prepareOpen();
  f.c.edit('custom'); f.c.draft({ content: 'local draft in A' });
  await f.manual('B'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status, 'paused-dirty');
  assert.equal(f.c.state.snapshot.name, 'A');
  assert.equal(f.c.state.draft.patch.content, 'local draft in A');
  assert.equal(f.files.size, 0);
  f.c.cancelChanges(); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'B');
  assert.equal([...f.files.values()].find(record => record.kind === 'chat').presetBindingId, f.idB);
});

test('same-chat refresh and native settings preserve an edit, moving away drops it without a directory download', async t => {
  const f = await setupBridge(t);
  await f.c.prepareOpen();
  f.c.edit('custom'); f.c.draft({ content: 'draft belongs to the initial chat' });
  const anchor = f.c.state.snapshot;
  await f.changeChat('single','one'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status,'paused-dirty');
  assert.equal(f.c.state.draft.patch.content,'draft belongs to the initial chat');
  assert.equal(f.c.state.snapshot,anchor);
  f.live.impersonation_prompt = 'different unsaved native input in this same chat';
  await f.events.emit('settings'); await until(() => f.c.state.conflict);
  assert.equal(f.c.state.draft.patch.content, 'draft belongs to the initial chat');
  assert.equal(f.c.state.snapshot, anchor);
  f.live.impersonation_prompt = anchor.raw.impersonation_prompt;
  f.requests.length = 0;
  f.setChat('single', 'two'); await f.loadNative('single', 'two'); await f.changeChat('single', 'two');await f.binding.awaitCurrent();
  assert.equal(f.c.state.draft,null);assert.equal(f.c.state.conflict,false);assert.equal(f.c.state.dirty,false);
  await f.events.emit('settings'); await turn();
  assert.deepEqual(f.requests.filter(path => path.startsWith('/api/settings/')), []);
  assert(!f.requests.includes('/api/presets/save'));
});

for (const scenario of ['already loaded', 'foreign stored chat', 'missing mapped preset', 'older contract']) {
  test(`startup with ${scenario} verifies only what the current native evidence covers`, async t => {
    const f = await bindingNativeHost('1.18.0');
    // Exercise the version gate independently of the 1.18 native-method fixture.
    if (scenario === 'older contract') f.host.TavernHelper.getTavernVersion = () => '1.17.0';
    fixtureRuntimeSwitches(f);
    const idA = '23000000-0000-4000-8000-000000000001';
    const idB = '23000000-0000-4000-8000-000000000002';
    f.globals[NS] = { schemaVersion: 2, revision: 1, defaultBindingId: idA, bindings: {
      [idA]: { nativeName: 'A' }, [idB]: { nativeName: scenario === 'missing mapped preset' ? 'Removed' : 'B' },
    } };
    f.setDiskGlobal(f.globals);
    const key = JSON.stringify(['single', 'synthetic.png', 'one']);
    const chat = { schemaVersion: 2, presetBindingId: idA, chatKey: key };
    f.metadata.get('single:one')[NS] = structuredClone(chat);
    f.files.get('single:one')[NS] = scenario === 'foreign stored chat' ? { ...chat, presetBindingId: idB } : structuredClone(chat);
    const fetch = f.host.fetch;
    let directories = 0, chatReads = 0;
    f.host.fetch = (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/api/settings/get') directories++;
      if (path === '/api/chats/get') chatReads++;
      return fetch(url, init);
    };
    const adapter = await createSTAdapter(f.host), host = createBindingHost(f.host);
    let c;
    const binding = createPresetBinding(adapter, host, () => c.state);
    c = createController(binding.adapter, binding);
    const off = c.subscribe(() => binding.workChanged());
    t.after(() => { off(); binding.dispose(); c.dispose(); f.cleanup(); });
    await binding.start();
    await c.refreshAfterBinding();
    if (scenario === 'already loaded') {
      assert.equal(binding.state.status, 'ready');
      assert.equal(c.state.snapshot.name, 'A');
      assert.deepEqual({ directories, chatReads, writes: f.controls.settingsSaved }, { directories: 0, chatReads: 1, writes: 0 });
      const changed = f.diskGlobal();
      changed[NS].bindings[idA].nativeName = 'B';
      changed[NS].revision++;
      f.setDiskGlobal(changed);
      await binding.reconcile();
      assert.equal(binding.state.appliedName, 'B');
      assert.ok(directories > 0, 'explicit reconciliation still reads external account state');
      assert.equal(f.controls.settingsSaved, 0);
    } else {
      assert.ok(directories > 0);
      if (scenario === 'foreign stored chat') {
        assert.equal(binding.state.status, 'error');
        assert.equal(f.controls.settingsSaved, 0);
        assert.equal(f.controls.metadataSaved.length, 0);
      } else if (scenario === 'missing mapped preset') {
        assert.equal(binding.state.status, 'ready');
        assert.equal(f.diskGlobal()[NS].bindings[idB].tombstone, true);
        assert.equal(f.controls.settingsSaved, 1);
      } else assert.equal(binding.state.status, 'ready');
    }
  });
}

test('opening a native mismatch previews the saved selection and preserves unsaved live settings until an explicit reload', async t => {
  const f = await setup(t, '1.18.0', native => {
    fixtureRuntimeSwitches(native);
    native.records.get('A').impersonation_prompt = 'saved preset prompt';
    native.presets[native.names.A].impersonation_prompt = 'saved preset prompt';
    native.live.impersonation_prompt = 'unsaved native prompt';
  });
  assert.equal(f.binding.state.status, 'ready');
  const fetch = f.host.fetch;
  const applied = f.controls.changes.length, settings = f.controls.settingsSaved;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };

  await f.controller.prepareOpen();
  assert.equal(reads, 0);
  assert.equal(f.controls.changes.length, applied);
  assert.equal(f.controls.settingsSaved, settings);
  assert.equal(f.live.impersonation_prompt, 'unsaved native prompt');
  assert.equal(f.controller.state.snapshot.name, 'A');
  assert.equal(f.controller.state.snapshot.raw.impersonation_prompt, 'saved preset prompt');
  assert.deepEqual(Array.from(f.controller.presetSelection().names), ['A', 'B']);
  assert.equal(f.controller.rows().find(row => row.prompt.identifier === 'main')?.prompt.content, 'A');

  await f.controller.reload();
  await f.binding.awaitCurrent();
  assert.ok(reads > 0);
  assert.equal(f.controls.changes.length, applied + 1);
  assert.equal(f.live.impersonation_prompt, 'saved preset prompt');
  assert.equal(f.controller.state.snapshot?.name, 'A');
});

for (const chatMatches of [true, false]) {
  test(`explicitly choosing B from a native draft preview honors ${chatMatches ? 'the saved chat binding' : 'a conflicting chat file'}`, async t => {
    const f = await setup(t, '1.18.0', native => {
      fixtureRuntimeSwitches(native);
      native.records.get('A').impersonation_prompt = 'saved A';
      native.presets[native.names.A].impersonation_prompt = 'saved A';
      native.live.impersonation_prompt = 'saved A';
      native.records.get('B').impersonation_prompt = 'saved B';
      native.presets[native.names.B].impersonation_prompt = 'saved B';
    });
    await f.controller.select('B');
    await f.settle();
    await f.controller.select('A');
    await f.settle();
    f.live.impersonation_prompt = 'unsaved native A';
    await f.binding.reconcile();
    assert.equal(f.binding.state.status, 'ready');
    const nativeWrites = f.controls.changes.length, chatWrites = f.controls.metadataSaved.length;
    const original = structuredClone([...f.records]);
    const fetch = f.host.fetch;
    let directoryReads = 0;
    f.host.fetch = (url, init) => {
      if (new URL(url).pathname === '/api/settings/get') directoryReads++;
      return fetch(url, init);
    };
    await f.controller.prepareOpen();
    assert.ok(f.controller.presetSelection().names.includes('B'));
    assert.equal(f.controller.state.snapshot?.name, 'A');
    assert.equal(f.live.impersonation_prompt, 'unsaved native A');
    if (!chatMatches) f.files.get('single:one')[NS].presetBindingId = 'foreign binding';
    await f.controller.select('B');
    if (chatMatches) await f.binding.awaitCurrent();
    assert.equal(f.controls.changes.length, nativeWrites + (chatMatches ? 1 : 0));
    assert.equal(f.controls.metadataSaved.length, chatWrites + (chatMatches ? 1 : 0));
    assert.equal(f.live.impersonation_prompt, chatMatches ? 'saved B' : 'unsaved native A');
    assert.deepEqual([...f.records], original);
    if (chatMatches) {
      assert.equal(f.binding.state.appliedName, 'B');
      assert.equal(f.diskGlobal()[NS].bindings[f.files.get('single:one')[NS].presetBindingId].nativeName, 'B');
      assert.equal(directoryReads, 0);
    } else assert.equal(f.files.get('single:one')[NS].presetBindingId, 'foreign binding');
  });
}

for (const conflict of ['none', 'target file', 'account bindings']) {
  test(`first registration from a native draft preview handles ${conflict === 'none' ? 'a temporary preflight failure' : conflict + ' changes'}`, async t => {
    const f = await setup(t, '1.18.0', native => {
      fixtureRuntimeSwitches(native);
      native.records.get('A').impersonation_prompt = 'saved A';
      native.presets[native.names.A].impersonation_prompt = 'saved A';
      native.live.impersonation_prompt = 'saved A';
    });
    const settingsBefore = f.diskGlobal(), chatBefore = structuredClone(f.files.get('single:one'));
    assert.equal(Object.values(settingsBefore[NS].bindings).some(record => record.nativeName === 'B'), false);
    f.live.impersonation_prompt = 'unsaved native A';
    await f.binding.reconcile();
    assert.equal(f.binding.state.status, 'ready');
    await f.controller.prepareOpen();
    assert.equal(f.controller.state.snapshot?.name, 'A');
    assert.ok(f.controller.presetSelection().names.includes('B'));

    if (conflict === 'target file') f.records.get('B').prompts[0].content = 'an external edit to B';
    if (conflict === 'account bindings') {
      const changed = f.diskGlobal();
      changed[NS].revision++;
      f.setDiskGlobal(changed);
    }
    const original = structuredClone([...f.records]);
    const fetch = f.host.fetch;
    const settingsWrites = f.controls.settingsSaved, chatWrites = f.controls.metadataSaved.length;
    let directoryReads = 0;
    f.host.fetch = (url, init) => {
      if (new URL(url).pathname === '/api/settings/get' && ++directoryReads === 1 && conflict === 'none') {
        return Promise.resolve(new Response(null, { status: 503 }));
      }
      return fetch(url, init);
    };
    await f.controller.select('B');
    assert.deepEqual([...f.records], original);
    if (conflict === 'none') {
      await f.binding.awaitCurrent();
      const after = f.diskGlobal()[NS];
      assert.equal(after.defaultBindingId, settingsBefore[NS].defaultBindingId);
      assert.equal(after.bindings[f.files.get('single:one')[NS].presetBindingId].nativeName, 'B');
      assert.equal(f.binding.state.appliedName, 'B');
      assert.equal(f.controls.settingsSaved, settingsWrites + 1);
      assert.equal(f.controls.metadataSaved.length, chatWrites + 1);
      assert.equal(directoryReads, 3);
    } else {
      assert.equal(f.controls.settingsSaved, settingsWrites);
      assert.equal(f.controls.metadataSaved.length, chatWrites);
      assert.deepEqual(f.files.get('single:one'), chatBefore);
      assert.equal(f.diskGlobal()[NS].revision, settingsBefore[NS].revision + (conflict === 'account bindings' ? 1 : 0));
      assert.ok(directoryReads >= 1);
    }
  });
}

test('an intentional preset selection from a native draft preview cannot cross a chat switch during verification', async t => {
  const f = await setup(t, '1.18.0', native => {
    fixtureRuntimeSwitches(native);
    native.records.get('A').impersonation_prompt = 'saved A';
    native.presets[native.names.A].impersonation_prompt = 'saved A';
    native.live.impersonation_prompt = 'saved A';
  });
  await f.controller.select('B');
  await f.settle();
  await f.controller.select('A');
  await f.settle();
  f.live.impersonation_prompt = 'unsaved native A';
  await f.binding.reconcile();
  await f.controller.prepareOpen();
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.live.impersonation_prompt, 'unsaved native A');

  const { deferred } = require('./helpers/st-native-host.cjs');
  const reached = deferred(), release = deferred();
  t.after(() => release.resolve());
  const fetch = f.host.fetch;
  let held = false;
  f.host.fetch = async (url, init) => {
    if (!held && new URL(url).pathname === '/api/chats/get') {
      held = true;
      reached.resolve();
      await release.promise;
    }
    return fetch(url, init);
  };
  const writes = f.controls.metadataSaved.length;
  const nativeChanges = f.controls.changes.length;
  const chatBinding = structuredClone(f.files.get('single:one')[NS]);
  const original = structuredClone([...f.records]);

  const choose = f.controller.select('B');
  await reached.promise;
  await f.changeChat('single', 'two');
  release.resolve();
  await choose;
  await f.binding.awaitCurrent();
  assert.equal(f.binding.state.chat.filename, 'two');
  assert.equal(f.native.manager.getSelectedPresetName(), 'A');
  assert.equal(f.controls.changes.length, nativeChanges);
  for (const write of f.controls.metadataSaved.slice(writes)) {
    assert.equal(write.key,'single:two');
    assert.equal(f.diskGlobal()[NS].bindings[write.metadata[NS].presetBindingId].nativeName,'A');
  }
  assert.deepEqual(f.files.get('single:one')[NS], chatBinding);
  assert.deepEqual([...f.records], original);
});

test('opening and reopening a settled manager uses the native names and selected preset without downloading settings', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const view = createController(f.binding.adapter, f.binding);
  t.after(() => view.dispose());
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };
  const manager = f.native.manager;
  const getPreset = manager.getCompletionPresetByName.bind(manager);
  const bodyReads = [];
  manager.getCompletionPresetByName = name => {
    bodyReads.push(name);
    return getPreset(name);
  };
  require('node:vm').runInContext("$('#settings_preset_openai').items[0].options.reverse()", f.vmContext);

  await view.prepareOpen();
  assert.equal(view.state.snapshot.raw.prompts[0].content, 'A');
  view.cancelOpen();
  await view.prepareOpen();
  assert.equal(view.state.snapshot.name, 'A');
  assert.equal(reads, 0);
  assert.deepEqual(Array.from(view.presetSelection().names), ['B', 'A']);
  assert.ok(bodyReads.every(name => name === 'A'));
});

test('a cold manager shows the applied native preset while the existing binding check is still pending', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const { deferred } = require('./helpers/st-native-host.cjs');
  const entered = deferred(), release = deferred();
  const view = createController(f.binding.adapter, f.binding);
  t.after(() => { release.resolve(); view.dispose(); });
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = async (url, init) => {
    if (new URL(url).pathname === '/api/settings/get' && ++reads === 1) {
      entered.resolve(); await release.promise;
    }
    return fetch(url, init);
  };
  const bindingCheck = f.binding.reconcile();
  await entered.promise;
  const opening = view.prepareOpen();
  await turn();

  assert.equal(view.state.snapshot, null, 'unconfirmed display stays outside the editable snapshot');
  assert.deepEqual(Array.from(view.presetSelection()?.names ?? []), ['A', 'B']);
  assert.equal(view.rows().find(row => row.prompt.identifier === 'main')?.prompt.content, 'A');
  assert.equal(reads, 1);

  release.resolve();
  await bindingCheck;
  await opening;
  assert.equal(view.state.snapshot?.raw.prompts[0].content, 'A');
  assert.equal(reads, 1);
});

test('a settings event unrelated to the applied preset does not cause a duplicate opening download', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const { deferred } = require('./helpers/st-native-host.cjs');
  const entered = deferred(), release = deferred();
  const view = createController(f.binding.adapter, f.binding);
  t.after(() => { release.resolve(); view.dispose(); });
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };
  const read = f.adapter.readForGeneration;
  f.adapter.readForGeneration = async (...args) => {
    const receipt = await read(...args);
    entered.resolve(); await release.promise;
    return receipt;
  };
  const bindingCheck = f.binding.reconcile();
  await entered.promise;
  const opening = view.prepareOpen();
  await f.events.emit('settings');
  release.resolve();
  await bindingCheck;
  await opening;
  assert.equal(view.state.snapshot?.name, 'A');
  assert.equal(reads, 1);
});

test('saving from the open manager preserves an observed external change and keeps the local draft', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.controller.prepareOpen();
  f.controller.edit('custom');
  f.controller.draft({ name: 'local draft' });
  await f.controller.saveEdit();
  const changed = { ...f.records.get('A'), future_top: { owner: 'external' } };
  f.records.set('A', changed);
  await f.controller.refresh();
  const writes = f.controls.http.filter(request => request.pathname === '/api/presets/save').length;

  await f.controller.saveChanges();

  assert.equal(f.controls.http.filter(request => request.pathname === '/api/presets/save').length, writes);
  assert.deepEqual(f.records.get('A'), changed);
  assert.equal(f.controller.state.pendingRaw.prompts[1].name, 'local draft');
  assert.equal(f.controller.state.conflict, true);
});

test('unobserved file changes do not replace the applied preset until an explicit reload', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.controller.select('B');
  await f.settle();
  await f.controller.select('A');
  await f.settle();
  await f.controller.prepareOpen();
  const changed = structuredClone(f.records.get('B'));
  changed.prompts[0].content = 'latest B';
  f.records.set('B', changed);
  const writes = f.controls.http.filter(request => request.pathname === '/api/presets/save').length;

  await f.controller.select('B');
  await f.binding.awaitCurrent();

  assert.equal(f.binding.state.appliedName, 'B');
  assert.equal(f.live.prompts[0].content, 'B');
  assert.equal(f.controller.state.snapshot.raw.prompts[0].content, 'B');
  assert.equal(f.controller.state.snapshot.loadedOnly, true);
  await f.generate();
  assert.equal(f.controls.sent[0].prompts[0].content, 'B');
  await f.controller.reload();
  await f.binding.awaitCurrent();
  assert.equal(f.live.prompts[0].content, 'latest B');
  assert.equal(f.controller.state.snapshot.raw.prompts[0].content, 'latest B');
  assert.deepEqual(f.records.get('B'), changed);
  assert.equal(f.controls.http.filter(request => request.pathname === '/api/presets/save').length, writes);
});

test('switching to an already registered chat preset applies the native target without downloading settings', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.controller.select('B');
  await f.settle();
  await f.controller.select('A');
  await f.settle();
  const nativeApplyCount = f.controls.changes.length;
  const savedChatCount = f.controls.metadataSaved.length;
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };
  await f.controller.select('B');
  await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'B');
  assert.equal(f.controller.state.snapshot.raw.prompts[0].content, 'B');
  assert.equal(f.controls.changes.length, nativeApplyCount + 1);
  assert.equal(f.controls.metadataSaved.length, savedChatCount + 1);
  assert.equal(reads, 0);
});

for (const entry of ['confirmed', 'cold preview', 'replaced metadata']) {
  test(`${entry} registered selection reuses only the saved readback for the same native chat load`, async t => {
    const f = await setup(t, '1.18.0', native => {
      fixtureRuntimeSwitches(native);
      native.records.get('A').impersonation_prompt = 'saved A';
      native.presets[native.names.A].impersonation_prompt = 'saved A';
      native.live.impersonation_prompt = 'saved A';
    });
    await f.controller.select('B'); await f.settle();
    await f.controller.select('A'); await f.settle();
    if (entry === 'cold preview') {
      f.live.impersonation_prompt = 'unsaved native A';
      await f.binding.reconcile();
      await f.controller.prepareOpen();
      assert.equal(f.controller.state.snapshot?.name, 'A');
    }
    if (entry === 'replaced metadata') {
      const write = f.hostAdapter.writeChat;
      f.hostAdapter.writeChat = async (...args) => {
        const receipt = await write(...args);
        f.metadata.set('single:one', structuredClone(f.metadata.get('single:one')));
        return receipt;
      };
    }
    const fetch = f.host.fetch;
    let readChats = 0, readDirectories = 0;
    f.host.fetch = (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/api/chats/get') readChats++;
      if (path === '/api/settings/get') readDirectories++;
      return fetch(url, init);
    };
    const chatWrites = f.controls.metadataSaved.length;
    await f.controller.select('B');
    await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName, 'B');
    assert.equal(f.controls.metadataSaved.length, chatWrites + 1);
    assert.equal(readDirectories, 0);
    assert.equal(readChats, entry === 'replaced metadata' ? 3 : 2);
  });
}

test('native drawer choice records the registered target without downloading settings', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.controller.select('B');
  await f.settle();
  await f.controller.select('A');
  await f.settle();
  const metadata = f.controls.metadataSaved.length;
  const settings = f.controls.settingsSaved;
  const fetch = f.host.fetch;
  const reads = [];
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads.push(new Error().stack);
    return fetch(url, init);
  };
  await f.manual('B');
  await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'B');
  assert.equal(f.controller.state.snapshot?.raw.prompts[0].content, 'B');
  assert.equal(f.controls.metadataSaved.length, metadata + 1);
  assert.equal(f.controls.settingsSaved, settings);
  assert.deepEqual(reads, []);
});

test('full export uses the currently loaded saved preset and never includes a local draft', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const expected = structuredClone(f.records.get('A'));
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };
  f.records.get('A').prompts[0].content = 'unannounced file change';
  const exported = await f.controller.exportText();
  assert.equal(exported.name, 'A');
  assert.deepEqual(JSON.parse(exported.text), expected);
  f.controller.edit('custom');
  f.controller.draft({ content: 'unsaved' });
  assert.deepEqual(JSON.parse((await f.controller.exportText()).text), expected);
  assert.equal(f.controller.state.draft.patch.content, 'unsaved');
  assert.equal(reads, 0);
});

test('ordinary settings notifications after consecutive native choices do not fetch the directory while the view is open or reopening', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.controller.select('B');
  await f.settle();
  await f.controller.select('A');
  await f.settle();
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };
  await f.controller.prepareOpen();
  for (const name of ['B', 'A', 'B']) {
    await f.controller.select(name);
    await f.binding.awaitCurrent();
    await f.events.emit('settings');
    assert.equal(f.binding.state.appliedName, name);
    assert.equal(f.controller.state.snapshot.name, name);
  }
  f.controller.cancelOpen();
  await f.events.emit('settings');
  await f.controller.prepareOpen();
  assert.equal(f.controller.state.snapshot.name, 'B');
  assert.equal(reads, 0);
});

test('the first and second sends reuse the same current, natively applied preset and verified chat binding', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.controller.select('B');
  await f.binding.awaitCurrent();
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };
  await f.generate();
  assert.equal(f.controls.sent.length, 1);
  assert.equal(f.controls.sent[0].prompts[0].content, 'B');
  assert.equal(reads, 0);
  await f.generate();
  assert.equal(f.controls.sent.length, 2);
  assert.equal(reads, 0);
});

for (const phase of ['before commands', 'before request']) {
  test(`the first send after switching is independent of a stalled directory ${phase}`, async t => {
    const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
    await f.controller.select('B');
    await f.binding.awaitCurrent();
    const fetch = f.host.fetch;
    let reads = 0;
    f.host.fetch = (url, init) => {
      if (new URL(url).pathname !== '/api/settings/get') return fetch(url, init);
      reads++;
      throw Error('The directory is unavailable');
    };
    if (phase === 'before commands') f.live.temp_openai = 0.66;
    else f.events.on('commands', () => { f.live.temp_openai = 0.66; });
    await f.generate();
    assert.equal(reads, 0);
    assert.equal(f.controls.sent.length, 1);
    assert.equal(f.controls.sent[0].prompts[0].content, 'B');
  });
}

test('a temporary error before changing the default retries the directory read and saves settings once', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.changeChat('none');
  await f.binding.awaitCurrent();
  const writes = f.controls.settingsSaved;
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get' && ++reads === 1) {
      return Promise.resolve(new Response(null, { status: 503 }));
    }
    return fetch(url, init);
  };
  await f.controller.select('B');
  await f.binding.awaitCurrent();
  const settings = f.diskGlobal()[NS];
  assert.equal(settings.bindings[settings.defaultBindingId].nativeName, 'B');
  assert.equal(f.binding.state.appliedName, 'B');
  assert.equal(f.controller.state.error, '');
  assert.equal(f.controls.settingsSaved, writes + 1);
  assert.equal(reads, 3, 'one failed read, one successful preflight, one independent write confirmation');
});

test('pressing the already active confirmed default does not read or write settings or chat files', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  assert.equal(f.binding.state.defaultName, f.binding.state.appliedName);
  const fetch = f.host.fetch, requests = [];
  f.host.fetch = (url, init) => {
    requests.push(new URL(url).pathname);
    return fetch(url, init);
  };
  const writes = f.controls.settingsSaved;
  await f.binding.setDefault(); await f.binding.awaitCurrent();
  await f.binding.setDefault(); await f.binding.awaitCurrent();
  assert.equal(f.controls.settingsSaved, writes);
  assert.deepEqual(requests, []);
});

for (const selection of ['default', 'draft preview']) test(`changing chat during ${selection} account preflight prevents its settings write`, async t => {
  const f = await setup(t, '1.18.0', native => {
    fixtureRuntimeSwitches(native);
    native.records.get('A').impersonation_prompt = 'saved A';
    native.presets[native.names.A].impersonation_prompt = 'saved A';
    native.live.impersonation_prompt = 'saved A';
  });
  if (selection === 'default') {
    await f.changeChat('none');
    await f.binding.awaitCurrent();
  } else {
    f.live.impersonation_prompt = 'unsaved native A';
    await f.binding.reconcile();
    await f.controller.prepareOpen();
    assert.ok(f.controller.presetSelection().names.includes('B'));
  }
  const writes = f.controls.settingsSaved, before = f.diskGlobal()[NS];
  const chatBefore = structuredClone(f.files.get('single:one'));
  const { deferred } = require('./helpers/st-native-host.cjs');
  const entered = deferred(), release = deferred();
  const fetch = f.host.fetch;
  let originalSignal;
  f.host.fetch = async (url, init) => {
    if (!originalSignal && new URL(url).pathname === '/api/settings/get') {
      originalSignal = init.signal; entered.resolve(); await release.promise;
    }
    return fetch(url, init);
  };
  t.after(() => release.resolve());
  const selecting = f.controller.select('B');
  await entered.promise;
  await f.changeChat('single', 'two');
  release.resolve();
  await selecting;
  await f.binding.awaitCurrent();
  assert.equal(originalSignal.aborted, true);
  assert.equal(f.binding.state.chat.filename, 'two');
  assert.equal(f.binding.state.appliedName, 'A');
  assert.deepEqual(f.diskGlobal()[NS], before);
  assert.deepEqual(f.files.get('single:one'), chatBefore);
  assert.equal(f.controls.settingsSaved, writes);
});

test('ordinary native settings saves do not download the full directory for a closed verified manager', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const notifySettings = f.host.SillyTavern.getContext().eventTypes.SETTINGS_UPDATED;
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };
  await f.events.emit(notifySettings);
  await f.events.emit(notifySettings);
  await turn();
  assert.equal(reads, 0);

  // A file-only change is visible after an explicit reload. Opening alone
  // continues to show what this native session already has loaded.
  const changed = { ...f.records.get('A'), temperature: 0.27 };
  f.records.set('A', changed);
  await f.controller.prepareOpen();
  assert.equal(f.controller.state.snapshot.raw.temperature, 0.7);
  assert.equal(f.live.temp_openai, 0.7);
  assert.equal(reads, 0);
  await f.controller.reload();
  assert.equal(f.controller.state.snapshot.raw.temperature, changed.temperature);
  assert.equal(f.live.temp_openai, changed.temperature);
  assert.ok(reads >= 1);
});

test('a real chat change during ordinary save aborts the old request and preserves the draft even when both use the same preset', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const { deferred } = require('./helpers/st-native-host.cjs');
  const entered = deferred(), release = deferred();
  const fetch = f.host.fetch, original = structuredClone([...f.records]);
  let oldWrite;
  f.host.fetch = async (url, init) => {
    if (!oldWrite && new URL(url).pathname === '/api/presets/save') {
      oldWrite = init.signal;
      entered.resolve();
      await release.promise;
      oldWrite.throwIfAborted();
    }
    return fetch(url, init);
  };
  t.after(() => release.resolve());
  f.controller.edit('custom'); f.controller.draft({ name: 'Old-chat draft' }); await f.controller.saveEdit();
  const writes = f.controls.http.filter(request => request.pathname === '/api/presets/save').length;
  const saving = f.controller.saveChanges();
  await Promise.race([entered.promise, saving]);
  assert.ok(oldWrite);
  await f.changeChat('single', 'two');
  release.resolve();
  await saving;
  assert.equal(oldWrite.aborted, true);
  assert.equal(f.controls.http.filter(request => request.pathname === '/api/presets/save').length, writes);
  assert.deepEqual([...f.records], original);
  assert.equal(f.controller.state.pendingRaw.prompts[1].name, 'Old-chat draft');
});

test('a bound ordinary save remains one preset write and zero directory reads through native application and reconciliation', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const fetch = f.host.fetch;
  let directoryReads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') directoryReads++;
    return fetch(url, init);
  };
  const writes = f.controls.http.filter(request => request.pathname === '/api/presets/save').length;
  const chatWrites = f.controls.metadataSaved.length;
  f.controller.edit('custom'); f.controller.draft({ name: 'Saved without a directory fetch' }); await f.controller.saveEdit();
  await f.controller.saveChanges();
  await f.binding.awaitCurrent();
  await f.events.emit('settings');
  await f.binding.awaitCurrent();
  assert.equal(f.controller.state.error, '');
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.binding.state.appliedName, 'A');
  assert.equal(f.live.prompts[1].name, 'Saved without a directory fetch');
  assert.equal(f.controls.http.filter(request => request.pathname === '/api/presets/save').length, writes + 1);
  assert.equal(f.controls.metadataSaved.length, chatWrites);
  assert.equal(directoryReads, 0);
});

test('a native 403 keeps the bound ordinary draft without requesting another directory', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const fetch = f.host.fetch;
  let saves = 0, reads = 0;
  f.host.fetch = (url, init) => {
    const path = new URL(url).pathname;
    if (path === '/api/settings/get') reads++;
    if (path === '/api/presets/save') {
      saves++;
      return Promise.resolve(new Response('', { status: 403 }));
    }
    return fetch(url, init);
  };
  f.controller.edit('custom'); f.controller.draft({ name: 'Unsaved after rejection' }); await f.controller.saveEdit();
  await f.controller.saveChanges();
  await f.binding.awaitCurrent();
  assert.deepEqual({ saves, reads }, { saves: 1, reads: 0 });
  assert.match(f.controller.state.error, /403/);
  assert.equal(f.controller.state.pendingRaw.prompts[1].name, 'Unsaved after rejection');
  assert.equal(f.records.get('A').prompts[1].name, '写作-正文');
});

test('a settings notification still verifies an observable native preset change while the manager is closed', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.controller.prepareOpen();
  f.controller.cancelOpen();
  const changed = { ...f.records.get('A'), future_top: { fromNativeSave: true } };
  f.records.set('A', changed);
  f.presets[f.names.A] = structuredClone(changed);
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };

  await f.events.emit('settings');

  await until(() => f.controller.state.snapshot.raw.future_top.fromNativeSave === true);
  assert.equal(reads, 1);
});

test('additional native settings notifications queue behind one active display read', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.controller.prepareOpen();
  f.presets[f.names.A].future_top = { nativeDrift: true };
  const notifySettings = f.host.SillyTavern.getContext().eventTypes.SETTINGS_UPDATED;
  const { deferred } = require('./helpers/st-native-host.cjs');
  const first = deferred(), release = deferred();
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = async (url, init) => {
    if (new URL(url).pathname === '/api/settings/get' && ++reads === 1) {
      first.resolve(); await release.promise;
    }
    return fetch(url, init);
  };
  t.after(() => release.resolve());
  await f.events.emit(notifySettings);
  await first.promise;
  for (let count = 0; count < 3; count++) await f.events.emit(notifySettings);
  await turn();
  assert.equal(reads, 1);
  release.resolve();
  await until(() => reads === 2);
  await turn();
  assert.equal(reads, 2);
  assert.equal(f.controller.state.snapshot.name, 'A');
});

test('same-scope read-only binding reconciliation gets global settings, directory and selected revision in one request', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const fetch = f.host.fetch;
  let requests = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') requests++;
    return fetch(url, init);
  };
  const writesBefore = f.controls.settingsSaved;
  await f.binding.reconcile();
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.binding.selectionSnapshot().name, 'A');
  assert.equal(f.controls.settingsSaved, writesBefore);
  assert.equal(requests, 1);

  await f.changeChat('single', 'two');
  await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.binding.state.chat.filename, 'two');
  assert.equal(requests, 2, 'a new chat load independently reads the same server directory');
});

test('initial global binding still needs native write and independently reads the committed settings', async t => {
  const f = await bindingNativeHost('1.18.0');
  fixtureRuntimeSwitches(f);
  const fetch = f.host.fetch;
  const reads = [];
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads.push(f.controls.settingsSaved);
    return fetch(url, init);
  };
  const adapter = await createSTAdapter(f.host), host = createBindingHost(f.host);
  const binding = createPresetBinding(adapter, host, () => ({ dirty: false, busy: false }));
  t.after(() => { binding.dispose(); adapter.dispose(); f.cleanup(); });
  await binding.start();
  assert.equal(binding.state.status, 'ready');
  assert.equal(f.controls.settingsSaved, 1);
  assert.deepEqual(reads, [0, 0, 1]);
  assert.equal(f.diskGlobal()[NS].revision, 1);
  assert.equal(f.files.get('single:one')[NS].presetBindingId, f.diskGlobal()[NS].defaultBindingId);
});

for (const intervening of [false, true]) test(intervening
  ? 'catalog import reads fresh when a native notification invalidates the global write readback'
  : 'catalog import reuses the independent global write readback to verify the current preset', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const settingsWrites = f.controls.settingsSaved;
  const fetch = f.host.fetch;
  let readsAfterGlobalWrite = 0;
  f.host.fetch = async (url, init) => {
    if (new URL(url).pathname === '/api/settings/get' && f.controls.settingsSaved > settingsWrites && ++readsAfterGlobalWrite === 1 && intervening) {
      await f.events.emit(f.host.SillyTavern.getContext().eventTypes.SETTINGS_UPDATED);
    }
    return fetch(url, init);
  };
  const presetName = 'Verified catalog import';
  await f.controller.importText(presetName, JSON.stringify(f.controller.state.snapshot.raw), [], { onStage() {} });
  await f.binding.awaitCurrent();
  assert.equal(f.controller.state.error, '');
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.binding.selectionSnapshot().name, presetName);
  assert.equal(f.controls.settingsSaved, settingsWrites + 1);
  assert.equal(f.controls.http.filter(item => item.pathname === '/api/presets/save').length, 1);
  assert.equal(readsAfterGlobalWrite, intervening ? 2 : 1);
});

for (const differentChat of [false, true]) test(differentChat
  ? 'preset permission reload cannot bind a different chat'
  : 'first native preset permission reload preserves the current chat selection', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const original = f.files.get('single:one')[NS];
  const other = { ...original, chatKey: JSON.stringify(['single', 'synthetic.png', 'two']) };
  f.files.get('single:two')[NS] = other;
  f.metadata.get('single:two')[NS] = structuredClone(other);
  f.globals.preset_allowed_regex = { openai: [] };
  let permissionReloads = 0;
  f.events.makeFirst('changed', async payload => {
    if (payload.name !== 'B' || permissionReloads) return;
    permissionReloads++;
    f.globals.preset_allowed_regex.openai.push('B');
    await f.changeChat('single', differentChat ? 'two' : 'one');
  });
  await f.controller.select('B');
  await f.binding.awaitCurrent();
  assert.equal(permissionReloads, 1);
  assert.equal(f.binding.state.status, 'ready');
  const selected = differentChat ? 'A' : 'B';
  assert.equal(f.binding.selectionSnapshot().name, selected);
  assert.equal(f.globals[NS].bindings[f.files.get('single:one')[NS].presetBindingId].nativeName, selected);
  assert.deepEqual(f.files.get('single:two')[NS], other);
});

test('first permission for a registered target verifies the same chat without rereading the preset directory', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.controller.select('B');
  await f.settle();
  await f.controller.select('A');
  await f.settle();
  const fetch = f.host.fetch;
  const writes = f.controls.metadataSaved.length;
  let reads = 0, approved = false;
  f.host.fetch = (url, init) => {
    if (new URL(url).pathname === '/api/settings/get') reads++;
    return fetch(url, init);
  };
  f.globals.preset_allowed_regex = { openai: [] };
  f.events.makeFirst('changed', async payload => {
    if (payload.name !== 'B' || approved) return;
    approved = true;
    f.globals.preset_allowed_regex.openai.push('B');
    await f.changeChat('single', 'one');
  });
  await f.controller.select('B');
  await f.binding.awaitCurrent();
  assert.equal(approved, true);
  assert.equal(f.binding.state.appliedName, 'B');
  assert.equal(f.binding.state.chat.filename, 'one');
  assert.equal(f.controls.metadataSaved.length, writes + 1);
  assert.equal(reads, 0);
});

test('a competing native preset cancels the pending selected chat metadata write', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  const { deferred } = require('./helpers/st-native-host.cjs');
  const reached = deferred(), release = deferred(), before = f.controls.metadataSaved.length;
  const fetch = f.host.fetch;
  let held = false;
  f.host.fetch = async (url, init) => {
    if (!held && new URL(url).pathname === '/api/chats/get' && f.native.manager.getSelectedPresetName() === 'B') {
      held = true; reached.resolve(); await release.promise;
    }
    return fetch(url, init);
  };
  t.after(() => release.resolve());
  const choose = f.controller.select('B');
  await reached.promise;
  await f.manual('A');
  release.resolve();
  await choose;
  await f.binding.awaitCurrent();
  assert.equal(f.binding.selectionSnapshot().name, 'A');
  assert.equal(f.controls.metadataSaved.length, before);
});

for (const change of ['settings reconciliation', 'same load and settings reconciliation', 'same load and unrelated settings saves',
  'same filename reloaded', 'another chat loaded', 'native preset changed', 'binding changed and restored',
  'editing started', 'player stopped', 'player stopped while awaiting reconciliation', 'fresh read failed']) {
  test(`normal send during native preparation handles ${change}`, async t => {
    const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
    const { deferred } = require('./helpers/st-native-host.cjs');
    const preparing = deferred(), release = deferred();
    f.controls.prepareGate = release;
    t.after(() => release.resolve());
    const savedChat = structuredClone(f.files.get('single:one'));
    const initial = f.binding.selectionSnapshot();
    f.live.stream_openai = true;
    f.live.function_calling = true;
    assert.ok(initial);
    assert.equal(f.adapter.matchesAppliedPreset(initial), false);
    f.events.on('commands', () => preparing.resolve());
    const sending = f.generate();
    void sending.catch(() => {});
    await preparing.promise;
    const updateSettings = async (mutate = () => {}) => {
      const updated = structuredClone(f.globals[NS]);
      updated.revision++;
      mutate(updated);
      f.globals[NS] = updated;
      f.setDiskGlobal(f.globals);
      await f.events.emit('settings');
    };
    if (change === 'settings reconciliation' || change === 'same load and settings reconciliation') await updateSettings();
    await f.events.emit('settings');
    if (change === 'same load and settings reconciliation' || change === 'same load and unrelated settings saves') {
      await f.events.emit('chat', 'one');
      assert.equal(f.binding.state.chat.filename, 'one');
    } else if (change === 'same filename reloaded') {
      f.metadata.set('single:one', structuredClone(savedChat));
      await f.events.emit('chat', 'one');
    } else if (change === 'another chat loaded') {
      await f.changeChat('single', 'two');
    } else if (change === 'native preset changed') {
      await f.manual('B');
    } else if (change === 'binding changed and restored') {
      const id = savedChat[NS].presetBindingId;
      const saved = f.globals[NS].bindings[id];
      await updateSettings(settings => { settings.bindings[id] = { nativeName: 'B' }; });
      await updateSettings(settings => { settings.bindings[id] = saved; });
    } else if (change === 'editing started') {
      f.controller.edit('custom');
      f.controller.draft({ content: 'unsaved preset edit' });
    } else if (change === 'player stopped') {
      f.host.SillyTavern.getContext().stopGeneration();
    }
    if (change === 'player stopped while awaiting reconciliation') {
      f.host.SillyTavern.getContext().stopGeneration();
    }
    if (change === 'fresh read failed') {
      const fetch = f.host.fetch;
      f.host.fetch = (url, init) => new URL(url).pathname === '/api/settings/get'
        ? Response.json({}, {status: 503}) : fetch(url, init);
    }
    await f.binding.awaitCurrent();
    release.resolve();
    const succeeds = ['settings reconciliation', 'same load and settings reconciliation',
      'same load and unrelated settings saves', 'editing started', 'fresh read failed'].includes(change);
    if (succeeds) {
      await sending;
      assert.equal(f.controls.sent.length, 1);
      assert.equal(f.controls.sent[0].stream, true);
      assert.deepEqual(f.files.get('single:one'), savedChat);
    } else {
      await assert.rejects(sending, {name: 'AbortError'});
      assert.equal(f.controls.sent.length, 0);
    }
  });
}

for (const event of ['same chat refresh', 'reload with new metadata', 'switch to another chat', 'player stops']) {
  test(`1.18.0 native swipe waiting for the response respects ${event}`, async t => {
    const f = await setup(t, '1.18.0');
    await f.changeChat('single', 'two');
    await f.settle();
    await f.changeChat('single', 'one');
    await f.settle();
    const originalFiles = structuredClone(f.files);
    const { deferred } = require('./helpers/st-native-host.cjs');
    const request = deferred(), response = deferred();
    f.controls.generationStreaming = true;
    f.generation.fetch = async (_url, { signal }) => {
      request.resolve(signal);
      await response.promise;
      signal.throwIfAborted();
      return Response.json({ choices: [{ message: { content: 'new alternative' } }] });
    };

    const generating = f.generate('swipe');
    void generating.catch(() => {});
    t.after(() => response.resolve());
    const signal = await request.promise;
    if (event === 'player stops') {
      f.host.SillyTavern.getContext().stopGeneration();
    } else if (event === 'switch to another chat') {
      f.setChat('single', 'two');
      await f.events.emit('chat', 'two');
    } else {
      if (event === 'reload with new metadata') {
        f.metadata.set('single:one', structuredClone(f.metadata.get('single:one')));
      }
      await f.events.emit('chat', 'one');
    }
    response.resolve();

    if (event === 'same chat refresh') {
      assert.equal(signal.aborted, false);
      const result = await generating;
      assert.equal(result.choices[0].message.content, 'new alternative');
    } else {
      assert.equal(signal.aborted, true);
      await assert.rejects(generating, { name: 'AbortError' });
    }
    assert.deepEqual(f.files, originalFiles);
  });
}

const databaseMetadata = [
  { TavernDB_ACU_InternalSheetGuide: { initialized: true }, TavernDB_ACU_InternalSheetGuide_ChatId: 'one' },
  { TavernDB_ACU_ScopedConfig: { enabled: true }, TavernDB_ACU_ScopedConfig_ChatId: 'one' },
];

async function metadataDuringCommands(t, rows) {
  const f = await setup(t, '1.18.0');
  let avatar = 'synthetic.png';
  const getContext = f.host.SillyTavern.getContext;
  f.host.SillyTavern.getContext = () => {
    const context = getContext();
    return { ...context, chat: rows, characters: [{ ...context.characters[0], avatar }] };
  };
  // Keep the same shallow merge as updateChatMetadata in SillyTavern 1.18.0.
  const mergeMetadata = fields => f.metadata.set('single:one', { ...f.metadata.get('single:one'), ...fields });
  const draft = { value: ' unsent native draft\n' };
  const resume = f.generation.afterCommandsFixture;
  f.generation.afterCommandsFixture = () => { resume(); draft.value = ''; };
  return { ...f, draft, mergeMetadata, selectDifferentCharacter() { avatar = 'other.png'; } };
}

for (const initialChat of ['one opening', 'empty', 'a tool replaces the opening object']) {
  test(`a database metadata update in the same native load sends once with ${initialChat}`, async t => {
    const rows = initialChat === 'empty' ? [] : [{ mes: 'opening' }];
    const f = await metadataDuringCommands(t, rows);
    const initial = f.metadata.get('single:one');
    const drafts = f.draft.value;
    assert(initial[NS]);
    f.controller.edit('custom');
    f.controller.draft({ content: 'unsaved preset edit' });
    f.events.on('commands', async () => {
      for (const values of databaseMetadata) {
        f.mergeMetadata(values);
        await turn();
      }
      if (initialChat === 'a tool replaces the opening object') rows[0] = { ...rows[0], extra: { local: true } };
      await f.host.SillyTavern.getContext().saveMetadata();
    });

    await f.generate();
    const live = f.metadata.get('single:one');
    assert.notEqual(live, initial);
    assert.equal(live[NS], initial[NS]);
    assert.deepEqual(f.files.get('single:one'), { ...initial, ...Object.assign({}, ...databaseMetadata) });
    assert.equal(f.controls.sent.length, 1);
    assert.deepEqual(f.controls.resumedNativeGeneration, ['single:one']);
    assert.notEqual(f.draft.value, drafts);
    assert.equal(f.controller.state.draft.patch.content, 'unsaved preset edit');
    assert.deepEqual(f.controls.sent[0].prompts, f.records.get('A').prompts);
  });
}

for (const change of ['another chat', 'another character with the same filename', 'a same-name native reload before CHAT_CHANGED',
  'a changed binding', 'a changed native preset', 'a player stop']) {
  test(`a database metadata update cannot let the original native send continue after ${change}`, async t => {
    const rows = [{ mes: 'opening' }];
    const f = await metadataDuringCommands(t, rows);
    const existingFiles = structuredClone(f.files);
    const draft = f.draft.value;
    f.events.on('commands', async () => {
      f.mergeMetadata(databaseMetadata[0]);
      if (change === 'another chat') await f.changeChat('single', 'two');
      else if (change === 'another character with the same filename') f.selectDifferentCharacter();
      else if (change === 'a same-name native reload before CHAT_CHANGED') {
        // getChat loads a JSON header and new rows before the native chat event.
        f.metadata.set('single:one', structuredClone(existingFiles.get('single:one')));
        rows.splice(0, rows.length, { mes: 'opening' });
      } else if (change === 'a changed binding') f.metadata.get('single:one')[NS].presetBindingId = 'another binding';
      else if (change === 'a changed native preset') await f.manual('B');
      else f.host.SillyTavern.getContext().stopGeneration();
    });

    await assert.rejects(f.generate(), { name: 'AbortError' });
    assert.deepEqual(f.controls.resumedNativeGeneration, []);
    assert.equal(f.controls.sent.length, 0);
    assert.equal(f.draft.value, draft);
    assert.deepEqual(f.files.get('single:two'), existingFiles.get('single:two'));
  });
}

for (const replaceTemporary of [false, true]) {
  test(`a global-preset temporary chat ${replaceTemporary ? 'cannot continue after a fresh temporary chat replaces it' : 'still sends without a chat binding'}`, async t => {
    const rows = [{ mes: 'temporary chat' }];
    const f = await metadataDuringCommands(t, rows);
    f.metadata.set('none:one', {});
    await f.changeChat('none');
    await f.settle();
    assert.equal(f.binding.state.mode, 'no-chat');
    assert.equal(f.binding.state.targetName, 'A');
    assert.equal(f.hostAdapter.currentChat().binding, undefined);

    if (replaceTemporary) f.events.on('commands', () => {
      // Native newAssistantChat({ temporary: true }) resets the same array and
      // the metadata without assigning a filename or a chat preset binding.
      rows.splice(0, rows.length, { mes: 'replacement temporary chat' });
      f.metadata.set('none:one', {});
    });
    const sending = f.generate();
    if (replaceTemporary) await assert.rejects(sending, { name: 'AbortError' });
    else await sending;
    assert.deepEqual(f.controls.resumedNativeGeneration, replaceTemporary ? [] : ['none:one']);
    assert.equal(f.controls.sent.length, replaceTemporary ? 0 : 1);
    assert.equal(f.draft.value, replaceTemporary ? ' unsent native draft\n' : '');
  });
}

function externalAbortSignal() {
  const controller=new AbortController(), listeners=new Set();
  const signal={
    get aborted(){return controller.signal.aborted;},
    addEventListener(type,listener,options){listeners.add(listener);controller.signal.addEventListener(type,listener,options);},
    removeEventListener(type,listener){listeners.delete(listener);controller.signal.removeEventListener(type,listener);},
  };
  return {signal, listeners, abort:()=>controller.abort()};
}

test('Binding metadata saves the existing reply if an unmaterialized swipe is selected during the native wait', async t => {
  const f = await bindingNativeHost('1.18.0');
  const originalContext = f.host.SillyTavern.getContext;
  const first = '<status>旧正文</status>';
  const message = { mes: first, swipe_id: 0, swipes: [first], extra: { kept: true },
    swipe_info: [{ send_date: 'original', extra: { display_text: first } }] };
  const chat = [{ is_user: true, mes: 'prompt' }, message];
  let saved, duringSave;
  f.host.SillyTavern.getContext = () => {
    const ctx = originalContext();
    return { ...ctx, chat, async saveMetadata() {
      await Promise.resolve();
      duringSave();
      saved = JSON.parse(JSON.stringify(chat));
      await ctx.saveMetadata();
    } };
  };
  const host = createBindingHost(f.host);
  t.after(() => { host.dispose(); f.cleanup(); });
  const target = host.currentChat().identity;
  const next = { schemaVersion: 2, presetBindingId: 'preset-A', chatKey: target.key };
  duringSave = () => { message.swipe_id = 1; };
  await host.writeChat(target, undefined, next);
  assert.equal(saved.at(-1).swipe_id, 0);
  assert.deepEqual(saved.at(-1).swipes, [first]);
  assert.equal(saved.at(-1).send_date, 'original');
  assert.deepEqual(saved.at(-1).extra, { display_text: first });
  assert.equal(message.swipe_id, 1, 'the native selection stays pending in memory');
  assert(!Object.hasOwn(message, 'toJSON'));
  assert.deepEqual(f.files.get('single:one')[NS], next);

  duringSave = () => {
    message.mes = 'partial new reply';
    message.swipes.push(message.mes);
    message.extra = { new: true };
  };
  const second = { ...next, presetBindingId: 'preset-B' };
  await host.writeChat(target, next, second);
  assert.deepEqual(saved.at(-1), message, 'a candidate that materializes during the wait saves normally');
  assert(!Object.hasOwn(message, 'toJSON'));

  duringSave = () => assert.equal(message.swipe_id, 1);
  await host.writeChat(target, second, next);
  assert.deepEqual(saved.at(-1), message, 'an already materialized selection stays untouched');
  assert.deepEqual(f.files.get('single:one')[NS], next);
});

test('Loaded chat repairs the legacy one-past-end index and waits if the host is already swiping', async t => {
  const f = await bindingNativeHost('1.18.0');
  const originalContext = f.host.SillyTavern.getContext;
  const original = { send_date: 'old timestamp', extra: { display_text: 'existing rich reply' } };
  const message = { mes: 'existing reply', swipe_id: 1, swipes: ['existing reply'], swipe_info: [original] };
  const chats = [{ mes: 'prompt', is_user: true }, message];
  const updates = [];
  let swipeState = 'swiping';
  f.host.SillyTavern.getContext = () => ({
    ...originalContext(), chat: chats,
    updateMessageBlock: (index, row) => updates.push({ index, row }),
    swipe: { state: () => swipeState, refresh: (...options) => updates.push(options) },
  });
  const host = createBindingHost(f.host);
  t.after(() => { host.dispose(); f.cleanup(); });
  assert.equal(message.swipe_id, 1);
  assert.deepEqual(updates, []);

  swipeState = 'none';
  await f.events.emit('chat');
  await until(() => f.controls.metadataSaved.length === 1);
  assert.equal(message.swipe_id, 0);
  assert.deepEqual(message.extra, original.extra);
  assert.notEqual(message.extra, original.extra);
  assert.deepEqual(updates, [{ index: 1, row: message }, [true, false]]);

  chats[1] = { ...message, swipe_id: 1, mes: 'different unsaved reply' };
  await f.events.emit('chat');
  assert.equal(chats[1].swipe_id, 1);
  assert.equal(f.controls.metadataSaved.length, 1);
});

test('A canceled caller protects late native serialization and never carries the view to a different chat', async () => {
  const message = { mes: 'existing reply', swipe_id: 0, swipes: ['existing reply'] };
  const chat = [message];
  const first = new AbortController();
  let serialize, saved;
  const ctx = { chat, async saveMetadata() {
    await new Promise(resolve => { serialize = resolve; });
    saved = JSON.parse(JSON.stringify(chat));
  } };
  const late = saveMetadataWithSwipeSnapshot(ctx, first.signal);
  first.abort();
  message.swipe_id = 1;
  serialize();
  await late;
  assert.equal(saved[0].swipe_id, 0);
  assert(!Object.hasOwn(message, 'toJSON'));

  const second = new AbortController();
  const next = { mes: 'different chat', swipe_id: 0, swipes: ['different chat'] };
  const switched = saveMetadataWithSwipeSnapshot(ctx, second.signal);
  chat.splice(0, 1, next);
  second.abort();
  assert(!Object.hasOwn(message, 'toJSON'));
  assert(!Object.hasOwn(next, 'toJSON'));
  serialize();
  await switched;
  assert.deepEqual(saved, [next]);

  await assert.rejects(saveMetadataWithSwipeSnapshot({ chat, async saveMetadata() { throw Error('native save failed'); } },
    new AbortController().signal), /native save failed/);
  assert(!Object.hasOwn(next, 'toJSON'));
  const original = () => ({ existing: true });
  Object.defineProperty(next, 'toJSON', { value: original });
  const custom = saveMetadataWithSwipeSnapshot(ctx, new AbortController().signal);
  serialize();
  await custom;
  assert.deepEqual(saved, [{ existing: true }]);
  assert.equal(next.toJSON, original);
});
function fixtureRuntimeSwitches(f, switches = {}) {
  const saved = { stream_openai: false, function_calling: false, custom_prompt_post_processing: 'merge' };
  for (const name of ['A', 'B']) {
    Object.assign(f.records.get(name), saved);
    Object.assign(f.presets[f.names[name]], saved);
  }
  Object.assign(f.live, saved, switches);
  // The pinned host fixture replaces parameter construction with a test double.
  // Expose the two live inputs in its request so parity can be compared directly.
  const prepare = f.generation.createGenerationParameters;
  f.generation.createGenerationParameters = async settings => {
    const parameters = await prepare(settings);
    parameters.generate_data.stream = settings.stream_openai;
    parameters.generate_data.function_calling = settings.function_calling;
    return parameters;
  };
}

function nativeQuietFixture(native, notices) {
  fixtureRuntimeSwitches(native);
  for (const name of ['A', 'B']) {
    native.records.get(name).openai_max_tokens = 500;
    native.presets[native.names[name]].openai_max_tokens = 500;
  }
  native.live.openai_max_tokens = 500;
  native.host.toastr = { warning: reason => notices.push(reason), info() {} };
  const prepare = native.generation.createGenerationParameters;
  native.generation.createGenerationParameters = async (live, model, type, messages) => {
    // Native parameter construction creates a new array with the original rows.
    const { generate_data, stream } = await prepare(live, model, type, messages);
    return { generate_data: { ...generate_data, type, messages: messages.filter(row => row && typeof row === 'object') }, stream };
  };
}

async function generateNativeRawQuiet(f) {
  const prompt = { chat: [{ role: 'user', content: 'synthetic background prompt' }], dryRun: false };
  const length = f.live.openai_max_tokens;
  f.live.openai_max_tokens = 311;
  await f.events.emit('completion-prompt', prompt);
  const restore = () => { f.live.openai_max_tokens = length; };
  f.events.on('request', restore);
  try { return await f.generation.sendOpenAIRequest('quiet', prompt.chat, new AbortController().signal); }
  finally { f.events.removeListener('request', restore); }
}

test('native raw quiet generation after a delivered main request does not publish a main binding failure', async t => {
  const notices = [];
  const f = await setup(t, '1.18.0', native => nativeQuietFixture(native, notices));
  await f.generate();
  assert.equal(f.controls.sent.length, 1);
  const reads = f.controls.http.filter(request => request.pathname === '/api/settings/get').length;
  f.events.on('completion-prompt', event => { event.chat = [{ role: 'user', content: 'listener replaced the prompt' }]; });
  await generateNativeRawQuiet(f);
  assert.equal(f.controls.sent.length, 2);
  assert.equal(f.controls.sent[1].messages[0].content, 'listener replaced the prompt');
  assert.equal(f.live.openai_max_tokens, 500);
  assert.equal(f.controls.http.filter(request => request.pathname === '/api/settings/get').length, reads);
  assert.deepEqual(notices, []);
  assert.equal(f.binding.state.status, 'ready');
});

test('a direct raw quiet request cannot interrupt the main request waiting for a response', async t => {
  const notices = [];
  const f = await setup(t, '1.18.0', native => nativeQuietFixture(native, notices));
  const { deferred } = require('./helpers/st-native-host.cjs');
  const release = deferred();
  t.after(() => release.resolve());
  const fetch = f.generation.fetch;
  let mainSignal;
  f.generation.fetch = async (url, init) => {
    const result = await fetch(url, init);
    if (JSON.parse(init.body).type === 'normal') {
      mainSignal = init.signal;
      await release.promise;
    }
    return result;
  };
  const main = f.generate();
  void main.catch(() => {});
  await until(() => mainSignal);
  await generateNativeRawQuiet(f);
  assert.equal(mainSignal.aborted, false);
  assert.deepEqual(notices, []);
  release.resolve();
  await main;
  assert.deepEqual(f.controls.sent.map(request => request.type), ['normal', 'quiet']);
});

test('an actual native quiet generation allows a native token override during preparation', async t => {
  const notices = [];
  const f = await setup(t, '1.18.0', native => nativeQuietFixture(native, notices));
  f.controls.nativePrompt = [{ role: 'system', content: 'native quiet prompt' }];
  const seenRawRow = { role: 'user', content: 'a previously seen raw row' };
  await f.events.emit('completion-prompt', { chat: [seenRawRow], dryRun: false });
  f.events.on('after-data', data => { data.prompt = [seenRawRow]; });
  const { deferred } = require('./helpers/st-native-host.cjs');
  const prepare = deferred();
  f.controls.prepareGate = prepare;
  const sending = f.generate('quiet');
  void sending.catch(() => {});
  await until(() => f.controls.resumedNativeGeneration.length === 1);
  f.live.openai_max_tokens = 311;
  prepare.resolve();
  await sending;
  assert.equal(f.controls.sent.length, 1);
  assert.deepEqual(notices, []);
});

function helperStreamFixture(f) {
  fixtureRuntimeSwitches(f, { stream_openai: true, function_calling: true });
  const toggle = { checked: true }, changeListeners = new Set();
  f.host.document = {
    getElementById: key => key === 'stream_toggle' ? toggle : null,
    addEventListener(type, callback) { if (type === 'change') changeListeners.add(callback); },
    removeEventListener(type, callback) { if (type === 'change') changeListeners.delete(callback); },
    changeStream(checked) { toggle.checked = checked; for (const callback of changeListeners) callback({ target: toggle }); },
  };
}

async function runSilentHelperRound(f, afterCommands = async () => {}, settings = {}) {
  const id = 'opaque current attempt id', marker = 'unique prompt marker';
  const signal = new AbortController(), toggle = f.host.document.getElementById('stream_toggle');
  const proofs = [];
  const payloads = new WeakMap();
  f.host.MieMieMultiplayerLobby = { generationContext(payload) {
    const first = payload.messages?.[0];
    const owned = first?.role === 'user' && first.content === marker;
    if (owned) proofs.push('original payload');
    return owned ? { id, input: 'private fixture input' } : payloads.get(payload) ?? null;
  } };
  const prepare = f.generation.createGenerationParameters;
  f.generation.createGenerationParameters = async (live, model, type, messages) => {
    const data = await prepare(live);
    Object.assign(data.generate_data, { type, messages });
    return data;
  };
  const lateListener = payload => {
    if (payload.messages?.[0]?.content !== marker) return;
    payloads.set(payload, { id, input: 'private fixture input' });
    payload.messages[0].content = 'late listener stripped the marker';
    payload.stream = true;
  };
  const stop = () => signal.abort();
  f.events.on('request', lateListener);
  f.events.on('stopped', stop);
  try {
    await f.events.emit('js_generation_requested', id, 'generate', {
      generation_id: id, should_silence: true, should_stream: false, ...settings,
    });
    await f.events.emit('commands', 'normal', {}, false);
    await afterCommands(toggle, id, signal);
    await f.events.emit('generate-data', {}, false);
    f.live.stream_openai = false;
    await f.events.emit('js_generation_started', id);
    await f.generation.sendOpenAIRequest('normal', [{ role: 'user', content: marker }], signal.signal);
    await f.events.emit('js_generation_ended', 'fixture', id);
    return proofs;
  } finally {
    f.live.stream_openai = toggle.checked;
    f.events.removeListener('stopped', stop);
    f.events.removeListener('request', lateListener);
  }
}

async function runCurrentPresetAuxiliary(f, afterCommands = async () => {}, id = 'current-preset-illustration') {
  const marker = '[illustration-request:' + id + ']';
  const prepare = f.generation.createGenerationParameters;
  f.generation.createGenerationParameters = async (settings, model, type, messages) => {
    const parameters = await prepare(settings, model, type, messages);
    Object.assign(parameters.generate_data, { type, messages });
    return parameters;
  };
  const abort = new AbortController();
  const helper = f.host.TavernHelper ??= {};
  const previous = helper.stopGenerationById;
  helper.stopGenerationById = key => {
    if (key !== id) return previous?.(key);
    abort.abort();
    void f.events.emit('stopped', id);
    return true;
  };
  try {
    await f.events.emit('js_generation_requested', id, 'generate', {
      generation_id: id, preset_name: 'in_use', should_silence: true, should_stream: false,
      custom_api: { max_tokens: 32768 }, user_input: marker,
    });
    await f.events.emit('commands', 'normal', {}, false);
    await afterCommands();
    await f.events.emit('js_generation_started', id);
    await f.generation.sendOpenAIRequest('normal', [{ role: 'user', content: marker + '\nsynthetic scene description' }], abort.signal);
    await f.events.emit('js_generation_ended', 'synthetic plan', id);
  } finally {
    helper.stopGenerationById = previous;
    f.generation.createGenerationParameters = prepare;
  }
}

for (const [name, filename] of [['reloading the same chat', 'one'], ['switching to another chat', 'two']]) {
  test(`an open view resumes after ${name} supersedes an explicit read`, async t => {
    const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
    await f.settle();
    assert.equal(f.binding.state.status, 'ready');
    if (filename === 'two') {
      await f.changeChat('single', 'two');
      await f.settle();
      await f.controller.select('B');
      await f.settle();
      await f.changeChat('single', 'one');
      await f.settle();
      assert.equal(f.binding.state.appliedName, 'A');
    }
    // Opening alone displays the native view. An explicit refresh then needs
    // real data and must yield to the chat change.
    f.presets[f.names.A].future_top = { thirdPartyCacheChange: true };
    const view = createController(f.binding.adapter, f.binding);
    const { deferred } = require('./helpers/st-native-host.cjs');
    const entered = deferred(), release = deferred();
    const nativeFetch = f.host.fetch;
    let oldSignal;
    f.host.fetch = async (url, init) => {
      if (!oldSignal && new URL(url).pathname === '/api/settings/get') {
        oldSignal = init.signal;
        entered.resolve();
        await release.promise;
      }
      return nativeFetch(url, init);
    };
    t.after(() => { release.resolve(); view.dispose(); });
    await view.prepareOpen();
    const opening = view.refresh();
    await entered.promise;
    assert.equal(view.state.snapshot, null);
    await f.changeChat('single', filename);
    await f.settle();
    await opening;
    assert.equal(oldSignal.aborted, true);
    assert.equal(f.binding.state.status, 'ready');
    assert.equal(f.binding.state.chat.filename, filename);
    assert.equal(view.state.snapshot?.name, filename === 'two' ? 'B' : 'A');
    assert.equal(view.state.error, '');
  });
}

test('a newer chat load preserves a native mismatch for explicit recovery', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  f.presets[f.names.A].future_top = { thirdPartyCacheChange: true };
  const view = createController(f.binding.adapter, f.binding);
  const { deferred } = require('./helpers/st-native-host.cjs');
  const entered = deferred(), release = deferred();
  const fetch = f.host.fetch;
  let oldSignal;
  f.host.fetch = async (url, init) => {
    if (!oldSignal && new URL(url).pathname === '/api/settings/get') {
      oldSignal = init.signal; entered.resolve(); await release.promise;
    }
    return fetch(url, init);
  };
  t.after(() => { release.resolve(); view.dispose(); });
  await view.prepareOpen();
  const opening = view.refresh();
  await entered.promise;
  // The native app has selected the name from settings; its live values still
  // came from older session settings instead of the preset file of that name.
  f.live.temp_openai = 0.24;
  await f.changeChat('single', 'one');
  await opening;
  await f.binding.awaitCurrent();
  assert.equal(oldSignal.aborted, true);
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(f.live.temp_openai, 0.24);
  release.resolve();
  await view.reload();
  await f.binding.awaitCurrent();
  assert.equal(view.state.snapshot.name, 'A');
  assert.equal(f.binding.state.status, 'ready');
  assert.equal(view.state.error, '');
});

test('an explicit reload after an earlier native mismatch gets fresh disk evidence', async t => {
  const f = await setup(t, '1.18.0', native => {
    fixtureRuntimeSwitches(native);
    native.live.temp_openai = 0.24;
  });
  assert.equal(f.binding.state.status, 'ready');
  const next = { ...f.records.get('A'), temperature: 0.63 };
  f.records.set('A', next);
  await f.controller.prepareOpen();
  assert.equal(f.live.temp_openai, 0.24);
  await f.controller.reload();
  await f.binding.awaitCurrent();
  assert.equal(f.live.temp_openai, next.temperature);
  assert.equal(f.controller.state.snapshot.raw.temperature, next.temperature);
  assert.equal(f.binding.state.status, 'ready');
});

test('the first silent current-preset Helper request after loading a chat receives the verified preset', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.changeChat('single', 'two');
  await f.settle();
  assert.equal(f.binding.state.status, 'ready');
  const beforePresets = structuredClone(f.records);
  const beforeChats = structuredClone(f.files);

  await runCurrentPresetAuxiliary(f);
  assert.equal(f.controls.sent.length, 1);
  assert.deepEqual(f.records, beforePresets);
  assert.deepEqual(f.files, beforeChats);

  await f.generate();
  await runCurrentPresetAuxiliary(f);
  assert.equal(f.controls.sent.length, 3);
  assert.deepEqual(f.records, beforePresets);
  assert.deepEqual(f.files, beforeChats);
});

test('parallel silent current-preset Helper requests use their own prompt claims', async t => {
  const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
  await f.changeChat('single', 'two');
  await f.settle();
  const { deferred } = require('./helpers/st-native-host.cjs');
  const firstReady = deferred(), secondReady = deferred(), release = deferred();
  try {
    const first = runCurrentPresetAuxiliary(f, async () => {
      firstReady.resolve();
      await release.promise;
    }, 'parallel-illustration-a');
    await Promise.race([firstReady.promise, first]);
    const second = runCurrentPresetAuxiliary(f, async () => {
      secondReady.resolve();
      await release.promise;
    }, 'parallel-illustration-b');
    await Promise.race([secondReady.promise, second]);
    release.resolve();
    await Promise.all([first, second]);
    assert.deepEqual(f.controls.sent.map(row => row.messages[0].content.split('\n')[0]).sort(),
      ['[illustration-request:parallel-illustration-a]', '[illustration-request:parallel-illustration-b]']);
  } finally { release.resolve(); }
});

for (const [name, interrupt] of [
  ['native chat changes', f => f.changeChat('single', 'three')],
  ['the player stops generation', f => f.host.SillyTavern.getContext().stopGeneration()],
  ['the native preset changes', f => f.manual('B')],
]) {
  test(`the first silent current-preset Helper request aborts when ${name} after command verification`, async t => {
    const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
    await f.changeChat('single', 'two');
    await f.settle();
    let reachedVerification = false;
    await assert.rejects(runCurrentPresetAuxiliary(f, async () => {
      reachedVerification = true;
      await interrupt(f);
    }), {name: 'AbortError'});
    assert.equal(reachedVerification, true);
    assert.equal(f.controls.sent.length, 0);
    await f.settle();
    await f.generate();
    assert.equal(f.controls.sent.length, 1);
  });
}

test('silent Helper round keeps the verified preset when only its own live stream flag is projected', async t => {
  const f = await setup(t, '1.18.0', helperStreamFixture);
  const beforePreset = structuredClone(f.records.get('A'));
  const beforeChat = structuredClone(f.files.get('single:one'));
  const proofs = await runSilentHelperRound(f);
  assert.deepEqual(proofs, ['original payload']);
  assert.equal(f.controls.sent.length, 1);
  assert.equal(f.controls.sent[0].stream, true);
  assert.equal(f.controls.sent[0].function_calling, true);
  assert.deepEqual(f.records.get('A'), beforePreset);
  assert.deepEqual(f.files.get('single:one'), beforeChat);
});

function ownedNativeToolFixture(f) {
  fixtureRuntimeSwitches(f);
  const toggle = { checked: false }, listeners = new Set();
  f.host.document = {
    getElementById: id => id === 'openai_function_calling' ? toggle : null,
    addEventListener: (name, fn) => listeners.add(fn),
    removeEventListener: (name, fn) => listeners.delete(fn),
    changeTool(checked) {
      toggle.checked = checked;
      for (const notify of listeners) notify({target:toggle,isTrusted:true});
    },
  };
}

async function runOwnedNativeToolRound(f, { late, changeTool, foreign, clone } = {}) {
  let command, preparedPayload, ownedPayload, approved = 0;
  const proof = { id: 'local native attempt', approve(payload) {
    if (payload !== ownedPayload || approved) return false;
    approved++;
    return true;
  } };
  f.host.MieMieMultiplayerLobby = {
    generationContext: () => ({id: proof.id}),
    nativeToolProjection: subject => !foreign && (subject === command || subject === ownedPayload) ? proof : null,
  };
  const prepare = f.generation.createGenerationParameters;
  f.generation.createGenerationParameters = async (...args) => {
    const result = await prepare(...args);
    result.generate_data.type = 'normal';
    result.generate_data.messages = [{ role: 'user', content: 'synthetic room action' }];
    preparedPayload = result.generate_data;
    return result;
  };
  f.events.makeFirst('commands', (_type, options, dryRun) => { if (!dryRun) command = options; });
  f.events.makeFirst('request', payload => {
    if (payload === preparedPayload) ownedPayload = clone ? structuredClone(payload) : payload;
  });
  f.events.on('commands', () => {
    f.live.function_calling = true;
    if (changeTool) {
      f.host.document.changeTool(true);
      f.host.document.changeTool(false);
    }
  });
  const listenLate = payload => late?.(payload, f);
  if (late) f.events.on('request', listenLate);
  try { await f.generate(); }
  finally { if (late) f.events.removeListener('request', listenLate); }
  return approved;
}

test('an owned native round with no tools survives only the restored tool toggle', async t => {
  const f = await setup(t, '1.18.0', ownedNativeToolFixture);
  assert.equal(await runOwnedNativeToolRound(f),1);
  assert.equal(f.controls.sent.length,1);
  assert.ok(!Object.hasOwn(f.controls.sent[0],'tools'));
  assert.ok(!Object.hasOwn(f.controls.sent[0],'tool_choice'));
});

for (const [label, options] of Object.entries({
  'a late tool': {late: payload => { payload.tools = [{type:'function'}]; }},
  'a late tool choice': {late: payload => { payload.tool_choice = 'auto'; }},
  'a superseding real generation': {late: (_payload, f) => f.events.emit('start','normal',{},false)},
  'the player toggling and returning to the same UI value': {changeTool: true},
  'an unowned request': {foreign: true},
  'a cloned request': {clone: true},
})) {
  test('the native request checks actual room ownership after ' + label, async t => {
    const f = await setup(t, '1.18.0', ownedNativeToolFixture);
    if (options.foreign) {
      // No lobby proof was issued for either the command or this request.
      assert.equal(await runOwnedNativeToolRound(f, options), 0);
      assert.equal(f.controls.sent.length, 1);
      return;
    }
    await assert.rejects(runOwnedNativeToolRound(f, options), {name:'AbortError'});
    assert.equal(f.controls.sent.length,0);
  });
}

const changesDuringHelperRound = {
  'other live settings': async f => { f.live.function_calling = false; },
  'saved preset change': async f => { f.records.get('A').stream_openai = true; },
  'user changes the stream switch': async f => { f.host.document.changeStream(false); },
  'user flips the switch back during preparation': async f => { f.host.document.changeStream(false); f.host.document.changeStream(true); },
  'explicit stop': async f => { f.host.SillyTavern.getContext().stopGeneration(); },
  'request no longer belongs to the lobby round': async f => { f.host.MieMieMultiplayerLobby.generationContext = () => null; },
  'concurrent silent Helper generation': async f => {
    await f.events.emit('js_generation_requested', 'other', 'generate', {generation_id:'other',should_silence:true,should_stream:false});
    await f.events.emit('commands', 'normal', {}, false);
  },
  'switch to another chat': async f => { await f.changeChat('single', 'two'); },
  'apply a different preset': async f => { await f.manual('B'); },
};

for (const [label, change] of Object.entries(changesDuringHelperRound)) {
  test(`silent Helper round keeps the existing guard after ${label}`, async t => {
    const f = await setup(t, '1.18.0', helperStreamFixture);
    if (['explicit stop','switch to another chat','apply a different preset','concurrent silent Helper generation'].includes(label)) {
      await assert.rejects(runSilentHelperRound(f, () => change(f)), { name: 'AbortError' });
      assert.equal(f.controls.sent.length, 0);
    } else {
      // A native setting change, or an independent request without a room
      // claim, must not block a send in the same chat using the same preset.
      const proofs = await runSilentHelperRound(f, () => change(f));
      assert.equal(f.controls.sent.length, 1);
      if (label === 'request no longer belongs to the lobby round') assert.deepEqual(proofs, []);
    }
  });
}

for (const version of ['1.18.0', '1.19.0']) {
  for (const switches of [
    { stream_openai: true },
    { function_calling: true },
    { stream_openai: true, function_calling: true },
  ]) {
    test(`${version} resolves the same chat and uses the active ${Object.keys(switches).join(' and ')} switch`, async t => {
      const native = await bindingNativeHost(version);
      t.after(() => native.cleanup());
      fixtureRuntimeSwitches(native, switches);
      const f = await setup(t, version, host => fixtureRuntimeSwitches(host, switches));
      assert.equal(f.binding.state.status, 'ready');
      const saved = structuredClone(f.records.get('A'));
      const chat = structuredClone(f.files.get('single:one'));
      await native.generate();
      await f.generate();
      assert.equal(f.controls.sent.length, 1);
      assert.deepEqual(f.controls.sent, native.controls.sent);
      assert.deepEqual(f.records.get('A'), saved);
      assert.deepEqual(f.files.get('single:one'), chat);
      await assert.rejects(f.adapter.read(), /未保存修改/);
      assert.equal(f.controls.http.some(request => request.pathname === '/api/presets/save'), false);
    });
  }

  test(`${version} uses a live stream switch changed during native preparation`, async t => {
    const f = await setup(t, version, fixtureRuntimeSwitches);
    const { deferred } = require('./helpers/st-native-host.cjs');
    const prepare = deferred();
    f.controls.prepareGate = prepare;
    let reached = false;
    f.events.on('commands', () => { reached = true; });
    const generation = f.generate();
    void generation.catch(() => {});
    await until(() => reached);
    f.live.stream_openai = true;
    prepare.resolve();
    await generation;
    await f.generate();
    assert.equal(f.controls.sent.length, 2);
    assert.ok(f.controls.sent.every(request => request.stream === true));
    assert.equal(f.records.get('A').stream_openai, false);
  });

  test(`${version} passes current inputs to native generation and protects an actual save`, async t => {
    const f = await setup(t, version, fixtureRuntimeSwitches);
    const saved = await f.adapter.read();
    f.live.stream_openai = true;
    for (const change of [
      [f.live, 'custom_prompt_post_processing', 'tools'],
      [f.live.prompts[0], 'content', 'unsaved native prompt'],
      [f.live, 'function_calling', 'true'],
    ]) {
      const [target, key, value] = change;
      const previous = target[key];
      target[key] = value;
      await f.generate();
      target[key] = previous;
      await f.binding.reconcile();
    }
    assert.equal(f.controls.sent.length, 3);
    await assert.rejects(f.adapter.save(saved, saved.raw), /未保存修改/);
    assert.deepEqual(f.records.get('A'), saved.raw);
  });

  test(`${version} native and manager selections verify the destination with active switches`, async t => {
    const f = await setup(t, version, fixtureRuntimeSwitches);
    const saved = structuredClone([...f.records]);
    const overrides = { function_calling: true, stream_openai: true };
    f.events.makeFirst('changed', () => Object.assign(f.live, overrides));
    await f.manual('B');
    await f.settle();
    assert.equal(f.binding.state.targetName, 'B');
    await f.generate();
    assert.match(f.controls.sent[0].prompts[0].content, /^B$/);

    // A clean editing snapshot can precede a legitimate native switch toggle.
    Object.assign(f.live, { function_calling: false, stream_openai: false });
    await f.controller.refresh();
    Object.assign(f.live, overrides);
    await f.controller.select('A');
    await f.settle();
    assert.equal(f.binding.state.targetName, 'A');
    await f.generate();
    assert.match(f.controls.sent[1].prompts[0].content, /^A$/);
    assert.deepEqual([...f.records], saved);
    assert.equal(f.controls.http.some(request => request.pathname === '/api/presets/save'), false);
  });

  test(`${version} picker can select from a verified binding while a real destination conflict still prevents a write`, async t => {
    const switches = { function_calling: true, stream_openai: true };
    const f = await setup(t, version, host => fixtureRuntimeSwitches(host, switches));
    f.events.makeFirst('changed', () => Object.assign(f.live, switches));
    await f.controller.prepareOpen();
    await f.settle();
    assert.equal(f.controller.state.snapshot?.name, 'A');
    await f.controller.select('B');
    await f.settle();
    assert.equal(f.binding.state.targetName, 'B');
    assert.deepEqual(f.controller.presetSelection().names, ['A', 'B']);
    assert.equal(f.controller.state.snapshot?.name, 'B');
    // The old condition (live tool/stream overrides alone) is an allowed action.
    // Keep the no-write and B-send assertions for the real collision below.
    const reserved='File created by another device';
    const other=structuredClone(f.records.get('A'));
    f.records.set(reserved,structuredClone(other));
    await f.controller.newPreset(reserved);
    assert.deepEqual(f.records.get(reserved),other);
    assert.match(f.controller.state.error,/同名/);
    assert.equal(f.controls.http.some(request => request.pathname === '/api/presets/save'), false);
    await f.generate();
    assert.equal(f.controls.sent[0].prompts[0].content, 'B');
  });

  test(`${version} selecting a different preset preserves another device’s same-name saved edit`, async t => {
    const f = await setup(t, version, fixtureRuntimeSwitches);
    const visible = f.controller.state.snapshot;
    f.records.get('A').future_top = 'external saved change';
    f.live.stream_openai = true;
    await f.binding.reconcile();
    assert.equal(f.binding.state.status, 'ready');
    assert.equal(f.controller.state.snapshot.name, visible.name);
    assert.deepEqual(f.controller.state.snapshot.raw, visible.raw);
    await f.controller.select('B');
    await f.settle();
    assert.equal(f.native.manager.getSelectedPresetName(), 'B');
    assert.equal(f.binding.state.targetName, 'B');
    assert.equal(f.records.get('A').future_top, 'external saved change');
  });

  test(`${version} applies the correct preset across two bound chats with active switches`, async t => {
    const f = await setup(t, version, fixtureRuntimeSwitches);
    const saved = structuredClone([...f.records]);
    await f.changeChat('single', 'two');
    await f.settle();
    await f.controller.select('B');
    await f.settle();
    await f.changeChat('single', 'one');
    await f.settle();
    const bindings = structuredClone([...f.files]);
    const enable = () => Object.assign(f.live, { function_calling: true, stream_openai: true });
    enable();
    f.events.makeFirst('changed', enable);
    for (const [chat, name] of [['two', 'B'], ['one', 'A']]) {
      await f.changeChat('single', chat);
      await f.settle();
      assert.equal(f.native.manager.getSelectedPresetName(), name);
      await f.generate();
      assert.equal(f.controls.sent.at(-1).prompts[0].content, name);
      assert.equal(f.controls.sent.at(-1).stream, true);
    }
    assert.deepEqual([...f.records], saved);
    assert.deepEqual([...f.files], bindings);
  });
}

for(const version of ['1.18.0','1.19.0']){const label='RESTORED SAFETY '+version+': ';
  test(label+'comparison drafts send with the confirmed preset and clear on a real chat switch',async t=>{
    const f=await setup(t,version), c=f.controller, migration=c.migration;
    const registry=structuredClone(f.diskGlobal()[NS]), chats=structuredClone([...f.files]), snapshot=structuredClone(c.state.snapshot);
    const saved=f.controls.settingsSaved, metadata=f.controls.metadataSaved.length;
    assert(await migration.open());await migration.load('B');migration.select('custom');
    assert.deepEqual(c.state.snapshot,snapshot);assert.equal(f.native.manager.getSelectedPresetName(),'A');
    assert.deepEqual(f.diskGlobal()[NS],registry);assert.deepEqual([...f.files],chats);
    assert.equal(f.controls.settingsSaved,saved);assert.equal(f.controls.metadataSaved.length,metadata);
    migration.bridge();assert.equal(migration.state.step,'compare');migration.left('source temporary');assert.equal(c.state.dirty,false);
    await f.generate();assert.equal(f.controls.sent.length,1);
    migration.right('unconfirmed migrated draft');assert(c.state.dirty);assert.equal(c.state.pendingRaw,null);
    await f.generate();assert.equal(f.controls.sent.length,2);
    assert.equal(f.controls.sent[1].prompts.find(prompt=>prompt.identifier==='custom').content,
      snapshot.raw.prompts.find(prompt=>prompt.identifier==='custom').content);
    f.setChat('single','two');await f.events.emit('chat');await f.binding.awaitCurrent();
    assert.equal(f.binding.state.status,'ready');assert.equal(migration.state.open,false);
    assert.equal(f.native.manager.getSelectedPresetName(),'A');assert.equal(await migration.confirm(),false);
    assert.equal(c.state.migrationDraft,null);assert.equal(c.state.dirty,false);assert.equal(migration.state.rightPrompt,null);
    assert.deepEqual(f.records.get('A'),snapshot.raw);assert.deepEqual(f.files.get('single:one'),chats.find(([key])=>key==='single:one')[1]);
  });
  test(label+'I2 batch drafts preserve the confirmed request and release new-chat binding',async t=>{
    const f=await setup(t,version),c=f.controller,m=c.migration;
    await c.toggle('custom');const before=structuredClone(c.state.pendingRaw);
    assert(await m.open());await m.load('B');m.select('main');m.select('custom');m.bridge();assert.equal(m.state.step,'batch');
    m.editItem('custom');m.patchRight({injection_depth:7,injection_order:20});assert(c.state.dirty);
    await f.generate();assert.equal(f.controls.sent.length,1);assert(await m.confirm());
    assert.deepEqual(c.state.pendingRaw,before);await f.generate();
    assert.equal(f.controls.sent.length,2);
    assert.deepEqual(f.controls.sent[0],f.controls.sent[1]);
    assert(m.state.batch.find(i=>i.sourceId==='custom').right.injection_depth===7);
    const records=structuredClone([...f.records]);
    f.setChat('single','two');await f.events.emit('chat');await f.binding.awaitCurrent();
    assert.equal(f.native.manager.getSelectedPresetName(),'A');assert.equal(await m.confirmBatch(),false);
    assert.equal(m.state.batch,null);assert.equal(m.state.open,false);assert.equal(c.state.migrationDraft,null);
    assert.equal(c.state.pendingRaw,null);assert(!c.state.dirty);assert.deepEqual([...f.records],records);
  });
  test(label+'manager and automatic per-chat selection redraw without native regex notices',async t=>{
    const fixture=require('./fixtures/st-regex-contracts.json').baselines.find(b=>b.version===version);
    const notices=[],renders=[],chat=[{mes:'synthetic',extra:{keep:true}}];
    let nativeRegex;
    const f=await setup(t,version,f=>{
      const originalContext=f.host.SillyTavern.getContext;
      const t=(strings,...values)=>strings.reduce((s,v,i)=>s+v+(values[i]??''),'');
      const reloadCurrentChat=()=>{throw Error('must not reload chat');};
      f.host.toastr={info:(...args)=>notices.push(args)};
      f.host.document={querySelector:()=>({querySelectorAll:selector=>selector.includes('textarea')?[]:[{getAttribute:()=> '0'}]})};
      f.host.SillyTavern.getContext=()=>({...originalContext(),t,chat,reloadCurrentChat,updateMessageBlock:(_,message)=>renders.push(message)});
      const vm=require('node:vm');
      nativeRegex=vm.runInNewContext(fixture.sources[0].snippets.notifyReloadCurrentChat.text+';notifyReloadCurrentChat',
        {toastr:f.host.toastr,t,reloadCurrentChat,escapeHtml:s=>s});
      f.events.on('changed',payload=>{if(payload.apiId==='openai')nativeRegex(payload.name);});
    });
    await f.controller.select('B');await f.settle();assert.equal(notices.length,0);assert.equal(renders.length,1);
    await f.changeChat('single','two');await f.settle();assert.equal(f.live.preset_settings_openai,'A');assert.equal(notices.length,0);assert.equal(renders.length,2);
    await f.changeChat('single','one');await f.settle();assert.equal(f.live.preset_settings_openai,'B');assert.equal(notices.length,0);assert.equal(renders.length,3);
    assert.deepEqual(chat,[{mes:'synthetic',extra:{keep:true}}]);assert.equal(f.binding.state.status,'ready');
  });
  test(label+'bootstrap persisted once and unrelated settings intact',async t=>{
    const f=await setup(t,version); assert.equal(f.binding.state.status,'ready'); assert.equal(f.binding.state.defaultName,'A');
    assert.deepEqual(f.diskGlobal().unrelated_extension,{preserved:true});assert.equal(f.diskGlobal()[NS].revision,1);
    assert.equal(Object.keys(f.diskGlobal()[NS].bindings).length,1);assert.equal(f.controls.settingsSaved,1);
    await f.changeChat('single','two');await f.settle();assert.equal(f.controls.settingsSaved,1);
  });
  test(label+'A started, B coalesced, C latest; actual host finally C target',async t=>{
    const f=await setup(t,version);await f.controller.select('B');await f.settle();
    await f.changeChat('single','two');await f.settle(); // inherited A
    await f.controller.newPreset('C');await f.settle();await f.changeChat('single','three');await f.settle();
    const before=f.controls.changes.length;
    const held=f.gate('before');await f.changeChat('single','two');await held.entered; // started C
    await f.changeChat('single','three');await f.changeChat('single','one'); // intermediate A skipped; latest B
    held.release();held.remove();await f.settle();assert.equal(f.binding.state.chat.filename,'one');assert.equal(f.live.preset_settings_openai,'B');
    assert.deepEqual(f.controls.changes.slice(before).map(c=>c.selected),[String(f.names.C),String(f.names.B)]);
    assert.equal(f.binding.state.status,'ready');
  });
  test(label+'Dirty A clears on B/C, only the latest chat can send; discard does not replace it',async t=>{
    const f=await setup(t,version);await f.controller.select('B');await f.settle();
    await f.changeChat('single','two');await f.settle();
    f.controller.edit('custom');f.controller.draft({name:'Synthetic dirty A'}); const anchor=f.controller.state.snapshot;
    await f.changeChat('single','one');await f.changeChat('single','three');await f.settle();
    assert.equal(f.binding.state.status,'ready');assert.deepEqual(f.records.get('A'),anchor.raw);
    assert.equal(f.controller.state.dirty,false);assert.equal(f.controller.state.draft,null);
    await f.generate();assert.equal(f.controls.sent.length,1);assert.equal(f.records.get('B').prompts[1].name,'写作-正文');
    assert.equal(f.binding.state.chat.filename,'three');
    assert.equal(f.binding.state.appliedName,'A');
    assert.equal(f.controller.state.draft,null);
    assert.equal(f.records.get('A').prompts[1].name,'写作-正文');
    assert.doesNotMatch(JSON.stringify(f.controls.sent),/Synthetic dirty A/);
    f.controller.cancelChanges();await f.settle();assert.equal(f.binding.state.chat.filename,'three');assert.equal(f.live.preset_settings_openai,'A');
  });
  test(label+'Saving A before switching chats writes A once and applies only B',async t=>{
    const f=await setup(t,version);await f.controller.select('B');await f.settle();await f.changeChat('single','two');await f.settle();
    f.controller.edit('custom');f.controller.draft({name:'Saved only A'});await f.controller.saveEdit();
    await f.controller.saveChanges();await f.settle();await f.changeChat('single','one');await f.settle();
    assert.equal(f.records.get('A').prompts[1].name,'Saved only A');assert.equal(f.records.get('B').prompts[1].name,'写作-正文');
    assert.equal(f.live.preset_settings_openai,'B');assert.equal(f.controller.state.dirty,false);
  });
  test(label+'preset changes after prompt preparation cannot send stale normal request',async t=>{
    const f=await setup(t,version); const {deferred}=require('./helpers/st-native-host.cjs');
    const prepare=deferred();f.controls.prepareGate=prepare;
    let reached=false;f.events.on('commands',()=>{reached=true;});
    const generation=f.generate();void generation.catch(()=>{});await until(()=>reached);await turn();
    await f.manual('B');await f.settle();prepare.resolve();await assert.rejects(generation);assert.equal(f.controls.sent.length,0);
  });
  test(label+'staging a draft during native preparation leaves the confirmed generation and saved data intact',async t=>{
    const f=await setup(t,version);
    const {deferred}=require('./helpers/st-native-host.cjs');
    const prepare=deferred();f.controls.prepareGate=prepare;
    const saved=structuredClone(f.records.get('A'));
    const metadata=structuredClone(f.files.get('single:one'));
    let reached=false;f.events.on('commands',()=>{reached=true;});
    const generation=f.generate();void generation.catch(()=>{});await until(()=>reached);
    f.controller.edit('custom');f.controller.draft({content:'unsaved generation draft'});
    prepare.resolve();await generation;
    assert.equal(f.controls.sent.length,1);
    assert.equal(f.controls.sent[0].prompts.find(prompt=>prompt.identifier==='custom').content,
      saved.prompts.find(prompt=>prompt.identifier==='custom').content);
    assert.equal(f.binding.state.status,'paused-dirty');
    assert.equal(f.controller.state.draft.patch.content,'unsaved generation draft');
    assert.deepEqual(f.records.get('A'),saved);assert.deepEqual(f.files.get('single:one'),metadata);
  });
  test(label+'rename keeps ID, copy gets fresh ID, raw format untouched',async t=>{
    const f=await setup(t,version);await f.controller.select('B');await f.settle(); const id=f.files.get('single:one')[NS].presetBindingId;
    await f.controller.renamePreset('B2');await f.settle();assert.equal(f.diskGlobal()[NS].bindings[id].nativeName,'B2');
    assert.equal(f.files.get('single:one')[NS].presetBindingId,id);assert.equal(f.records.get('B2')[NS],undefined);
    await f.controller.copyPreset();await f.settle();assert.notEqual(f.files.get('single:one')[NS].presetBindingId,id);
  });
  test(label+'wrong-chat start prevents any namespace write',async t=>{
    const f=await setup(t,version);const target=f.hostAdapter.currentChat();f.setChat('single','two');
    await assert.rejects(f.hostAdapter.writeChat(target.identity,undefined,{schemaVersion:1,presetBindingId:'synthetic-id'}),/保存前/);
    assert.equal(f.metadata.get('single:two')[NS],undefined);
  });
  test(label+'Dirty plus native switch cannot write A changes into B',async t=>{
    const f=await setup(t,version);await f.controller.select('B');await f.settle();await f.changeChat('single','two');await f.settle();
    f.controller.edit('custom');f.controller.draft({name:'Only local A draft'});await f.controller.saveEdit();
    const originals=structuredClone([...f.records]);
    await f.changeChat('single','one');await f.manual('B');await f.settle();
    assert.equal(f.controller.state.snapshot.name,'B');assert(!f.controller.state.conflict);await f.controller.saveChanges();
    assert(!f.controller.state.dirty);assert.equal(f.controller.state.pendingRaw,null);
    await f.generate();assert.equal(f.controls.sent.length,1);
    assert.equal(f.live.preset_settings_openai,'B');assert.equal(f.controller.state.snapshot.name,'B');
    assert.deepEqual([...f.records],originals);assert.doesNotMatch(JSON.stringify(f.controls.sent),/Only local A draft/);
  });
  test(label+'rename rejected before native selection leaves sending and subsequent clicks usable',async t=>{
    const f=await setup(t,version);
    const before=f.controls.http.length;
    await f.events.emit('rename-before',{apiId:'openai',oldName:'A',newName:'Rejected'});
    await f.generate();
    assert.equal(f.controls.sent.length,1);
    assert.equal(f.controls.sent[0].prompts[0].content,'A');
    assert.equal(f.controls.http.slice(before).filter(r=>r.pathname==='/api/settings/get').length,0);
    await f.manual('B');await f.settle();
    await f.generate();
    assert.equal(f.controls.sent.length,2);
    assert.equal(f.controls.sent[1].prompts[0].content,'B');
  });
  test(label+'failed native deletion after selecting a copy does not strand generation or claim a successful rename', {timeout:5000},async t=>{
    const f=await setup(t,version);
    const manager=f.native.manager;
    const failure=Error('native delete offline');
    const rename=manager.renamePreset=async function(name){
      assert.equal(this,manager);
      await this.savePreset(name,structuredClone(f.records.get('A')),{skipUpdate:false});
      await until(()=>!f.hostAdapter.nativeBusy());
      throw failure;
    };
    await f.events.emit('rename-before',{apiId:'openai',oldName:'A',newName:'A2'});
    await assert.rejects(manager.renamePreset('A2'),err=>err===failure);
    assert.equal(manager.renamePreset,rename);
    await f.settle();
    assert.equal(f.binding.state.status,'ready',f.binding.state.error);
    assert.equal(f.binding.state.targetName,'A2');
    assert.ok(f.records.has('A'));assert.ok(f.records.has('A2'));
    await f.generate();assert.equal(f.controls.sent.length,1);
  });
  test(label+'Native rename receipt verified against directory retains stable ID',async t=>{
    const f=await setup(t,version);await f.controller.select('B');await f.settle();const id=f.files.get('single:one')[NS].presetBindingId;
    await f.events.emit('rename-before',{apiId:'openai',oldName:'B',newName:'B2'});
    await f.native.manager.savePreset('B2',structuredClone(f.records.get('B')),{skipUpdate:false});
    await until(()=>!f.hostAdapter.nativeBusy());await f.native.manager.deletePreset('B');
    await f.events.emit(f.host.SillyTavern.getContext().eventTypes.PRESET_RENAMED,{apiId:'openai',oldName:'B',newName:'B2'});await f.settle();
    assert.equal(f.diskGlobal()[NS].bindings[id].nativeName,'B2');assert.equal(f.live.preset_settings_openai,'B2');
    assert.equal(f.files.get('single:one')[NS].presetBindingId,id);
  });
  test(label+'unproven and other-API rename payloads never migrate mappings',async t=>{
    const f=await setup(t,version);await f.controller.select('B');await f.settle();const id=f.files.get('single:one')[NS].presetBindingId;
    await f.events.emit(f.host.SillyTavern.getContext().eventTypes.PRESET_RENAMED,{apiId:'openai',oldName:'B',newName:'A'});await f.settle();
    assert.equal(f.diskGlobal()[NS].bindings[id].nativeName,'B');
    await f.events.emit(f.host.SillyTavern.getContext().eventTypes.PRESET_RENAMED,{apiId:'other',oldName:'B',newName:'A'});await f.settle();
    assert.equal(f.diskGlobal()[NS].bindings[id].nativeName,'B');
  });
  test(label+'default delete follows actual native option order rather than disk order',async t=>{
    const f=await setup(t,version);await f.controller.newPreset('C');await f.settle();await f.controller.select('A');await f.settle();
    require('node:vm').runInContext("$('#settings_preset_openai').items[0].options.sort((a,b)=>({A:0,C:1,B:2}[a.text])-({A:0,C:1,B:2}[b.text]))",f.vmContext);
    await f.controller.deletePreset();await f.settle();assert.equal(f.binding.state.defaultName,'C');assert.equal(f.live.preset_settings_openai,'C');
  });
  test(label+'read failure is not interpreted as no presets',async t=>{
    const f=await setup(t,version);const before=structuredClone(f.diskGlobal()[NS]);f.faults.globalRead=true;
    await f.binding.reconcile();assert.equal(f.binding.state.status,'error');assert.deepEqual(f.diskGlobal()[NS],before);
    assert.equal(f.binding.state.defaultName,'A');
  });
  test(label+'opening after a startup read failure previews data; the first send retries binding',async t=>{
    const f=await setup(t,version,f=>{f.faults.globalRead=true;});
    assert.equal(f.binding.state.status,'error');
    f.faults.globalRead=false;
    await f.controller.prepareOpen();
    assert.equal(f.controller.loadedPreview()?.name,'A');
    assert.equal(f.controller.state.snapshot,null);
    assert.equal(f.binding.state.status,'error');
    await f.generate();
    assert.equal(f.controller.state.snapshot.name,'A');
    assert.equal(f.binding.state.status,'ready');
    assert.equal(f.diskGlobal()[NS].revision,1);
    assert.equal(f.controls.sent.length,1);
  });
  test(label+'first send confirms the current chat when its binding has not been processed',async t=>{
    const f=await setup(t,version);
    await f.controller.select('B');
    await f.settle();
    f.setChat('single','two');
    await f.generate();
    assert.equal(f.binding.state.chat.filename,'two');
    assert.equal(f.binding.state.appliedName,'A');
    assert.equal(f.controls.sent.length,1);
  });
  test(label+'a changed live switch sends with an unavailable directory',async t=>{
    const f=await setup(t,version,fixtureRuntimeSwitches);
    f.live.stream_openai=true;
    const fetch=f.host.fetch;
    let reads=0;
    f.host.fetch=(url,init)=>{
      if(new URL(url).pathname!=='/api/settings/get')return fetch(url,init);
      reads++;
      throw Error('unavailable');
    };
    await f.generate();
    assert.equal(reads,0);
    assert.equal(f.controls.sent.length,1);
    assert.equal(f.controls.sent[0].stream,true);
  });
  test(label+'an unchanged preset does not wait for an unavailable directory',async t=>{
    const f=await setup(t,version), fetch=f.host.fetch;
    let warning='';
    f.host.toastr={warning:message=>{warning=message;}};
    let reads=0;
    f.host.fetch=async(url,init)=>{
      if(new URL(url).pathname==='/api/settings/get'){
        reads++;
        return new Response(null,{status:503});
      }
      return fetch(url,init);
    };
    await f.generate();
    assert.equal(reads,0);
    assert.equal(warning,'');
    assert.equal(f.binding.state.status,'ready');
    assert.equal(f.controls.sent.length,1);
    f.host.fetch=fetch;
    await f.generate();
    assert.equal(f.controls.sent.length,2);
  });
  test(label+'an ordinary native settings update keeps unchanged generation independent of the directory',async t=>{
    const f=await setup(t,version), fetch=f.host.fetch;
    const original=structuredClone(f.records.get('A'));
    const originalBinding=structuredClone(f.files.get('single:one'));
    await f.generate();
    await f.events.emit(f.host.SillyTavern.getContext().eventTypes.SETTINGS_UPDATED);
    const warning=[];f.host.toastr={warning:message=>warning.push(message)};
    f.controller.edit('custom');f.controller.draft({content:'kept during an outage'});
    let reads=0;
    f.host.fetch=async(url,init)=>{
      if (new URL(url).pathname!=='/api/settings/get') return fetch(url,init);
      reads++;
      return new Response(null,{status:503,headers:{'Retry-After':'10'}});
    };
    await f.generate();
    assert.equal(reads,0);assert.equal(f.controls.sent.length,2);assert.deepEqual(warning,[]);
    assert.deepEqual(f.controls.sent[1],f.controls.sent[0]);
    assert.deepEqual(f.controls.sent[1].prompts,original.prompts);
    assert.equal(f.controller.state.draft.patch.content,'kept during an outage');
    assert.deepEqual(f.records.get('A'),original);assert.deepEqual(f.files.get('single:one'),originalBinding);
  });
  for (const generate of [false,true]) test(label+'a saved chat automatically recovers its preset after a temporary read failure'+(generate?' during one native send':''),async t=>{
    const f=await setup(t,version), fetch=f.host.fetch;
    await f.controller.select('B');await f.settle();await f.changeChat('single','two');await f.settle();
    const writes=f.controls.metadataSaved.length, saved=structuredClone(f.files.get('single:one'));
    const warning=[];f.host.toastr={warning:message=>warning.push(message)};
    let faults=0;
    f.host.fetch=async(url,init)=>{
      if(new URL(url).pathname==='/api/chats/get' && JSON.parse(init.body).file_name==='one' && faults<2){
        faults++;return new Response(null,{status:503});
      }
      return fetch(url,init);
    };
    await f.changeChat('single','one');
    if(generate) await f.generate();
    else for(let i=0;i<100 && f.binding.state.status==='reconciling';i++) await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(faults,2);assert.equal(f.binding.state.status,'ready');assert.deepEqual(warning,[]);
    assert.equal(f.native.manager.getSelectedPresetName(),'B');assert.equal(f.controls.sent.length,generate?1:0);
    if(generate) assert.deepEqual(f.controls.sent[0].prompts,f.records.get('B').prompts);
    assert.equal(f.controls.metadataSaved.length,writes);assert.deepEqual(f.files.get('single:one'),saved);
  });
  for (const action of ['continue','stop','switch','same native chat','manual command','slow native read','caller abort']) {
    test(label+'a pending native send respects '+action+' during a temporary binding outage',async t=>{
      const f=await setup(t,version), fetch=f.host.fetch;
      const {deferred}=require('./helpers/st-native-host.cjs');
      const firstRead=deferred(), started=deferred(), readGate=deferred();
      await f.controller.select('B');await f.settle();await f.changeChat('single','two');await f.settle();
      const original=structuredClone(f.files), writes=f.controls.metadataSaved.length;
      const warning=[];f.host.toastr={warning:message=>warning.push(message)};
      let faults=0;
      f.host.fetch=async(url,init)=>{
        if(new URL(url).pathname==='/api/chats/get' && JSON.parse(init.body).file_name==='one' && !faults){
          faults++;firstRead.resolve(init.signal);
          if(action==='slow native read') { await readGate.promise; return fetch(url,init); }
          return new Response(null,{status:503,headers:{'Retry-After':'32'}});
        }
        return fetch(url,init);
      };
      t.mock.timers.enable({apis:['setTimeout']});
      f.events.on('start',()=>started.resolve());
      await f.changeChat('single','one');
      const caller=externalAbortSignal();
      const generating=f.generate('normal',action==='caller abort'?{signal:caller.signal}:{});void generating.catch(()=>{});
      await started.promise;const nativeReadSignal=await firstRead.promise;await turn();
      assert.equal(f.binding.state.status,'reconciling');assert.equal(f.controls.sent.length,0);
      if(action==='continue'){
        t.mock.timers.tick(31000);await turn();
        assert.equal(f.binding.state.status,'reconciling');assert.equal(f.controls.sent.length,0);
        t.mock.timers.tick(1000);await generating;
      }else if(action==='slow native read'){
        t.mock.timers.tick(35000);await turn();assert.equal(nativeReadSignal.aborted,false);
        assert.equal(f.binding.state.status,'reconciling');assert.equal(f.controls.sent.length,0);
        readGate.resolve();await generating;
      }else if(action==='same native chat'){
        await f.events.emit('chat');await generating;
      }else if(action==='stop'){
        f.host.SillyTavern.getContext().stopGeneration();await assert.rejects(generating);
        t.mock.timers.tick(32000);await f.settle();
      }else if(action==='caller abort'){
        assert.equal(caller.listeners.size,1);caller.abort();await assert.rejects(generating,{name:'AbortError'});
        assert.equal(caller.listeners.size,0);t.mock.timers.tick(32000);await f.settle();
      }else if(action==='switch'){
        await f.changeChat('single','two');await assert.rejects(generating);await f.settle();
        assert.equal(f.native.manager.getSelectedPresetName(),'A');
      }else{
        await f.binding.setDefault();await generating;
      }
      const sent=!['stop','switch','caller abort'].includes(action);
      assert.equal(f.controls.sent.length,sent?1:0);
      assert.deepEqual(f.controls.resumedNativeGeneration,sent?['single:one']:[]);
      assert.equal(f.controls.activatedSendButtons,sent?0:1);
      if(sent) assert.deepEqual(f.controls.sent[0].prompts,f.records.get('B').prompts);
      assert.deepEqual(warning,[]);assert.equal(f.controls.metadataSaved.length,writes);assert.deepEqual(f.files,original);
      if(action==='caller abort'){
        await f.generate();assert.deepEqual(f.controls.resumedNativeGeneration,['single:one']);
        assert.equal(f.controls.sent.length,1);assert.deepEqual(f.controls.sent[0].prompts,f.records.get('B').prompts);
      }
    });
  }
  test(label+'an already canceled caller does not run native commands or cancel the next generation',async t=>{
    const f=await setup(t,version), caller=externalAbortSignal(), warning=[];
    f.host.toastr={warning:reason=>warning.push(reason)};
    caller.abort();
    await assert.rejects(f.generate('normal',{signal:caller.signal}),{name:'AbortError'});
    assert.equal(caller.listeners.size,0);assert.deepEqual(f.controls.resumedNativeGeneration,[]);assert.deepEqual(warning,[]);
    await f.generate();assert.deepEqual(f.controls.resumedNativeGeneration,['single:one']);assert.equal(f.controls.sent.length,1);
  });
  test(label+'changing the native preset during a read retry cancels before the old send continues',async t=>{
    const f=await setup(t,version), fetch=f.host.fetch;
    const {deferred}=require('./helpers/st-native-host.cjs');
    const failed=deferred(), started=deferred();
    await f.controller.newPreset('C');await f.settle();await f.controller.select('B');await f.settle();
    await f.changeChat('single','two');await f.settle();
    const other=structuredClone(f.files.get('single:two')), warning=[];
    f.host.toastr={warning:message=>warning.push(message)};
    let faults=0;
    f.host.fetch=async(url,init)=>{
      if(new URL(url).pathname==='/api/chats/get' && JSON.parse(init.body).file_name==='one' && !faults){
        faults++;failed.resolve();return new Response(null,{status:503,headers:{'Retry-After':'32'}});
      }
      return fetch(url,init);
    };
    t.mock.timers.enable({apis:['setTimeout']});
    f.events.on('start',()=>started.resolve());
    await f.changeChat('single','one');
    const generating=f.generate();void generating.catch(()=>{});
    await started.promise;await failed.promise;await turn();
    await f.manual('C');await assert.rejects(generating,{name:'AbortError'});await f.settle();
    assert.deepEqual(f.controls.resumedNativeGeneration,[]);assert.deepEqual(f.controls.sent,[]);assert.deepEqual(warning,[]);
    assert.equal(f.binding.state.targetName,'C');assert.deepEqual(f.files.get('single:two'),other);
    await f.generate();
    assert.equal(f.controls.sent.length,1);assert.deepEqual(f.controls.sent[0].prompts,f.records.get('C').prompts);
  });
  for (const [scenario, change] of [
    ['a same-name live edit',f=>{f.live.temp_openai=1.27;}],
    ['a same-name native cache edit',f=>{f.native.manager.getCompletionPresetByName('A').temperature=1.27;}],
    ['a different chat using the same preset',f=>f.setChat('single','two')],
    ['a changed binding in the same chat',f=>{f.metadata.get('single:one')[NS].presetBindingId='different';}],
  ]) test(label+'request preparation with an unavailable directory respects '+scenario,async t=>{
    const f=await setup(t,version,fixtureRuntimeSwitches);
    const {deferred}=require('./helpers/st-native-host.cjs');
    const commands=deferred(), prepare=deferred(), fetch=f.host.fetch;
    f.controls.prepareGate=prepare;
    f.events.on('commands',()=>{f.live.stream_openai=true;commands.resolve();});
    let reads=0;
    f.host.fetch=(url,init)=>{
      if(new URL(url).pathname!=='/api/settings/get')return fetch(url,init);
      reads++;
      return Response.json({}, {status:503});
    };
    const generating=f.generate();
    void generating.catch(()=>{});
    await commands.promise;
    change(f);
    prepare.resolve();
    const sameChat=scenario.startsWith('a same-name');
    if(sameChat) await generating;
    else await assert.rejects(generating);
    assert.equal(reads,0);
    assert.equal(f.controls.sent.length,sameChat?1:0);
    assert.equal(f.native.manager.getSelectedPresetName(),'A');
  });
  for (const status of [401,403,200]) {
    test(label+'normal generation is independent of directory HTTP '+status,async t=>{
      const f=await setup(t,version,fixtureRuntimeSwitches), fetch=f.host.fetch;
      f.live.stream_openai=true;
      const warning=[];f.host.toastr={warning:message=>warning.push(message)};
      let reads=0;
      f.host.fetch=async(url,init)=>{
        const endpoint=new URL(url).pathname;
        if (endpoint==='/csrf-token') return new Response('{}',{status:403});
        if (endpoint!=='/api/settings/get') return fetch(url,init);
        reads++;
        return status===200 ? new Response('{broken',{status}) : new Response(null,{status});
      };
      await f.generate();
      assert.equal(reads,0);
      assert.equal(f.controls.sent.length,1);
      assert.deepEqual(warning,[]);
    });
  }
  test(label+'truly empty directory persists None without claiming live settings were cleared',async t=>{
    const f=await setup(t,version,f=>f.records.clear());assert.equal(f.binding.state.status,'error');
    assert.equal(f.diskGlobal()[NS].defaultBindingId,null);assert(f.binding.state.error.length>0);
    assert(f.live.prompts.length>0);await assert.rejects(f.generate());assert.equal(f.controls.sent.length,0);
  });
  test(label+'invalid persisted registry is never replaced by bootstrap',async t=>{
    const f=await setup(t,version,f=>{f.globals[NS]={schemaVersion:8,unknown:'preserve'};f.setDiskGlobal(f.globals);});
    assert.equal(f.binding.state.status,'error');assert.deepEqual(f.diskGlobal()[NS],{schemaVersion:8,unknown:'preserve'});
    assert.equal(f.controls.settingsSaved,0);
  });
}

for (const end of ['same chat','switched chat','unloaded','native error']) {
  test('slow native metadata save settles on its captured result: ' + end, async t => {
    const f = await bindingNativeHost('1.18.0');
    const capture = f.host.SillyTavern.getContext;
    let finish, entered = false, writes = 0;
    f.host.SillyTavern.getContext = () => {
      const ctx = capture();
      return { ...ctx, async saveMetadata() {
        const saved = structuredClone(ctx.chatMetadata);
        entered = true; writes++;
        await new Promise(resolve => { finish = resolve; });
        if (end === 'native error') throw Error('native failed');
        f.files.set('single:one', saved);
      } };
    };
    const host = createBindingHost(f.host);
    t.after(() => { host.dispose(); f.cleanup(); });
    t.mock.timers.enable({apis:['setTimeout']});
    const target = host.currentChat().identity;
    const next = { schemaVersion: 2, presetBindingId:'preset-A', chatKey:target.key };
    let outcome = 'pending';
    const receipt = host.writeChat(target, undefined, next).then(() => { outcome = 'confirmed'; }, err => { outcome = err.message; });
    await turn(); assert.equal(entered,true);
    t.mock.timers.tick(15000); await turn();
    assert.equal(outcome,'pending');
    if (end === 'switched chat') await f.changeChat('single','two');
    if (end === 'unloaded') host.dispose();
    finish(); await receipt;
    assert.equal(writes,1);
    assert.equal(f.files.get('single:two')[NS],undefined);
    if (end === 'same chat') assert.equal(outcome,'confirmed');
    else assert.notEqual(outcome,'confirmed');
    if (end !== 'native error') assert.deepEqual(f.files.get('single:one')[NS],next);
  });
}

for (const end of ['success','native rejection','chat switched','unloaded']) {
  test('1.19 awaits the actual native preset application: ' + end, async t => {
    const f = await bindingNativeHost('1.19.0');
    let complete, fail, sampled = false;
    const actual = new Promise((resolve,reject) => { complete=resolve; fail=reject; });
    f.host.Function = () => async path => {
      assert.equal(new URL(path).pathname,'/scripts/openai.js');
      return { getPresetApplicationPromise() { sampled = true; return actual; } };
    };
    const host = createBindingHost(f.host);
    t.after(() => { host.dispose(); f.cleanup(); });
    t.mock.timers.enable({apis:['setTimeout']});
    await f.events.emit('before',{presetName:'A'});
    let status = 'waiting';
    const waiter = host.waitNativeIdle().then(() => { status='done'; }, e => { status=e.message; });
    await turn(); assert.ok(sampled);
    t.mock.timers.tick(25000); await turn(); assert.equal(status,'waiting');
    if (end === 'chat switched') await f.changeChat('single','two');
    if (end === 'unloaded') host.dispose();
    if (end === 'native rejection') fail(Error('synthetic preset rejected'));
    else { await f.events.emit('changed',{apiId:'openai',name:'A'}); complete(); }
    await waiter;
    if (end === 'success') assert.equal(status,'done');
    else {
      assert.notEqual(status,'done');
      if (end === 'native rejection') { assert.match(status,/synthetic preset rejected/); assert.equal(host.nativeBusy(),false); }
    }
  });
}

for (const version of ['1.14.0','1.19.0']) {
  test('uses the native settings write promise when the helper exposes only debounce: ' + version, async t => {
    const f = await bindingNativeHost('1.19.0');
    f.host.TavernHelper.getTavernVersion = () => version;
    let writes = 0, release;
    f.host.Function = () => async url => {
      assert.equal(new URL(url).pathname,'/script.js');
      return { async saveSettings() {
        writes++;
        await new Promise(resolve => { release = resolve; });
        f.setDiskGlobal(f.globals);
        await f.events.emit('settings');
      } };
    };
    const host = createBindingHost(f.host);
    t.after(() => { host.dispose(); f.cleanup(); });
    t.mock.timers.enable({apis:['setTimeout']});
    const next = { synthetic: version };
    let status = 'waiting';
    const done = host.writeGlobal(undefined,next).then(() => {status = 'written';});
    await turn(); assert.equal(writes,1);
    t.mock.timers.tick(25000); await turn();
    assert.equal(status,'waiting');
    release(); await done;
    assert.equal(status,'written');
    assert.equal(f.controls.settingsSaved,0);
    assert.deepEqual(f.diskGlobal()[NS],next);
  });
}

for (const version of ['1.14.0', '1.15.0', '1.16.0', '1.17.0']) {
  for (const scenario of ['saved', 'foreign disk', 'native draft', 'unbound', 'different default', 'concurrent bind']) {
    test('verified legacy chat route ' + version + ' ' + scenario, async t => {
      const idA = '23000000-0000-4000-8000-000000000001';
      const idB = '23000000-0000-4000-8000-000000000002';
      const f = await setup(t, '1.18.0', native => {
        fixtureRuntimeSwitches(native);
        native.host.TavernHelper.getTavernVersion = () => version;
        for (const name of ['A','B']) {
          native.records.get(name).impersonation_prompt = 'saved ' + name;
          native.presets[native.names[name]].impersonation_prompt = 'saved ' + name;
        }
        native.live.impersonation_prompt = 'saved A';
        native.globals[NS] = { schemaVersion: 2, revision: 1, defaultBindingId: idA,
          bindings: { [idA]: { nativeName: 'A' }, [idB]: { nativeName: 'B' } } };
        native.setDiskGlobal(native.globals);
        for (const [file,id] of [['one',idA],['two',idB]]) {
          const value = { schemaVersion: 2, presetBindingId: id, chatKey: JSON.stringify(['single','synthetic.png',file]) };
          if (scenario === 'different default') {
            native.globals[NS].defaultBindingId = idB;
            native.setDiskGlobal(native.globals);
          }
          if (file === 'two' && ['unbound','different default'].includes(scenario)) continue;
          if (!(file === 'two' && scenario === 'concurrent bind')) native.metadata.get('single:' + file)[NS] = value;
          native.files.get('single:' + file)[NS] = { ...value, presetBindingId: file === 'two' && scenario === 'foreign disk' ? idA : id };
        }
      });
      const fetch = f.host.fetch, reads = [];
      f.host.fetch = (url, init) => { reads.push(new URL(url).pathname); return fetch(url,init); };
      const writes = f.controls.metadataSaved.length, globalWrites = f.controls.settingsSaved;
      if (scenario === 'native draft') f.live.impersonation_prompt = 'unsaved legacy native prompt';
      await f.changeChat('single','two');
      await f.binding.awaitCurrent();
      if (scenario === 'concurrent bind') {
        assert.equal(f.binding.state.status, 'error');
        assert.equal(f.controls.metadataSaved.length, writes);
        assert.equal(f.files.get('single:two')[NS].presetBindingId, idB);
        return;
      }
      if (scenario === 'foreign disk') {
        assert.equal(f.binding.state.status, 'error');
        assert.equal(f.native.manager.getSelectedPresetName(), 'A');
        return;
      }
      assert.equal(f.binding.state.status, 'ready');
      assert.equal(f.native.manager.getSelectedPresetName(), scenario === 'unbound' ? 'A' : 'B');
      if (scenario === 'unbound' || scenario === 'different default') {
        assert.equal(f.files.get('single:two')[NS].presetBindingId, scenario === 'unbound' ? idA : idB);
        assert.equal(f.files.get('single:one')[NS].presetBindingId, idA);
        assert.equal(f.controls.metadataSaved.length, writes + 1);
        assert.equal(f.controls.settingsSaved, globalWrites);
        assert.equal(reads.filter(url => url === '/api/settings/get').length, 0);
        assert.equal(reads.filter(url => url === '/api/chats/get').length, 2);
        await f.generate();
        assert.equal(f.controls.sent.length, 1);
        assert.equal(reads.filter(url => url === '/api/settings/get').length, 0);
      }
      if (scenario === 'saved') {
        assert.equal(reads.filter(url => url === '/api/settings/get').length, 0);
        assert.ok(reads.includes('/api/chats/get'));
        await f.generate();
        assert.equal(f.controls.sent.length, 1);
      }
    });
  }
}

for (const [label,header,ok] of [
  ['omitted',{user_name:'QA',character_name:'Seraphina'},true],
  ['null',{user_name:'QA',character_name:'Seraphina',chat_metadata:null},true],
  ['empty object',{chat_metadata:{}},true],
  ['string',{chat_metadata:'invalid'},false],
  ['array',{chat_metadata:[]},false],
  ['floor where a header is required',{name:'QA',is_user:false,mes:'opening'},false],
  ['missing native header object',null,false],
]) test('single native chat header: '+label, async t=>{
  const f=await bindingNativeHost('1.18.0');
  f.host.TavernHelper.getTavernVersion=()=> '1.14.0';
  const host=createBindingHost(f.host), original=f.host.fetch, target=host.currentChat().identity, requests=[];
  t.after(()=>{host.dispose();f.cleanup();});
  f.host.fetch=async(url,init)=>{
    if(new URL(url).pathname!=='/api/chats/get')return original(url,init);
    requests.push(JSON.parse(init.body).file_name);
    return Response.json([header,{name:'QA',is_user:false,mes:'original opening'}]);
  };
  if(ok){
    await host.verifyChat(target,undefined);
    // A previously established binding must never disappear just because the old file is valid.
    const prior={schemaVersion:2,chatKey:target.key,presetBindingId:'previously-saved'};
    f.host.SillyTavern.getContext().chatMetadata[NS]=prior;
    await assert.rejects(host.verifyChat(target,prior),/不一致/);
    delete f.host.SillyTavern.getContext().chatMetadata[NS];
    const file=await host.readCurrentChatFile(new AbortController().signal);
    assert.deepEqual(file[0],header,'a read must not rewrite the native header');
  }else await assert.rejects(host.verifyChat(target,undefined),/无法确认目标对话/);
  assert(requests.length && requests.every(x=>x===target.filename));
});

for (const version of ['1.14.0', '1.18.0', '1.19.0']) {
  test(version + ' bound chat sends with current native input after switching presets, without fetching the directory', async t => {
    // Earlier adapters use the shared native fixture. The full 1.14 host is
    // also exercised independently by the browser compatibility run.
    const f = await setup(t, version === '1.14.0' ? '1.18.0' : version, native => {
      fixtureRuntimeSwitches(native);
      native.host.TavernHelper.getTavernVersion = () => version;
    });
    await f.controller.select('B'); await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName, 'B');
    const saved = structuredClone(f.records.get('B'));
    const binding = structuredClone(f.files.get('single:one'));
    f.live.bind_preset_to_connection = true;
    f.live.custom_model = 'test-current-model';
    f.live.custom_url = 'http://native-contract.invalid/other';
    f.live.temp_openai = 0.31;
    f.live.prompts = structuredClone(f.live.prompts);
    f.live.prompts[0].content = 'live prompt for this conversation';
    const requests = f.controls.http.length;
    await f.generate();
    await f.generate();
    assert.equal(f.controls.sent.length, 2);
    assert.equal(f.controls.sent[1].prompts[0].content, 'live prompt for this conversation');
    assert.equal(f.controls.http.slice(requests).filter(r => r.pathname === '/api/settings/get').length, 0);
    assert.deepEqual(f.records.get('B'), saved);
    assert.deepEqual(f.files.get('single:one'), binding);
  });
}

for(const version of ['1.18.0','1.19.0']){
  for(const how of ['manager','native'])test(version+' one send while '+how+' selection applies waits and sends the selected preset exactly once',async t=>{
    const f=await setup(t,version);
    const selecting=f.gate('before');
    const pending=how==='manager'?f.controller.select('B'):f.manual('B');
    await selecting.entered;
    const send=f.generate();
    await turn();
    assert.equal(f.controls.sent.length,0);
    selecting.release();selecting.remove();
    await Promise.all([pending,send]);
    assert.equal(f.controls.sent.length,1);assert.deepEqual(f.controls.sent[0].prompts,f.records.get('B').prompts);
    assert.equal(f.controls.activatedSendButtons,0);
  });
  test(version+' cancel during manager selection never sends a late turn',async t=>{
    const f=await setup(t,version);
    const selecting=f.gate('before'),pending=f.controller.select('B');
    await selecting.entered;
    const controller=new AbortController();
    const generation=f.generate('normal',{signal:controller.signal});
    await turn();controller.abort();await assert.rejects(generation);
    selecting.release();selecting.remove();await pending;await f.binding.awaitCurrent();
    assert.equal(f.controls.sent.length,0);
    await f.generate();assert.equal(f.controls.sent.length,1);
  });
}

test('setting the active preset as default keeps an unrelated unsaved editor draft and does not change sends',async t=>{
  const f=await setup(t,'1.18.0');
  await f.controller.select('B');await f.settle();
  await f.controller.toggle('custom');
  assert.equal(f.controller.state.dirty,true);
  const before=structuredClone(f.controller.state.pendingRaw);
  await f.binding.setDefault();
  assert.deepEqual(f.controller.state.pendingRaw,before);
  assert.equal(f.binding.state.defaultName,'B');
  await f.generate();
  assert.equal(f.controls.sent.length,1);
  assert.deepEqual(f.controls.sent[0].prompts,f.records.get('B').prompts);
});

for(const version of ['1.18.0','1.19.0'])test(version+' optional fields left undefined in the native cache do not block a bound selection, send or one-receipt save',async t=>{
  const f=await setupBridge(t,{version});
  for(const name of ['A','B']){
    const p=f.native.manager.getCompletionPresetByName(name);
    p.optional_native_setting=undefined;
    p.prompts[1].optional_metadata=undefined;
  }
  const start=f.controls.http.length;
  await f.c.select('B');await f.binding.awaitCurrent();
  assert.equal(f.c.state.error,'');
  assert.equal(f.binding.state.appliedName,'B');
  await f.generate();
  assert.equal(f.controls.sent.length,1);
  f.c.edit('custom'); f.c.draft({name:'Changed after native Save As'});
  await f.c.saveEdit();await f.c.saveChanges();await f.binding.awaitCurrent();
  assert.equal(f.c.state.error,'');
  assert.equal(f.records.get('B').prompts[1].name,'Changed after native Save As');
  const paths=f.controls.http.slice(start).map(x=>x.pathname);
  assert.equal(paths.filter(x=>x==='/api/presets/save').length,1);
  assert.equal(paths.filter(x=>x==='/api/settings/get').length,0);
});

for (const mode of ['pending draft', 'new input', 'chat changed', 'replaced control', 'superseded', 'quiet', 'automatic', 'empty from start', 'dry run']) {
  test('native command cancellation after an extension emptied the composer · '+mode, async t => {
    const f = await bindingNativeHost('1.18.0');
    let control=Object.assign(new EventTarget(),{value:mode==='empty from start'?'':'原始手稿'});
    const original=control, observed=[];
    f.host.document={ getElementById:id=>id==='send_textarea'?control:null };
    const host=createBindingHost(f.host);
    t.after(()=>{host.dispose(); f.cleanup();});
    host.installGenerationGate(async()=>true,()=>undefined);
    const type=mode==='quiet'?'quiet':'normal',options={automatic_trigger:mode==='automatic'}, dry=mode==='dry run';
    const onInput=e=>observed.push([e.target.value,e.bubbles]);
    f.events.on('commands', async()=>{
      control.value='';
      control.addEventListener('input',onInput);
      await f.events.emit('stopped');
      if (mode==='chat changed') f.setChat('single','two');
      if (mode==='new input') control.value='新草稿';
      if (mode==='replaced control') {
        control=Object.assign(new EventTarget(),{value:''});
        control.addEventListener('input',onInput);
      }
      if(mode==='superseded') await f.events.emit('start','normal',{},false);
    });
    await f.events.emit('start',type,options,dry);
    const run=f.events.emit('commands',type,options,dry);
    if(dry)await run;
    else await assert.rejects(run,{name:'AbortError'});
    assert.deepEqual(observed,mode==='pending draft'?[['',true]]:[]);
    assert.equal(original.value,mode==='new input'?'新草稿':'');
  });
}

for (const version of ['1.18.0','1.19.0']) test(version+' a native old file taking the exact metadata object binds once without initializing account settings',async t=>{
  const f=await setupBridge(t,{version,legacy:false});
  await f.c.select('B'); await f.binding.awaitCurrent();
  await f.binding.setDefault(); await f.binding.awaitCurrent();
  const file=f.nativeFiles.get('single:two');
  delete file.integrity;
  file.untouched={nested:42};
  f.requests.length=0;
  f.setChat('single','two');
  const [{chat_metadata:header}]=await f.loadNative('single','two');
  // loadChat assigns the parsed metadata itself and adds a new integrity before CHAT_CHANGED.
  f.metadata.set('single:two',header); header.integrity='new-native-two';
  await f.changeChat('single','two'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.status,'ready',f.binding.state.error);
  assert.equal(f.binding.state.appliedName,'B');
  assert.deepEqual(f.requests.filter(q=>q.startsWith('/api/settings/')),[]);
  assert.equal(f.controls.settingsSaved,0);
  assert.equal(f.controls.metadataSaved.length,1);
  const stored=f.nativeFiles.get('single:two');
  assert.equal(stored.integrity,'new-native-two');
  assert.deepEqual(stored.untouched,{nested:42});
  assert.equal(stored[NS].presetBindingId,[...f.files.values()].find(item=>item.kind==='default').id);
  assert.equal(f.requests.filter(path=>path.includes('-default-')).length,1,'reuse the account default just read to create this chat binding');
  assert.equal(f.requests.filter(path=>path.includes('-preset-id-')).length,1,'do not re-fetch the same identity after its native metadata write');
  await f.c.select('A'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName,'A');
  assert.equal(f.controls.metadataSaved.length,1);
  assert.deepEqual(f.requests.filter(q=>q.startsWith('/api/settings/')),[]);
  f.setChat('single','one'); await f.loadNative(); await f.changeChat('single','one'); await f.binding.awaitCurrent();
  f.setChat('single','two');
  const [saved]=await f.loadNative('single','two');
  f.metadata.set('single:two',saved.chat_metadata);
  await f.changeChat('single','two'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName,'A');
});

for (const operation of ['choose', 'edit and save']) test('after connecting a different API while closed the bound picker can '+operation+' without a directory read',async t=>{
  const f=await setupBridge(t,{legacy:false});
  await f.c.prepareOpen(); f.c.cancelOpen();
  f.live.impersonation_prompt='native live parameter modified while closed';
  f.live.openai_model='qa-second';
  f.requests.length=0;
  await f.events.emit('settings'); await turn(); await f.binding.awaitCurrent();
  await f.c.prepareOpen();
  assert.equal(f.live.impersonation_prompt,'native live parameter modified while closed');
  assert.equal(f.binding.state.status,'ready');
  assert.ok(f.c.previewChoices()?.has('B') ?? true,'B must be enabled');
  assert.equal(f.c.state.snapshot?.name,'A');
  if(operation==='choose'){
    await f.c.select('B'); await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName,'B',f.c.state.error);
  }else{
    f.c.edit('custom'); f.c.draft({name:'QA after profile change'});
    await f.c.saveEdit(); await f.c.saveChanges(); await f.binding.awaitCurrent();
    assert.equal(f.records.get('A').prompts.find(x=>x.identifier==='custom').name,'QA after profile change',f.c.state.error);
  }
  assert.equal(f.c.state.error,'');
  assert.deepEqual(f.requests.filter(q=>q.startsWith('/api/settings/')),[]);
});

test('a changed loaded source stays a preview but can switch to another preset from the same chat',async t=>{
  const f=await setupBridge(t,{legacy:false});
  f.presets[f.names.A].future_top={thirdPartyCacheChange:true};
  f.requests.length=0; await f.c.prepareOpen();
  assert.equal(f.c.state.snapshot,null);
  assert.ok(f.c.previewChoices().has('B'));
  await f.c.select('B'); await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName,'B',f.c.state.error);
  assert.deepEqual(f.requests.filter(q=>q.startsWith('/api/settings/')),[]);
  assert.deepEqual(f.presets[f.names.A].future_top,{thirdPartyCacheChange:true});
});

function stallChatBridgeUpload(f) {
  const original = f.host.fetch;
  const ready = Promise.withResolvers();
  let stalled = false;
  f.host.fetch = async function (url,init) {
    if (new URL(url,'http://native-contract.invalid').pathname === '/api/files/upload'
      && JSON.parse(init.body).name.includes('-chat-')) {
      stalled = true;
      await ready.promise;
    }
    return original.call(this,url,init);
  };
  return { get stalled() { return stalled; }, release:ready.resolve };
}

for (const version of ['1.18.0','1.19.0']) {
  test(version+' sends immediately with the applied choice while a slow bridge receipt remains unconfirmed',async t => {
    const f=await setupBridge(t,{version});
    const upload=stallChatBridgeUpload(f);
    const selecting=f.c.select('B');
    const sent=f.generate();
    sent.catch(()=>{});
    try {
      await until(()=>upload.stalled);
      await until(()=>f.controls.sent.length===1);
      assert.deepEqual(f.controls.sent[0].prompts, f.records.get('B').prompts);
      assert.equal(f.binding.state.appliedName,'A', 'do not invent a stored receipt');
      assert.equal(f.c.presetSelection().name,'B');
      assert.ok(f.c.rows().length>0);
      const exported=await f.c.exportText();
      assert.equal(exported.name,'B');
      assert.deepEqual(JSON.parse(exported.text),f.records.get('B'));
    } finally { upload.release(); await selecting; await f.binding.awaitCurrent(); }
    await sent;
    assert.equal(f.binding.state.appliedName,'B');
    assert.equal(f.controls.sent.length,1);
  });
  for (const outcome of ['saved','stop','native stop','stop stream','native stop stream','chat','rejected']) {
    test(version+' preparing a send during bridge persistence respects '+outcome,async t=>{
      const f=await setupBridge(t,{version});
      const upload=stallChatBridgeUpload(f);
      const allow=Promise.withResolvers();
      let prepared=false;
      f.controls.prepareGate={get promise(){prepared=true;return allow.promise;}};
      const selecting=f.c.select('B');
      await until(()=>upload.stalled);
      const cancel=new AbortController();
      f.controls.generationStreaming=outcome.endsWith('stream');
      const sent=f.generate('normal',outcome.startsWith('native')?{}:{signal:cancel.signal});
      sent.catch(()=>{});
      try {
        await until(()=>prepared);
        if (outcome.startsWith('stop')) cancel.abort();
        if (outcome.startsWith('native stop')) f.host.SillyTavern.getContext().stopGeneration();
        if (outcome==='chat') await f.changeChat('single','two');
        if (outcome==='rejected') f.bridgeTest.rejectUpload=true;
        upload.release();
        await selecting; await f.binding.awaitCurrent().catch(()=>{});
      } finally {upload.release();allow.resolve();}
      if (outcome==='saved') {
        await sent;
        assert.equal(f.controls.sent.length,1);
        assert.deepEqual(f.controls.sent[0].prompts,f.records.get('B').prompts);
      } else {
        await sent.catch(()=>{});
        assert.equal(f.controls.sent.length,0);
        if(outcome==='rejected')assert.equal(f.live.preset_settings_openai,'A');
        if(outcome.includes('stop')){
          f.controls.generationStreaming=false;
          await f.generate();
          assert.equal(f.controls.sent.length,1);
          assert.deepEqual(f.controls.sent[0].prompts,f.records.get('B').prompts);
        }
      }
    });
  }
}

for(const version of ['1.18.0','1.19.0']){
  for(const ending of ['apply','back to first','many','remote winner','real chat change','native switch']){
    test(version+' repeat preset choice with one pending chat write: '+ending,async t=>{
      const f=await setupBridge(t,{version});
      await f.c.newPreset('C');await f.binding.awaitCurrent();
      assert.equal(f.live.preset_settings_openai,'C');
      await f.c.select('A');await f.binding.awaitCurrent();
      assert.equal(f.live.preset_settings_openai,'A');
      const upload=stallChatBridgeUpload(f);
      const writes=[];
      f.bridgeTest.beforeUpload=next=>{
        if(next.kind!=='chat')return next;
        writes.push(next);
        return ending==='remote winner' ? {...next,presetBindingId:f.idA,changeId:'23000000-0000-4000-8000-000000000088'}:next;
      };
      const start=f.c.select('B');
      const target=ending==='back to first'?'A':'C';
      try{
        await until(()=>upload.stalled);
        for(const name of (ending==='many'?Array.from({length:13},(_,i)=>i%2?'A':'C'):[target])){
          const later=f.c.select(name);
          await until(()=>f.live.preset_settings_openai===name&&f.c.presetSelection().name===name);
          await later;
          assert.equal((await f.c.exportText()).name,name);
          assert.equal(f.binding.state.appliedName,'A');
        }
        assert.equal(writes.length,0,'only the first write is in flight');
        if(ending==='real chat change') await f.changeChat('single','two');
        else if(ending==='native switch') await f.manual('A');
        else if(ending!=='remote winner'){
          await f.generate();
          assert.equal(f.controls.sent.length,1);
          assert.deepEqual(f.controls.sent[0].prompts, f.records.get(target).prompts);
        }
      } finally {
        upload.release();await start;await f.binding.awaitCurrent().catch(()=>{});
      }
      if(ending==='real chat change'||ending==='native switch'){
        assert.ok(!writes.some(x=>x.chatKey!==f.key&&x.presetBindingId===f.idB));
        assert.notEqual(f.live.preset_settings_openai,'C');
        assert.equal(f.controls.sent.length,0);
      }else{
        const winner=ending==='remote winner';
        assert.equal(f.live.preset_settings_openai,winner?'A':target);
        assert.equal(f.binding.state.appliedName,winner?'A':target);
        assert.equal(f.c.presetSelection().name,winner?'A':target);
        assert.equal(writes.length,winner?1:2);
        assert.equal(f.c.state.error,'');
      }
      assert.equal(f.c.state.busy,false);
    });
  }
}

for (const version of ['1.18.0','1.19.0']) for (const sameTarget of [true,false]) {
  test(version+' a draft is discarded when another chat loads its own '+(sameTarget?'A':'B')+' binding', async t=>{
    const f=await setupBridge(t,{version});
    const move=async chat=>{
      f.setChat('single',chat);
      await f.loadNative('single',chat);
      await f.changeChat('single',chat);
    };
    await move('two'); await f.binding.awaitCurrent();
    if(!sameTarget){await f.c.select('B');await f.binding.awaitCurrent();}
    await move('one'); await f.binding.awaitCurrent();await f.c.refreshAfterBinding();
    assert.equal(f.live.preset_settings_openai,'A');
    f.c.edit('custom');f.c.draft({name:'Draft stays on A'});
    const original=structuredClone(f.records.get('A')), b=structuredClone(f.records.get('B'));
    f.requests.length=0;
    await move('two');
    await f.generate();
    assert.equal(f.live.preset_settings_openai,sameTarget?'A':'B');
    assert.equal(f.controls.sent.length,1);
    assert.equal(f.c.state.dirty,false);assert.equal(f.c.state.draft,null);assert.equal(f.binding.state.status,'ready');
    assert.deepEqual(f.records.get('A'),original);assert.deepEqual(f.records.get('B'),b);
    assert.equal(f.requests.filter(path=>path==='/api/presets/save'||path==='/api/settings/get').length,0);
    f.c.cancelChanges();await f.binding.awaitCurrent();await f.c.refreshAfterBinding();
    assert.equal(f.c.state.snapshot.name,sameTarget?'A':'B');
    assert.equal(f.c.state.dirty,false);
    assert.deepEqual(f.records.get('A'),original);assert.deepEqual(f.records.get('B'),b);
  });
}

test('native picker changed to B while editing A can send B without overwriting either file', async t=>{
  const f=await setupBridge(t);
  f.c.edit('custom');f.c.draft({content:'private patch for A'});
  await f.manual('B');await f.binding.awaitCurrent();
  await f.generate();
  assert.equal(f.live.preset_settings_openai,'B');
  assert.equal(f.binding.state.appliedName,'B');
  assert.equal(f.controls.sent.length,1);
  assert.equal(f.c.state.snapshot.name,'A');
  assert.equal(f.c.state.draft.patch.content,'private patch for A');
  assert.doesNotMatch(JSON.stringify(f.controls.sent),/private patch/);
  assert.equal(f.requests.filter(path=>path==='/api/presets/save').length,0);
});

for(const scenario of ['already saved','changed source','save failed','stale save control']) {
 test('a new chat never inherits edits or a stale write: '+scenario,async t=>{
  const f=await setupBridge(t);
  const move=async name=>{f.setChat('single',name);await f.loadNative('single',name);await f.changeChat('single',name);await f.binding.awaitCurrent();};
  await move('two');await f.c.select('B');await f.binding.awaitCurrent();await move('one');await f.c.refreshAfterBinding();
  const a=structuredClone(f.records.get('A')),b=structuredClone(f.records.get('B'));
  f.c.edit('custom');f.c.draft({name:'Only change A'});await f.c.saveEdit();
  const before=f.host.fetch;let writes=0;
  f.host.fetch=async(url,init)=>{
    if(String(url).includes('/api/presets/save')){
      assert.equal(JSON.parse(init.body).name,'A');writes++;
      if(scenario==='save failed')return new Response('',{status:403});
    }
    return before(url,init);
  };
  if(scenario==='changed source'){
    f.presets[f.names.A].prompts[1].name='newer original';
    await f.c.saveChanges();assert(f.c.state.dirty);assert(f.c.state.error);assert.equal(writes,0);
    assert.equal(f.presets[f.names.A].prompts[1].name,'newer original');
  }
  if(scenario==='save failed'||scenario==='already saved'){
    await f.c.saveChanges();await f.binding.awaitCurrent();assert.equal(writes,1);
    assert.equal(f.c.state.dirty,scenario==='save failed');
    if(scenario==='save failed')assert(f.c.state.error);
  }
  const previous=writes;
  await move('two');await f.generate();await f.c.saveChanges();await f.generate();
  assert.equal(f.controls.sent.length,2);assert.equal(writes,previous);
  assert.equal(f.c.state.dirty,false);assert.equal(f.live.preset_settings_openai,'B');
  if(scenario==='already saved')assert.equal(f.records.get('A').prompts[1].name,'Only change A');
  else assert.deepEqual(f.records.get('A'),a);
  assert.deepEqual(f.records.get('B'),b);assert.doesNotMatch(JSON.stringify(f.controls.sent),/Only change A/);
 });
}

for(const kind of ['editor','confirmed edit','parameters','direct toggle']) {
 test('switching chat drops uncommitted '+kind+' before first send and never writes either file',async t=>{
  const f=await setupBridge(t);
  const move=async name=>{f.setChat('single',name);await f.loadNative('single',name);await f.changeChat('single',name);await f.binding.awaitCurrent();};
  await move('two');await f.c.select('B');await f.binding.awaitCurrent();
  await move('one');await f.c.refreshAfterBinding();
  const original=structuredClone([...f.records]);
  if(kind==='parameters'){f.c.editParameters();f.c.draftParameters({temperature:0.23});}
  else if(kind==='direct toggle')await f.c.toggle('custom');
  else{
   f.c.edit('custom');f.c.draft({content:'A-private-not-for-B'});
   if(kind==='confirmed edit')await f.c.saveEdit();
  }
  assert(f.c.state.dirty);
  f.requests.length=0;
  await move('two');
  assert.equal(f.live.preset_settings_openai,'B','must switch before the user has to send');
  assert.equal(f.binding.state.status,'ready');
  assert.equal(f.c.state.dirty,false);
  for (const k of ['draft','parametersDraft','pendingRaw','migrationDraft'])assert.equal(f.c.state[k],null,k);
  await f.c.saveChanges();await f.generate();
  assert.equal(f.controls.sent.length,1);
  assert.doesNotMatch(JSON.stringify(f.controls.sent),/A-private-not-for-B/);
  await move('one');await f.c.refreshAfterBinding();
  assert.equal(f.live.preset_settings_openai,'A');assert.equal(f.c.state.dirty,false);
  assert.deepEqual([...f.records],original);
  assert.equal(f.requests.filter(q=>q==='/api/presets/save'||q==='/api/settings/get').length,0);
 });
}

test('a verified chat rename does not discard an uncommitted edit', async t=>{
 const f=await setupBridge(t);
 f.c.edit('custom');f.c.draft({content:'still same chat'});
 const original=structuredClone([...f.records]);
 const pending=f.hostAdapter.nativeChatRenamePending;
 f.hostAdapter.nativeChatRenamePending=()=>f.current().filename==='two';
 const saved=structuredClone(f.nativeFiles.get('single:one'));
 f.nativeFiles.set('single:two',saved); f.nativeFiles.delete('single:one');
 f.metadata.set('single:two',structuredClone(saved));
 f.setChat('single','two');await f.loadNative('single','two');await f.changeChat('single','two');
 f.hostAdapter.nativeChatRenamePending=pending;
 await f.events.emit('chat-renamed',{avatarId:'synthetic.png',oldFileName:'one.jsonl',newFileName:'two.jsonl'});
 await f.binding.awaitCurrent();
 assert.equal(f.c.state.draft.patch.content,'still same chat');
 assert.deepEqual([...f.records],original);
 await f.changeChat('single','two');await f.binding.awaitCurrent();
 assert.equal(f.c.state.draft.patch.content,'still same chat');
 f.setChat('single','three');await f.loadNative('single','three');await f.changeChat('single','three');await f.binding.awaitCurrent();
 assert.equal(f.c.state.dirty,false);
});

test('a transient no-chat notification does not discard an edit until a different chat loads',async t=>{
 const f=await setupBridge(t);
 f.c.edit('custom');f.c.draft({content:'same after temporary unload'});
 await f.changeChat('none');await f.binding.awaitCurrent();
 assert.equal(f.c.state.draft.patch.content,'same after temporary unload');
 await f.changeChat('single','one');await f.binding.awaitCurrent();
 assert.equal(f.c.state.draft.patch.content,'same after temporary unload');
 await f.changeChat('none');await f.binding.awaitCurrent();
 f.setChat('group','one');await f.loadNative('group','one');await f.changeChat('group','one');await f.binding.awaitCurrent();
 assert.equal(f.c.state.dirty,false);assert.equal(f.c.state.draft,null);
 assert.equal(f.binding.state.chat.kind,'group');
});

// Native preset consent can reload this same chat inside PRESET_CHANGED.
// The intent still belongs to the drawer change, never to a different chat.
for(const version of ['1.18.0','1.19.0'])for(const reload of ['same','other','after']) {
  test(version+' native drawer consent reloading '+reload+' keeps only the selected chat target',async t=>{
    const f=await setupBridge(t,{version,legacy:false});
    let reloads=0;
    const consent=async payload=>{
      if(payload.name!=='B'||reloads)return;
      ++reloads;
      const chat=reload==='other'?'two':'one';
      f.setChat('single',chat);
      await f.loadNative('single',chat);
      await f.changeChat('single',chat);
    };
    if(reload==='after')f.events.on('changed',consent);
    else f.events.makeFirst('changed',consent);
    await f.manual('B');
    await f.binding.awaitCurrent();
    assert.equal(reloads,1);
    const target=reload==='other'?'A':'B';
    assert.equal(f.binding.state.appliedName,target,f.binding.state.error);
    assert.equal(f.binding.selectionSnapshot().name,target);
    await f.generate();
    assert.equal(f.controls.sent.length,1);
    assert.deepEqual(f.controls.sent[0].prompts,f.records.get(target).prompts);
    await f.changeChat('single','one');await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName,target);
  });
}

// Use the recorded native event contracts here. Other versions need a running host.
for (const {version} of require('./fixtures/st-binding-contracts.json').baselines) {
  for(const sameFile of [true,false]) test(version+' native reload at regex approval '+(sameFile?'keeps the dropdown selection':'does not rebind another file with the same name'),async t=>{
    const f=await setup(t,version,fixtureRuntimeSwitches);
    let reloads=0;
    f.events.makeFirst('changed',async payload=>{
      if(payload.name!=='B'||reloads)return;
      ++reloads;
      if(!sameFile) {
        f.metadata.get('single:one').integrity='different-id';
        f.files.get('single:one').integrity='different-id';
      }
      await f.changeChat('single','one');
    });
    await f.manual('B'); await f.binding.awaitCurrent();
    assert.equal(reloads,1);
    assert.equal(f.binding.state.appliedName,sameFile?'B':'A',f.binding.state.error);
    await f.generate();
    assert.equal(f.controls.sent.length,1);
    assert.deepEqual(f.controls.sent[0].prompts,f.records.get(sameFile?'B':'A').prompts);
  });
}

// ST snapshots its event listeners before the first callback. Two grants in
// one selection can both reload the current chat before our PRESET_CHANGED.
for(const version of ['1.18.0','1.19.0']) {
  test(version+' double consent reloading inside native completion releases the current wait',async t=>{
    const f=await setupBridge(t,{version,legacy:false});
    const listeners=f.events.count('changed');
    let reloads=0;
    f.events.makeFirst('changed',async payload=>{
      if(payload.name!=='B'||reloads)return;
      for (let i=0;i<2;i++){
        await f.changeChat('single','one');
        ++reloads;
        await turn(); await turn();
      }
    });
    await f.manual('B');
    await until(()=>f.binding.state.status!=='reconciling');
    assert.equal(f.binding.state.appliedName,'B',f.binding.state.error);
    assert.equal(f.events.count('changed'),listeners+1);
    assert.equal(reloads,2);
    await f.generate();
    assert.equal(f.controls.sent.length,1);
    assert.deepEqual(f.controls.sent[0].prompts,f.records.get('B').prompts);
  });
}

for(const same of [false,true]) test('a chat change during a pending editor reload '+(same?'keeps a same-chat draft':'abandons unsaved changes and immediately applies B'),async t=>{
  const f=await setupBridge(t);
  const move=async name=>{f.setChat('single',name);await f.loadNative('single',name);await f.changeChat('single',name);};
  await move('two');await f.binding.awaitCurrent();await f.c.select('B');await f.binding.awaitCurrent();
  await move('one');await f.binding.awaitCurrent();await f.c.refreshAfterBinding();
  const original=structuredClone([...f.records]);
  f.c.edit('custom');f.c.draft({content:'draft during a refresh'});
  const {deferred}=require('./helpers/st-native-host.cjs');
  const entered=deferred(),release=deferred();
  t.after(()=>release.resolve());
  const read=f.binding.adapter.readForReload;
  let signal;
  f.binding.adapter.readForReload=async scope=>{
    signal=scope.signal;
    entered.resolve();
    await release.promise;
    signal.throwIfAborted();
    return read(scope);
  };
  f.requests.length=0;
  const reload=f.c.reload();
  await Promise.race([entered.promise,reload]);
  assert(signal);assert(f.c.state.busy);
  await move(same?'one':'two');
  assert(signal.aborted);
  if(!same){
    await f.binding.awaitCurrent();
    assert.equal(f.c.state.busy,false);
    assert.equal(f.live.preset_settings_openai,'B','old request must not hold B');
    await f.generate();
    assert.equal(f.controls.sent.length,1);
    assert.doesNotMatch(JSON.stringify(f.controls.sent),/draft during a refresh/);
  }
  release.resolve();
  await reload;await f.binding.awaitCurrent();
  assert.equal(f.c.state.busy,false);
  if(same){
    assert.equal(f.c.state.draft.patch.content,'draft during a refresh');
    assert(f.c.state.dirty);
  }else{
    assert.equal(f.c.state.draft,null);
    assert.equal(f.c.state.dirty,false);
    assert.equal(f.c.state.error,'');
    assert.equal(f.live.preset_settings_openai,'B');
    assert.equal(f.binding.state.status,'ready');
    assert.equal(f.controls.sent.length,1);
  }
  assert.deepEqual([...f.records],original);
  assert.equal(f.requests.filter(q=>q==='/api/presets/save'||q==='/api/settings/get').length,0);
});

for(const version of ['1.18.0','1.19.0']) {
  test(version+' reads a binding and default in parallel and resolves each distinct preset once',async t=>{
    const f=await setupBridge(t,{version});
    const bridge=createBindingBridgeSession(f.host,f.hostAdapter,()=>f.host.SillyTavern.getContext().getRequestHeaders());
    const scope={signal:new AbortController().signal,isCurrent:()=>true};
    f.requests.length=0;
    const one=await bridge.load(scope);
    assert.equal(one.target.name,'A');assert.equal(f.requests.filter(s=>s.includes('-preset-id-')).length,1);
    await f.c.select('B');await f.binding.awaitCurrent();
    const original=f.host.fetch, reads=[];
    let releaseChat,releasePreset;
    const waitChat=new Promise(resolve=>{releaseChat=resolve;});
    const waitPreset=new Promise(resolve=>{releasePreset=resolve;});
    f.host.fetch=async (url,init)=>{
      const name=String(url).split('miemie-preset-binding-')[1]?.split(/-[a-f0-9]{64}/)[0];
      if(!name)return original(url,init);
      reads.push(name);
      if(name==='chat')await waitChat;
      if(name==='preset-id')await waitPreset;
      return original(url,init);
    };
    const loaded=bridge.load(scope);
    let before,second;
    try{
      await new Promise(resolve=>setImmediate(resolve));before=[...reads];
      releaseChat();
      await new Promise(resolve=>setImmediate(resolve));second=reads.slice(before.length);
    }finally{releaseChat();releasePreset();}
    const result=await loaded; f.host.fetch=original;
    assert.deepEqual(before.sort(),['chat','default']);
    assert.deepEqual(second,['preset-id','preset-id']);
    assert.equal(result.defaultPreset.name,'A');assert.equal(result.target.name,'B');
    assert.deepEqual(reads.sort(),['chat','default','preset-id','preset-id']);
    f.requests.length=0;
    const refresh=await bridge.readSelection(one,scope);
    assert.equal(refresh.target.name,'B');
    assert.equal(f.requests.filter(path=>path.includes('-chat-')).length,1,'already verified changed relation is not fetched twice');
    assert(!f.requests.includes('/api/settings/get'));
  });
}

for (const version of ['1.18.0','1.19.0']) for(const action of ['runtime','file','default','switch','collision']) {
  test(version+' new import isolates the old preset from the new destination: '+action,async t=>{
    const f=await setupBridge(t,{version});
    const target='QA imported with current connection';
    const old=structuredClone(f.records.get('A')),raw=structuredClone(f.records.get('B'));
    const accountFile=bindingBridgeFilename(f.host,'default','account');
    const uploaded=()=>f.controls.http.filter(request=>request.pathname==='/api/presets/save').length;
    const previous=f.host.fetch;
    let delayed,waiting;
    if(action==='runtime') {
      f.live.stream_openai=!f.live.stream_openai;
      f.live.function_calling=!f.live.function_calling;
      f.live.impersonation_prompt='native temporarily changed';
    }
    if(action==='file')f.records.get('A').impersonation_prompt='A changed on a second device';
    if(action==='default')f.files.set(accountFile,{schemaVersion:3,kind:'default',id:f.idB});
    if(action==='collision')f.records.set(target,structuredClone(old));
    if(action==='switch') {
      waiting=new Promise(resolve=>{
        f.host.fetch=async (url,init)=>{
          const response=await previous(url,init);
          if(!delayed&&new URL(url,'http://native-contract.invalid').pathname==='/api/settings/get'&&f.records.has(target))
            await new Promise(done=>{delayed=done;resolve();});
          return response;
        };
      });
    }
    f.requests.length=0;
    const run=f.c.importText(target,JSON.stringify(raw),[],action==='switch'?undefined:{onStage(){}});
    if(waiting){
      await waiting;f.setChat('single','two');await f.loadNative('single','two');
      await f.changeChat('single','two');delayed();
    }
    await run;await f.binding.awaitCurrent();
    if(action==='collision'){
      assert.equal(uploaded(),0);
      assert.deepEqual(f.records.get(target),old);assert.equal(f.live.preset_settings_openai,'A');
      assert.match(f.c.state.error,/同名/);return;
    }
    if(action==='switch'){
      assert.equal(uploaded(),1);
      assert.equal(f.live.preset_settings_openai,'A');assert.equal(f.binding.state.chat.key,JSON.stringify(['single','synthetic.png','two']));
      assert.equal([...f.files.values()].some(item=>item.kind==='chat'&&JSON.parse(item.chatKey)[2]==='two'&&item.presetBindingId!==f.idA),false);
      return;
    }
    assert.equal(f.c.state.error,'');
    assert.equal(uploaded(),1);
    assert.equal(f.live.preset_settings_openai,target);
    assert.equal(f.binding.state.appliedName,target);
    if(action==='default')assert.equal(f.files.get(accountFile).id,f.idB);
    if(action==='file')old.impersonation_prompt='A changed on a second device';
    assert.deepEqual(f.records.get('A'),old);
    await f.generate();assert.equal(f.controls.sent.length,1);
  });
}

for(const version of ['1.18.0','1.19.0']){
 test(version+' live stream and tool switches cannot block a separate new preset or its first message',async t=>{
    const switches = { function_calling: true, stream_openai: true };
    const f = await setup(t, version, host => fixtureRuntimeSwitches(host, switches));
    f.events.makeFirst('changed', () => Object.assign(f.live, switches));
    await f.controller.prepareOpen();await f.settle();
    await f.controller.select('B');await f.settle();
    const savedA=structuredClone(f.records.get('A')), savedB=structuredClone(f.records.get('B'));
    const name='New from normal picker';
    await f.controller.newPreset(name);
    const error=f.controller.state.error;
    await f.settle();
    assert.deepEqual(f.controls.http.filter(r=>r.pathname==='/api/presets/save').map(r=>r.body.name),[name]);
    assert.deepEqual(f.records.get('A'),savedA);
    assert.deepEqual(f.records.get('B'),savedB);
    assert.equal(error,'');
    assert.equal(f.binding.state.targetName,name);
    assert.equal(f.controller.presetSelection().name,name);
    await f.generate();assert.equal(f.controls.sent.length,1);
    assert.deepEqual(f.controls.sent[0].prompts,f.records.get(name).prompts);
    assert.equal(f.live.stream_openai,true);
    assert.equal(f.live.function_calling,true);
 });
}

for (const version of ['1.18.0','1.19.0']) for(const action of ['normal','switch']) {
  test(version+' creating the first native preset with an empty picker: '+action,async t=>{
    let raw;
    const f=await setup(t,version,f=>{
      raw=structuredClone(f.records.get('B'));
      f.records.clear();
      for(const name of Object.keys(f.names))delete f.names[name];
      f.presets.length=0;
      f.vmContext.$('#settings_preset_openai').find('option').remove();
    });
    assert.equal(f.binding.state.status,'ready',f.binding.state.error);
    assert.equal(f.native.manager.getSelectedPresetName()??'','');
    assert.deepEqual([...f.controller.state.snapshot.names],[]);
    const target='New in empty directory';
    const previous=f.host.fetch;let release;
    f.host.fetch=async(url,init)=>{
      const response=await previous(url,init);
      if(!release&&new URL(url,'http://native-contract.invalid').pathname==='/api/settings/get'&&f.records.has(target))
        await new Promise(done=>{release=done;});
      return response;
    };
    const run=f.controller.importText(target,JSON.stringify(raw));
    await until(()=>release||!f.controller.state.busy);
    assert(release,f.controller.state.error);
    if(action==='switch')await f.changeChat('single','two');
    release();await run;await f.binding.awaitCurrent();
    assert.equal(f.controls.http.filter(q=>q.pathname==='/api/presets/save').length,1);
    assert(f.records.has(target));
    if(action==='switch'){
      assert.equal(f.binding.state.chat.filename,'two');
      assert.equal(f.native.manager.getSelectedPresetName()??'','');
      assert(!f.files.get('single:two')[NS]);
    }else{
      assert.equal(f.controller.state.error,'');
      assert.equal(f.native.manager.getSelectedPresetName(),target);
      await f.generate();assert.equal(f.controls.sent.length,1);
    }
  });
}

for(const source of ['legacy file','new template']) {
  test('first preset preparation stays with original chat: '+source,async t=>{
    const f=await setupBridge(t);
    const name='Should not be applied to the next chat';
    let release;
    const load=async()=>{await new Promise(resolve=>{release=resolve;});return structuredClone(f.records.get('B'));};
    f.binding.adapter.prepareImport=load;
    f.binding.adapter.readDefaultPreset=load;
    const result=source==='legacy file'?f.c.importText(name,JSON.stringify(f.records.get('B'))):f.c.newPreset(name);
    await until(()=>release);
    await f.changeChat('single','two');
    release();await result;await f.binding.awaitCurrent();
    assert.equal(f.binding.state.chat.filename,'two');
    assert.equal(f.controls.http.filter(q=>q.pathname==='/api/presets/save').length,0);
    assert(!f.records.has(name));assert.equal(f.native.manager.getSelectedPresetName(),'A');
    assert(![...f.files.values()].some(item=>item.kind==='chat'&&JSON.parse(item.chatKey)[2]==='two'&&item.presetBindingId!==f.idA));
  });
}

test('queued preset creation cannot transfer its destination to a different conversation',async t=>{
  const f=await setupBridge(t);
  const name='Post switch destination';
  const writing=f.binding.adapter.create(f.c.state.snapshot,name,structuredClone(f.records.get('B')));
  const changing=f.changeChat('single','two');
  await assert.rejects(writing,/聊天|对话/);
  await changing;await f.binding.awaitCurrent();
  assert.equal(f.controls.http.filter(q=>q.pathname==='/api/presets/save').length,0);
  assert(!f.records.has(name));assert.equal(f.native.manager.getSelectedPresetName(),'A');
});

for(const version of ['1.18.0','1.19.0'])for(const bridge of [true,false]){
  test(version+' post-delete directory receipt also covers binding selection '+(bridge?'bridge':'legacy'),async t=>{
    const f=bridge?await setupBridge(t,{version}):await setup(t,version);
    const c=f.c||f.controller;
    const transport=f.host.fetch, log=[];
    f.host.fetch=async(url,init)=>{
      const endpoint=new URL(url,'http://native-contract.invalid').pathname;
      if(endpoint==='/api/settings/get')log.push(f.records.has('A')?'before':'after');
      return transport(url,init);
    };
    const initial=f.controls.settingsSaved;
    const previous=structuredClone(f.records.get('B'));
    await c.deletePreset();await f.binding.awaitCurrent();
    assert.equal(c.state.error,'');assert.equal(f.binding.state.appliedName,'B');
    assert.equal(f.binding.state.defaultName,'B');
    assert.deepEqual(f.records.get('B'),previous);
    assert(!f.records.has('A'));
    assert.equal(f.controls.settingsSaved-initial,bridge?0:1);
    // A check before switching, a final check after native hooks,
    // the actual delete, its confirmation and (only for legacy) the binding write confirmation.
    assert.equal(f.controls.http.filter(q=>q.pathname==='/api/presets/delete').length,1);
    assert.deepEqual(log,['before','before','after',...(bridge?[]:['after'])]);
    await f.generate();assert.equal(f.controls.sent.length,1);
  });
}

for (const version of ['1.18.0','1.19.0']) test(version+' unbound API changes leave the edited file and current route independent', async t=>{
  const f=await setupBridge(t,{version,unbound:true});
  await f.c.prepareOpen();
  const other=structuredClone(f.records.get('B'));
  f.c.edit('custom'); f.c.draft({name:'API-independent text'}); await f.c.saveEdit();
  f.requests.length=0;
  f.live.custom_url='https://only-live.invalid/v1';
  f.live.custom_model='only-live-name';
  await f.events.emit('settings'); await turn();
  await f.c.saveChanges();await f.binding.awaitCurrent();
  assert.equal(f.c.state.error,'');
  assert.equal(f.c.state.dirty,false);
  assert.equal(f.records.get('A').prompts.find(p=>p.identifier==='custom').name,'API-independent text');
  assert(!JSON.stringify(f.records.get('A')).includes('only-live'));
  assert.deepEqual(f.records.get('B'),other);
  assert.equal(f.live.custom_url,'https://only-live.invalid/v1');
  assert.equal(f.live.custom_model,'only-live-name');
  await f.generate();
  assert.equal(f.controls.sent.length,1);
  assert.equal(f.requests.filter(x=>x==='/api/presets/save').length,1);
  assert(!f.requests.includes('/api/settings/get'));
});

for(const version of ['1.18.0','1.19.0']) for(const when of ['preview','editor','saved locally']) {
  test(version+' bridge visible settings during unbound '+when+' keep loaded view without refetching',async t=>{
    const f=await setupBridge(t,{version});
    f.live.bind_preset_to_connection=false;
    f.requests.length=0;
    await f.c.prepareOpen();
    if(when!=='preview') f.c.edit('custom');
    if(when==='saved locally'){f.c.draft({name:'Kept-local'});await f.c.saveEdit();}
    await f.events.emit('settings');await turn();
    assert.deepEqual(f.requests.filter(x=>x==='/api/settings/get'),[]);
    assert.equal(f.c.state.conflict,false);
    assert.equal(f.c.state.error,'');
    if(when==='editor')assert(f.c.state.draft);
    if(when==='saved locally')assert(f.c.state.dirty);
  });
}

for (const when of ['preview','editor']) {
  test('native metadata binding without the optional bridge keeps an unchanged '+when+' in memory',async t=>{
    const f=await setup(t,'1.18.0',fixtureRuntimeSwitches);
    assert(!f.binding.usesBindingBridge);
    f.live.bind_preset_to_connection=false;
    await f.controller.prepareOpen();
    if(when==='editor')f.controller.edit('custom');
    f.controls.http.length=0;
    await f.events.emit('settings');await turn();
    assert.equal(f.controls.http.filter(x=>x.pathname==='/api/settings/get').length,0);
    assert(!f.controller.state.conflict);
    if(when==='editor')assert(f.controller.state.draft);
  });
}

for (const version of ['1.18.0', '1.19.0']) test(version + ' keep the native choice when live parameters change during its bridge read', async t => {
  const f = await setupBridge(t, { version });
  await f.manual('B'); await f.binding.awaitCurrent();
  await f.manual('A'); await f.binding.awaitCurrent();
  f.requests.length = 0;
  let changed = false;
  f.bridgeTest.onRead = path => {
    if (!changed && path.includes('binding-preset-name-')) {
      changed = true;
      f.live.temp_openai = 0.321;
      f.live.custom_model = 'player-chosen-live-model';
    }
  };
  await f.manual('B'); await f.binding.awaitCurrent();
  assert.equal(changed, true);
  assert.equal(f.binding.state.appliedName, 'B', f.binding.state.error);
  assert.equal(f.live.temp_openai, 0.321);
  assert.equal(f.live.custom_model, 'player-chosen-live-model');
  assert.equal([...f.files.values()].find(x=>x.kind==='chat').presetBindingId, f.idB);
  assert.equal(f.requests.filter(p=>p==='/api/files/upload').length,1);
  assert.equal(f.requests.filter(p=>p.startsWith('/api/settings/')).length,0);
});

for (const version of ['1.18.0', '1.19.0']) test(version + ' keep the last native choice when an earlier bridge receipt is pending', async t => {
  const f = await setupBridge(t, { version });
  await f.manual('B'); await f.binding.awaitCurrent();
  f.requests.length = 0;
  let release;
  f.bridgeTest.receipt = async next => {
    if (next.kind === 'chat' && next.presetBindingId === f.idA)
      await new Promise(resolve => { release = resolve; });
  };
  await f.manual('A');
  await until(() => release);
  try {
    await f.manual('B');
    f.live.temp_openai = 0.321;
    f.live.custom_model = 'live-B';
  } finally { release(); }
  await f.binding.awaitCurrent();
  assert.equal(f.binding.state.appliedName, 'B', f.binding.state.error);
  assert.equal(f.live.temp_openai, 0.321);
  assert.equal(f.live.custom_model, 'live-B');
  assert.equal([...f.files.values()].find(x=>x.kind==='chat').presetBindingId, f.idB);
  assert.equal(f.requests.filter(p=>p==='/api/files/upload').length,2);
  assert.equal(f.requests.filter(p=>p==='/api/settings/get').length,0);
});

for (const version of ['1.18.0', '1.19.0']) for (const withBridge of [false, true])
test(version+' binding confirmation after a live edit refreshes the view from the current loaded preset, bridge='+withBridge, async t => {
  const f = withBridge ? await setupBridge(t, { version }) : await setup(t,version,fixtureRuntimeSwitches);
  const controller = withBridge ? f.c : f.controller;
  const initial = f.binding.selectionSnapshot();
  assert.equal(initial.name, 'A');
  const fetch = f.host.fetch;
  let reads = 0;
  f.host.fetch = (url, init) => {
    if (new URL(url, 'http://native-contract.invalid').pathname === '/api/settings/get') ++reads;
    return fetch(url, init);
  };
  await controller.prepareOpen();
  f.live.temp_openai = 0.321;
  f.live.custom_model = 'player-chosen-live-model';
  await controller.refreshAfterBinding();
  assert.equal(reads,0);
  assert.equal(controller.state.error, '');
  assert.equal(controller.state.snapshot.name, initial.name);
  assert.deepEqual(controller.state.snapshot.raw, initial.raw);
  assert.equal(f.live.temp_openai,0.321);
  assert.equal(f.live.custom_model, 'player-chosen-live-model');
});

for (const version of ['1.18.0', '1.19.0']) {
  test(version + ' delayed native choice receipt is discarded on a real chat switch', async t => {
    const f = await setupBridge(t, { version });
    async function enter(name) {
      f.setChat('single', name);
      await f.loadNative('single',name);
      await f.changeChat('single', name);
    }
    await enter('two'); await f.binding.awaitCurrent();
    await f.manual('B'); await f.binding.awaitCurrent();
    await enter('one'); await f.binding.awaitCurrent();
    await f.manual('B'); await f.binding.awaitCurrent();
    f.requests.length=0;
    let release, sent;
    f.bridgeTest.receipt=async(next, signal) => {
      if(next.kind==='chat'&&next.chatKey===f.key) {
        sent=signal;
        await new Promise(ok=>{release=ok;});
      }
    };
    await f.manual('A');await until(()=>release);
    try {
      await enter('two');
      await until(()=>sent.aborted);
      await f.binding.awaitCurrent();
      assert.equal(f.live.preset_settings_openai,'B', f.binding.state.error);
    } finally {release();}
    await turn(); await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName,'B', f.binding.state.error);
    assert.equal([...f.files.values()].find(x=>x.kind==='chat'&&x.chatKey!==f.key).presetBindingId,f.idB);
    assert.equal(f.requests.filter(p=>p==='/api/files/upload').length,1);
    await enter('one');await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName,'A', f.binding.state.error);
  });
  test(version + ' keep the last default native choice while the earlier default receipt is pending', async t => {
    const f = await setupBridge(t, { version });
    await f.changeChat('none'); await f.binding.awaitCurrent();
    await f.manual('B');await f.binding.awaitCurrent();
    f.requests.length=0;
    let release;
    f.bridgeTest.receipt=async next=>{
      if(next.kind==='default'&&!release)await new Promise(ok=>{release=ok;});
    };
    await f.manual('A');await until(()=>release);
    try {await f.manual('B');}finally{release();}
    await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName,'B', f.binding.state.error);
    assert.equal([...f.files.values()].find(x=>x.kind==='default').id, f.idB);
    assert.equal(f.requests.filter(p=>p==='/api/files/upload').length,2);
  });
}

for (const version of ['1.18.0', '1.19.0']) {
  for (const outcome of ['during', 'accepted','stopped','chat','reselected','same-name-other-chat']) {
    test(version+' native drawer send while the chat bridge is saving, '+outcome,async t=>{
      const f=await setupBridge(t,{version});
      if (outcome==='same-name-other-chat') {
        f.setChat('single','two'); await f.loadNative('single','two'); await f.changeChat('single','two'); await f.binding.awaitCurrent();
        await f.manual('B'); await f.binding.awaitCurrent();
        f.setChat('single','one'); await f.loadNative(); await f.changeChat('single','one'); await f.binding.awaitCurrent();
      }
      const upload=stallChatBridgeUpload(f);
      await f.manual('B');
      await until(()=>upload.stalled);
      const prep=Promise.withResolvers();
      let reached=false;
      if(outcome!=='during')f.controls.prepareGate={get promise(){reached=true;return prep.promise;}};
      const controller=new AbortController();
      const sending=f.generate('normal',{signal:controller.signal});sending.catch(()=>{});
      try {
        if(outcome==='during'){
          await until(()=>f.controls.sent.length===1);
          assert.equal(f.binding.state.appliedName,'A','do not claim a saved binding');
        }else{
          await until(()=>reached);
          if(outcome==='stopped')controller.abort();
          if(outcome==='chat'||outcome==='same-name-other-chat'){
            f.setChat('single','two');await f.loadNative('single','two');await f.changeChat('single','two');
          }
          if(outcome==='reselected')await f.manual('A');
          upload.release();await f.binding.awaitCurrent();
        }
      } finally{upload.release();prep.resolve();await f.binding.awaitCurrent();}
      if(outcome==='accepted'||outcome==='during'){
        await sending;
        assert.equal(f.controls.sent.length,1);
        assert.deepEqual(f.controls.sent[0].prompts,f.records.get('B').prompts);
        assert.equal(f.binding.state.appliedName,'B',f.binding.state.error);
      }else{
        await sending.catch(()=>{});
        assert.equal(f.controls.sent.length,0);
      }
    });
  }
}

for(const version of ['1.18.0','1.19.0']) {
  test(version+' a concurrent third binding wins over a newer local native click made before observing the other device',async t=>{
    const f=await setupBridge(t,{version});
    await f.c.newPreset('C'); await f.binding.awaitCurrent();
    const idC=[...f.files.values()].find(x=>x.kind==='preset-id'&&x.name==='C').id;
    await f.manual('B'); await f.binding.awaitCurrent();
    const address=[...f.files].find(([,x])=>x.kind==='chat')[0];
    f.requests.length=0;
    let release;
    f.bridgeTest.receipt=async next=>{
      if(next.kind==='chat'&&!release)await new Promise(ok=>{release=ok;});
    };
    await f.manual('A');await until(()=>release);
    try {
      await f.manual('B');
      f.files.set(address,{...f.files.get(address),presetBindingId:idC,changeId:'23000000-0000-4000-8000-000000000099'});
    }finally{release();}
    await f.binding.awaitCurrent();
    assert.equal(f.files.get(address).presetBindingId,idC);
    assert.equal(f.binding.state.appliedName,'C',f.binding.state.error);
    assert.equal(f.live.preset_settings_openai,'C');
    assert.equal(f.requests.filter(p=>p==='/api/files/upload').length,1);
  });
}

for (const version of ['1.18.0','1.19.0']) {
  test(version+' sending the new native choice does not wait for the earlier receipt or repeat either write',async t=>{
    const f=await setupBridge(t,{version});
    await f.manual('B');await f.binding.awaitCurrent();
    f.requests.length=0;
    const first=Promise.withResolvers(), second=Promise.withResolvers();
    const writes=[];
    f.bridgeTest.receipt=async next=>{
      if(next.kind!=='chat')return;
      writes.push(next.presetBindingId);
      await (writes.length===1?first:second).promise;
    };
    await f.manual('A');await until(()=>writes.length===1);
    await f.manual('B');
    const prep=Promise.withResolvers();
    let reached=false;
    f.controls.prepareGate={get promise(){reached=true;return prep.promise;}};
    const sending=f.generate();sending.catch(()=>{});
    try{
      await until(()=>reached);
      first.resolve();await until(()=>writes.length===2);
      prep.resolve();
      await until(()=>f.controls.sent.length===1);
      assert.deepEqual(f.controls.sent[0].prompts,f.records.get('B').prompts);
    }finally{first.resolve();second.resolve();prep.resolve();await f.binding.awaitCurrent();}
    await sending;
    assert.deepEqual(writes,[f.idA,f.idB]);
    assert.equal(f.binding.state.appliedName,'B',f.binding.state.error);
    assert.equal(f.requests.filter(x=>x==='/api/settings/get').length,0);
  });
  test(version+' a live B send while editing A keeps the persisted target separate until receipt',async t=>{
    const f=await setupBridge(t,{version});
    f.c.edit('custom');f.c.draft({content:'private patch for A'});
    const upload=stallChatBridgeUpload(f);
    await f.manual('B');await f.binding.awaitCurrent();
    const sent=f.generate();sent.catch(()=>{});
    try {
      await until(()=>upload.stalled && f.controls.sent.length===1);
      assert.equal(f.binding.state.targetName,'A');
      assert.equal(f.binding.state.appliedName,'B');
      assert.equal(f.c.state.draft.patch.content,'private patch for A');
      assert.doesNotMatch(JSON.stringify(f.controls.sent),/private patch/);
    }finally{upload.release();await f.binding.awaitCurrent();}
    await sent;
    assert.equal(f.binding.state.targetName,'B');
    assert.equal(f.c.state.snapshot.name,'A');
    assert.equal(f.requests.filter(x=>x==='/api/presets/save').length,0);
  });
}

for(const version of ['1.18.0','1.19.0']) {
  test(version+' switching an established chat starts locally and verifies its sidecar only at write and receipt', async t=>{
    const f=await setupBridge(t,{version});
    await f.c.select('B');await f.binding.awaitCurrent();
    await f.c.select('A');await f.binding.awaitCurrent();
    const [file]=[...f.files].find(([,x])=>x.kind==='chat');
    assert.equal(f.files.get(file).presetBindingId,f.idA);
    f.requests.length=0;
    const namesAtRead=[];
    f.bridgeTest.onRead=path=>{if(path==='/user/files/'+file)namesAtRead.push(f.live.preset_settings_openai);};
    await f.c.select('B'); await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName,'B');
    assert.equal(f.files.get(file).presetBindingId,f.idB);
    assert.deepEqual(namesAtRead,['B','B']);
    assert.deepEqual(f.requests.filter(x=>x.startsWith('/api/')),['/api/files/upload']);
  });
}

for(const version of ['1.18.0','1.19.0']) {
  test(version+' a verified chat still observes a remote C before writing a local B and never posts stale data',async t=>{
    const f=await setupBridge(t,{version});
    await f.c.newPreset('C'); await f.binding.awaitCurrent();
    const idC=[...f.files.values()].find(x=>x.kind==='preset-id'&&x.name==='C').id;
    await f.c.select('B'); await f.binding.awaitCurrent();
    await f.c.select('A'); await f.binding.awaitCurrent();
    const [address,prior]=[...f.files].find(([,x])=>x.kind==='chat');
    f.requests.length=0;
    const remote={...prior,presetBindingId:idC,changeId:'23000000-0000-4000-8000-000000000099'};
    f.files.set(address,remote);
    await f.c.select('B'); await f.binding.awaitCurrent();
    assert.deepEqual(f.files.get(address),remote);
    assert.equal(f.binding.state.appliedName,'C',f.binding.state.error);
    assert.equal(f.c.state.snapshot?.name,'C',f.c.state.error);
    assert.doesNotMatch(f.c.state.error,/重新读取|再试/);
    assert.equal(f.live.preset_settings_openai,'C');
    assert.deepEqual(f.requests.filter(p=>p.startsWith('/api/')),[]);
  });
}

async function immediateNativeWriter(t, version, kind) {
  const f = await bindingNativeHost('1.18.0');
  f.host.TavernHelper.getTavernVersion = () => version;
  f.setChat(kind, 'one');
  const read = f.host.SillyTavern.getContext, writes = [], rows = [{ mes: 'one' }];
  const current = () => kind + ':' + read().chatId;
  const record = async (...args) => {
    const c = read();
    writes.push([current(),rows.map(r=>r.mes),args]);
    f.files.set(current(), structuredClone(c.chatMetadata));
  };
  const main = { isChatSaving: false, saveChat: record, get chat(){return rows;},
    get chat_metadata(){return read().chatMetadata;} };
  const group = { saveGroupChat: record, editGroup: record };
  f.host.Function = () => async url => new URL(url).pathname === '/script.js' ? main : group;
  f.host.SillyTavern.getContext = () => ({ ...read(), chat: rows, getCurrentChatId: ()=>read().chatId,
    saveMetadata: async () => { await turn(); await record('delayed'); } });
  const fetch = f.host.fetch;
  f.host.fetch = async (url,init) => new URL(url).pathname === '/api/groups/all'
    ? {ok:true,json:async()=>[{id:'group-1',chats:['one','two'],chat_id:read().chatId,chat_metadata:f.files.get(current())}]}
    : fetch(url,init);
  const binding = createBindingHost(f.host);
  t.after(() => { binding.dispose(); f.cleanup(); });
  const target = binding.currentChat().identity;
  const next = { schemaVersion:2, presetBindingId:'23000000-0000-4000-8000-000000000003', chatKey:target.key };
  const switchBeforeEvent = () => { rows.length = 0; f.setChat(kind,'two'); };
  return { f, main, binding, target, next, writes, switchBeforeEvent, rows };
}

for (const v of ['1.14.0','1.15.0','1.16.0','1.17.0','1.18.0','1.19.0']) for (const k of ['single','group']) {
  test('rapid switch saves only the original native snapshot ' + v + ' ' + k, async t => {
    const { binding, target, next, writes, switchBeforeEvent, f } = await immediateNativeWriter(t,v,k);
    const action = binding.writeChat(target,undefined,next).catch(()=>{});
    await until(()=>f.metadata.get(k+':one')[NS]);
    switchBeforeEvent();
    await action;
    assert.equal(writes.length,1);
    assert.deepEqual(writes[0].slice(0,2),[k+':one',['one']]);
    assert.deepEqual(writes[0][2],k==='single' ? [] : v==='1.14.0' ? ['group-1', true, false] : ['group-1',false]);
    assert.deepEqual(f.files.get(k+':one')[NS],next);
    assert.equal(f.files.get(k+':two')[NS],undefined);
  });
}

test('rapid switch while the native writer is busy never submits to the new target',async t=>{
  const { binding, target, main, next, writes, switchBeforeEvent, f } = await immediateNativeWriter(t,'1.17.0','single');
  main.isChatSaving=true;
  const action = binding.writeChat(target,undefined,next).then(()=>null,e=>e);
  await turn(); switchBeforeEvent(); main.isChatSaving=false;
  assert.ok(await action);
  assert.equal(writes.length,0);
  assert.equal(f.metadata.get('single:one')[NS],undefined);
});
test('rapid switch may clear history before the filename changes',async t=>{
  const { binding, target, main, next, writes, rows } = await immediateNativeWriter(t,'1.17.0','single');
  main.isChatSaving=true;
  const action = binding.writeChat(target,undefined,next).then(()=>null,e=>e);
  await turn(); rows.length=0; main.isChatSaving=false;
  assert.ok(await action);
  assert.equal(writes.length,0);
});

test('rapid switch after polishing uses the native snapshot after checking the message',async t=>{
  const {binding,writes,rows,switchBeforeEvent} = await immediateNativeWriter(t,'1.18.0','single');
  const message=rows[0]; message.mes = 'polished';
  let checked = false;
  const save = binding.saveReply(message, snapshot => {
    assert.equal(rows[0],message);
    assert.equal(typeof snapshot,'function');
    checked = true;
    return snapshot();
  },new AbortController().signal);
  await until(()=>checked);
  switchBeforeEvent();
  await save;
  assert.deepEqual(writes,[['single:one',['polished'],[]]]);
});
test('a cancelled supplemental chat save does not claim a later host write',async t=>{
  const {binding,main,rows,writes} = await immediateNativeWriter(t,'1.17.0','single');
  main.isChatSaving = true;
  const abort = new AbortController();
  const save = binding.saveReply(rows[0],()=>assert.fail('submitted after abort'),abort.signal);
  await turn();abort.abort();main.isChatSaving=false;
  await assert.rejects(save);
  assert.deepEqual(writes,[]);
});

for(const version of ['1.14.0','1.15.0','1.16.0','1.17.0']) for(const scenario of ['bound','first','conflict','other group']){
 test('verified group route reuses loaded presets '+version+' '+scenario,async t=>{
  const ids=['23000000-0000-4000-8000-000000000001','23000000-0000-4000-8000-000000000002'];
  const bind=(i,kind,id,file)=>({schemaVersion:2,presetBindingId:ids[i],chatKey:JSON.stringify([kind,id,file])});
  const guest=bind(1,'group','group-1','two');
  const f=await setup(t,'1.18.0',native=>{
   fixtureRuntimeSwitches(native);
   native.host.TavernHelper.getTavernVersion=()=>version;
   native.globals[NS]={schemaVersion:2,revision:1,defaultBindingId:ids[0],
    bindings:{[ids[0]]:{nativeName:'A'},[ids[1]]:{nativeName:'B'}}};
   native.setDiskGlobal(native.globals);
   for(const map of [native.metadata,native.files]){
    map.get('single:one')[NS]=bind(0,'single','synthetic.png','one');
    if(scenario==='bound')map.get('group:two')[NS]=structuredClone(guest);
    if(scenario==='other group')map.get('group:two')[NS]=bind(1,'group','group-2','two');
   }
   if(scenario==='conflict')native.files.get('group:two')[NS]=structuredClone(guest);
  });
  const fetch=f.host.fetch,reads=[],writes=f.controls.metadataSaved.length;
  f.host.fetch=async(url,init)=>{
   const path=new URL(url).pathname;
   reads.push(path);
   if(path==='/api/groups/all')return {ok:true,json:async()=>[{id:'group-1',chats:['two'],chat_id:'two',
    chat_metadata:structuredClone(f.files.get('group:two'))}]};
   return fetch(url,init);
  };
  const one=structuredClone(f.files.get('single:one'));
  await f.changeChat('group','two');await f.binding.awaitCurrent();
  assert.deepEqual(f.files.get('single:one'),one);
  if(scenario==='conflict'){
   assert.equal(f.binding.state.status,'error');
   assert.equal(f.controls.metadataSaved.length,writes);
   assert.deepEqual(f.files.get('group:two')[NS],guest);return;
  }
  if(scenario==='other group'){
   assert.notEqual(f.binding.state.appliedName,'B','a copied foreign binding must not change the selected preset');
   return;
  }
  const first=scenario==='first';
  assert.equal(f.binding.state.status,'ready',f.binding.state.error);
  assert.equal(f.native.manager.getSelectedPresetName(),first?'A':'B');
  assert.equal(f.controls.metadataSaved.length,writes+Number(first));
  assert.deepEqual(f.files.get('group:two')[NS],first?bind(0,'group','group-1','two'):guest);
  assert.equal(reads.filter(p=>p==='/api/settings/get').length,0,'no preset directory download');
  assert.equal(reads.filter(p=>p===(version==='1.14.0'?'/api/groups/all':'/api/chats/group/get')).length,first?2:1);
  await f.generate();assert.equal(f.controls.sent.length,1);
  assert.equal(reads.filter(p=>p==='/api/settings/get').length,0,'no preset directory download to send');
 });
}

for (const entry of ['new','copy','file','download']) test('legacy binding preflight runs only for the account write and keeps both write confirmations: '+entry, async t=>{
  const f=await setup(t,'1.18.0',fixtureRuntimeSwitches);
  const name='Fresh import '+entry;
  f.binding.adapter.readDefaultPreset=async()=>structuredClone(f.records.get('B'));
  const original=f.host.fetch, writes=f.controls.settingsSaved;
  const reads=[], saved=()=>f.controls.http.filter(r=>r.pathname==='/api/presets/save').length;
  f.host.fetch=async(url,init)=>{
    const path=new URL(url).pathname;
    if(path==='/api/settings/get')reads.push([saved(),f.controls.settingsSaved-writes]);
    return original(url,init);
  };
  if(entry==='new')await f.controller.newPreset(name);
  else if(entry==='copy')await f.controller.copyPreset();
  else await f.controller.importText(name,JSON.stringify(f.records.get('B')),[],entry==='download'?{onStage(){}}:undefined);
  await f.binding.awaitCurrent();
  assert.equal(f.controller.state.error,'');
  assert.equal(f.binding.state.status,'ready');
  const current=f.binding.selectionSnapshot().name;
  if(entry!=='copy')assert.equal(current,name);
  assert.equal(f.diskGlobal()[NS].bindings[f.files.get('single:one')[NS].presetBindingId].nativeName,current);
  assert.equal(saved(),1);assert.equal(f.controls.settingsSaved-writes,1);
  assert.deepEqual(reads,[[0,0],[1,0],[1,0],[1,1]],'check name, confirm file, protect legacy account write, verify account');
});

for(const change of ['already changed','notified after application']) test('legacy binding preflight protects a real competing update: '+change,async t=>{
  const f=await setup(t,'1.18.0',fixtureRuntimeSwitches);
  const writes=f.controls.settingsSaved, metadata=f.controls.metadataSaved.length;
  const remote=f.diskGlobal();remote[NS].revision+=10;
  const target='Competing '+change;
  let fired=false;
  if(change==='already changed') f.events.on('changed',event=>{
    if(event?.name===target){fired=true;f.setDiskGlobal(remote);}
  });
  await f.controller.importText(target,JSON.stringify(f.records.get('B')),[],{
    onStage(stage){
      if(stage==='binding'&&change==='notified after application'){
        fired=true;f.setDiskGlobal(remote);
        void f.events.emit(f.host.SillyTavern.getContext().eventTypes.SETTINGS_UPDATED);
      }
    }
  });
  assert.ok(fired);
  assert.deepEqual(f.diskGlobal(),remote);
  assert.equal(f.controls.settingsSaved,writes);
  assert.equal(f.controls.metadataSaved.length,metadata);
  assert.ok(f.controller.state.error||f.binding.state.error,'A real conflict must be reported');
});

for (const version of ['1.14.0','1.15.0','1.16.0','1.17.0']) {
 for (const mode of ['same','current id changing','different disk chat','different live model']) {
  test(version+' bound native account on restart: '+mode, async t=>{
   // Vary the installed helper contract here. Real 1.14-1.17 runs use their tagged frontends.
   const f=await bindingNativeHost('1.18.0');
   f.host.TavernHelper.getTavernVersion=()=>version;
   fixtureRuntimeSwitches(f);
   const [a,b]=['23000000-0000-4000-8000-000000000001','23000000-0000-4000-8000-000000000002'];
   const selected={schemaVersion:2,presetBindingId:a,chatKey:JSON.stringify(['single','synthetic.png','one'])};
   f.globals[NS]={schemaVersion:2,revision:1,defaultBindingId:a,bindings:{[a]:{nativeName:'A'},[b]:{nativeName:'B'}}};
   f.setDiskGlobal(f.globals);
   f.metadata.get('single:one')[NS]=structuredClone(selected);
   f.files.get('single:one')[NS]={...selected,presetBindingId:mode==='different disk chat'?b:a};
   const snapshot=structuredClone(f.files.get('single:one'));
   const get=f.host.SillyTavern.getContext, fetch=f.host.fetch, reads=[];
   let currentId='one';
   f.host.SillyTavern.getContext=()=>({...get(),getCurrentChatId:()=>currentId});
   f.host.fetch=(url,init)=>{
     const path=new URL(url).pathname;reads.push(path);
     if(mode==='current id changing'&&path==='/api/chats/get')currentId='other';
     return fetch(url,init);
   };
   if(mode==='different live model')f.live.custom_model='temp-model-not-in-file';
   const adapter=await createSTAdapter(f.host), host=createBindingHost(f.host,undefined,{observeNativeBindingHeaders:true});
   let c;const binding=createPresetBinding(adapter,host,()=>c?.state??{dirty:false,busy:false});
   c=createController(binding.adapter,binding);const off=c.subscribe(()=>binding.workChanged());
   t.after(()=>{off();binding.dispose();c.dispose();f.cleanup();});
   assert.equal(host.currentNativeChatBindingReceipt,undefined,'must not enable the 1.18 bridge');
   await binding.start();await c.refreshAfterBinding();
   const directories=()=>reads.filter(p=>p==='/api/settings/get').length;
   assert.equal(f.controls.settingsSaved,0);assert.equal(f.controls.metadataSaved.length,0);
   assert.deepEqual(f.files.get('single:one'),snapshot);
   if(mode==='different disk chat'){
     assert.equal(binding.state.status,'error');return;
   }
   if(mode==='current id changing'){
     assert.equal(host.readLoadedGlobal?.(),undefined);
     assert.ok(directories()>0 || binding.state.status!=='ready','do not accept an old account snapshot');
     return;
   }
   assert.equal(binding.state.status,'ready',binding.state.error);
   assert.equal(binding.state.appliedName,'A');
   assert.equal(directories(),0,'a verified single-chat restart needs no settings package');
   assert.equal(reads.filter(p=>p==='/api/chats/get').length,1);
   await binding.setDefault();
   await f.generate();
   assert.equal(f.controls.sent.length,1);
   assert.equal(directories(),0,'no-op default or ordinary generation downloads no directory');
   if(mode==='different live model')assert.equal(f.live.custom_model,'temp-model-not-in-file');
   const changed=f.diskGlobal();changed[NS].revision++;changed[NS].bindings[a].nativeName='B';f.setDiskGlobal(changed);
   await binding.reconcile();
   assert.ok(directories()>0);
   assert.equal(binding.state.appliedName,'B','explicit reload still finds the saved change');
  });
 }
}

for (const streaming of [false, true]) {
  test(`first isolated lobby round after a chat change keeps its own generation lifetime, streaming ${streaming}`, async t => {
    const f = await setup(t, '1.18.0', helperStreamFixture);
    await f.changeChat('single', 'two');
    await f.settle();
    f.host.TavernHelper ??= {};
    f.host.TavernHelper.stopGenerationById = () => false;
    f.host.document.changeStream(streaming);
    f.live.stream_openai = streaming;
    const files = structuredClone(f.files);
    await runSilentHelperRound(f, async () => {}, { user_input: 'unique prompt marker' });
    assert.equal(f.controls.sent.length, 1);
    assert.deepEqual(f.files, files);
    await f.generate();
    assert.equal(f.controls.sent.length, 2);
  });
}

for (const [reason, change] of [
  ['the player stops', f => f.host.SillyTavern.getContext().stopGeneration()],
  ['the chat changes again', f => f.changeChat('single', 'three')],
  ['a different native preset takes over', f => f.manual('B')],
  ['the lobby withdraws its request', f => { f.host.MieMieMultiplayerLobby.generationContext = () => null; }],
]) {
  test(`the first isolated lobby request after a switch cannot continue if ${reason}`, async t => {
    const f = await setup(t, '1.18.0', helperStreamFixture);
    await f.changeChat('single', 'two');
    await f.settle();
    f.host.TavernHelper ??= {};
    f.host.TavernHelper.stopGenerationById = () => false;
    let checked = false;
    await assert.rejects(runSilentHelperRound(f, async () => {
      checked = true;
      await change(f);
    }, { user_input: 'unique prompt marker' }), {name:'AbortError'});
    assert.ok(checked);
    assert.equal(f.controls.sent.length, 0);
    await f.settle();
    await f.generate();
    assert.equal(f.controls.sent.length, 1);
  });
}

async function independentHelper(f, method, silent, beforeRequest = async () => {}) {
  const id = 'fixture-' + method + '-' + silent;
  const prepare = f.generation.createGenerationParameters;
  const controller = new AbortController();
  const helper = f.host.TavernHelper ??= {};
  const stop = helper.stopGenerationById;
  helper.stopGenerationById = key => {
    if (key !== id) return stop?.(key);
    controller.abort();
    void f.events.emit('stopped', id);
    return true;
  };
  f.generation.createGenerationParameters = async (settings, model, type, messages) => {
    const result = await prepare(settings, model, type, messages);
    Object.assign(result.generate_data, { type, messages: messages.filter(Boolean) });
    return result;
  };
  try {
    await f.events.emit('js_generation_requested', id, method, {
      generation_id: id, should_silence: silent, should_stream: false,
      ...(method === 'generate' ? { user_input: 'a plain question' } : { ordered_prompts:[{role:'user',content:'ordered prompt'}] }),
    });
    await f.events.emit('commands', 'normal', {}, false);
    const prompt = [{role:'system',content:'unchanged system'}, {role:'user',content:'after native substitution'}];
    await f.events.emit('after-data', {prompt}, false);
    await f.events.emit('js_generation_started', id);
    await beforeRequest(id, prompt);
    await f.generation.sendOpenAIRequest('normal', prompt, controller.signal);
    await f.events.emit('js_generation_ended', 'reply', id);
  } finally {
    helper.stopGenerationById = stop;
    f.generation.createGenerationParameters = prepare;
  }
}

for (const method of ['generate','generateRaw']) for (const silent of [false,true]) {
  test(`independent Helper first send ${method} silent=${silent}: no special input marker after chat change or stop`, async t => {
    const f = await setup(t,'1.18.0',fixtureRuntimeSwitches);
    await f.changeChat('single','two');
    await f.settle();
    const before = structuredClone(f.files);
    await independentHelper(f,method,silent);
    f.host.SillyTavern.getContext().stopGeneration();
    await independentHelper(f,method,silent);
    assert.equal(f.controls.sent.length,2);
    assert.deepEqual(f.files,before);
    await f.generate();
    assert.equal(f.controls.sent.length,3);
  });
}
for (const [why,interrupt] of [
  ['explicit stop', f=>f.host.SillyTavern.getContext().stopGeneration()],
  ['chat changed', f=>f.changeChat('single','three')],
  ['preset changed', f=>f.manual('B')],
]) {
  test('independent Helper first send cannot leak if '+why+' during request assembly',async t=>{
    const f=await setup(t,'1.18.0',fixtureRuntimeSwitches);
    await f.changeChat('single','two');
    await f.settle();
    let reached=false;
    await assert.rejects(independentHelper(f,'generateRaw',true,async ()=>{
      reached=true;
      await interrupt(f);
    }), {name:'AbortError'});
    assert.ok(reached);
    assert.equal(f.controls.sent.length,0);
    await f.settle();
    await f.generate();
    assert.equal(f.controls.sent.length,1);
  });
}

for (const replace of [false,true]) {
  test('independent Helper first send in a temporary chat, replace during commands '+replace, async t=>{
    const rows=[{mes:'temporary chat'}];
    const f=await metadataDuringCommands(t,rows);
    f.metadata.set('none:one',{});
    await f.changeChat('none');
    await f.settle();
    assert.equal(f.binding.state.mode,'no-chat');
    let ran=false;
    f.events.on('commands',()=>{
      ran=true;
      if(replace){
        rows.splice(0,rows.length,{mes:'other temporary chat'});
        f.metadata.set('none:one',{});
      }
    });
    const pending=independentHelper(f,'generateRaw',true);
    if(replace)await assert.rejects(pending,{name:'AbortError'});
    else await pending;
    assert.equal(ran,true);
    assert.equal(f.controls.sent.length,replace?0:1);
    assert.equal(f.draft.value,' unsent native draft\n');
  });
}

for (const previous of ['A', 'B']) {
  test('Helper can start immediately as a chat binds to A from ' + previous, async t => {
    const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
    if (previous === 'B') {
      await f.controller.select('B');
      await f.binding.awaitCurrent();
    }
    assert.equal(f.live.preset_settings_openai, previous);
    await f.changeChat('single', 'two');
    assert.equal(f.binding.state.status, 'reconciling');
    let atAssembly;
    f.events.on('commands', () => { atAssembly = f.live.preset_settings_openai; });
    await independentHelper(f, 'generate', false);
    assert.equal(atAssembly, 'A');
    assert.equal(f.controls.sent.length, 1);
    assert.equal(f.binding.state.appliedName, 'A');
    assert.equal(f.binding.state.status, 'ready');
    await f.generate();
    assert.equal(f.controls.sent.length, 2);
  });
}

for (const phase of ['commands', 'request']) {
  test('Helper keeps the same loaded chat on a display refresh during ' + phase, async t => {
    const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
    await f.changeChat('single', 'two');
    await f.settle();
    const before = structuredClone(f.files);
    const refresh = () => f.events.emit('chat', 'two');
    if (phase === 'commands') f.events.on('commands', refresh);
    await independentHelper(f, 'generateRaw', true, phase === 'request' ? refresh : undefined);
    assert.equal(f.controls.sent.length, 1);
    assert.deepEqual(f.files, before);
  });
}

for (const change of ['new metadata', 'same filename reloaded', 'new binding', 'new integrity']) {
  test('Helper never sends a stale prompt after ' + change, async t => {
    const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
    await f.changeChat('single', 'two');
    await f.settle();
    const key = 'single:two', metadata = f.metadata.get(key);
    await assert.rejects(independentHelper(f, 'generateRaw', false, async () => {
      if (change === 'new binding') metadata[NS].presetBindingId = 'other';
      else if (change === 'new integrity') metadata.integrity = 'another-load';
      else f.metadata.set(key, structuredClone(metadata));
      if (change === 'same filename reloaded') await f.events.emit('chat', 'two');
    }), { name: 'AbortError' });
    assert.equal(f.controls.sent.length, 0);
  });
}

async function ttChatFixture(t, loader) {
  const f=await bindingNativeHost('1.19.0');
  const reads=[],calls=[];
  f.host.__TAURITAVERN_HOST__={kind:'desktop'};
  f.host.TavernHelper.getTavernVersion=()=> '1.19.1';
  const send=f.host.fetch;
  f.host.fetch=async (url,options) => { reads.push(new URL(url).pathname);return send(url,options); };
  f.host.Function=()=>async url=>{
    if (!url.endsWith('/scripts/tauri/chat/transport.js')) return undefined;
    const read=async args=>{calls.push(args);return loader(args,f);};
    return {loadCharacterChatPayload:read,loadGroupChatPayload:read};
  };
  const host=createBindingHost(f.host);
  t.after(()=>{host.dispose();f.cleanup();});
  return {host,f,reads,calls};
}

test('TT chat verification uses the host JSONL reader for the exact character and group',async t=>{
  const {host,f,calls,reads}=await ttChatFixture(t,(_args,f)=>[{chat_metadata:f.host.SillyTavern.getContext().chatMetadata},{mes:'qa'}]);
  const one=host.currentChat();
  await host.verifyChat(one.identity,one.binding);
  assert.equal(calls.length,1);
  assert.equal(calls[0].avatarUrl,one.identity.avatar);
  assert.equal(calls[0].characterName,one.identity.characterName);
  assert.equal(calls[0].fileName,one.identity.filename);
  await f.setChat('group','one');
  const group=host.currentChat();
  await host.verifyChat(group.identity,group.binding);
  assert.equal(calls[1].id,'one');
  assert.deepEqual(reads,[]);
});

test('TT JSONL read failures and malformed headers do not trigger a second incompatible full read',async t=>{
  for (const fail of [false,true]) {
    const {host,calls,reads}=await ttChatFixture(t,async()=>{if(fail)throw Error('unavailable');return [{mes:'no header'}]});
    const chat=host.currentChat();
    await assert.rejects(host.verifyChat(chat.identity,chat.binding));
    assert.equal(calls.length,1);
    assert.deepEqual(reads,[]);
  }
});

test('TT switching chat invalidates the old JSONL read without applying it to the next chat',async t=>{
  let finish;
  const {host,f,calls,reads}=await ttChatFixture(t,()=>new Promise(resolve=>{finish=resolve}));
  const one=host.currentChat(),pending=host.verifyChat(one.identity,one.binding);
  const stopped=assert.rejects(pending);
  await until(()=>finish);
  await f.setChat('single','two');
  finish([{chat_metadata:{[NS]:one.binding}}]);
  await stopped;
  assert.equal(calls.length,1);
  assert.deepEqual(reads,[]);
});

for(const scenario of ['first binding','known account','replaced metadata','bad readback','unrelated account']) {
  test('TT binding read scope: '+scenario,async t=>{
    const idA='23000000-0000-4000-8000-000000000001',idB='23000000-0000-4000-8000-000000000002';
    const calls=[],gets=[];
    const f=await bindingNativeHost('1.19.0');
    {
      const native=f;
      fixtureRuntimeSwitches(native);
      const target='single:one', oldContext=native.host.SillyTavern.getContext;
      native.host.__TAURITAVERN_HOST__={kind:'desktop'};
      native.host.TavernHelper.getTavernVersion=()=> '1.19.1';
      native.host.SillyTavern.getContext=()=>({...oldContext(),getCurrentChatId:()=>oldContext().chatId});
      if(scenario!=='first binding'){
        native.globals[NS]={schemaVersion:2,revision:1,defaultBindingId:idA,
          bindings:{[idA]:{nativeName:'A'},[idB]:{nativeName:'B'}}};
        native.setDiskGlobal(native.globals);
        const bound={schemaVersion:2,presetBindingId:idA,chatKey:JSON.stringify(['single','synthetic.png','one'])};
        native.metadata.get(target)[NS]=structuredClone(bound);
        native.files.get(target)[NS]=structuredClone(bound);
      }
      const fetch=native.host.fetch;
      native.host.fetch=(url,init)=>{
        if(new URL(url).pathname==='/api/settings/get')gets.push('get');
        return fetch(url,init);
      };
      native.host.Function=()=>async url=>{
        if(!url.endsWith('/scripts/tauri/chat/transport.js'))return undefined;
        return {loadCharacterChatPayload:async({fileName})=>{
          calls.push(fileName);
          return [{chat_metadata:structuredClone(native.files.get('single:'+fileName))}];
        }};
      };
    }
    const adapter=await createSTAdapter(f.host);
    f.hostAdapter=createBindingHost(f.host);
    const binding=f.binding=createPresetBinding(adapter,f.hostAdapter,()=>controller.state);
    const controller=createController(binding.adapter,binding);
    const unsubscribe=controller.subscribe(()=>binding.workChanged());
    t.after(()=>{unsubscribe();binding.dispose();controller.dispose();f.cleanup();});
    await binding.start();
    await controller.refreshAfterBinding();
    assert.equal(f.binding.state.status,'ready',f.binding.state.error);
    if(scenario==='first binding'){
      assert.equal(f.controls.metadataSaved.length,1);
      assert.deepEqual(calls,['one','one'],'only preflight and confirmed write');
      assert.deepEqual(gets,['get','get'],'one shared account preflight, one independent write confirmation');
      return;
    }
    assert.equal(f.controls.metadataSaved.length,0);
    assert.deepEqual(calls,['one']);
    if(scenario==='known account')assert.deepEqual(gets,[],'no additional directory read on a loaded account');
    if(scenario==='unrelated account'){
      const old=f.host.SillyTavern.getContext;
      f.host.SillyTavern.getContext=()=>({...old(),getCurrentChatId:()=> 'other'});
      assert.equal(f.hostAdapter.readLoadedGlobal?.(),undefined);
      return;
    }
    if(scenario==='replaced metadata'){
      const original=f.hostAdapter.writeChat;
      f.hostAdapter.writeChat=async(...args)=>{
        const receipt=await original(...args);
        f.metadata.set('single:one',structuredClone(f.metadata.get('single:one')));
        return receipt;
      };
    }
    if(scenario==='bad readback')f.faults.chatMismatch=true;
    calls.length=0;gets.length=0;
    await f.manual('B');
    await until(()=>['ready','error'].includes(f.binding.state.status));await turn();
    assert.equal(f.controls.metadataSaved.length,1);
    if(scenario==='bad readback'){
      assert.equal(f.binding.state.status,'error');
      assert.notEqual(f.files.get('single:one')[NS]?.presetBindingId,idB);
      return;
    }
    await f.binding.awaitCurrent();
    assert.equal(f.binding.state.appliedName,'B');
    assert.equal(f.files.get('single:one')[NS].presetBindingId,idB);
    assert.deepEqual(gets,[]);
    assert.deepEqual(calls,scenario==='replaced metadata'?['one','one','one']:['one','one']);
  });
}

for(const kind of ['single','group'])test('TT native metadata only: '+kind+' bound and changed',async t=>{
  const {f,host,calls,reads}=await ttChatFixture(t,async()=>{throw Error('unexpected transcript read');});
  if(kind==='group')await f.setChat('group','one');
  const target=host.currentChat().identity;
  const live=f.host.SillyTavern.getContext().chatMetadata;
  const binding={schemaVersion:2,presetBindingId:'23000000-0000-4000-8000-000000000001',chatKey:target.key};
  live[NS]=structuredClone(binding);
  let disk=structuredClone(live), headers=0;
  const ref=kind==='single'?{kind:'character',characterId:'synthetic',fileName:'one'}:{kind:'group',chatId:'one'};
  f.host.__TAURI_INTERNALS__={invoke(){}};
  f.host.__TAURITAVERN__={api:{chat:{current:{handle:()=>({ref,metadata:{get:async()=>{
    headers++;
    if(disk instanceof Error)throw disk;
    return structuredClone(disk);
  }}})}}}};
  const receipt=await host.verifyChat(target,binding);
  assert(receipt.covers(target,binding));
  assert.equal(headers,1);
  for(disk of [{}, {[NS]:{...binding,chatKey:'other'}}, [], null, Error('service stopped')]){
    await assert.rejects(host.verifyChat(target,binding));
  }
  assert.equal(headers,6);
  assert.deepEqual(calls,[]);
  assert.deepEqual(reads,[]);
});

test('TT native metadata keeps the JSONL path for unbound single chats without a header field',async t=>{
  const {f,host,calls}=await ttChatFixture(t,async()=>[{character_name:'QA'}]);
  f.host.__TAURI_INTERNALS__={invoke(){}};
  let attempted=0;
  f.host.__TAURITAVERN__={api:{chat:{current:{handle(){attempted++;throw Error('no native metadata');}}}}};
  await host.verifyChat(host.currentChat().identity,undefined);
  assert.equal(attempted,0);
  assert.equal(calls.length,1);
});

test('TT native metadata keeps the old handle scoped to the old chat across an asynchronous switch',async t=>{
  const {f,host,calls}=await ttChatFixture(t,async()=>{throw Error('unexpected transcript read');});
  const target=host.currentChat().identity;
  const original={schemaVersion:2,presetBindingId:'23000000-0000-4000-8000-000000000001',chatKey:target.key};
  f.host.SillyTavern.getContext().chatMetadata[NS]=original;
  f.host.__TAURI_INTERNALS__={invoke(){}};
  let finish,started=false;
  const read=new Promise(resolve=>{finish=resolve});
  f.host.__TAURITAVERN__={api:{chat:{current:{handle:()=>({
    ref:{kind:'character',characterId:'synthetic',fileName:'one'},
    metadata:{get(){started=true;return read;}},
  })}}}};
  const rejected=assert.rejects(host.verifyChat(target,original));
  await until(()=>started);
  await f.changeChat('single','two');
  finish({[NS]:original});
  await rejected;
  assert.equal(f.host.SillyTavern.getContext().chatMetadata[NS],undefined);
  assert.deepEqual(calls,[]);
});

test('TT native metadata never opens a stale handle from a different avatar',async t=>{
  const {f,host,calls}=await ttChatFixture(t,async()=>[{chat_metadata:structuredClone(f.host.SillyTavern.getContext().chatMetadata)}]);
  const target=host.currentChat().identity;
  const binding={schemaVersion:2,presetBindingId:'23000000-0000-4000-8000-000000000001',chatKey:target.key};
  f.host.SillyTavern.getContext().chatMetadata[NS]=binding;
  f.host.__TAURI_INTERNALS__={invoke(){}};
  let attempted=0;
  f.host.__TAURITAVERN__={api:{chat:{current:{handle:()=>({
    ref:{kind:'character',characterId:'wrong',fileName:target.filename},
    metadata:{async get(){attempted++;throw Error('wrong chat');}},
  })}}}};
  await host.verifyChat(target,binding);
  assert.equal(attempted,0);
  assert.equal(calls.length,1);
  assert.equal(calls[0].avatarUrl,target.avatar);
});

for(const conflict of ['chat changed','other local writer','missing receipt']){
  test('TT first account binding cannot reuse stale directory evidence: '+conflict,async t=>{
    const f=await bindingNativeHost('1.19.0');
    f.host.__TAURITAVERN_HOST__={kind:'desktop'};
    f.host.TavernHelper.getTavernVersion=()=> '1.19.1';
    fixtureRuntimeSwitches(f);
    const adapter=await createSTAdapter(f.host),host=createBindingHost(f.host);
    const before=host.writeGlobal;
    let entered=0;
    host.writeGlobal=async(...args)=>{
      entered++;
      if(conflict==='chat changed') await f.setChat('single','two');
      else if(conflict==='other local writer') f.globals[NS]={schemaVersion:2,revision:23,bindings:{},defaultBindingId:null};
      else f.faults.globalMismatch=true;
      return before(...args);
    };
    const binding=createPresetBinding(adapter,host,()=>({dirty:false,busy:false}));
    t.after(()=>{binding.dispose();f.cleanup();});
    await binding.start();
    assert.equal(entered,1);
    assert.equal(f.controls.metadataSaved.length,0);
    assert.equal(f.controls.settingsSaved,conflict==='missing receipt'?1:0);
    assert.equal(f.diskGlobal()[NS],undefined);
    if(conflict==='other local writer')assert.equal(f.globals[NS].revision,23);
    assert.notEqual(binding.state.status,'ready');
  });
}

test('TT completed chat change during first registration resumes only the new target',async t=>{
  const f=await bindingNativeHost('1.19.0');
  f.host.__TAURITAVERN_HOST__={kind:'desktop'};
  f.host.TavernHelper.getTavernVersion=()=> '1.19.1';
  fixtureRuntimeSwitches(f);
  const adapter=await createSTAdapter(f.host),host=createBindingHost(f.host);
  const write=host.writeGlobal;
  let attempts=0;
  host.writeGlobal=async(...args)=>{
    if(++attempts===1)await f.changeChat('single','two');
    return write(...args);
  };
  const binding=createPresetBinding(adapter,host,()=>({dirty:false,busy:false}));
  t.after(()=>{binding.dispose();f.cleanup();});
  await binding.start();
  assert.equal(binding.state.status,'ready',binding.state.error);
  assert.equal(attempts,2);
  assert.equal(f.controls.settingsSaved,1);
  assert.deepEqual(f.controls.metadataSaved.map(r=>r.key),['single:two']);
  assert.equal(f.files.get('single:one')[NS],undefined);
  assert.equal(f.files.get('single:two')[NS].chatKey,JSON.stringify(['single','synthetic.png','two']));
});

test('classic ST initial account protection sees an independent device changing disk during setup',async t=>{
  const f=await bindingNativeHost('1.18.0');
  fixtureRuntimeSwitches(f);
  const adapter=await createSTAdapter(f.host),host=createBindingHost(f.host);
  const write=host.writeGlobal;
  const remote={schemaVersion:2,revision:4,defaultBindingId:null,bindings:{}};
  let attempts=0;
  host.writeGlobal=async(...args)=>{
    attempts++;
    f.setDiskGlobal({...f.diskGlobal(),[NS]:remote});
    return write(...args);
  };
  const binding=createPresetBinding(adapter,host,()=>({dirty:false,busy:false}));
  t.after(()=>{binding.dispose();f.cleanup();});
  await binding.start();
  assert.equal(attempts,1);
  assert.equal(f.controls.settingsSaved,0);
  assert.equal(f.controls.metadataSaved.length,0);
  assert.deepEqual(f.diskGlobal()[NS],remote);
  assert.equal(binding.state.status,'error');
});

test('TT revision refusal without SETTINGS_UPDATED uses the completed native writer and preserves disk',async t=>{
  const f=await bindingNativeHost('1.19.0');
  f.host.__TAURITAVERN_HOST__={kind:'desktop'};
  f.host.TavernHelper.getTavernVersion=()=> '1.19.1';
  fixtureRuntimeSwitches(f);
  const remote={schemaVersion:2,revision:3,defaultBindingId:null,bindings:{}};
  let attempts=0;
  f.host.Function=()=>async url=>url.endsWith('/script.js')?{saveSettings:async()=>{
    attempts++;
    f.setDiskGlobal({...f.diskGlobal(),[NS]:remote});
    return false;
  }}:undefined;
  const host=createBindingHost(f.host);
  t.after(()=>{host.dispose();f.cleanup();});
  const next={schemaVersion:2,revision:1,defaultBindingId:null,bindings:{}};
  await assert.rejects(host.writeGlobal(undefined,next));
  assert.equal(attempts,1);
  assert.equal(f.controls.settingsSaved,0);
  assert.deepEqual(f.diskGlobal()[NS],remote);
});

test('binding directory parses only relevant presets and still finds the first valid replacement', async t=>{
  const f=await bindingNativeHost('1.19.0');
  fixtureRuntimeSwitches(f);
  // Keep the real request path. Observe parsing of complete serialized bodies,
  // separately from the native transport envelope and unrelated settings.
  const catalog=Array.from({length:32},(_,i)=>'Long-'+i);
  const data=catalog.map(key=>JSON.stringify({...f.records.get('B'),qa:key,body:'档'.repeat(131072)}));
  const hits=new Map(),original=JSON.parse;
  JSON.parse=function(text,...rest){
    const idx=data.indexOf(text);
    if(idx>=0)hits.set(catalog[idx],(hits.get(catalog[idx])??0)+1);
    return original.call(this,text,...rest);
  };
  const m=f.host.SillyTavern.getContext().getPresetManager('openai');
  m.getAllPresets=()=>['Broken','A',...catalog,'B'];
  const fetch=f.host.fetch;
  f.host.fetch=async(url,init)=>{
    const result=await fetch(url,init);
    if(new URL(url).pathname!=='/api/settings/get')return result;
    const raw=await result.json();
    raw.openai_setting_names.push('Broken',...catalog);
    raw.openai_settings.push('{',...data);
    return {...result,json:async()=>raw};
  };
  t.after(()=>{JSON.parse=original;f.cleanup();});
  const adapter=await createSTAdapter(f.host),host=createBindingHost(f.host);
  const binding=createPresetBinding(adapter,host,()=>({dirty:false,busy:false}));
  t.after(()=>binding.dispose());
  await binding.start();
  assert.equal(binding.state.status,'ready',binding.state.error);
  assert.equal(binding.state.appliedName,'A');
  assert.deepEqual([...hits],[],'no unrelated bodies on first registration');
  await binding.reconcile();
  assert.deepEqual([...hits],[],'reconciliation only validates the real default');
  const list=await adapter.directory();
  assert.deepEqual([...hits],[],'names do not require parsing bodies');
  assert.equal(list.firstSupported(),'A');
  assert.deepEqual([...hits],[]);
  assert.equal(list.firstSupported('A'),catalog[0]);
  assert.deepEqual([...hits],[[catalog[0],1]]);
  assert.equal(list.supports(catalog[0]),true);
  assert.deepEqual([...hits],[[catalog[0],1]]);
  assert.deepEqual(Array.from(list.supported),['A',...catalog,'B']);
  assert.equal(hits.size,32);
  assert(Array.from(hits.values()).every(count=>count===1));
});

for (const phase of ['unchanged', 'after switch', 'replaced', 'new scope']) {
  test('ordinary save does not redownload the verified chat for the same preset · ' + phase, async t => {
    const f = await setup(t, '1.18.0', fixtureRuntimeSwitches);
    if (phase === 'after switch') {
      await f.controller.select('B'); await f.settle();
      await f.controller.select('A'); await f.settle();
    }
    const fetch = f.host.fetch;
    let reads = 0, saves = 0;
    f.host.fetch = async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/api/chats/get') reads++;
      const response = await fetch(url, init);
      if (path === '/api/presets/save') {
        saves++;
        if (phase === 'replaced' || phase === 'new scope')
          f.metadata.set('single:one', structuredClone(f.metadata.get('single:one')));
        if (phase === 'new scope') delete f.files.get('single:one')[NS];
      }
      return response;
    };
    const chatWrites = f.controls.metadataSaved.length;
    for (let i = 0; i < (phase === 'new scope' ? 1 : 2); i++) {
      f.controller.edit('custom'); f.controller.draft({ name: 'Update ' + i }); await f.controller.saveEdit();
      await f.controller.saveChanges();
      await f.binding.awaitCurrent().catch(error => {
        if (phase !== 'new scope') throw error;
      });
      assert.equal(saves, i + 1);
      assert.equal(f.controls.metadataSaved.length, chatWrites);
      assert.equal(f.live.prompts[1].name, 'Update ' + i);
      assert.equal(f.binding.state.status, phase === 'new scope' ? 'error' : 'ready');
      assert.equal(reads, phase === 'new scope' || phase === 'replaced' ? i + 1 : 0);
    }
  });
}

for (const version of ['1.18.0','1.19.0']) {
  for (const edge of ['preflight','receipt','repeated']) test(version+' same chat display event during default '+edge+' keeps the real selection', async t=>{
    const f=await setupBridge(t,{version});
    await f.manual('B');await f.binding.awaitCurrent();
    f.requests.length=0;
    let changed;
    function refresh(){
      changed??=f.events.emit('chat');
    }
    if(edge==='repeated')f.bridgeTest.receipt=async row=>{
      if(row.kind==='default') for(let i=0;i<12;i++){changed=f.events.emit('chat');await changed;}
    };
    else if(edge==='receipt')f.bridgeTest.receipt=async row=>{if(row.kind==='default'){refresh();await changed;}};
    else f.bridgeTest.onRead=path=>{if(path.includes('binding-default-'))refresh();};
    await f.binding.setDefault();
    assert.ok(changed);await changed;await f.binding.awaitCurrent();
    assert.equal(f.binding.state.defaultName,'B',f.binding.state.error);
    assert.equal([...f.files.values()].find(x=>x.kind==='default').id,f.idB);
    assert.equal(f.requests.filter(p=>p==='/api/files/upload').length,1);
    assert.ok(!f.requests.includes('/api/settings/get'));
    assert.equal(f.binding.state.appliedName,'B');
  });
}
for (const change of ['other chat','changed integrity','changed binding','away and back']) test('default selection stops before write on '+change,async t=>{
  const f=await setupBridge(t);
  await f.manual('B');await f.binding.awaitCurrent();
  f.requests.length=0;
  let changed;
  f.bridgeTest.onRead=path=>{
    if(!path.includes('binding-default-')||changed)return;
    f.bridgeTest.onRead=undefined;
    if(change==='other chat'||change==='away and back') f.setChat('single','two');
    if(change==='changed integrity') f.metadata.get('single:one').integrity='new-file';
    if(change==='changed binding') delete f.metadata.get('single:one')[NS];
    changed=f.events.emit('chat');
    if(change==='away and back'){f.setChat('single','one');void f.events.emit('chat');}
  };
  await assert.rejects(f.binding.setDefault(), /改变|切换|停止/);
  assert.ok(changed);await changed;
  assert.ok(![...f.files.values()].some(x=>x.kind==='default'&&x.id===f.idB));
});

for (const version of ['1.18.0', '1.19.0']) {
  test(version+' explicit reload follows a renamed non-default preset without changing either binding', async t => {
    const f = await setupBridge(t, { version });
    await f.c.select('B'); await f.binding.awaitCurrent();
    const address = bindingBridgeFilename(f.host, 'preset-id', f.idB);
    const name = 'B · 手机改名';
    const edited = f.records.get('B');
    edited.prompts[1].name = '手机更新';
    f.records.set(name,edited);
    f.records.delete('B');
    f.files.set(address, {schemaVersion:3,kind:'preset-id',id:f.idB,name});
    assert.equal(f.native.manager.getSelectedPresetName(), 'B');
    f.requests.length = 0;
    await f.c.reload();
    assert.equal(f.c.state.error, '');
    await f.binding.reconcile(); await f.c.refreshAfterBinding();
    assert.equal(f.binding.state.appliedName, name);
    assert.equal(f.binding.state.defaultName,'A');
    assert.equal(f.c.state.snapshot.name,name);
    assert.equal(f.c.state.snapshot.raw.prompts[1].name, '手机更新');
    assert.equal(f.requests.filter(path=>path==='/api/settings/get').length,1);
    assert.deepEqual(f.requests.filter(path=>path.startsWith('/api/presets/') || path==='/api/files/upload'),[]);
    assert.equal(f.controls.metadataSaved.length,0);
  });

  test(version+' a removed binding cannot redirect a reload even when its former target is available', async t => {
    const f = await setupBridge(t, { version });
    await f.c.select('B'); await f.binding.awaitCurrent();
    f.records.delete('B');
    f.files.set(bindingBridgeFilename(f.host,'preset-id',f.idB),
      { schemaVersion:3, kind:'preset-id', id:f.idB, name:'A', removed:true });
    f.requests.length=0;
    await f.c.reload();
    assert.match(f.c.state.error,/已改名或删除/);
    assert.equal(f.native.manager.getSelectedPresetName(),'B');
    assert.equal(f.requests.filter(path=>path==='/api/settings/get').length,1);
    assert.deepEqual(f.requests.filter(path=>path.startsWith('/api/presets/') || path==='/api/files/upload'),[]);
  });
}
