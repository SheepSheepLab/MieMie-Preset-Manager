// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import type { VertexPolicy } from './retry-settings';

// Google model deployment matrix, checked 2026-12-10:
// https://docs.cloud.google.com/gemini/platform/resources/locations
// ST 1.18 builds single-region/global hostnames. The "us" and "eu" multi-regions
// require a different .rep.googleapis.com hostname; they are not interchangeable.
const regionsByModel = new Map<string, readonly string[]>();
function register(models: string, regions: string) {
  const available = regions.split(' ');
  for (const model of models.split(' ')) regionsByModel.set(model, available);
}
const us = 'us-west1 us-west4 us-central1 us-east1 us-east4 us-east5 us-south1';
const eu = 'europe-west1 europe-west4 europe-north1 europe-central2 europe-southwest1';
register('gemini-2.5-pro', `global ${us} northamerica-northeast1 ${eu} europe-west8 europe-west9 asia-northeast1`);
register('gemini-2.5-flash', `global ${us} northamerica-northeast1 southamerica-east1 ${eu} europe-west2 europe-west3 europe-west8 europe-west9 asia-south1 asia-southeast1 asia-northeast1 australia-southeast1 asia-northeast3`);
register('gemini-2.5-flash-lite', `global ${us} ${eu} europe-west8 europe-west9`);
register('gemini-2.5-flash-image', `global ${us} ${eu} europe-west8`);
register('gemini-2.5-pro-tts', `global ${us} ${eu}`);
register('gemini-2.5-flash-tts gemini-2.5-flash-lite-preview-tts', `global ${us} northamerica-northeast1 ${eu}`);
register('gemini-3.5-flash', 'global northamerica-northeast1 europe-west2 europe-west3 asia-south1 asia-southeast1 asia-northeast1 australia-southeast1');
register('gemini-3.5-flash-lite', 'global asia-south1');
register('gemini-3.8-flash', 'global northamerica-northeast1 asia-northeast1');
register('gemini-4-argon', 'global europe-west2 asia-southeast1');
register('gemini-3.1-pro-preview gemini-3-flash-preview gemini-3.1-flash-lite gemini-3.1-flash-image gemini-3.1-flash-lite-image gemini-3-pro-image gemini-3.6-flash gemini-3.7-flash gemini-3.8-flash-cyber gemini-3.8-flash-tts gemini-3.8-flash-lite-tts gemini-4-hydrogen gemini-4-carbon gemini-4-neon gemini-4-neon-cyber-permissive gemini-4-carbon-cyber-permissive gemini-4-argon-cyber-permissive gemini-omni-1.2-flash gemini-omni-1.1-flash-preview gemini-omni-flash-preview gemini-nano-banana-3 gemini-nano-banana-2.1 gemini-robotics-er-2-preview gemini-robotics-er-2-streaming-preview', 'global');

export function vertexRetryRegions(model: string, mode?: 'express-global' | 'standard', body?: Record<string, unknown>) {
  if (!mode) return [];
  const modelId = model.replace(/^(?:publishers\/google\/)?models\//, '');
  const regions = regionsByModel.get(modelId) ?? [];
  // A regional cached-content resource can only be used at its own location.
  const cache = body?.cachedContent ?? body?.cached_content;
  const bound = typeof cache === 'string' && /^projects\/[^/]+\/locations\/([^/]+)\/cachedContents\//.exec(cache);
  if (bound) return regions.filter(region => region === bound[1] && (mode !== 'express-global' || region === 'global'));
  if (mode === 'express-global') return regions.filter(region => region === 'global');
  return regions;
}

// Work on the private request only. No profile mutations or discovery probes.
export function preferGlobal(body: Record<string, unknown>, policy?: VertexPolicy) {
  if (policy !== 'global' || body.chat_completion_source !== 'vertexai' || body.reverse_proxy ||
      body.vertexai_region === 'global' || typeof body.model !== 'string') return false;
  const mode = body.vertexai_auth_mode === 'full' || body.vertexai_express_project_id ? 'standard' : 'express-global';
  return vertexRetryRegions(body.model, mode, body).includes('global');
}
