// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('node:assert/strict');
const test = require('node:test');
const { observeNativeChatBindingReceipts } = require('../.test-build/native-chat-binding-receipt.js');
const { BINDING_NAMESPACE: NS } = require('../.test-build/preset-binding.js');

const single = { kind: 'single', avatar: 'synthetic.png', characterName: 'Example', filename: 'example', key: 'single-id' };
const group = { kind: 'group', groupId: 'group-a', filename: 'example', key: 'group-id' };

test('native parsing returns the same data and observes one existing file header without another read', async () => {
  const legacy = { schemaVersion: 2, presetBindingId: 'old', chatKey: single.key };
  const data = [{ chat_metadata: { integrity: 'native-saved-id', [NS]: legacy } }, { mes: 'synthetic player text' }];
  let requests = 0, parses = 0;
  const original = async () => { requests++; return { ok: true, json: async () => { parses++; return data; } }; };
  const host = { location: { href: 'http://localhost:8000/' }, fetch: original };
  const receipts = [];
  const stop = observeNativeChatBindingReceipts(host, () => single, receipt => receipts.push(receipt));
  const response = await host.fetch('/api/chats/get', { method: 'POST', body: JSON.stringify({ avatar_url: single.avatar, file_name: single.filename }) });
  assert.equal(await response.json(), data);
  assert.equal(data[1].mes, 'synthetic player text');
  assert.deepEqual(receipts, [{ chatKey: single.key, integrity: 'native-saved-id', legacyBinding: legacy }]);
  assert.deepEqual([requests, parses], [1, 1]);
  stop();
  assert.equal(host.fetch, original);
});

test('only the exact current same-origin chat with a persisted integrity yields a receipt', async () => {
  let identity = group;
  let metadata = { integrity: 'group-file-id' };
  const original = async () => ({ ok: true, json: async () => [{ chat_metadata: metadata }] });
  const host = { location: { href: 'http://localhost:8000/' }, fetch: original };
  const receipts = [];
  const stop = observeNativeChatBindingReceipts(host, () => identity, receipt => receipts.push(receipt));
  const groupBody = { method: 'POST', body: JSON.stringify({ id: group.filename }) };
  await (await host.fetch('http://localhost:8080/api/chats/group/get', groupBody)).json();
  await (await host.fetch('/api/chats/group/get?different=1', groupBody)).json();
  await (await host.fetch('/api/chats/group/get', { ...groupBody, body: JSON.stringify({ id: 'different' }) })).json();
  const stale = await host.fetch('/api/chats/group/get', groupBody);
  identity = single;
  await stale.json();
  identity = group;
  await (await host.fetch('/api/chats/group/get', groupBody)).json();
  metadata = {};
  await (await host.fetch('/api/chats/group/get', groupBody)).json();
  assert.deepEqual(receipts, [{ chatKey: group.key, integrity: 'group-file-id', legacyBinding: undefined }]);
  stop();
});

test('a response parsed after a newer load cannot replace that chat file receipt', async () => {
  let generation = 0;
  const original = async () => { const integrity = 'file-' + (++generation); return { ok: true,
    json: async () => [{ chat_metadata: { integrity } }] }; };
  const host = { location: { href: 'http://localhost:8000/' }, fetch: original };
  const receipts = [];
  const stop = observeNativeChatBindingReceipts(host, () => single, receipt => receipts.push(receipt.integrity));
  const init = { method: 'POST', body: JSON.stringify({ avatar_url: single.avatar, file_name: single.filename }) };
  const old = await host.fetch('/api/chats/get', init);
  const current = await host.fetch('/api/chats/get', init);
  await current.json();
  assert.equal((await old.json())[0].chat_metadata.integrity, 'file-1');
  assert.deepEqual(receipts, ['file-2']);
  stop();
});

test('the exact acknowledged native first save provides the saved metadata and leaves chat text unparsed', async () => {
  const saved = [];
  let ok = false;
  const host = { location: { href: 'http://localhost:8000/' }, fetch: async () => ({ ok }) };
  const stop = observeNativeChatBindingReceipts(host, () => single, value => saved.push(value), () => false);
  const body = JSON.stringify({ ch_name: single.characterName, file_name: single.filename,
    chat: [{ chat_metadata: { integrity: 'first-native-file', synthetic: { a: '"}}]' } } }, { mes: 'synthetic chat body' }],
    avatar_url: single.avatar, force: false });
  const init = { method: 'POST', body };
  await host.fetch('/api/chats/save', init);
  ok = true;
  await host.fetch('/api/chats/save', { ...init, body: body.replace(single.avatar, 'wrong.png') });
  await host.fetch('/api/chats/save', init);
  assert.deepEqual(saved, [{ chatKey: single.key, integrity: 'first-native-file', legacyBinding: undefined }]);
  stop();
});

test('native last reply receipt is tied to the file, avatar, active message bytes and actual HTTP result', async () => {
  const { createNativeReplySaves }=require('../.test-build/native-chat-binding-receipt.js');
  const s=createNativeReplySaves();
  const last={mes:'字 ]} \u{1f49b}',swipe_id:0,swipes:['字 ]} \u{1f49b}'],extra:{mask:1}};
  const raw={ch_name:single.characterName,file_name:single.filename,chat:[{chat_metadata:{}},last],avatar_url:single.avatar,force:false};
  const run=(patch={},ok=true)=>s.save(single,last,async()=>{
    const request=Promise.resolve(new Response('{}',{status:ok?200:403}));
    s.sent({method:'POST',body:JSON.stringify({...raw,...patch})},request);
    await request;
  },new AbortController().signal);
  assert.equal(await run(),true);
  for(const change of [{file_name:'other'},{avatar_url:'other.png'},{force:true},{chat:[raw.chat[0],{...last,swipe_id:1}]},
    {chat:[...raw.chat,{mes:'other'}]}]) assert.equal(await run(change),false);
  await assert.rejects(run({},false),/403/);
  assert.equal(await s.save(single,last,async()=>{},new AbortController().signal),false);
});

test('native reply never replays or sends a stale write while an earlier native save is outstanding',async()=>{
  const {createNativeReplySaves}=require('../.test-build/native-chat-binding-receipt.js');
  const s=createNativeReplySaves();
  let end,count=0;
  const old=new Promise(resolve=>{end=resolve;});
  s.sent({method:'POST',body:'{}'},old);
  const ctl=new AbortController();
  const writing=s.save(single,{mes:'before'},async()=>{count++;},ctl.signal);
  assert.equal(count,0);
  ctl.abort();end(new Response());
  await assert.rejects(writing,{name:'AbortError'});
  assert.equal(count,0);
});
