// SPDX-License-Identifier: GPL-3.0-or-later
import type { LogSend } from './context-log-store';
import { nativeGoogle, wasBlocked, type SafetyCandidate, type SafetyRecord } from './safety-analysis';

const categories = ['HATE_SPEECH','HARASSMENT','SEXUALLY_EXPLICIT','DANGEROUS_CONTENT'];
const channels = new Map(Object.entries({
  vertexai:'Vertex AI', makersuite:'Gemini API', openrouter:'OpenRouter', custom:'兼容接口',
  openai:'OpenAI', claude:'Claude', cohere:'Cohere', mistralai:'Mistral AI', deepseek:'DeepSeek',
}));
const policy = new Set(['SAFETY','BLOCKLIST','PROHIBITED_CONTENT','SPII','IMAGE_SAFETY','IMAGE_PROHIBITED_CONTENT']);
const unspecified = new Set(['UNSPECIFIED','BLOCK_REASON_UNSPECIFIED','BLOCKED_REASON_UNSPECIFIED']);
export type Rating = [string|undefined,number|undefined,string|undefined,number|undefined,boolean|undefined,boolean];
function ratings(scored?: SafetyRecord['promptFeedback']) {
  if (!scored?.safetyRatings?.length) return;
  return categories.map((name): Rating|null => {
    const r = scored.safetyRatings!.find(it => it.category === 'HARM_CATEGORY_' + name);
    return r ? [r.probability,r.probabilityScore,r.severity?.replace(/^HARM_SEVERITY_/,''),r.severityScore,
      r.blocked,wasBlocked(scored,r.category)] : null;
  });
}
const state = (status:string,color:number,note?:string) => ({status,color,note});
function classify(r?: SafetyRecord, c?: SafetyCandidate) {
  if (!r) return state('未记录安全分析',2,'这次发送只保留了原有日志。');
  const reason = r.promptFeedback?.blockReason;
  const finish = c?.finishReason, end = c?.finish_reason, native = c?.native_finish_reason;
  if (r.ending === 'stopped') return state('玩家已停止',3);
  if (r.ending === 'aborted') return state('请求已中止',3,'没有收到玩家停止操作的确认。');
  if (r.ending === 'connection') return state('连接异常',3,c?.text?'断开前已收到部分正文。':undefined);
  if (r.hostBlock) return state('输入被拦截',1,'酒馆提示输入被拦截，未保留原始评分。');
  if (reason && !unspecified.has(reason) || wasBlocked(r.promptFeedback)) return state('输入被拦截',1);
  if (finish && policy.has(finish) || wasBlocked(c))
    return state('输出被拦截',1,c?.text?'拦截前已收到部分正文。':undefined);
  if (r.errorCode != null) return state('上游 API 报错',3);
  if (r.http && r.http >= 400) return state('酒馆请求失败',3);
  if (r.moderated || end === 'content_filter' || native && policy.has(native))
    return state('接口报告过滤',1,'未明确回报拦截发生在输入还是输出。');
  if (r.error) return state('请求报错',3,'未返回可核实的上游错误码。');
  if (r.ending === 'incomplete') return state('未收到完整回报',3);
  if (!r.ending) return state('等待回报',2);
  if (c?.refusal) return state('模型拒绝作答',3,'接口明确回报了拒绝字段。');
  if (finish === 'MAX_TOKENS' || native === 'MAX_TOKENS') return state('达到输出上限',3);
  if (end === 'length') return state('达到长度限制',3);
  if (finish === 'RECITATION' || native === 'RECITATION') return state('引用限制',3);
  if (finish === 'MALFORMED_FUNCTION_CALL') return state('工具调用格式异常',3);
  if (end === 'tool_calls' || end === 'function_call' || c?.tools && !c.text) return state('工具调用',2);
  if (r.ending === 'unobserved') return state('结束原因不明',2);
  if (finish === 'STOP' || !finish && (end === 'stop' || !end && native === 'STOP')) {
    if (!c?.text) return state('未观测到正文',2);
    if (r.convertedHost && nativeGoogle(r.source) && !r.stream && !finish) return state('宿主报告结束',2);
    return state('正常结束',0);
  }
  if (!finish && !native && !end && c?.text) return state('已收到正文',2,'本次未返回结束原因。');
  return state('结束原因不明',2);
}
function origin(r?:SafetyRecord) {
  if (!r) return '本机记录';
  if (r.hostBlock || nativeGoogle(r.source) && !r.stream && !r.candidates?.some(c=>c.finishReason || c.safetyRatings)
      && !r.promptFeedback && !r.usageMetadata && !r.errorCode) return '酒馆转换';
  if (r.errorCode == null && !r.usage && !r.usageMetadata && !r.promptFeedback && !r.candidates?.length) return '本机记录';
  return r.source === 'openrouter' || r.source === 'custom' ? '中转回报' : '接口回报';
}
function clock(at:number) {
  const t = new Date(at);
  return [t.getHours(),t.getMinutes(),t.getSeconds()].map(n=>String(n).padStart(2,'0')).join(':');
}
export function describeSend(send:LogSend, slots:Set<string>, index?:number) {
  const data = send.safety, candidates = data?.candidates ?? [];
  const primary = candidates[0];
  const c = candidates.find(item=>item.index === index) ?? primary;
  const slot = send.slot;
  const source = origin(data);
  const step = data?.hostBlock || data?.promptFeedback?.blockReason || wasBlocked(data?.promptFeedback) ||
    (!c?.safetyRatings?.length && data?.promptFeedback?.safetyRatings?.length) ? 'input' : 'output';
  return {
    data, at:send.at, time:clock(send.at), model:send.model || '未记录', version:data?.modelVersion ?? data?.model,
    via:data?.express ? 'Vertex AI Express' : data?.source ? channels.get(data.source) ?? data.source : '渠道未记录',
    live:data?.stream, kind:send.kind, floor:slot && slots.has(slot.stamp) ? slot.floor : null,
    historical:!!slot && !slots.has(slot.stamp), branch:(slot?.swipe ?? 0)+1,
    step, source, end:c?.finishReason, reason:data?.promptFeedback?.blockReason, native:c?.native_finish_reason,
    compat:c?.finish_reason, err:data?.errorCode, http:data?.http,
    rating:ratings(c),input:ratings(data?.promptFeedback),
    first:primary?.first, ms:data?.elapsed, speed:primary?.speed, usage:data?.usageMetadata, oa:data?.usage,
    confirmed:send.usage, multi:candidates.length>1, candidate:c, ...classify(data,c),
  };
}
export type SafetyView = ReturnType<typeof describeSend>;
export function figures(m:SafetyView) {
  const g=m.usage, o=m.oa;
  return { input:g?.promptTokenCount ?? o?.prompt_tokens ?? m.confirmed?.inputTokens,
    cached:g?.cachedContentTokenCount ?? o?.prompt_tokens_details?.cached_tokens ?? m.confirmed?.cachedTokens,
    output:g?.candidatesTokenCount ?? o?.completion_tokens,
    thought:g?.thoughtsTokenCount ?? o?.completion_tokens_details?.reasoning_tokens,
    tool:g?.toolUsePromptTokenCount, total:g?.totalTokenCount ?? o?.total_tokens };
}

// The inspector is an evidence projection, never a reconstructed response.
// Preserve independent emissions and make local calculations distinguishable.
export function fields(m:SafetyView) {
  const d=m.data;
  if (!d) return {};
  const ratings = (s:SafetyRecord['promptFeedback']) => s?.changes?.map(({frame,values})=>({frame,...values}));
  return {
    '浏览器观测':{http:d.http,stream:d.stream,ending:d.ending,elapsedMs:d.elapsed},
    '酒馆拦截提示':d.hostBlock,
    '回报字段':{
      modelVersion:d.modelVersion, model:d.model, errorCode:d.errorCode, moderation_blocked:d.moderated,
      promptFeedback:d.promptFeedback && {blockReason:d.promptFeedback.blockReason,safetyRatings:ratings(d.promptFeedback)},
      candidates:d.candidates?.map(c=>({
        index:c.index,finishReason:c.finishReason,finish_reason:c.finish_reason,native_finish_reason:c.native_finish_reason,
        refusalPresent:c.refusal,safetyRatings:ratings(c),
      })),
      usageMetadata:d.usageMetadata,usage:d.usage,
    },
  };
}
