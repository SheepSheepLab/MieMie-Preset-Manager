// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

import { bounded } from './async-scope';
import { api, raw, fileMirrorPath, parseCatalog, parseRelease, record, type CatalogItem, type CatalogRelease } from './preset-catalog-data';
export { releaseLink, type CatalogItem, type CatalogRelease } from './preset-catalog-data';

declare const __MIEMIE_PRESET_DOWNLOAD_ORIGIN__: string;
const mirror = typeof __MIEMIE_PRESET_DOWNLOAD_ORIGIN__ === 'string' ? __MIEMIE_PRESET_DOWNLOAD_ORIGIN__ : '';

// A slow mirror is still a usable route. Probe the public origin on slow
// connection setup, but only discard a route on success elsewhere or cancellation.
async function publicRead<T>(signal: AbortSignal, primary: (signal: AbortSignal) => Promise<T>,
  fallback: (signal: AbortSignal) => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const a = new AbortController(), b = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start!: () => void;
  const queued = new Promise<void>(resolve => { start = resolve; });
  const cancel = () => { a.abort(); b.abort(); start(); };
  signal.addEventListener('abort', cancel, { once:true });
  try {
    timer = setTimeout(start, 2500);
    const first = primary(a.signal).catch(error => { start(); throw error; });
    const other = queued.then(() => { b.signal.throwIfAborted(); return fallback(b.signal); });
    const winner = await Promise.any([
      first.then(data => ({ data, unused: b })),
      other.then(data => ({ data, unused: a })),
    ]);
    winner.unused.abort();
    return winner.data;
  } catch (error) {
    signal.throwIfAborted();
    throw error instanceof AggregateError ? error.errors[1] : error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

interface CatalogResult { items: CatalogItem[]; mirrored: boolean; releases: CatalogRelease[] }

export function fetchCatalog(host: Window, signal: AbortSignal): Promise<CatalogResult> {
  return bounded(async request => {
    const fromMirror = async (request: AbortSignal): Promise<CatalogResult> => {
      const response = await host.fetch(`${mirror}/v1/catalog.json`, {
        signal: request, credentials: 'omit', redirect: 'error',
      });
      if (!response.ok) throw Error('官方预设下载服务暂时不可用。');
      const data: unknown = await response.json();
      if (!record(data) || data.schemaVersion !== 1 || !Array.isArray(data.releases))
        throw Error('官方预设下载目录格式无效。');
      const items = parseCatalog(data.catalog);
      const releases = data.releases.flatMap(value => { const release = parseRelease(value); return release ? [release] : []; });
      const byTag = new Map(releases.map(release => [release.tag, release]));
      if (items.some(item => byTag.get(item.tag)?.id !== item.releaseId))
        throw Error('官方预设下载目录中的发行信息不一致。');
      return { items, mirrored: true, releases };
    };
    const fromOrigin = async (request: AbortSignal): Promise<CatalogResult> => {
      const response = await host.fetch(`${raw}/main/catalog.json`, { signal: request, credentials: 'omit' });
      if (!response.ok) throw Error(`预设下载目录无法读取（HTTP ${response.status}）。`);
      return { items: parseCatalog(await response.json()), mirrored: false, releases: [] };
    };
    return mirror ? publicRead(request, fromMirror, fromOrigin) : fromOrigin(request);
  }, [signal], null, '预设下载目录读取');
}

export function fetchReleases(host: Window, signal: AbortSignal, needed?: Iterable<number>): Promise<CatalogRelease[]> {
  const remaining = needed && new Set(needed);
  return bounded(async request => {
    const found = new Map<number, CatalogRelease>();
    for (let page = 1; !remaining || remaining.size; page++) {
      request.throwIfAborted();
      const response = await host.fetch(`${api}?per_page=100${page === 1 ? '' : '&page=' + page}`, {
        signal: request, credentials: 'omit', headers: { Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) throw Error('GitHub 发行列表暂时无法读取。');
      const list: unknown = await response.json();
      if (!Array.isArray(list)) throw Error('GitHub 发行列表格式无效。');
      const before = found.size;
      for (const value of list) {
        const release = parseRelease(value);
        if (release) { found.set(release.id, release); remaining?.delete(release.id); }
      }
      if (list.length < 100) break;
      if (before === found.size) throw Error('GitHub 返回了重复或无效的发行列表。');
    }
    return [...found.values()];
  }, [signal], null, '发行列表读取');
}

export function fetchRelease(host: Window, item: CatalogItem, signal: AbortSignal): Promise<CatalogRelease | undefined> {
  return bounded(async request => {
    const response = await host.fetch(`${api}/tags/${encodeURIComponent(item.tag)}`, {
      signal: request, credentials: 'omit', headers: { Accept: 'application/vnd.github+json' },
    });
    if (response.status === 404) return undefined;
    if (!response.ok) throw Error('GitHub 更新日志暂时无法读取。');
    const release = parseRelease(await response.json());
    if (release?.tag !== item.tag || release.id !== item.releaseId) throw Error('发行版本与下载目录不一致。');
    return release;
  }, [signal], null, '更新日志读取');
}

export function fetchCatalogFile(host: Window, item: CatalogItem, signal: AbortSignal,
  progress: (bytes: number) => void, mirrored = false): Promise<Uint8Array<ArrayBuffer>> {
  return bounded(async request => {
    const getFile = (url: string, fetchSignal: AbortSignal) =>
      host.fetch(url, { signal: fetchSignal, credentials: 'omit', redirect: 'error' });
    const fromOrigin = async (signal: AbortSignal) => {
      const result = await getFile(`${raw}/${encodeURIComponent(item.tag)}/${item.path}`, signal);
      if (!result.ok) {
        void result.body?.cancel().catch(() => {});
        throw Error(`无法读取「${item.name}」（HTTP ${result.status}）。`);
      }
      return result;
    };
    const response = mirror && mirrored ? await publicRead(request, async signal => {
      const result = await getFile(mirror + fileMirrorPath(item), signal);
      if (!result.ok) {
        void result.body?.cancel().catch(() => {});
        throw Error('官方预设下载服务暂时不可用。');
      }
      return result;
    }, fromOrigin) : await fromOrigin(request);
    if (request.aborted) { void response.body?.cancel().catch(() => {}); request.throwIfAborted(); }
    // Always verify the whole received file against the release, regardless of route.
    const bytes = new Uint8Array(item.size);
    const reader = response.body?.getReader();
    if (!reader) throw Error('当前浏览器无法读取下载文件。');
    let loaded = 0;
    const cancelReader = () => { void reader.cancel().catch(() => {}); };
    request.addEventListener('abort', cancelReader, {once:true});
    try {
      for (;;) {
        request.throwIfAborted();
        const next = await reader.read();
        request.throwIfAborted();
        if (next.done) break;
        if (loaded + next.value.length > bytes.length) throw Error('文件大小与下载目录不一致。');
        bytes.set(next.value, loaded);
        loaded += next.value.length;
        progress(loaded);
      }
    } finally { request.removeEventListener('abort',cancelReader);cancelReader(); }
    if (loaded !== item.size) throw Error('文件大小与下载目录不一致。');
    let digest: string;
    if (host.crypto?.subtle) {
      digest = [...new Uint8Array(await host.crypto.subtle.digest('SHA-256', bytes))]
        .map(byte => byte.toString(16).padStart(2, '0')).join('');
    } else {
      const url = new URL('lib.js', host.location.href);
      const { sha256 } = await import(/* webpackIgnore: true */ url.href) as { sha256(bytes: Uint8Array): string };
      digest = sha256(bytes);
    }
    if (digest !== item.sha256) throw Error('下载文件校验失败，请重新读取目录。');
    return bytes;
  }, [signal], null, '下载文件');
}
