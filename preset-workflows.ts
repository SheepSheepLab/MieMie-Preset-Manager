// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import * as director from './workflow-legacy/director.cjs';
import * as polisher from './workflow-legacy/polisher.cjs';
import { NativeReplySaveError } from './native-chat-binding-receipt';
import { isPendingNativeSwipe } from './native-swipe';
import { bounded } from './async-scope';
import { cooldown, requestError, WorkflowFailure } from './reply-reliability';
import { requestWorkflow, type WorkflowIssue, type WorkflowProgress, type WorkflowRequestOptions, type WorkflowRequestTrace } from './workflow-request';
import { dataObject, workflowNames, type WorkflowBackup, type WorkflowBridge, type WorkflowKind,
  type WorkflowPreferences, type WorkflowPrompt, type WorkflowStore } from './workflow-settings';

type Message = Record<string, unknown>;
type NativeSwipeStamp = { send_date?: number | string; gen_started?: number | string; extra?: Record<string, unknown> };
export interface WorkflowChatMessage {
  mes?: string;
  is_user?: boolean;
  is_system?: boolean;
  swipe_id?: number;
  swipes?: string[];
  swipe_info?: NativeSwipeStamp[];
  send_date?: number | string;
  gen_started?: number | string;
  extra?: { display_text?: string; tool_invocations?: unknown };
}
export interface NativeDirectorPlayer {
  index: number;
  floor: number;
  message: WorkflowChatMessage;
  text?: string;
}
export interface WorkflowChat {
  chatId?: string;
  chat: WorkflowChatMessage[];
  groupId?: string | number | null;
  characterId?: number | string | null;
  characters?: Array<{ avatar?: string }>;
  substituteParams?(text: string): string;
  saveChat?(): Promise<void> | void;
}
const driverId = '20f5f445-aba9-42aa-a1f4-927e28384f84';
const on = (value: WorkflowPrompt) => ({ ...value, enabled: true });
const oldSlot: Record<WorkflowKind, string> = { director: '__meemeStoryPlanner', polisher: '__meemeTranslation01' };
type OriginalReplyTarget = { type: unknown; chat: WorkflowChatMessage[]; message: WorkflowChatMessage; backup: WorkflowBackup };
function latestReply(chat: WorkflowChatMessage[], end = chat.length) {
  for (let index = end - 1; index >= 0; index--) {
    if (!chat[index].is_user && !chat[index].is_system) return index;
  }
  return -1;
}

function swipeStamp(message: WorkflowChatMessage, swipe: number): string | undefined {
  const info = (message.swipe_id ?? 0) === swipe ? message.swipe_info?.[swipe] ?? message : message.swipe_info?.[swipe];
  const sendDate = info?.send_date, generationStart = info?.gen_started;
  return sendDate || generationStart ? JSON.stringify([sendDate ?? null, generationStart ?? null]) : undefined;
}

function candidateText(message: WorkflowChatMessage, swipe: number) {
  if ((message.swipe_id ?? 0) !== swipe) return message.swipes?.[swipe];
  return isPendingNativeSwipe(message) ? undefined : message.mes;
}

function locateBackup(chat: WorkflowChatMessage[], backup: WorkflowBackup) {
  if (!backup.nativeStamp) return;
  let position: { id: number; swipe: number } | undefined;
  for (const [id, message] of chat.entries()) {
    if (message.is_user || message.is_system) continue;
    for (let swipe = 0; swipe < (message.swipes?.length || 1); swipe++) {
      if (swipeStamp(message, swipe) !== backup.nativeStamp || candidateText(message, swipe) !== backup.expected) continue;
      if (position) return; // A copied or repeated slot has no unique proof.
      position = { id, swipe };
    }
  }
  return position;
}

function storyContext(messages: Message[]) {
  // Tool definitions and history still reach the main model. The director only
  // receives the textual conversation, with indices retained for the handoff.
  const indices: number[] = [], planning: Message[] = [];
  for (const [index, entry] of messages.entries()) {
    if (entry.role === 'tool' || entry.role === 'function') continue;
    const { tool_calls, function_call, ...message } = entry;
    if (message.content == null && (tool_calls || function_call)) continue;
    indices.push(index);
    planning.push(message);
  }
  return { planning, indices };
}

export function createPresetWorkflows(host: Window, getContext: () => WorkflowChat | undefined,
  bridge: WorkflowBridge, store: WorkflowStore) {
  let lastPlan: { chat: WorkflowChatMessage[]; user?: WorkflowChatMessage; text?: string; preset: string; report: string } | undefined;
  function card(ctx = getContext()) {
    if (!ctx || ctx.groupId || ctx.characterId == null) return;
    return ctx.characters?.[Number(ctx.characterId)]?.avatar;
  }
  const scope = (ctx: WorkflowChat) => JSON.stringify([card(ctx) ?? null, ctx.chatId, ctx.groupId]);
  const blocked = (kind: WorkflowKind) => Boolean((host as unknown as Record<string, unknown>)[oldSlot[kind]]);
  interface DebugEntry {
    chat: WorkflowChatMessage[];
    scope: string;
    preset?: string;
    trace?: WorkflowRequestTrace;
    planningRules?: unknown;
    contextFilter?: unknown;
    report?: string;
    handoff?: unknown;
    writerMessages?: Message[];
    outgoing?: Message;
  }
  const diagnostics = new Map<WorkflowKind, DebugEntry>();
  function diagnostic(kind: WorkflowKind, preset?: string) {
    const ctx = getContext(), value = diagnostics.get(kind);
    return ctx && value?.chat === ctx.chat && value.scope === scope(ctx) && value.preset === preset ? value : undefined;
  }
  function debugFor(kind: WorkflowKind, ctx: WorkflowChat, preset?: string) {
    const item: DebugEntry = { chat: ctx.chat, scope: scope(ctx), preset };
    diagnostics.set(kind, item);
    return item;
  }
  function clearDiagnostic(kind?: WorkflowKind) {
    if (kind) diagnostics.delete(kind);
    else diagnostics.clear();
  }
  function conflict(kind: WorkflowKind): never {
    throw Error('检测到独立版【' + workflowNames[kind] + '】正在运行。请在酒馆助手停用旧脚本并刷新。');
  }
  async function plan(messages: Message[], prefs: WorkflowPreferences, options: WorkflowRequestOptions,
    signal: AbortSignal, progress: WorkflowProgress, issue: WorkflowIssue, userVariants: readonly string[],
    presetName?: string, nativePlayer?: NativeDirectorPlayer, isCurrent: () => boolean = () => true) {
    if (blocked('director')) conflict('director');
    const ctx = getContext();
    const useNative = (problem: string) => {
      issue({ setting: '故事导演', problem, solution: '酒馆会按原设置发送本轮内容。' });
      return messages;
    };
    if (ctx?.groupId) return useNative('本轮是群聊，已跳过单角色导演规划。');
    if (!ctx?.chatId || !card(ctx) || !ctx.substituteParams || !bridge.getPreset)
      throw new WorkflowFailure('故事导演需要可读取预设规则的单人角色聊天。', 'director-context');
    const debug = debugFor('director', ctx, presetName);
    const preset = bridge.getPreset('in_use');
    const source = scope(ctx);
    const latestPlayer = () => {
      for (let index = ctx.chat.length - 1; index >= 0; index--) {
        const message = ctx.chat[index];
        if (message?.is_user && !message.is_system) return message;
      }
      return undefined;
    };
    const lastUser = latestPlayer();
    const playerText = lastUser?.mes;
    function checkTurn() {
      signal.throwIfAborted();
      const latest = getContext();
      if (!latest || latest.chat !== ctx!.chat || scope(latest) !== source ||
          latestPlayer() !== lastUser || lastUser?.mes !== playerText || !isCurrent())
        throw requestError('AbortError', '聊天、玩家输入或预设已变化。');
    }
    const resolve = (text: string) => ctx.substituteParams!(text);
    const { planning, indices } = storyContext(messages);
    if (planning.some(message => Array.isArray(message.content) && message.content.some(part =>
      dataObject(part).type !== 'text' || typeof dataObject(part).text !== 'string')))
      return useNative('本轮包含导演无法参与处理的媒体，已保留原内容。');
    const plain = director.plainMessages(planning);
    const projected = nativePlayer && nativePlayer.message === lastUser && ctx.chat[nativePlayer.floor] === lastUser &&
      nativePlayer.text === playerText ? indices.indexOf(nativePlayer.index) : -1;
    const isPlayer = (message: Message, value: string) => message.role === 'user' && message.content === value;
    const variants = userVariants.filter(value => value.trim());
    let playerIndex = -1;
    if (projected >= 0) {
      if (variants.some(value => isPlayer(plain[projected], value))) playerIndex = projected;
    } else {
      const unique = variants.find(value => plain.filter(message => isPlayer(message, value)).length === 1);
      if (unique !== undefined) playerIndex = plain.findIndex(message => isPlayer(message, unique));
    }
    if (playerIndex < 0 && planning.some(message => message.role === 'user' && Array.isArray(message.content) && message.content.length > 1))
      return useNative('本轮使用拆分的用户正文，已保留原内容。');
    if (playerIndex < 0) throw new WorkflowFailure('无法唯一识别本轮的玩家输入。', 'director-context');
    const selections = store.selectedDirector(prefs);
    const {rules, fragments, writer, instructions, filtered} = (() => {
      try {
        const rules = director.planningFromPreset(preset, resolve);
        const fragments = director.expertFilterFromPreset(preset, resolve);
        const instructions = director.requirementText(selections.filter(entry => entry.lane === 'requirement').map(on), rules,
          selections.filter(entry => entry.lane === 'planning').map(on), resolve);
        const writer = director.writerPrompt(selections.filter(entry => entry.lane === 'writer').map(on), resolve);
        return {rules, fragments, writer, instructions, filtered: director.filterExpertContext(plain, fragments, instructions)};
      } catch (error) {
        throw new WorkflowFailure(error instanceof Error ? error.message : '未能准备导演规划规则。', 'director-rules');
      }
    })();
    debug.planningRules = rules;
    debug.contextFilter = fragments;
    const storyDriver = fragments.find(fragment => fragment.sourceId === driverId)?.text;
    // Validate the locations before making a billable request.
    const locations = director.writerMessages(plain, '<story_scene>大纲</story_scene>', storyDriver, writer, playerIndex);
    for (const index of [locations.driverIndex, locations.playerIndex]) {
      const content = messages[indices[index]].content;
      if (Array.isArray(content) && (content.length !== 1 || dataObject(content[0]).type !== 'text'))
        return useNative('本轮使用拆分的正文，已保留原内容。');
    }
    const toolContinuation = messages.slice(indices[locations.playerIndex] + 1)
      .some(message => message.role === 'tool' || message.role === 'function');
    const presetStamp = JSON.stringify([presetName, rules, fragments, writer, instructions]);
    const cached = lastPlan;
    let report: string;
    if (toolContinuation) {
      if (cached?.chat !== ctx.chat || cached.user !== lastUser || cached.text !== playerText || cached.preset !== presetStamp) {
        issue({ setting: '故事导演', problem: '本轮已经进入酒馆的工具接续，沿用当前已有上下文。',
          solution: '故事导演会在下一轮普通发送时重新规划。' });
        return messages;
      }
      report = cached.report;
    } else {
      lastPlan = undefined;
      try {
        report = await requestWorkflow(host, store, 'director', director.expertMessages(filtered.messages),
          options, signal, progress, issue, trace => { debug.trace = trace; });
      } catch (error) {
        // A failed planner can fall back to the original request only for the same player input.
        checkTurn();
        throw error;
      }
    }
    checkTurn();
    let handoff: ReturnType<typeof director.writerMessages>;
    try { handoff = director.writerMessages(plain, report, storyDriver, writer, playerIndex); }
    catch (error) {
      // The same input locations were validated before the auxiliary request.
      throw new WorkflowFailure(error instanceof Error ? error.message : '导演未返回完整大纲。', 'director-output');
    }
    debug.report = report;
    debug.handoff = { scene: handoff.messages[handoff.playerIndex].content, playerIndex: handoff.playerIndex, driverIndex: handoff.driverIndex };
    lastPlan = { chat: ctx.chat, user: lastUser, text: playerText, preset: presetStamp, report };
    const result = messages.slice();
    for (const index of [handoff.driverIndex, handoff.playerIndex]) {
      const original = messages[indices[index]], replacement = handoff.messages[index].content;
      if (Array.isArray(original.content)) {
        result[indices[index]] = { ...original, content: [{ ...dataObject(original.content[0]), text: replacement }] };
      } else result[indices[index]] = { ...original, content: replacement };
    }
    debug.writerMessages = result;
    return result;
  }

  function matchBackup(message: WorkflowChatMessage, backup: WorkflowBackup) {
    if (!message.mes || (message.swipe_id ?? 0) !== backup.swipe) return;
    if (backup.expected === message.mes) return backup;
    try {
      const tags = backup.protectedTags ?? [];
      return { ...backup, source: polisher.transferProtected(backup.source, backup.expected, message.mes, tags),
        processed: backup.processed === undefined ? undefined : polisher.transferProtected(backup.processed, backup.expected, message.mes, tags),
        expected: message.mes };
    } catch { return undefined; }
  }
  function backupFor(ctx: WorkflowChat, id: number) {
    const message = ctx.chat[id];
    if (!message?.mes || message.is_user || message.is_system || isPendingNativeSwipe(message)) return;
    const swipe = message.swipe_id ?? 0, stamp = swipeStamp(message, swipe);
    const entries = store.backupsFor(scope(ctx));
    for (const entry of entries.reverse()) {
      if (entry.nativeStamp !== undefined) {
        if (entry.nativeStamp !== stamp) continue;
        const found = locateBackup(ctx.chat, entry);
        if (found?.id === id && found.swipe === swipe) return { ...entry, id, swipe };
        if (entry.id === id && entry.swipe === swipe && entry.expected !== message.mes && !found) {
          const match = matchBackup(message, entry);
          if (match) return match;
        }
      } else if (entry.id === id && entry.swipe === swipe) {
        const match = matchBackup(message, entry);
        if (match) return { ...match, nativeStamp: stamp };
      }
    }
    return undefined;
  }
  function originalTarget(type: unknown): OriginalReplyTarget | undefined {
    if (type !== undefined && type !== 'normal' && type !== 'swipe' && type !== 'regenerate') return;
    const ctx = getContext();
    if (!ctx?.chatId || !card(ctx) || blocked('polisher')) return;
    const current = latestReply(ctx.chat);
    const id = type === 'swipe' || type === 'regenerate' ? latestReply(ctx.chat, current) : current;
    const backup = backupFor(ctx, id);
    return backup && { type, chat: ctx.chat, message: ctx.chat[id], backup };
  }
  function originalForRequest(messages: Message[], target: OriginalReplyTarget, issue: WorkflowIssue, presetName?: string) {
    const ctx = getContext();
    if (!ctx || blocked('polisher') || (host as unknown as Record<string, unknown>).__meemeCreativeTest01 ||
        ctx.chat !== target.chat || scope(ctx) !== target.backup.scope ||
        ctx.chat[target.backup.id] !== target.message || target.message.is_system || target.message.is_user) return messages;
    const backup = matchBackup(target.message, target.backup);
    const debug = diagnostic('polisher', presetName) ?? debugFor('polisher', ctx, presetName);
    if (!backup || backup.source === backup.expected) {
      debug.outgoing = { status: '没有可替换的原文备份，沿用酒馆已组装的正文。' };
      return messages;
    }
    try {
      if (ctx.chat.some(message => message.is_system && Array.isArray(dataObject(message.extra).tool_invocations)))
        throw Error('当前历史含工具系统消息，无法确认正文的正则深度。');
      const history = ctx.chat.filter(message => !message.is_system);
      if (target.type === 'swipe') history.pop();
      const index = history.indexOf(target.message);
      if (index < 0) throw Error('本次请求已不包含目标回复。');
      const depth = history.length - 1 - index;
      const prepare = (text: string) => bridge.formatMessage?.(text, depth) ?? text;
      const result = polisher.originalForRequest(messages, prepare(backup.source), prepare(backup.expected));
      const { messages: rewritten, ...details } = result;
      debug.outgoing = { status: '已换回最后正文，正在发送主请求。', depth, ...details };
      return rewritten;
    }
    catch (error) {
      debug.outgoing = { status: error instanceof Error ? error.message : '无法匹配原文备份。' };
      issue({ setting: '发送原文', problem: error instanceof Error ? error.message : '无法匹配原文备份。',
        solution: '可先恢复聊天中的原文，再重新发送。' });
      return messages;
    }
  }
  async function process(prefs: WorkflowPreferences, options: WorkflowRequestOptions, signal: AbortSignal,
    progress: WorkflowProgress, issue: WorkflowIssue, expected?: WorkflowChatMessage, presetName?: string) {
    if (blocked('polisher')) conflict('polisher');
    const ctx = getContext(), currentCard = card(ctx);
    if (!ctx?.chatId || !currentCard || !bridge.setChatMessages || !bridge.readChatFile)
      throw Error('请打开单人角色聊天，并使用支持修改及核验消息的酒馆助手。');
    const outgoing = diagnostic('polisher', presetName)?.outgoing, debug = debugFor('polisher', ctx, presetName);
    debug.outgoing = outgoing;
    const id = latestReply(ctx.chat), message = ctx.chat[id];
    if (!message?.mes || isPendingNativeSwipe(message) || expected && message !== expected)
      throw new WorkflowFailure('找不到本轮的完整正文。', 'polisher-input');
    const prompt = store.selectedPolisher(prefs, currentCard);
    if (!prompt) throw new WorkflowFailure('请在润色工具里选用一条润色或翻译提示词。', 'polisher-prompt');
    const tags = polisher.protectedTagNames(store.protectedTags());
    const backup = backupFor(ctx, id) ?? { scope: scope(ctx), id, swipe: message.swipe_id ?? 0,
      nativeStamp: swipeStamp(message, message.swipe_id ?? 0), source: message.mes, expected: message.mes };
    let blocks: ReturnType<typeof polisher.scenes>;
    try { blocks = polisher.scenes(backup.source); }
    catch (error) { throw new WorkflowFailure(error instanceof Error ? error.message : '找不到完整正文块。', 'polisher-input'); }
    const protectedText = blocks.map(block => polisher.protectText(block.text, tags));
    const masked = blocks.map((block, index) => ({ ...block, text: protectedText[index].text }));
    const messages = polisher.requestMessages(masked, {
      terms: '', ...store.rolePreferences(currentCard), mode: prompt.lane,
      target: prompt.target ?? '简体中文', rules: prompt.content, polishRules: prompt.content,
    });
    const output = await requestWorkflow(host, store, 'polisher', messages, options, signal, progress, issue,
      trace => { debug.trace = trace; }, result => {
        const replacements = polisher.translated(result, masked).map((text, index) =>
          polisher.unprotectText(text, protectedText[index]));
        return polisher.spliceScenes(backup.source, blocks, replacements);
      });
    signal.throwIfAborted();
    progress('applying', 0);
    try { await write(ctx, message, { ...backup, protectedTags: tags }, output, signal, output); }
    catch (error) {
      throw new WorkflowFailure(error instanceof Error ? error.message : '未能确认写回。', 'write-unconfirmed',
        undefined, error instanceof NativeReplySaveError ? error.status : undefined);
    }
  }
  async function write(ctx: WorkflowChat, message: WorkflowChatMessage, backup: WorkflowBackup, output: string, signal?: AbortSignal, processed = backup.processed) {
    signal?.throwIfAborted();
    const { setChatMessages, readChatFile } = bridge;
    if (!setChatMessages || !readChatFile) throw Error('当前酒馆无法写回并核验消息。');
    const check = (expected: string) => {
      const current = getContext();
      return current?.chat === ctx.chat && scope(current) === backup.scope && ctx.chat[backup.id] === message &&
        latestReply(ctx.chat) === backup.id && (message.swipe_id ?? 0) === backup.swipe && message.mes === expected;
    };
    if (!check(backup.expected)) throw Error('聊天、消息或候选已变化，当前正文已保留。');
    store.rememberBackup({ ...backup, expected: output, processed });
    try {
      // The helper's setChatMessages queues its own save, even for 'affected'.
      // Patch just the visible candidate and use the same one-row render API.
      const render = ctx.saveChat && bridge.refreshOneMessage;
      if (render) {
        const swipe = Array.isArray(message.swipes) && Object.hasOwn(message.swipes, backup.swipe)
          ? { list: message.swipes, original: message.swipes[backup.swipe] } : undefined;
        try {
          message.mes = output;
          if (swipe) swipe.list[backup.swipe] = output;
          await render(backup.id);
        } catch (error) {
          if (check(output)) {
            message.mes = backup.expected;
            if (swipe && message.swipes === swipe.list && swipe.list[backup.swipe] === output)
              swipe.list[backup.swipe] = swipe.original;
            try { await render(backup.id); } catch { /* Keep the original text in memory. */ }
          }
          throw error;
        }
      } else {
        await setChatMessages([{ message_id: backup.id, message: output }], { refresh: 'affected' });
      }
      if (!check(output)) throw Error('未能确认处理结果已写回。原文备份仍可用。');
      const savedChat = await bounded(async proof => {
        const submit = (writeNow?: () => Promise<void>) => {
          proof.throwIfAborted();
          if (!check(output)) throw Error('保存前对话或消息已改变。');
          return writeNow ? writeNow() : ctx.saveChat?.();
        };
        if (render && bridge.saveReply) {
          const confirmed = await bridge.saveReply(message, submit, proof);
          if (!check(output)) throw Error('保存期间对话或消息已改变。');
          if (confirmed) return ctx.chat;
        } else if (render || !bridge.saveReply) {
          // A standalone adapter that only edits memory still needs one save.
          await submit();
        }
        // Older helpers schedule their own save. With compressed requests or a
        // non-final target, confirm the selected swipe without replaying writes.
        let retryDelay = 180;
        while (check(output) && !proof.aborted) {
          const file = await readChatFile(proof);
          const saved = dataObject(file?.[backup.id + 1]); // The file starts with its metadata row.
          if (!check(output)) break;
          if (file && (saved.swipe_id ?? 0) === backup.swipe && saved.mes === output)
            return file.slice(1).map(entry => dataObject(entry) as WorkflowChatMessage);
          await cooldown(retryDelay, proof);
          retryDelay = Math.min(retryDelay * 2, 10000);
        }
        throw Error('保存期间聊天或候选已改变，未能确认处理结果。');
      }, [signal], null, '写回确认').catch(error => {
        if (error instanceof NativeReplySaveError) throw error;
        throw new WorkflowFailure('未能确认处理结果已保存。', 'write-unconfirmed');
      });
      let keepFrom = -1, replies = 0;
      const hasText = (value: unknown) => typeof value === 'string' && /\S/.test(value);
      for (let id = savedChat.length - 1; id >= 0; --id) {
        const entry = savedChat[id];
        if (entry.is_user || entry.is_system) continue;
        if (!hasText(candidateText(entry, entry.swipe_id ?? 0)) && !entry.swipes?.some(hasText)) continue;
        if (++replies === 2) { keepFrom = id; break; }
      }
      if (keepFrom >= 0) store.retainBackups(backup.scope, entry => {
        const known = locateBackup(savedChat, entry);
        return !known || known.id >= keepFrom;
      });
    } catch (error) {
      if (check(backup.expected)) store.rememberBackup(backup);
      throw error;
    }
  }
  function currentBackup() {
    const ctx = getContext();
    return ctx ? backupFor(ctx, latestReply(ctx.chat)) : undefined;
  }
  async function restore(toggle = false) {
    const ctx = getContext();
    if (!ctx || !bridge.setChatMessages) throw Error('当前酒馆无法写回消息。');
    const id = latestReply(ctx.chat), backup = backupFor(ctx, id);
    if (!backup) throw Error('当前最后一条回复没有可恢复的原文备份。');
    const processed = backup.processed ?? (backup.expected !== backup.source ? backup.expected : undefined);
    const output = toggle && backup.expected === backup.source ? processed : backup.source;
    if (output === undefined || toggle && (processed === undefined || processed === backup.source))
      throw Error('还没有可对比的处理结果。');
    await write(ctx, ctx.chat[id], { ...backup, processed }, output);
  }
  return { store, card, blocked, plan, process, restore, currentBackup, diagnostic, clearDiagnostic, originalTarget, originalForRequest };
}
