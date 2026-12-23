// SPDX-License-Identifier: GPL-3.0-or-later
import { RetryConfigurationError } from './retry-native-probe';

type Data = Record<string, unknown>;
type Medium = 'image' | 'audio' | 'video';
const object = (value: unknown): Data => value && typeof value === 'object' ? value as Data : {};
const rows = (value: unknown) => Array.isArray(value) ? value.map(object) : [];
const google = (s: string) => s === 'vertexai' || s === 'makersuite';

// ST 1.18, openai.js isImageInliningSupported/isAudioInliningSupported/isVideoInliningSupported.
// These checks apply only to alternative models. The current request is already prepared by ST.
const vision = ['chatgpt-4o-latest','gpt-4-turbo','gpt-4-vision','gpt-4.1','gpt-4.5-preview','gpt-4o','gpt-5',
  'o1','o3','o4-mini','claude-3','claude-opus-4','claude-sonnet-4','claude-haiku-4','c4ai-aya-vision','command-a-vision',
  'gemini-2.0','gemini-2.5','gemini-3','gemini-exp-1206','learnlm','gemini-robotics','gemma-3-27b','gemma-3-12b',
  'gemma-3-4b','gemma-4','mistral-small-2503','mistral-small-2506','mistral-small-latest','mistral-medium-latest',
  'mistral-medium-2505','mistral-medium-2508','pixtral','grok-4','grok-2-vision','moonshot-v1-8k-vision-preview',
  'moonshot-v1-32k-vision-preview','moonshot-v1-128k-vision-preview','kimi-k2.5','kimi-latest','glm-4.5v','glm-4.6v',
  'glm-5v-turbo','autoglm-phone','Qwen/Qwen3-VL-32B-Instruct','Qwen/Qwen3-VL-8B-Instruct','Qwen/Qwen3-VL-235B-A22B-Instruct',
  'Qwen/Qwen3-VL-30B-A3B-Instruct','zai-org/GLM-4.5V'];
const video = ['gemini-2.0','gemini-2.5','gemini-exp-1206','gemini-3','gemma-4','glm-4.5v','glm-4.6v','glm-5v-turbo'];
const audio = ['gemini-2.0','gemini-2.5','gemini-3','gemini-exp-1206','gpt-4o-audio','gpt-4o-realtime',
  'gpt-4o-mini-audio','gpt-4o-mini-realtime','gpt-audio','gpt-realtime'];
const imageOutput = new Set(['gemini-2.0-flash-exp','gemini-2.0-flash-exp-image-generation','gemini-2.0-flash-preview-image-generation',
  'gemini-2.5-flash-image-preview','gemini-2.5-flash-image','gemini-3-pro-image-preview','gemini-3.1-flash-image-preview']);
const inList = (value: unknown, item: string) => Array.isArray(value) && value.includes(item);

function accepts(medium: Medium, source: string, model: string, catalog: Data) {
  if (source === 'openrouter') return inList(object(catalog.architecture).input_modalities, medium);
  if (medium === 'audio') return source === 'custom' || (google(source) || source === 'openai') && audio.some(id => model.includes(id));
  if (medium === 'video') return (google(source) || source === 'zai') && video.some(id => model.includes(id));
  if (source === 'custom' || source === 'cometapi') return true;
  if (google(source) || ['openai','azure_openai','claude','cohere','xai','zai','siliconflow'].includes(source))
    return vision.some(id => model.includes(id));
  if (source === 'mistralai' || source === 'nanogpt') return !!object(catalog.capabilities).vision;
  if (source === 'aimlapi') return inList(catalog.features,'openai/chat-completion.vision');
  if (source === 'chutes' || source === 'pollinations') return inList(catalog.input_modalities,'image');
  if (source === 'electronhub') return !!object(catalog.metadata).vision;
  if (source === 'moonshot') return !!catalog.supports_image_in;
  if (source === 'workers_ai') return rows(catalog.properties).some(p => p.property_id === 'vision' && p.value === 'true');
  return false;
}

function location(value: unknown) {
  if (typeof value !== 'string' || !value) return value || '';
  try { const url = new URL(value); url.hash = ''; if (!url.search) url.pathname = url.pathname.replace(/\/+$/,''); return url.href; }
  catch { return value; }
}

export function verifyRetryMedia(first: Data, next: Data, loadedModel: Data = {}) {
  const source = String(next.chat_completion_source), model = String(next.model);
  const sameModel = model === first.model && source === first.chat_completion_source;
  const sameEndpoint = sameModel && ['custom_url','reverse_proxy','azure_base_url','azure_deployment_name','workers_ai_account_id',
    'zai_endpoint','siliconflow_endpoint','minimax_endpoint','vertexai_express_project_id'].every(k => location(first[k]) === location(next[k]));
  if (sameEndpoint) return;
  // In ST's native chat backend this switch enables image output only in Gemini's image model branch.
  if (first.request_images && google(String(first.chat_completion_source)) && imageOutput.has(String(first.model)) && (!google(source) || !imageOutput.has(model) ||
      first.request_image_resolution && /^gemini-3/.test(String(first.model)) && !/^gemini-3/.test(model)))
    throw new RetryConfigurationError('该连接无法按当前模型的设置生成图像。');
  const features = new Set<Medium>();
  for (const message of rows(first.messages)) {
    if (message.signature || rows(message.tool_calls).some(call => call.signature) || rows(message.content).some(part => part.thoughtSignature))
      throw new RetryConfigurationError('本轮含绑定原接口与模型的思考签名，该连接无法承接。');
    for (const part of rows(message.content)) {
      if (part.type === 'image_url') features.add('image');
      if (part.type === 'audio_url') features.add('audio');
      if (part.type === 'video_url') features.add('video');
      if (part.type === 'input_audio' && !(source === 'custom' || source === 'openai' || source === 'openrouter'))
        throw new RetryConfigurationError('该连接无法原样承接本轮提供的原始音频。');
      if (part.cache_control && source !== first.chat_completion_source && source !== 'custom' && source !== 'openrouter')
        throw new RetryConfigurationError('该连接无法承接本轮消息内的缓存设置。');
    }
  }
  for (const medium of features) if (!accepts(medium,source,model,loadedModel))
    throw new RetryConfigurationError('该连接无法确认能承接本轮的' + ({image:'图像', audio:'音频',video:'视频'}[medium]) + '输入。');
}
