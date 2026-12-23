// Copyright (C) 2026 louisSSR
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

import type { ManagerView } from './contracts';
import { ICON } from './product-icon';
import { createPresetManagerNativeLauncher, type NativeLauncher } from './native-launcher';
import manifest from './manifest.json';
import { disposePresetHubNotices, registerPresetHubNotices, type PresetHubNoticeContext, type PresetHubNoticeSource } from './hub-notice';

const SOURCE_KEY = '__MieMiePresetManagerSource';
// The old script frame may disappear before its Runtime finishes withdrawing
// the extension ID. Only the host-owned completion promise crosses frames.
const WITHDRAWAL_KEY = '__MieMiePresetManagerWithdrawal';

// Package identity comes from the release manifest; Runtime uses the embedded PNG.
export const PRESET_MANAGER_MANIFEST = Object.freeze({ ...manifest, icon: ICON });

type PresentationLease = { signal: AbortSignal; isCurrent(): boolean };
type HubApi = PresetHubNoticeContext & {
  attachPanel(panel: HTMLElement, options: { icon: string }): unknown;
  showPanel(lease?: PresentationLease): unknown;
  closePanel(lease?: PresentationLease): unknown;
  registerNativeWindow?(provider: {
    mount(context: {open(): unknown; signal: AbortSignal}): {getOrigin(): HTMLButtonElement | null; dispose(): void};
    open(lease: PresentationLease): void; release(lease: PresentationLease): void; ownsEvent(event: Event): boolean;
  }): unknown;
  registerBackHandler?(handler: (request: {source?: string; isCurrent(): boolean}) => boolean): unknown;
  onCleanup(fn: () => void): unknown;
};
type HubInstance = { activate(): Promise<void>; open(lease?: PresentationLease): unknown; deactivate(): void };
type Lease = { ok: boolean; error?: string; ready?: Promise<unknown>; release?: () => unknown };
type Hub = {
  apiVersion: number;
  extensions: {
    provide(manifest: typeof PRESET_MANAGER_MANIFEST, factory: (api: HubApi) => HubInstance): Lease;
    get?(id: string): {state: string} | null;
    open?(id: string): Promise<{ok: boolean}>;
  };
  whenDisposed: Promise<unknown>;
};
type Connection = { hub: Hub; lease?: Lease; valid: boolean; retirePending?: () => void; sessions: Set<() => void> };
type Source = { readonly disposed: boolean; dispose(): Promise<void>; settled(): Promise<void>; open(): boolean | Promise<unknown> };
type Business = {
  view: ManagerView;
  dispose(): void;
  setHubNoticeSource?(source: PresetHubNoticeSource | null, renew?: () => PresetHubNoticeSource | null): void;
};
type RunningBusiness = Business & {panelParent: Node};
type StartBusiness = (signal: AbortSignal) => Promise<Business>;

/** The running business survives a display handoff. Explicit disable ends its lifetime. */
export function startDualMode(host: Window & Record<string, any>, frame: Window, start: StartBusiness | ManagerView): Source {
  const previous = host[SOURCE_KEY] as Source | undefined;
  if (previous && !previous.disposed) throw new Error('咩咩预设管理已在运行，请只启用一个安装实例。');
  const doc = host.document;
  const prepare = typeof start === 'function' ? start : async () => ({view: start, dispose() {}});
  const HostPromise: PromiseConstructor = host.Promise ?? Promise;
  let disposed = false;
  let explicitlyStopped = false;
  let queue = Promise.resolve();
  let connection: Connection | null = null;
  let failedHub: Hub | null = null;
  const retiredHubs = new WeakSet<Hub>();
  let launcher: NativeLauncher | null = null;
  let activeSession: (() => void) | null = null;
  let closeSession: (() => unknown) | null = null;
  let running: RunningBusiness | undefined;
  let starting: {lifetime: AbortController; promise: Promise<RunningBusiness | undefined>} | undefined;

  const report = (error: unknown) => console.warn('[咩咩预设管理]', error);
  function currentHub(): Hub | null {
    const hub = host.__MieMieHub as Hub | undefined;
    return hub?.apiVersion === 2 && typeof hub.extensions?.provide === 'function' && !retiredHubs.has(hub) ? hub : null;
  }
  function ensureBusiness() {
    if (running || disposed) return Promise.resolve(running);
    if (!starting) {
      const lifetime = new AbortController();
      const promise = Promise.resolve().then(() => {
        if (!lifetime.signal.aborted) return prepare(lifetime.signal);
        return undefined;
      }).then(business => {
        if (!business) return undefined;
        if (disposed || lifetime.signal.aborted) { business.dispose(); return undefined; }
        const {view} = business;
        if (view.panel.ownerDocument !== doc) {
          business.dispose();
          throw new Error('预设面板必须创建在酒馆主文档中。');
        }
        running = {...business, panelParent: view.panel.parentNode || doc.documentElement};
        return running;
      }).finally(() => { if (starting?.lifetime === lifetime) starting = undefined; });
      starting = {lifetime, promise};
    }
    return starting.promise;
  }
  function stopBusiness() {
    const old = running;
    running = undefined;
    const pending = starting;
    starting = undefined;
    pending?.lifetime.abort();
    old?.view.setCloseHandler(null);
    old?.dispose();
  }
  function closeStandalone() {
    const view = running?.view;
    if (!view || disposed) return undefined;
    if (connection) {
      try { return Promise.resolve(closeSession?.()).catch(report); } catch (error) { report(error); }
    } else {
      const closing = launcher;
      if (closing) return closing.close(view.panel).then(ok => {
        if (ok && !disposed && !connection && launcher === closing) view.close();
      });
      view.close();
    }
    return undefined;
  }
  function restorePanel({view, panelParent}: RunningBusiness, returnToOriginal = false) {
    if (!view.panel.isConnected || (returnToOriginal && view.panel.parentNode !== panelParent))
      panelParent.appendChild(view.panel);
  }
  function awaitActivation(next: Connection, ready: Promise<unknown>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const finish = (ok: boolean, value?: unknown) => {
        if (!next.retirePending) return;
        next.retirePending = undefined;
        if (ok) resolve(value);
        else reject(value);
      };
      next.retirePending = () => finish(true);
      ready.then(value => finish(true, value), error => finish(false, error));
      // Disposed, not just slow: a withdrawn Hub can never finish activation.
      // Drain the current turn first, including any already queued ready result.
      next.hub.whenDisposed.then(() => {
        if (next.retirePending) host.setTimeout(() => finish(false, Error('Hub 已关闭。')), 0);
      }, error => finish(false, error));
    });
  }
  function removeLauncher() {
    launcher?.dispose(); launcher = null;
  }
  async function openStandalone() {
    const opening = launcher, business = running;
    if (!opening || !business || disposed || connection) return false;
    const {view} = business;
    restorePanel(business);
    // Repeated opens keep the existing Native geometry and editor focus.
    const entering = view.panel.hidden || view.panel.dataset.surfaceState === 'closing';
    if (view.panel.hidden) view.setPresentation?.('native');
    const ok = await opening.show(view.panel);
    if (ok && entering && !disposed && !connection && launcher === opening) view.open();
    return ok;
  }
  async function makeLauncher() {
    if (disposed || explicitlyStopped || launcher) return;
    const business = await ensureBusiness();
    if (!business || disposed || explicitlyStopped || connection || launcher) return;
    const {view} = business;
    restorePanel(business); view.setPresentation?.('native');
    view.setCloseHandler(closeStandalone);
    launcher = createPresetManagerNativeLauncher({ host, icon:ICON, appearance:view.launcherAppearance,
      requestBack:()=>view.requestBack?.(), onError:report, open:openStandalone });
    launcher.presentation.place(view.panel);
  }
  function retireConnection() {
    const old = connection;
    connection = null;
    if (!old) return null;
    old.valid = false;
    old.retirePending?.();
    for (const end of old.sessions) end();
    let release: unknown;
    try { release = old.lease?.release?.(); } catch (error) { report(error); }
    // The Runtime no longer owns any source once its own disposal completes.
    // While it is live we must wait for release(), including on rapid re-enable.
    const done = currentHub() === old.hub
      ? HostPromise.race([release, old.hub.whenDisposed])
      : HostPromise.allSettled([release, old.hub.whenDisposed]);
    host[WITHDRAWAL_KEY] = done;
    return {done};
  }
  async function finishHandoff(old: NonNullable<ReturnType<typeof retireConnection>>) {
    try {
      const settled = await old.done;
      if (Array.isArray(settled)) {
        for (const result of settled) if (result?.status === 'rejected') report(result.reason);
      }
    } catch (error) { report(error); }
    if (host[WITHDRAWAL_KEY] === old.done) delete host[WITHDRAWAL_KEY];
    if (!disposed && running) restorePanel(running, true);
  }
  async function detachHub() {
    const old = retireConnection();
    if (old) await finishHandoff(old);
  }
  function disabledIn(hub: Hub) {
    try {
      const state = hub.extensions.get?.(manifest.id)?.state;
      return state === 'disabling' || state === 'disabled' || state === 'uninstalling' || state === 'uninstalled';
    } catch { return false; }
  }
  async function attachHub(hub: Hub) {
    const next: Connection = { hub, valid: true, sessions: new Set() };
    connection = next;
    removeLauncher();
    running?.view.close();
    let activated = false;
    const factory = (api: HubApi): HubInstance => {
      if (!api?.signal || typeof api.signal.addEventListener !== 'function' ||
          ['onCleanup','attachPanel','showPanel','closePanel'].some(key => typeof api[key as keyof HubApi] !== 'function'))
        throw new Error('Hub API2 缺少必需的生命周期或 Surface 能力。');
      let ended = false;
      let business: RunningBusiness | undefined;
      let notifications: PresetHubNoticeSource | null = null;
      let nativeWindow: NativeLauncher | null = null;
      let surfaceLease: PresentationLease | undefined, nativeLease: PresentationLease | undefined;
      let activation: Promise<void> | null = null;
      const valid = () =>
        !disposed && !ended && next.valid && connection === next && currentHub() === hub && !api.signal.aborted;
      const end = () => {
        if (ended) return;
        ended = true;
        const hadNotices = Boolean(notifications);
        disposePresetHubNotices(notifications);
        notifications = null;
        nativeWindow?.dispose(); nativeWindow = null;
        api.signal.removeEventListener('abort', end);
        next.sessions.delete(end);
        const ownedView = activeSession === end;
        if (ownedView) {
          activeSession = null;
          closeSession = null;
          business?.view.close();
        }
        const restoreNotices = () => {
          if (ownedView && hadNotices && running === business && !activeSession)
            business?.setHubNoticeSource?.(null);
        };
        // API2 revokes a Session before publishing its transition state.
        if (api.signal.aborted && next.valid && connection === next && !disposed) {
          queueMicrotask(() => {
            if (connection === next && next.valid && !activeSession && disabledIn(hub)) {
              explicitlyStopped = true;
              stopBusiness();
            } else restoreNotices();
          });
        } else restoreNotices();
      };
      next.sessions.add(end);
      api.signal.addEventListener('abort', end, { once: true });
      api.onCleanup(end);
      if (api.signal.aborted) end();
      return {
        activate() {
          if (activation) return activation;
          activation = (async () => {
          if (!valid()) return;
          business = await ensureBusiness();
          if (!business || !valid()) return;
          const {view} = business;
          if (activeSession !== end) activeSession?.();
          activeSession = end;
          view.setCloseHandler(() => false);
          closeSession = null;
          restorePanel(business);
          view.setPresentation?.('hub');
          await api.attachPanel(view.panel, { icon: ICON });
          if (!valid()) { end(); return; }
          api.registerBackHandler?.(request => {
            if (!valid() || !request.isCurrent()) return true;
            if (view.requestBack) return view.requestBack(request.source);
            if (surfaceLease?.isCurrent()) void api.closePanel(surfaceLease);
            return true;
          });
          api.registerNativeWindow?.({
            mount({open, signal}) {
              if (!valid() || signal.aborted) throw new Error('预设管理 Native session 已停用。');
              const native = createPresetManagerNativeLauncher({host, icon:ICON, mode:'native', appearance:view.launcherAppearance, requestBack:()=>view.requestBack?.(),
                open:() => valid() && !signal.aborted ? open() : false, onError:report});
              nativeWindow = native;
              return {getOrigin:native.getOrigin,dispose() {
                if(nativeWindow===native){native.release();nativeWindow=null;nativeLease=undefined;}
                native.dispose();
              }};
            },
            open(lease) {
              if (!valid() || !lease.isCurrent() || !nativeWindow) return;
              // A fresh Native lease must place even a visible restored root.
              if(nativeLease!==lease){view.panel.hidden=true;view.panel.inert=true;}
              nativeLease=lease;surfaceLease=undefined;
              const native=nativeWindow;
              const current=()=>valid() && nativeLease===lease && lease.isCurrent() && nativeWindow===native;
              view.setCloseHandler(() => current() ? native.close(view.panel,current) : false);
              const entering=view.panel.hidden || view.panel.dataset.surfaceState==='closing';
              if(view.panel.hidden)view.setPresentation?.('native');
              void native.show(view.panel,current).then(ok=>{if(ok&&entering&&current())view.open();}).catch(report);
            },
            release(lease) {
              if(nativeLease && nativeLease!==lease)return;
              nativeLease=undefined;
              view.setCloseHandler(() => false);
              nativeWindow?.release();
            },
            ownsEvent:event => view.ownsEvent?.(event) === true,
          });
          if (!valid()) { end(); return; }
          activated = true;
          explicitlyStopped = false;
          const claimNotices = () => notifications = registerPresetHubNotices(api, valid);
          if (claimNotices()) business.setHubNoticeSource?.(notifications, claimNotices);
          })();
          return activation;
        },
        open(lease) {
          if (!business || !valid() || activeSession !== end || !lease?.isCurrent()) return false;
          const {view} = business;
          surfaceLease=lease;nativeLease=undefined;
          closeSession=()=>valid() && surfaceLease===lease && lease.isCurrent() ? api.closePanel(lease) : false;
          view.setCloseHandler(closeSession);
          restorePanel(business);
          // Hub owns the current Surface origin and its opening/closing flight.
          // Repeated launch is only a focus request: resetting a visible panel
          // would erase Native placement, and view.open() would unlock a flight.
          // A fresh hidden entry starts with Hub geometry; Native uses its own lease.
          if (view.panel.hidden) {
            view.setPresentation?.('hub');
            view.open();
          }
          return api.showPanel(lease);
        },
        deactivate: end,
      };
    };
    try {
      if (typeof hub.whenDisposed?.then !== 'function') throw new Error('Hub API2 缺少 whenDisposed 完成边界。');
      next.lease = hub.extensions.provide(PRESET_MANAGER_MANIFEST, factory);
      if (!next.lease?.ok) throw new Error(next.lease?.error || 'Hub 拒绝注册预设管理。');
      if (typeof next.lease.ready?.then !== 'function' || typeof next.lease.release !== 'function')
        throw new Error('Hub API2 缺少 Source ready/release。');
      const result = await awaitActivation(next, next.lease.ready);
      if (disposed || connection !== next) return;
      if (currentHub() !== hub) { await detachHub(); return; }
      if (result && typeof result === 'object' && 'ok' in result && result.ok === false)
        throw new Error('Hub 未能启用预设管理。');
      if (!activated) {
        // A source can be accepted while the user's Runtime preference keeps
        // the extension disabled or unregistered. Keep its factory for enable.
        explicitlyStopped = true;
        stopBusiness();
      }
    } catch (error) {
      if (disposed || connection !== next) return;
      if (currentHub() !== hub) { await detachHub(); return; }
      if (next.lease?.ok && disabledIn(hub)) {
        explicitlyStopped = true;
        stopBusiness();
        return;
      }
      failedHub = hub;
      report(error);
      await detachHub();
      if (!disposed) await makeLauncher();
    }
  }
  async function reconcile() {
    if (disposed) {
      await detachHub();
      return;
    }
    const hub = currentHub();
    if (connection && connection.hub !== hub) await detachHub();
    if (disposed) return;
    const fresh = currentHub();
    if (fresh && fresh !== failedHub) {
      if (!connection) await attachHub(fresh);
    } else await makeLauncher();
  }
  function schedule() {
    if (connection && connection.hub !== currentHub()) connection.retirePending?.();
    queue = queue.then(reconcile, reconcile).catch(report);
    return queue;
  }
  const ready = () => {
    failedHub = null;
    void schedule();
  };
  const gone = (event: Event) => {
    const hub = (event as CustomEvent<Hub>).detail;
    if (hub && typeof hub === 'object') retiredHubs.add(hub);
    if (!connection || connection.hub === hub) void schedule();
  };
  const frameElement = frame.frameElement;
  const frameObserver = frameElement && typeof host.MutationObserver === 'function' ?
    new host.MutationObserver(() => { if (!frameElement.isConnected) void dispose(); }) : undefined;

  function dispose() {
    if (disposed) return queue;
    disposed = true;
    // WebKit can discard callbacks posted to a removed iframe. Release parent
    // references and initiate the Hub-owned teardown before yielding.
    if (host[SOURCE_KEY] === source) delete host[SOURCE_KEY];
    removeLauncher();
    running?.view.close();
    const old = retireConnection();
    stopBusiness();
    host.removeEventListener('miemie:hub-ready', ready);
    host.removeEventListener('miemie:hub-disposed', gone);
    frame.removeEventListener('pagehide', onPageHide);
    frame.removeEventListener('unload', onPageHide);
    frameObserver?.disconnect();
    queue = Promise.allSettled([queue, old && finishHandoff(old)]).then(() => undefined);
    return queue;
  }
  const onPageHide = () => { void dispose(); };
  const source: Source = {
    get disposed() { return disposed; },
    dispose,
    settled: () => queue,
    open() {
      if (disposed || explicitlyStopped || !running) return false;
      if (connection) return activeSession && currentHub() === connection.hub ?
        connection.hub.extensions.open?.(manifest.id) ?? false : false;
      return openStandalone();
    },
  };
  host[SOURCE_KEY] = source;
  host.addEventListener('miemie:hub-ready', ready);
  host.addEventListener('miemie:hub-disposed', gone);
  frame.addEventListener('pagehide', onPageHide, { once: true });
  frame.addEventListener('unload', onPageHide, { once: true });
  // Observe only direct changes to ancestors on the iframe's path.
  if (frameObserver && frameElement) {
    for (let ancestor = frameElement.parentNode; ancestor; ancestor = ancestor.parentNode)
      frameObserver.observe(ancestor, {childList:true});
  }
  const withdrawal = host[WITHDRAWAL_KEY] ?? previous?.settled();
  if (withdrawal) queue = HostPromise.resolve(withdrawal).catch(report).then(() => {
    if (host[WITHDRAWAL_KEY] === withdrawal) delete host[WITHDRAWAL_KEY];
  });
  void schedule();
  return source;
}
