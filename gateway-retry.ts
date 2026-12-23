// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { customSettingIdentity, yamlObject } from './retry-transfer';

type Data = Record<string, unknown>;
type Fetch = typeof fetch;

export function gatewayRetryUrl(body: Data): string | undefined {
  if (body.chat_completion_source !== 'custom' || typeof body.custom_url !== 'string') return;
  try {
    const url = new URL(body.custom_url);
    if ((url.protocol === 'http:' || url.protocol === 'https:') &&
        !url.username && !url.password && !url.search && !url.hash) return body.custom_url;
  } catch { /* Ignore malformed custom endpoints. */ }
  return undefined;
}

const protocol = 'miemie-retry-v1';
const baseHeader = 'X-MieMie-Retry-Id';
const queryHeader = 'X-MieMie-Retry-Query';
const loopback = ['127.0.0.1', 'localhost', '[::1]'];
const statusPath = '/api/backends/chat-completions/status';
const probes = new Map<string, { mode: 'bridge' | 'local' | 'unavailable'; expires: number }>();
function nativeYaml(host: Window) {
  return (host as Window & { SillyTavern?: { libs?: { yaml?: { parse(value: string): unknown } } } }).SillyTavern?.libs?.yaml?.parse;
}
function connectionKey(host: Window, body: Data) {
  const yaml = nativeYaml(host);
  return JSON.stringify([host.location.href, gatewayRetryUrl(body), body.secret_id,
    customSettingIdentity('headers', body.custom_include_headers, yaml ?? JSON.parse, Boolean(yaml))]);
}
function remember(key: string, mode: 'bridge' | 'local' | 'unavailable') {
  if (!probes.has(key) && probes.size >= 24) probes.delete(probes.keys().next().value!);
  const receipt = { mode, expires: Date.now() + (mode === 'unavailable' ? 20000 : 120000) };
  probes.set(key, receipt);
  return receipt;
}

/** Reuse a capability query already made by another gateway-aware component. */
export function observeGatewayCapability(input: RequestInfo | URL, init: RequestInit | undefined, host: Window, response: Promise<Response>) {
  if (typeof input !== 'string' || !input.endsWith(statusPath) || init?.method !== 'POST' ||
      typeof init.body !== 'string' || !/x-miemie-retry-query/i.test(init.body)) return;
  try {
    if (new URL(input, host.location.href).href !== new URL(statusPath, host.location.href).href) return;
    const body = JSON.parse(init.body) as Data;
    if (!gatewayRetryUrl(body) || typeof body.custom_include_headers !== 'string') return;
    const headers = yamlObject(body.custom_include_headers, nativeYaml(host) ?? JSON.parse);
    const queries = Object.keys(headers).filter(name => name.toLowerCase() === queryHeader.toLowerCase());
    if (queries.length !== 1 || headers[queries[0]] !== 'capabilities') return;
    delete headers[queries[0]];
    const key = connectionKey(host, { ...body, custom_include_headers: JSON.stringify(headers) });
    void response.then(result => {
      if (!result.ok) return;
      // The requester parses its own native receipt. Do not clone or parse a
      // potentially large ordinary model list returned by a non-gateway.
      const parse = result.json;
      result.json = async function () {
        const receipt = await parse.call(this);
        if (receipt?.miemie_retry?.protocol === protocol) remember(key, 'bridge');
        return receipt;
      };
    }).catch(() => {});
  } catch { /* The original caller still receives its native response. */ }
}

async function readStatus(fetchLocal: Fetch, url: string, init: RequestInit = {}): Promise<Data | undefined> {
  try {
    const response = await fetchLocal(url, {
      credentials: 'omit', cache: 'no-store', redirect: 'error', ...init,
    });
    if (response.ok) return await response.json();
  } catch { /* Normal for gateways without this optional interface. */ }
  return undefined;
}

export function gatewayRequestId(crypto: Crypto | undefined): string | undefined {
  if (!crypto?.getRandomValues) return;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function addGatewayHeader(body: Data, header: string, valueToAdd: string, host: Window): Promise<string | undefined> {
  const original = body.custom_include_headers;
  let value: unknown = {};
  if (typeof original === 'string' && original.trim()) {
    try { value = JSON.parse(original); }
    catch {
      try {
        const { yaml } = await import(/* webpackIgnore: true */ new URL('lib.js', host.location.href).href) as
          { yaml: { parse(source: string): unknown } };
        value = yaml.parse(original);
      } catch { return; }
    }
  }
  const rows = Array.isArray(value) ? value : [value];
  if (rows.some(row => row && typeof row === 'object' &&
    Object.keys(row).some(key => key.toLowerCase() === header.toLowerCase()))) return;
  return JSON.stringify([...rows, { [header]: valueToAdd }]);
}

export const retryHeaders = (body: Data, id: string, host: Window) => addGatewayHeader(body, baseHeader, id, host);

interface RetryChannel {
  read(id: string, signal: AbortSignal): Promise<Data | undefined>;
  cancel?(id: string, lifetime: AbortSignal): void;
}

/** Use the same server-side connection as the generation. A phone browser
 * connected to a remote Tavern cannot resolve the Tavern host's localhost. */
export async function connectGatewayRetry(fetchLocal: Fetch, body: Data, host: Window,
  requestHeaders?: HeadersInit, discover = true, caller?: AbortSignal): Promise<RetryChannel | undefined> {
  const configured = gatewayRetryUrl(body);
  if (!configured) return undefined;
  if (!discover && !probes.size) return undefined;
  const key = connectionKey(host, body);
  let known = probes.get(key);
  // Ordinary notifications can use a confirmed channel, but do not need a
  // discovery request before sending to an otherwise unknown Custom endpoint.
  if (!discover && (!known || known.mode === 'unavailable' || known.expires <= Date.now())) return undefined;
  const headers = new Headers(requestHeaders);
  headers.set('content-type', 'application/json');
  const bridge = async (query: string, signal: AbortSignal) => {
    const custom_include_headers = await addGatewayHeader(body, queryHeader, query, host);
    if (!custom_include_headers || signal.aborted) return undefined;
    const envelope = await readStatus(fetchLocal, statusPath, {
      method: 'POST', headers, credentials: 'same-origin', signal,
      body: JSON.stringify({ chat_completion_source: 'custom', custom_url: configured,
        custom_include_headers, secret_id: body.secret_id }),
    });
    const status = envelope?.miemie_retry;
    return status && typeof status === 'object' && !Array.isArray(status) ? status as Data : undefined;
  };
  const url = new URL(configured);
  const local = loopback.includes(url.hostname) && loopback.includes(new URL(host.location.href).hostname) &&
    /^\/v1\/?$/.test(url.pathname) ? url.origin + '/v1/miemie/retry' : undefined;
  if (!known || known.expires <= Date.now()) {
    // Discovery is only an optional probe of an unknown endpoint. Never
    // apply its budget to a known request, its status or its cancellation.
    const probe = async (query: (signal: AbortSignal) => Promise<Data | undefined>) => {
      if (caller?.aborted) return;
      const controller = new AbortController();
      const stop = () => controller.abort();
      caller?.addEventListener('abort', stop, { once: true });
      const timer = setTimeout(stop, 1200);
      try { return await query(controller.signal); }
      finally {
        clearTimeout(timer);
        caller?.removeEventListener('abort', stop);
      }
    };
    const detected = await probe(signal => bridge('capabilities', signal));
    const mode = detected?.protocol === protocol ? 'bridge' :
      local && (await probe(signal => readStatus(fetchLocal, local, { signal })))?.protocol === protocol ? 'local' : 'unavailable';
    if (caller?.aborted) return;
    known = remember(key, mode);
  }
  if (known.mode === 'bridge') return { read: (id, signal) => bridge('status:' + id, signal) };
  if (known.mode === 'local' && local) return {
    read: (id, signal) => readStatus(fetchLocal, local + '/' + id, { signal }),
    cancel(id, lifetime) {
      void fetchLocal(local + '/' + id, {
        method: 'DELETE', credentials: 'omit', redirect: 'error', signal: lifetime,
      }).catch(() => undefined);
    },
  };
  return undefined;
}

export function watchGatewayRetry(readStatus: (signal: AbortSignal) => Promise<Data | undefined>, onState: (state?: Data) => void) {
  const tracking = new AbortController();
  async function poll() {
    const status = await readStatus(tracking.signal);
    if (tracking.signal.aborted) return;
    onState(status);
    if (!tracking.signal.aborted) timer = setTimeout(poll, 420);
  }
  let timer = setTimeout(poll, 420);
  return {
    stop() {
      clearTimeout(timer);
      tracking.abort();
    },
  };
}

export function gatewayTerminal(response: Response, status?: Data): Response {
  const error = status?.error;
  if (status?.state !== 'stopped' || !error || typeof error !== 'object') return response;
  const info = error as Data;
  if (info.code !== 429 || (info.type !== 'rate_limit_error' && info.type !== 'insufficient_quota')) return response;
  const message = info.type === 'insufficient_quota' ? '模型接口的配额或余额已用完，请检查配额和账单。' :
    '模型接口暂时限流，请等待后再发送。';
  const headers = new Headers({ 'content-type': 'application/json' });
  const retry = info.retry_after;
  if (typeof retry === 'string' &&
      (/^\d+$/.test(retry) || /^[A-Za-z0-9 ,:]+ GMT$/.test(retry))) headers.set('retry-after', retry);
  void response.body?.cancel().catch(() => undefined);
  return new Response(JSON.stringify({ error: { message, type: info.type, code: 429, retry_owner: 'gateway' } }),
    { status: 429, headers });
}
