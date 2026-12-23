// SPDX-License-Identifier: GPL-3.0-or-later
// Only the message projection crosses the storage boundary. Never persist a
// Request, route, headers, signatures, attachments, or the response.
import { estimateBody, type Reading } from './prompt-usage';

type Data = Record<string, unknown>;
export type LogSection = 0 | 1 | 2 | 3 | 4;
export interface LogBlock {
  role: string;
  text: string;
  section: LogSection;
  name?: string;
  label?: string;
  tokens?: number;
  nested?: boolean;
}
export function logBlockTokens(block: LogBlock): Reading {
  return block.tokens != null ? { value: block.tokens } : estimateBody(block.text);
}

// Reconcile with the blocks the reader can actually see. A live assembly can
// be for another request, and API usage may also include the model's reply.
export function logTotal(blocks: LogBlock[]): Reading {
  const total: Reading = { value: 0 };
  for (const block of blocks) {
    const n = logBlockTokens(block);
    total.value += n.value;
    if (n.estimate) total.estimate = true;
  }
  return total;
}

export interface Dispatch {
  messages: unknown[];
  model?: string;
  continuation: boolean;
  unicode: boolean;
  // Local provenance for a one-to-one edit, never part of the wire or stored log.
  beforeEdit?(index: number, role: string, text: string): string | undefined;
  // Reuse the exact material that went into the tool result. A retry that
  // modified the result is read from its own envelope instead.
  envelope?: { text: string; messages: unknown[] };
}
interface NativeMessage {
  identifier?: string; content?: unknown; role?: string; tokens?: number; tool_calls?: unknown;
  getCollection?(): NativeMessage[];
}
export interface NativeMessages {
  messages?: NativeMessage;
  serviceSettings?: { prompts?: { identifier?: string; name?: string; marker?: boolean }[]; squash_system_messages?: boolean };
  overriddenPrompts?: string[];
}
const record = (v: unknown): v is Data => v != null && typeof v === 'object';
const persona = new Map([['charDescription','角色描述'], ['charPersonality','角色性格'],
  ['scenario','场景'], ['personaDescription','玩家人设']]);
const world = new Map([['worldInfoBefore','世界书 · 前置'], ['worldInfoAfter','世界书 · 后置']]);
const labels = new Map([['dialogueExamples','对话示例'], ['newChat','对话起始'], ['newMainChat','对话起始'],
  ['groupNudge','群聊提示'], ['continueNudge','继续回复'], ['continuePrefill','接写前缀'],
  ['summary','聊天摘要'], ['authorsNote','作者注释'], ['vectorsMemory','向量记忆'], ['vectorsDataBank','资料库']]);
type Source = Pick<LogBlock, 'section' | 'label' | 'tokens'>;

// The native inspector still knows identifiers. Sent messages no longer do.
// Trust a label only for the same role and text, never merely the same index.
export function logSources(manager?: NativeMessages, activated?: unknown[]) {
  const ordered: { role: string; text: string; source: Source }[] = [];
  const byRole = new Map<string, Map<string, Source | null>>();
  const worlds = new Map<string, string>();
  try {
    for (const item of activated ?? []) {
      if (!record(item) || typeof item.content !== 'string' || !item.content) continue;
      const name = [item.world, item.comment].filter(v => typeof v === 'string' && v).join(' · ');
      worlds.set(item.content, worlds.has(item.content) ? '世界书' : name || '世界书');
    }
    const settings = manager?.serviceSettings;
    const presets = new Map(settings?.prompts?.filter(p => p && !p.marker && p.identifier).map(p => [p.identifier, p.name]));
    const overrides = new Set(manager?.overriddenPrompts);
    for (const group of manager?.messages?.getCollection?.() ?? []) {
      if (!group) continue;
      const parent = group.identifier ?? '';
      for (const message of group.getCollection?.() ?? [group]) {
        // Match MessageCollection.getChat(): a macro can leave an empty
        // string (omitted) or just newlines (sent, often repeated verbatim).
        if (!message?.content && !message?.tool_calls) continue;
        const id = message.identifier || parent;
        const text = typeof message.content === 'string' ? message.content : '';
        const role = message.role ?? '';
        const source: Source = { section: 4 };
        const merged = settings?.squash_system_messages && role === 'system' && !group.getCollection;
        if (merged) source.label = '系统消息 · 未分项';
        else if (world.has(id)) { source.section = 2; source.label = world.get(id); }
        else if (persona.has(id)) { source.section = 3; source.label = persona.get(id); }
        else if (overrides.has(id)) source.label = '角色卡覆盖提示';
        else if (presets.has(id)) { source.section = 0; source.label = presets.get(id); }
        else if (labels.has(id) || labels.has(parent)) source.label = labels.get(id) || labels.get(parent);
        else if (parent === 'chatHistory' || /^chatHistory-\d+$/.test(id)) {
          if (worlds.has(text)) { source.section = 2; source.label = worlds.get(text); }
          else { source.section = 1; if (role === 'system') source.label = '历史中的插入提示'; }
        }
        if (typeof message.tokens === 'number' && Number.isFinite(message.tokens) && message.tokens > 0)
          source.tokens = message.tokens;
        ordered.push({ text, role, source });
        if (!text) continue;
        let matches = byRole.get(role);
        if (!matches) byRole.set(role, matches = new Map());
        const prior = matches.get(text);
        matches.set(text, prior === undefined || (prior?.section === source.section && prior?.label === source.label) ? source : null);
      }
    }
  } catch { /* Unavailable native labels must not affect the message log. */ }
  return (role: string, text: string, index: number): Source => {
    const row = ordered[index];
    if (text && row?.role === role && row.text === text) return row.source;
    const match = byRole.get(role)?.get(text);
    if (match) return match;
    return { section: 4 };
  };
}

export function logText(text: string) {
  return text.replace(/data:[-\w.+/]+(?:;[-\w.=]+)*;base64,[A-Za-z0-9+/=_-]+/gi, '〔媒体〕');
}
function contentOf(content: unknown, unicode: boolean) {
  const decode = (text: string) => {
    if (unicode && text.startsWith('"')) {
      try { const decoded = JSON.parse(text); if (typeof decoded === 'string') return logText(decoded); }
      catch { /* Keep an unrecognized value verbatim. */ }
    }
    return logText(text);
  };
  if (typeof content === 'string') return decode(content);
  if (!Array.isArray(content)) return content == null ? '' : '〔结构化内容〕';
  return content.map(part => {
    if (typeof part === 'string') return decode(part);
    if (!record(part)) return '〔附件〕';
    if (typeof part.text === 'string') return decode(part.text);
    switch (part.type) {
      case 'image_url': case 'image': case 'input_image': return '〔图片〕';
      case 'video_url': case 'video': return '〔视频〕';
      case 'input_audio': case 'audio_url': case 'audio': return '〔音频〕';
      default: return '〔附件〕';
    }
  }).join('\n');
}

export function projectDispatch(packet: Dispatch, source: ReturnType<typeof logSources>) {
  const blocks: LogBlock[] = [];
  const add = (messages: unknown[], nested: boolean) => {
    messages.forEach((raw, i) => {
      const item = record(raw) ? raw : { content: raw };
      const role = typeof item.role === 'string' ? item.role : 'message';
      if (!nested && packet.envelope && role === 'tool' && item.tool_call_id === 'call_MieMie_reply_input' &&
          typeof item.content === 'string') {
        // A short-apology retry can add an instruction *inside* the JSON result.
        const envelope = packet.envelope.text === item.content ? packet.envelope : JSON.parse(item.content);
        if (Array.isArray(envelope.messages)) {
          blocks.push({ role, section: 4, label: 'MieMie_reply', text: '工具资料 · ' + envelope.messages.length + ' 条消息' });
          add(envelope.messages, true);
          if (typeof envelope.retry_instruction === 'string')
            blocks.push({ role, nested: true, section: 4, label: '重试指令', text: logText(envelope.retry_instruction) });
          return;
        }
      }
      const wrapped = !!packet.envelope && !nested;
      const unicode = packet.unicode && !wrapped;
      let text = contentOf(item.content, unicode && i > 0);
      const calls = Array.isArray(item.tool_calls) ? item.tool_calls : [];
      for (const call of calls) {
        const fn = record(call) && record(call.function) ? call.function : undefined;
        const name = typeof fn?.name === 'string' ? fn.name : '工具';
        // Tool arguments can contain credentials and binary documents.
        text += (text ? '\n' : '') + '〔调用 ' + name + '〕';
      }
      if (item.images && !(Array.isArray(item.images) && !item.images.length)) text += '\n〔图片〕';
      if (item.audio) text += '\n〔音频〕';
      const index = i - Number(unicode);
      const original = !wrapped && index >= 0 ? packet.beforeEdit?.(index, role, text) : undefined;
      const origin: Source = wrapped ? { section: 4, label: '工具调用' } : index < 0 ?
        { section: 4, label: '编码说明' } : source(role, original ?? text, index);
      const block: LogBlock = { ...origin, role, text };
      if (unicode || (original !== undefined && original !== text)) delete block.tokens;
      if (nested) block.nested = true;
      if (typeof item.name === 'string' && item.name) block.name = item.name;
      blocks.push(block);
    });
  };
  add(packet.messages, false);
  return blocks;
}
