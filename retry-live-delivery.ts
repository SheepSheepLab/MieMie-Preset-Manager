// SPDX-License-Identifier: GPL-3.0-or-later
import { replyProblemPacket, replyTextFragment } from './reply-reliability';
import { replyEvent } from './reply-tool-stream';
import { projectRetryStream } from './retry-stream-format';

type Packet = Record<string,unknown>;
const utf8 = new TextEncoder();
const prefixes = ['','抱歉','很抱歉','对不起','不好意思','遗憾'];
const reasons = ['根据安全使用规范','我无法生成','我无法继续生成','根据安全使用规范我无法生成','根据安全使用规范我无法继续生成'];
const endings = ['','这段内容','这个请求','该内容','此内容'];
const bareCandidates = prefixes.flatMap(p => reasons.flatMap(r => endings.map(e => p+r+e)));
function pendingApology(text: string) {
  const shown = text.replace(/^\s*(?:<(?:think|thinking|reasoning|analysis)\b[^>]*>[\s\S]*?<\/(?:think|thinking|reasoning|analysis)>\s*)*/i,'')
    .replace(/^(?:\s*<story_scene\b[^>]*>)?\s*/i,'');
  if (!shown || shown.startsWith('<') && !shown.includes('>') || /^<(?:think|thinking|reasoning|analysis)\b/i.test(shown)) return true;
  const compact = shown.replace(/<[^>]*>|[，,。！!\s]/g,'');
  return !compact || bareCandidates.some(full => full.startsWith(compact));
}

// State engines only rewrite blocks after the narrative. Withhold an incomplete tag and
// whitespace at the boundary so that a later status block can still be merged atomically.
export function stableStoryPrefix() {
  let previous = '', fixed = false;
  return (text: string) => {
    if (fixed || !text.startsWith(previous)) return previous;
    const tail = text.slice(previous.length);
    const end = /<\/story_scene\s*>|<(?:status|affinity|wlog|npc_log|memory_log|special_status)(?=\s|>)/i.exec(tail);
    if (end) {
      fixed = true;
      previous += tail.slice(0,end.index + (end[0].startsWith('</') ? end[0].length : 0)).trimEnd();
    } else {
      const incomplete = tail.lastIndexOf('<') > tail.lastIndexOf('>') ? tail.lastIndexOf('<') : tail.length;
      previous += tail.slice(0,incomplete).trimEnd();
    }
    return previous;
  };
}

export function createRetryLiveDelivery(source: string, abort: () => void, assertCurrent: () => void, remaining: (raw: string, shown: string) => string) {
  let open!: (response: Response) => void;
  const ready = new Promise<Response>(resolve => { open = resolve; });
  let sink: ReadableStreamDefaultController<Uint8Array> | undefined;
  let shown = '', sentChars = 0, transformed = false, stopped = false;
  const emit = (s: string) => {
    if (!s || stopped) return;
    assertCurrent();
    sink?.enqueue(utf8.encode(s));
  };
  const end = () => { if (!stopped) { stopped = true; sink?.close(); } };
  return {
    ready, get opened() { return !!sink; },
    attempt(response: Response, actual: string, preview?: (p:Packet)=>string | undefined) {
      let buffered = '', candidate = '', hold = false;
      transformed = !!preview;
      return (frame: string, packet?: Packet) => {
        if (hold || stopped) return;
        assertCurrent();
        if (packet && !/(?:^|[\r\n])data:/.test(frame)) return;
        // Preserve an error and any following events for the existing notice/sanitization path.
        if (packet && replyProblemPacket(packet) || /(?:^|\n)data:\s*\[DONE\]/.test(frame)) { hold = true; return; }
        const fragment = packet ? replyTextFragment(packet) : '';
        if (preview && packet) candidate = preview(packet) ?? candidate;
        else if (fragment) candidate += fragment;
        const data = preview ? '' : projectRetryStream(frame, actual, source);
        if (!sink) {
          buffered += data;
          if (!candidate || pendingApology(candidate)) return;
          const headers = new Headers(response.headers);
          headers.delete('content-length');
          headers.delete('content-encoding');
          const stream = new ReadableStream<Uint8Array>({
            start(controller) { sink = controller; },
            cancel() { stopped = true; abort(); },
          });
          open(new Response(stream, {status:response.status,statusText:response.statusText,headers}));
          emit(buffered);
          sentChars += buffered.length;
          buffered = '';
        } else { emit(data); sentChars += data.length; }
        if (preview && candidate.length > shown.length && candidate.startsWith(shown)) emit(replyEvent(source,candidate.slice(shown.length)));
        shown = candidate;
      };
    },
    async finish(response: Response, continued: boolean) {
      if (stopped || !sink) return;
      const raw = await response.text();
      emit(transformed || continued ? remaining(raw,shown) : raw.slice(sentChars));
      end();
    },
    fail(error: unknown, canceled: boolean) {
      if (stopped || !sink) return;
      if (canceled) { stopped = true; sink.error(error); }
      else { emit(replyEvent(source,'','length') + 'data: [DONE]\n\n'); end(); }
    },
  };
}
