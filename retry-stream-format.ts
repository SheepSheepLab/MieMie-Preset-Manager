// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { replyTextFragment } from './reply-reliability';
type Packet = Record<string, unknown>;
const obj = (value: unknown): Packet => value && typeof value === 'object' ? value as Packet : {};
const items = (value: unknown): Packet[] => Array.isArray(value) ? value.map(obj) : [];
const family = (source: string) => ['vertexai', 'makersuite'].includes(source) ? 'gemini' :
  source === 'claude' || source === 'cohere' ? source : 'openai';

/** ST 1.18 reads the stream with the player's original provider parser. Keep
 * original packet metadata and expose its visible delta to that parser. */
export function projectRetryStream(raw: string, actual: string, original: string, onRaw?: (packet:Packet)=>void) {
  if (family(actual) === family(original)) return raw;
  return raw.replace(/(?:^data:[^\r\n]*(?:\r?\n(?=data:))?)+/gm, frame => {
    const payload = frame.split(/\r?\n/).map(line => line.slice(5).trimStart()).join('\n');
    if (!payload || payload === '[DONE]') return frame;
    let packet: Packet;
    try { packet = JSON.parse(payload); } catch { return frame; }
    if (!packet || typeof packet !== 'object') return frame;
    onRaw?.(packet);
    if (packet.error) return frame;
    const delta = obj(packet.delta), choice = items(packet.choices)[0] ?? {}, openai = obj(choice.delta);
    const candidate = items(packet.candidates)[0], parts = items(obj(candidate?.content).parts);
    const text = replyTextFragment(packet) || obj(obj(delta.message).content).text || obj(delta.message).tool_plan || '';
    const thought = delta.thinking || openai.reasoning_content || openai.reasoning || parts.filter(p => p.thought).map(p => p.text).join('');
    if (!text && !thought && !items(openai.images).length && !parts.some(p => p.inlineData || p.thoughtSignature)) return frame;
    switch (family(original)) {
      case 'gemini':
        packet.candidates = [{ index: 0, content: { role: 'model', parts: [
          ...(thought ? [{ thought: true, text: thought }] : []), ...(text ? [{ text }] : []),
          ...items(openai.images).flatMap(image => {
            const match = /^data:([^;,]+);base64,(.+)$/s.exec(String(obj(image.image_url).url ?? ''));
            return match ? [{ inlineData: { mimeType: match[1], data: match[2] } }] : [];
          })] } }];
        break;
      case 'claude': packet.delta = { ...delta, ...(text ? { text } : {}), ...(thought ? { thinking: thought } : {}) }; break;
      case 'cohere': packet.delta = { ...delta, message: { ...obj(delta.message), content: { text } } }; break;
      default:
        packet.choices = [{ ...choice, index: choice.index ?? 0, delta: { ...openai, content: text,
          ...(thought ? { reasoning_content: thought, reasoning: thought } : {}),
          ...(parts.some(p => p.inlineData) ? { images: parts.filter(p => p.inlineData).map(p => {
            const blob = obj(p.inlineData);
            return { type: 'image_url', image_url: { url: 'data:' + blob.mimeType + ';base64,' + blob.data } };
          }) } : {}) } }];
    }
    return 'data: ' + JSON.stringify(packet);
  });
}


export function projectRetryResponse(response: Response, actual: string, original: string, onRaw?: (packet:Packet)=>void): Response {
  if (!response.body || family(actual) === family(original)) return response;
  let pending = '';
  const decoder = new TextDecoder(), encoder = new TextEncoder();
  const project = new TransformStream<Uint8Array, Uint8Array>({
    transform(bytes, controller) {
      const frames = (pending + decoder.decode(bytes, {stream:true})).split(/(\r?\n\r?\n)/);
      pending = frames.pop() ?? '';
      if (frames.length) controller.enqueue(encoder.encode(projectRetryStream(frames.join(''), actual, original, onRaw)));
    },
    flush(controller) {
      const tail = pending + decoder.decode();
      if (tail) controller.enqueue(encoder.encode(projectRetryStream(tail, actual, original, onRaw)));
    },
  });
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  return new Response(response.body.pipeThrough(project), {status: response.status, statusText: response.statusText, headers});
}
