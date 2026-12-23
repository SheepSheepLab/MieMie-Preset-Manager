// SPDX-License-Identifier: GPL-3.0-or-later
import './presentation-browser-harness';
import { createPresetTools } from '../../preset-tools';
import { mountReplyNotice } from '../../reply-notice';
import { replyTimingKey } from '../../reply-timing';
import { ICON } from '../../product-icon';

const host = window as Window & Record<string, any>;
const eventTypes = Object.fromEntries([
  'GENERATION_AFTER_COMMANDS', 'GENERATE_AFTER_DATA', 'GENERATION_STOPPED', 'GENERATION_ENDED',
  'CHAT_CHANGED', 'CHAT_COMPLETION_PROMPT_READY', 'CHAT_COMPLETION_SETTINGS_READY', 'STREAM_TOKEN_RECEIVED', 'MESSAGE_RECEIVED',
  'WORLD_INFO_ACTIVATED', 'WORLDINFO_SCAN_DONE',
].map(name => [name, name]));
const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
const emit = (name: string, ...args: unknown[]) => {
  for (const handler of listeners.get(name) ?? []) handler(...args);
};
const ctx = {
  eventTypes,
  eventSource: {
    on(name: string, handler: (...args: unknown[]) => void) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(handler);
    },
    removeListener(name: string, handler: (...args: unknown[]) => void) { listeners.get(name)?.delete(handler); },
  },
  mainApi: 'textgenerationwebui',
  chatId: 'isolated-notice',
  chat: [] as Array<{ mes: string; is_user?: boolean }>,
  getPresetManager: () => ({ getSelectedPresetName: () => 'Synthetic' }),
  stopGeneration() {
    emit('GENERATION_ENDED');
    emit('GENERATION_STOPPED');
  },
};
host.SillyTavern = {getContext: () => ctx};
host.localStorage.setItem('miemie_preset_reply_timings', JSON.stringify([[replyTimingKey(ctx.mainApi), [25000, 27000]]]));
const tools = createPresetTools(host);
const notice = mountReplyNotice(document, tools, ICON);
document.getElementById('send_but')!.onclick = () => {
  ctx.chat.push({mes: (document.querySelector('#send_form input') as HTMLInputElement).value, is_user: true});
  emit('GENERATION_AFTER_COMMANDS', 'normal', {}, false);
  emit('GENERATE_AFTER_DATA', {}, false);
};
host.noticeFixture = {
  last: tools.lastReply,
  stop() { ctx.stopGeneration(); },
  complete() {
    emit('STREAM_TOKEN_RECEIVED', '合成回复');
    ctx.chat.push({mes: '合成回复'});
    emit('MESSAGE_RECEIVED', ctx.chat.length - 1, 'normal');
    emit('GENERATION_ENDED');
  },
  loadOldNoticeSetting() {
    host.localStorage.setItem('miemie_preset_manager_message_tools_by_preset_v2',
      JSON.stringify({ Synthetic: { notificationCenter: false } }));
  },
  polisher(enabled: boolean) { return tools.setSettings({polisher: enabled}); },
  dispose() { notice.dispose(); tools.dispose(); },
};
