// SPDX-License-Identifier: GPL-3.0-or-later
import { readReply, replyProblemPacket } from './reply-reliability';

type Wire = Awaited<ReturnType<typeof readReply>>;
const separators = /\r\n\r\n|\n\n|\r\r/g;
const enc = new TextEncoder();

/** Examine only the first SSE event. ST itself waits for this delimiter before
 * dispatching an event. All later bytes, tools and side effects belong to ST. */
async function firstEvent(response: Response, signal: AbortSignal) {
  const reader = response.body!.getReader(), decoder = new TextDecoder();
  const chunks: Uint8Array[] = [];
  let text = '', start = 0, frame: string | undefined;
  const stop = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', stop, {once:true});
  try {
    while (frame === undefined) {
      signal.throwIfAborted();
      const {value,done} = await reader.read();
      signal.throwIfAborted();
      if (done) { frame = text + decoder.decode(); break; }
      chunks.push(value);
      text += decoder.decode(value,{stream:true});
      separators.lastIndex = start;
      const match = separators.exec(text);
      if (match) frame = text.slice(0,match.index);
      start = Math.max(0,text.length - 3);
    }
    const data = frame.split(/\r\n|\r|\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n');
    let problem = false;
    if (/"(?:error|quota_error|moderation_blocked|detail|type|message)"/.test(data)) {
      try {
        const packet = JSON.parse(data);
        problem = !!packet && typeof packet === 'object' && replyProblemPacket(packet);
      } catch { /* Hand malformed native frames to their original consumer. */ }
    }
    let index = 0;
    const replay = new ReadableStream<Uint8Array>({
      async pull(output) {
        if (index < chunks.length) { output.enqueue(chunks[index++]); return; }
        chunks.length = 0;
        try {
          const next = await reader.read();
          if (next.done) { reader.releaseLock(); output.close(); }
          else output.enqueue(next.value);
        } catch (error) { reader.releaseLock(); output.error(error); }
      },
      async cancel(reason) { try { await reader.cancel(reason); } finally { reader.releaseLock(); } },
    });
    return { problem, response: new Response(replay, {status:response.status,headers:response.headers,statusText:response.statusText}) };
  } catch (error) {
    stop();
    reader.releaseLock();
    throw error;
  } finally { signal.removeEventListener('abort',stop); }
}

export function admitRetryStream(initial: Response, signal: AbortSignal,
  retry: (response: Response, wire: Wire) => Promise<{response: Response; final?: boolean} | undefined>, project: (response: Response) => Response) {
  let selected: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let stopped = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(output) {
      try {
        if (!selected) {
          let response = initial;
          while (response.body) {
            signal.throwIfAborted();
            const peek = await firstEvent(response,signal);
            if (!peek.problem) { response = peek.response; break; }
            // A nominal error may be followed by output or a tool call. Consume that
            // error-first response to its real endpoint before deciding on a replacement.
            const wire = await readReply(peek.response,true,undefined,{signal});
            signal.throwIfAborted();
            const next = await retry(response,wire);
            if (next) {
              response = next.response;
              if (next.final) break;
              continue;
            }
            response = new Response(enc.encode(wire.raw), {status:response.status,headers:response.headers});
            break;
          }
          selected = project(response).body?.getReader();
        }
        if (stopped) { await selected?.cancel(); return; }
        const row = await selected?.read();
        signal.throwIfAborted();
        if (!row || row.done) { selected?.releaseLock(); output.close(); }
        else output.enqueue(row.value);
      } catch (error) {
        if (!stopped) output.error(error);
        void selected?.cancel().catch(() => {});
      }
    },
    async cancel(reason) { stopped = true; await selected?.cancel(reason); },
  });
  const headers = new Headers(initial.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  return new Response(stream,{status:initial.status,statusText:initial.statusText,headers});
}
