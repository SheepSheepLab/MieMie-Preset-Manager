// SPDX-License-Identifier: GPL-3.0-or-later
import { RetryConfigurationError } from './retry-native-probe';

type Data = Record<string, unknown>;
type Parse = (text: string) => unknown;

export function yamlObject(value: string, parse: Parse): Data {
  const parsed = parse(value);
  const items = Array.isArray(parsed) ? parsed : [parsed];
  return Object.fromEntries(items.filter(item => item && typeof item === 'object' && !Array.isArray(item)).flatMap(Object.entries));
}

export function excludedKeys(value: string, parse: Parse): unknown[] {
  if (!value) return [];
  const parsed = parse(value);
  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed === 'string') return [parsed];
  return parsed && typeof parsed === 'object' ? Object.keys(parsed) : [];
}

// Compare the effective ST custom settings. The backend merges top-level YAML
// mappings, removes a set of keys, then sends JSON and HTTP header strings.
export function customSettingIdentity(kind: 'body' | 'exclude' | 'headers', value: unknown, parse: Parse, nativeYaml: boolean) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let parsed: unknown;
  try {
    parsed = kind === 'exclude' ? excludedKeys(value, parse) : yamlObject(value, parse);
  } catch {
    return nativeYaml ? null : ['unparsed', value];
  }
  try {
    if (kind === 'exclude') {
      const keys = [...new Set((parsed as unknown[]).map(String))].sort();
      return keys.length ? keys : null;
    }
    const mapping = parsed as Data;
    if (kind === 'headers') {
      // Native object spread replaces exact default names; different casing may
      // append a second value at the HTTP layer. Preserve that distinction.
      const defaults = { 'Content-Type': 'application/json', Authorization: 'Bearer' };
      const headers = new Headers(Object.entries({ ...defaults, ...mapping }).map(([k,v]) => [k,String(v)] as [string,string]));
      const replacesCredential = Object.hasOwn(mapping, 'Authorization'), entries = [...headers];
      if (!replacesCredential && entries.length === 2 && headers.get('authorization') === defaults.Authorization &&
        headers.get('content-type') === defaults['Content-Type']) return null;
      return [replacesCredential, entries];
    }
    const json = JSON.parse(JSON.stringify(mapping));
    if (!Object.keys(json).length) return null;
    return JSON.stringify(json, (_key, item) =>
      item && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
        : item);
  } catch {
    // Retain the original representation when a value cannot be transmitted as JSON or HTTP.
    return ['unparsed', value];
  }
}

const generation = new Set([
  'messages', 'type', 'stream', 'max_tokens', 'max_completion_tokens', 'temperature', 'top_p', 'top_k', 'min_p', 'top_a',
  'stop', 'n', 'seed', 'frequency_penalty', 'presence_penalty', 'repetition_penalty', 'logit_bias', 'logprobs',
  'top_logprobs', 'tools', 'tool_choice', 'parallel_tool_calls', 'json_schema', 'response_format', 'reasoning_effort',
  'enable_web_search', 'include_reasoning', 'use_sysprompt', 'chat_id', 'request_images', 'request_image_resolution',
  'request_image_aspect_ratio', 'user_name', 'char_name', 'group_names', 'verbosity',
]);
// These fields are copied literally to the upstream OpenAI request by the custom backend.
const nativeOpenAiFields = new Set(['messages', 'temperature', 'max_tokens', 'max_completion_tokens', 'stream',
  'presence_penalty', 'frequency_penalty', 'top_p', 'top_k', 'stop', 'logit_bias', 'seed', 'n', 'tools', 'tool_choice']);
const connection = new Set([
  'model', 'chat_completion_source', 'secret_id', 'custom_url', 'reverse_proxy', 'proxy_password', 'vertexai_auth_mode',
  'vertexai_region', 'vertexai_express_project_id', 'azure_base_url', 'azure_deployment_name', 'azure_api_version',
  'workers_ai_account_id', 'zai_endpoint', 'siliconflow_endpoint', 'minimax_endpoint', 'custom_include_headers',
  'custom_include_body', 'custom_exclude_body', 'custom_prompt_post_processing', 'provider', 'quantizations',
  'allow_fallbacks', 'use_fallback', 'middleout', 'nanogpt_provider', 'nanogpt_payg_override',
]);
const inference = new Set(['thinking', 'thinking_config', 'reasoning', 'reasoning_effort', 'include_reasoning',
  'cache_control', 'cache', 'enable_cache', 'cache_prompt', 'prompt_caching', 'prompt_cache_ttl', 'thinking_budget', 'extra_body']);
const inferenceProperties = new Set(['type', 'enabled', 'budget_tokens', 'max_tokens', 'exclude', 'effort', 'ttl',
  'thinking_budget', 'thinking_level', 'include_thoughts', 'thinkingBudget', 'thinkingLevel', 'includeThoughts',
  'reasoning', 'reasoning_effort', 'include_reasoning', 'thinking', 'thinking_config', 'thinkingConfig', 'google',
  'anthropic', 'cache_control', 'cache_prompt']);
const targetPrivate = /authorization|credential|cookie|secret|password|api[-_]?key|auth[-_]?token|access[-_]?token|headers?|endpoint|(?:^|_)(?:url|uri|proxy|base_url)(?:_|$)/i;
const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function knownInference(value: unknown): boolean {
  if (!value || typeof value !== 'object') return true;
  if (Array.isArray(value)) return value.every(knownInference);
  return Object.entries(value).every(([key, child]) => inferenceProperties.has(key) && knownInference(child));
}
function hasConnectionFields(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) => targetPrivate.test(key) || hasConnectionFields(child));
}
function cannotTransfer(): never {
  throw new RetryConfigurationError('备用连接无法原样承接本轮使用的扩展参数，请核对连接的接口类型与预设。');
}
function overrides(value: unknown, parse: Parse) {
  if (typeof value !== 'string' || !value) return {};
  try { return yamlObject(value, parse); } catch { return {}; } // Native ignores invalid YAML.
}
function exclusions(value: unknown, parse: Parse) {
  if (typeof value !== 'string' || !value) return [];
  try { return excludedKeys(value, parse); } catch { return []; }
}

// ST's custom adapter forwards additional generation parameters through custom_include_body.
// Top-level passthrough alone would silently lose options such as an auxiliary API's thinking object.
export function transferGeneration(body: Data, from: Data, target: Data, sameEndpoint: boolean, direct: boolean, parse: Parse) {
  const sameSource = from.chat_completion_source === target.chat_completion_source;
  const custom = target.chat_completion_source === 'custom';
  const result: Data = { ...target };
  const processing = (value: unknown) => value === 'claude' ? 'merge' : value ?? '';
  if (target.custom_prompt_post_processing !== undefined &&
    processing(target.custom_prompt_post_processing) !== processing(body.custom_prompt_post_processing)) {
    throw new RetryConfigurationError('备用连接的提示词后处理会改变本轮消息，请核对这条连接的后处理设置。');
  }
  if (body.custom_prompt_post_processing !== undefined) result.custom_prompt_post_processing = body.custom_prompt_post_processing;
  const own = overrides(target.custom_include_body, parse);
  const excluded = exclusions(target.custom_exclude_body, parse);
  const sourceCustom = from.chat_completion_source === 'custom' && !direct;
  const input = sourceCustom ? overrides(body.custom_include_body, parse) : {};
  const omitted = sourceCustom ? exclusions(body.custom_exclude_body, parse) : [];
  const extra: Data = {};
  function include(key: string, value: unknown) {
    if (targetPrivate.test(key) || hasConnectionFields(value)) cannotTransfer();
    if (Object.hasOwn(own, key)) {
      if (!sameValue(own[key], value)) cannotTransfer();
      return;
    }
    if (excluded.includes(key)) cannotTransfer();
    if (!sameEndpoint && !(inference.has(key) && knownInference(value))) cannotTransfer();
    if (!custom) {
      // Within one native dialect the host applies the same backend conversion.
      if (!sameSource || direct) cannotTransfer();
      result[key] = value;
      return;
    }
    extra[key] = value;
  }
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || connection.has(key)) continue;
    if (generation.has(key)) {
      const originalValue = Object.hasOwn(input, key) ? input[key] : value;
      if (custom && !omitted.includes(key) &&
        (excluded.includes(key) || Object.hasOwn(own, key) && !sameValue(own[key], originalValue))) cannotTransfer();
      result[key] = value;
      // The auxiliary body is an OpenAI wire request; these fields are not
      // generally forwarded by ST's custom backend just because they are top-level.
      if (direct && custom && !nativeOpenAiFields.has(key)) {
        extra[key] = value;
      }
    } else if (key === 'assistant_prefill' && sameSource && target.chat_completion_source === 'claude') {
      result[key] = value;
    } else if (sameSource && sameEndpoint && !direct && !targetPrivate.test(key) && !hasConnectionFields(value)) {
      result[key] = value;
    } else {
      include(key, value);
    }
  }
  if (sourceCustom) {
    for (const [key, value] of Object.entries(input)) {
      if (connection.has(key) || targetPrivate.test(key)) continue; // The destination supplies its own connection contract.
      if (Object.hasOwn(own, key) && sameValue(own[key], value)) continue;
      if (generation.has(key)) {
        if (['messages', 'tools', 'tool_choice', 'model', 'stream'].includes(key) && !sameValue(body[key], value)) cannotTransfer();
        if (!custom || excluded.includes(key) || Object.hasOwn(own, key)) cannotTransfer();
        extra[key] = value;
      } else {
        include(key, value);
      }
    }
    const retained = omitted.filter((key): key is string => typeof key === 'string' && !connection.has(key));
    if (retained.some(key => Object.hasOwn(own, key))) cannotTransfer();
    if (retained.length) {
      if (!custom && retained.some(key => !generation.has(key))) cannotTransfer();
      for (const key of retained) delete result[key];
      if (custom) result.custom_exclude_body = JSON.stringify([...new Set([...excluded, ...retained])]);
    }
  }
  if (Object.keys(extra).length) result.custom_include_body = JSON.stringify({ ...own, ...extra });
  return result;
}
