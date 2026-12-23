// Copyright (C) 2026 louisSSR
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

import { test } from 'node:test';
import { createLauncherAppearance } from './launcher-appearance';
import { getEventListeners } from 'node:events';
import type { ManagerView } from './contracts';
import { PRESET_MANAGER_MANIFEST, startDualMode } from './dual-mode';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

class TestElement extends EventTarget {
  children: TestElement[] = [];
  parentNode: TestElement | null = null;
  dataset: Record<string, string> = {};
  style = Object.assign({} as Record<string, any>, { setProperty(key: string, value: string) { this[key] = value; }, removeProperty(key: string) { delete this[key]; } });
  private hiddenValue = true;
  readonly hiddenObservers = new Set<() => void>();
  get hidden() {
    return this.hiddenValue;
  }
  set hidden(value: boolean) {
    if (this.hiddenValue === value) return;
    this.hiddenValue = value;
    this.hiddenObservers.forEach(notify => notify());
  }
  inert = true;
  textContent = '';
  constructor(
    readonly ownerDocument: TestDocument,
    readonly tag: string,
  ) {
    super();
    if (tag === 'button') { this.hidden = false; this.inert = false; }
  }
  get isConnected(): boolean {
    return this.tag === 'html' || Boolean(this.parentNode?.isConnected);
  }
  appendChild(child: TestElement) {
    child.remove();
    this.children.push(child);
    child.parentNode = this;
    return child;
  }
  append(...children: TestElement[]) { children.forEach(child => this.appendChild(child)); }
  focus() {}
  querySelector() { return null; }
  getBoundingClientRect() {
    const left = parseFloat(this.style.left) || 0, top = parseFloat(this.style.top) || 0;
    const width = parseFloat(this.style.width) || 600, height = parseFloat(this.style.height) || 780;
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(node => node !== this);
    this.parentNode = null;
  }
  setAttribute(_name: string, _value: string) {}
}
class TestDocument {
  documentElement = new TestElement(this, 'html');
  createElement(tag: string) {
    return new TestElement(this, tag);
  }
}
class TestMutationObserver {
  private target: TestElement | null = null;
  constructor(private readonly callback: () => void) {}
  private readonly notify = () => {
    queueMicrotask(() => {
      if (this.target) this.callback();
    });
  };
  observe(target: TestElement) {
    this.target = target;
    target.hiddenObservers.add(this.notify);
  }
  disconnect() {
    this.target?.hiddenObservers.delete(this.notify);
    this.target = null;
  }
}
async function flushNative() { for (let i = 0; i < 16; i++) await Promise.resolve(); }
type TestInstance = { activate(): Promise<void>; open(lease?: any): unknown; deactivate(): void };

function environment() {
  const doc = new TestDocument();
  const parent = doc.documentElement;
  const panel = doc.createElement('section');
  parent.appendChild(panel);
  let opened = 0,
    closed = 0,
    destroyed = 0;
  let closeHandler: (() => unknown) | null = null;
  const view: ManagerView = {
    setCloseHandler(handler: (() => unknown) | null) { closeHandler = handler; },
    panel: panel as unknown as HTMLElement,
    open() {
      opened++;
      panel.hidden = false;
      panel.inert = false;
    },
    close() {
      closed++;
      panel.hidden = true;
      panel.inert = true;
    },
    dispose() {
      destroyed++;
      panel.remove();
    },
  };
  const host = Object.assign(new EventTarget(), {
    document: doc,
    innerWidth: 1000,
    innerHeight: 800,
    visualViewport: undefined,
    MutationObserver: TestMutationObserver,
    getComputedStyle: () => ({ getPropertyValue: () => '0px' }),
    // Fast deterministic coverage of bounded waits, with no real Hub or browser.
    setTimeout: (fn: () => void, ms: number) => globalThis.setTimeout(fn, Math.min(ms, 5)),
    clearTimeout: (id: number) => globalThis.clearTimeout(id),
    __MieMieHub: undefined as unknown,
  }) as unknown as Window & Record<string, any>;
  const frame = new EventTarget() as unknown as Window;
  const emit = (name: string, detail?: unknown) => {
    const event = new Event(name);
    Object.defineProperty(event, 'detail', { value: detail });
    host.dispatchEvent(event);
  };
  const launchers = () => parent.children.filter(node => 'miemiePresetManagerStandalone' in node.dataset);
  return { host, frame, view, panel, emit, launchers, requestClose: () => closeHandler ? closeHandler() : view.close(), counts: () => ({ opened, closed, destroyed }) };
}

function hubMock(
  options: { reject?: boolean; neverReady?: boolean; neverRelease?: boolean; missingClose?: boolean; attachmentParent?: TestElement } = {},
) {
  const instances: TestInstance[] = [];
  const panels: HTMLElement[] = [];
  let releases = 0, closeCalls = 0, state = 'closed', launcherSuspended = false;
  const controllers: AbortController[] = [];
  const cleanups: (() => void)[] = [];
  const hub = {
    apiVersion: 2,
    whenDisposed: Promise.resolve(),
    extensions: {
      provide(manifest: typeof PRESET_MANAGER_MANIFEST, factory: (api: any) => TestInstance) {
        assert(manifest.id === 'miemie.preset-manager', 'Wrong Hub registration identity');
        if (options.reject) return { ok: false, error: 'registration fixture refused' };
        const controller = new AbortController();
        controllers.push(controller);
        const instance = factory({
          signal: controller.signal,
          onCleanup(fn: () => void) {
            cleanups.push(fn);
          },
          attachPanel(panel: HTMLElement) {
            options.attachmentParent?.appendChild(panel as unknown as TestElement);
            panels.push(panel);
            panel.hidden = true;
            return true;
          },
          showPanel() {
            state = 'preset'; launcherSuspended = true;
            panels.at(-1)!.hidden = false; panels.at(-1)!.inert = false;
            return true;
          },
          closePanel: options.missingClose ? undefined : () => {
            closeCalls++; state = 'closed'; launcherSuspended = false;
            panels.at(-1)!.hidden = true; panels.at(-1)!.inert = true;
            return Promise.resolve(true);
          },
        });
        instances.push(instance);
        const activation = instance.activate();
        return {
          ok: true,
          ready: options.neverReady ? new Promise(() => {}) : activation,
          release() {
            releases++;
            if (options.neverRelease) return new Promise(() => {});
            controller.abort();
            instance.deactivate();
            cleanups
              .splice(0)
              .reverse()
              .forEach(fn => fn());
            return Promise.resolve();
          },
        };
      },
    },
  };
  return { hub, instances, panels, controllers, cleanups, releases: () => releases, surface: () => ({ state, launcherSuspended, closeCalls }) };
}

/** Run against the compiled module; these are offline protocol checks only. */
export async function runDualModeTests() {
  const checks: string[] = [];
  {
    const e = environment();
    const source = startDualMode(e.host, e.frame, e.view);
    await source.settled();
    assert(e.launchers().length === 1, 'Standalone must have one launcher');
    assert(
      !e.launchers()[0].hidden && e.panel.hiddenObservers.size === 0,
      'Closed panel must keep one visible native launcher without a visibility observer',
    );
    assert(e.launchers()[0].style.width === '51.2px' && parseFloat(e.launchers()[0].style.top) === 10 + .6 * (800 - 20 - 51.2), 'Native launcher uses 51.2px and its own default Dock ratio');
    e.launchers()[0].dispatchEvent(new Event('click'));
    await flushNative();
    assert(e.counts().opened === 1, 'Standalone click must open shared view');
    assert(
      !e.launchers()[0].hidden && !e.launchers()[0].inert,
      'Native orb remains visible while the shared application window is open',
    );
    e.view.close();
    await flushNative();
    assert(!e.launchers()[0].hidden, 'Closing through the UI must restore the launcher');
    e.view.open();
    await flushNative();
    assert(!e.launchers()[0].hidden, 'Opening from another entry retains the native orb');
    let rejected = false;
    try {
      startDualMode(e.host, e.frame, e.view);
    } catch {
      rejected = true;
    }
    assert(rejected, 'A second active source must be rejected');
    await source.dispose();
    assert(e.launchers().length === 0 && e.counts().destroyed === 0, 'Adapter must remove only its launcher');
    assert(!e.host.__MieMiePresetManagerSource, 'Disposed source marker must be removed');
    assert(e.panel.hiddenObservers.size === 0, 'Disposal must disconnect the launcher visibility observer');
    e.emit('miemie:hub-ready');
    await source.settled();
    assert(e.launchers().length === 0, 'Disposed source must not reactivate');
    checks.push('standalone / duplicate source / final cleanup');
  }
  {
    const e = environment();
    const source = startDualMode(e.host, e.frame, e.view);
    await source.settled();
    const first = hubMock();
    e.host.__MieMieHub = first.hub;
    e.emit('miemie:hub-ready');
    await source.settled();
    assert(e.launchers().length === 0 && first.panels[0] === e.view.panel, 'Hub must take the existing panel');
    first.instances[0].open({signal:new AbortController().signal,isCurrent:()=>!first.controllers[0].signal.aborted});
    const second = hubMock();
    e.host.__MieMieHub = second.hub;
    e.emit('miemie:hub-ready');
    await source.settled();
    assert(first.releases() === 1 && second.panels[0] === e.view.panel, 'Hub replacement must retain panel identity');
    second.instances[0].open({signal:new AbortController().signal,isCurrent:()=>!second.controllers[0].signal.aborted});
    const before = e.counts();
    first.instances[0].open({signal:new AbortController().signal,isCurrent:()=>!first.controllers[0].signal.aborted});
    first.instances[0].deactivate();
    e.emit('miemie:hub-disposed', first.hub);
    await source.settled();
    assert(
      e.counts().opened === before.opened && e.counts().closed === before.closed,
      'Old Hub callbacks must not control current view',
    );
    e.host.__MieMieHub = undefined;
    e.emit('miemie:hub-disposed', second.hub);
    await source.settled();
    assert(e.launchers().length === 1 && e.panel.isConnected, 'Hub disappearance must recover standalone');
    assert(
      e.counts().destroyed === 0 && first.panels[0] === second.panels[0],
      'Hub transitions must not destroy or recreate business view',
    );
    await source.dispose();
    checks.push('shared panel / Hub replacement / stale callbacks / standalone recovery');
  }
  for (const options of [{ reject: true }, { neverReady: true, neverRelease: true }]) {
    const e = environment();
    const hub = hubMock(options);
    e.host.__MieMieHub = hub.hub;
    const source = startDualMode(e.host, e.frame, e.view);
    await source.settled();
    assert(e.launchers().length === 1, 'Broken Hub must fall back within bounded waits');
    const before = e.counts();
    hub.instances[0]?.open({signal:new AbortController().signal,isCurrent:()=>!hub.controllers[0].signal.aborted});
    assert(e.counts().opened === before.opened, 'Failed Hub must lose its view capability');
    await source.dispose();
  }
  checks.push('registration rejection / never-ready / never-release fallback');
  {
    const e = environment();
    const originalParent = e.panel.parentNode!;
    const hiddenHubContainer = e.panel.ownerDocument.createElement('aside');
    originalParent.appendChild(hiddenHubContainer);
    const hub = hubMock({ attachmentParent: hiddenHubContainer });
    e.host.__MieMieHub = hub.hub;
    const source = startDualMode(e.host, e.frame, e.view);
    await source.settled();
    assert(e.panel.parentNode === hiddenHubContainer, 'Active Hub must keep ownership of its panel container');
    hub.instances[0].open({signal:new AbortController().signal,isCurrent:()=>!hub.controllers[0].signal.aborted});
    assert(e.panel.parentNode === hiddenHubContainer, 'Opening inside active Hub must not move the panel away');
    e.host.__MieMieHub = undefined;
    e.emit('miemie:hub-disposed', hub.hub);
    await source.settled();
    assert(
      hiddenHubContainer.isConnected && hiddenHubContainer.hidden,
      'Fixture must keep the old hidden Hub container connected',
    );
    assert(
      e.panel.parentNode === originalParent,
      'Standalone recovery must leave the still-connected hidden Hub container',
    );
    e.launchers()[0].dispatchEvent(new Event('click'));
    await flushNative();
    assert(
      !e.panel.hidden && e.panel.parentNode === originalParent,
      'Recovered standalone panel must open in its original parent',
    );
    await source.dispose();
    checks.push('connected hidden Hub container / standalone panel restoration');
  }
  {
    const e = environment();
    const hub = hubMock({ neverRelease: true });
    e.host.__MieMieHub = hub.hub;
    const source = startDualMode(e.host, e.frame, e.view);
    await source.settled();
    await source.dispose();
    assert(
      !e.host.__MieMiePresetManagerSource && e.counts().destroyed === 0,
      'Disposal must settle despite hanging Hub',
    );
    hub.controllers[0].abort();
    hub.cleanups.forEach(fn => fn());
    checks.push('bounded shutdown / delayed Hub cleanup');
  }
  return checks;
}

test('shared preset-manager view survives launcher and Hub lifecycle changes', runDualModeTests);


test('B2 UI close routes through the active Hub Surface and returns to standalone on disposal', async () => {
  const e = environment(), source = startDualMode(e.host, e.frame, e.view);
  await source.settled();
  e.view.open(); await e.requestClose();
  assert(e.panel.hidden, 'Standalone close must hide the panel');
  e.launchers()[0].dispatchEvent(new Event('click'));
  await flushNative();
  assert(!e.panel.hidden, 'Standalone reopen must work');
  const first = hubMock(); e.host.__MieMieHub = first.hub; e.emit('miemie:hub-ready');
  await source.settled();
  for (let i = 1; i <= 5; i++) {
    first.instances[0].open({signal:new AbortController().signal,isCurrent:()=>!first.controllers[0].signal.aborted}); await e.requestClose();
    const surface = first.surface();
    assert(surface.state === 'closed' && !surface.launcherSuspended && surface.closeCalls === i,
      'Hub must close its Surface and restore its launcher once per UI request');
    assert(e.panel.hidden && first.panels.length === 1 && first.instances.length === 1, 'One panel/session must be reused');
    assert(first.cleanups.length === 1 && getEventListeners(first.controllers[0].signal, 'abort').length === 1, 'Close/open must not add session cleanup or abort listeners');
    assert(getEventListeners(e.host as unknown as EventTarget, 'miemie:hub-ready').length === 1
      && getEventListeners(e.host as unknown as EventTarget, 'miemie:hub-disposed').length === 1, 'One host listener per lifecycle event');
  }
  e.host.__MieMieHub = undefined; e.emit('miemie:hub-disposed', first.hub); await source.settled();
  e.launchers()[0].dispatchEvent(new Event('click')); await flushNative(); await e.requestClose();
  assert(e.panel.hidden && e.launchers().length === 1 && e.panel.hiddenObservers.size === 0, 'Standalone recovers one native launcher');
  const second = hubMock(); e.host.__MieMieHub = second.hub; e.emit('miemie:hub-ready'); await source.settled();
  second.instances[0].open({signal:new AbortController().signal,isCurrent:()=>!second.controllers[0].signal.aborted}); await e.requestClose();
  assert(second.surface().closeCalls === 1 && first.surface().closeCalls === 5, 'Rejoin uses only the new Hub capability');
  assert(second.panels[0] === first.panels[0] && e.counts().destroyed === 0, 'No second business view');
  await source.dispose();
  assert(e.panel.hiddenObservers.size === 0 && first.cleanups.length === 0 && second.cleanups.length === 0, 'Final cleanup removes observers/session cleanup');
  assert(getEventListeners(e.host as unknown as EventTarget, 'miemie:hub-ready').length === 0
    && getEventListeners(e.host as unknown as EventTarget, 'miemie:hub-disposed').length === 0, 'Final cleanup removes host listeners');
});


test('B2 Hub without a formal close capability safely falls back to Standalone', async () => {
  const e = environment(), hub = hubMock({ missingClose: true });
  e.host.__MieMieHub = hub.hub;
  const source = startDualMode(e.host, e.frame, e.view);
  await source.settled();
  assert(e.launchers().length === 1 && hub.panels.length === 0, 'Do not capture a panel that cannot formally close');
  e.launchers()[0].dispatchEvent(new Event('click')); await flushNative(); await e.requestClose();
  assert(e.panel.hidden, 'Recovered Standalone close must work');
  await source.dispose();
});

// Native geometry expectations deliberately replace the old 60px/hidden-orb
// presentation. Business lifecycle assertions above remain unchanged.
test('only legacy launcher size is reset, then the 51.2px base retains the new preference', () => {
  const e = environment(), store = new Map<string, string>();
  const key = 'miemie_preset_manager_launcher_appearance_v1';
  e.host.localStorage = {getItem:(k:string)=>store.get(k) ?? null,setItem:(k:string,v:string)=>store.set(k,v)};
  for (const old of [50, 75, 115, 150]) {
    const original = JSON.stringify({size:old,tucked:true});
    store.set(key,original);
    const appearance = createLauncherAppearance(e.host);
    assert(appearance.get().size === 100 && appearance.get().tucked, 'Keep Dive but discard legacy percentages');
    assert(store.get(key) === original, 'No settings write on load');
    for (const size of [75, 96, 125]) {
      assert(appearance.set({size}), 'Setting a new percentage persists');
      const restored = createLauncherAppearance(e.host).get();
      assert(restored.size === size && restored.tucked, 'New percentages survive a reload');
    }
  }
});

test('native Dock threshold and persistence are isolated from other products', async () => {
  const e = environment(), storage = new Map<string,string>();
  e.host.localStorage = {getItem:(key:string)=>storage.get(key) ?? null,setItem:(key:string,value:string)=>storage.set(key,value)};
  const source = startDualMode(e.host,e.frame,e.view); await source.settled();
  const orb = e.launchers()[0];
  const pointer = (name:string,x:number,y:number) => {
    const event = new Event(name); Object.assign(event,{pointerId:7,isPrimary:true,button:0,clientX:x,clientY:y}); orb.dispatchEvent(event);
  };
  pointer('pointerdown',926,450); pointer('pointermove',930,454);
  assert(orb.style.transform === 'none','Movement below 7px cannot start dragging');
  pointer('pointermove',30,200); pointer('pointerup',30,200);
  const click = new Event('click'); Object.assign(click,{detail:1}); orb.dispatchEvent(click); await flushNative();
  assert(e.panel.hidden && e.counts().opened === 0,'Drag completion cannot also open');
  assert(orb.style.left === '10px','Drag docks left');
  const key = 'miemie_preset_manager_dock_v1';
  assert(JSON.parse(storage.get(key)!).side === 'left' && storage.size === 1,'Only product side/ratio persists');
  await source.dispose();
  const again = startDualMode(e.host,e.frame,e.view); await again.settled();
  assert(e.launchers()[0].style.left === '10px','Recreated presentation restores its Dock'); await again.dispose();
});
test('native viewport/disposal cleans listeners without destroying the business view', async () => {
  const e = environment(), source = startDualMode(e.host,e.frame,e.view); await source.settled();
  assert(getEventListeners(e.host,'orientationchange').length === 1 && getEventListeners(e.host,'resize').length === 1,'One native viewport listener');
  e.host.innerWidth = 320; e.host.innerHeight = 420; e.emit('resize');
  const keyboardClick = new Event('click'); Object.assign(keyboardClick,{detail:0});
  e.launchers()[0].dispatchEvent(keyboardClick); await flushNative();
  assert(e.panel.style.width === '300px' && e.panel.style.height === '400px','Actual application window clamps with margins');
  assert(e.counts().opened === 1 && e.counts().destroyed === 0,'Same view opens after rotation');
  await source.dispose(); e.emit('resize'); e.emit('orientationchange');
  assert(getEventListeners(e.host,'orientationchange').length === 0 && getEventListeners(e.host,'resize').length === 0,'Native listeners removed');
  assert(e.launchers().length === 0 && e.counts().destroyed === 0,'Presentation disposal never disposes business');
});
test('native queued opening cannot revive after source disposal', async () => {
  const e = environment(), source = startDualMode(e.host,e.frame,e.view); await source.settled();
  e.launchers()[0].dispatchEvent(new Event('click')); await source.dispose(); await flushNative();
  assert(e.panel.hidden && e.counts().opened === 0 && e.counts().destroyed === 0,'Disposed pending open cannot reopen or recreate the view');
});

test('Standalone repeated open retains Native placement and avoids reopening the View', async () => {
  const e = environment(); let initializations = 0;
  e.view.setPresentation = mode => { initializations++; e.panel.dataset.presentation = mode; e.panel.style.left = 'centered'; };
  const source = startDualMode(e.host, e.frame, e.view); await source.settled();
  e.launchers()[0].dispatchEvent(new Event('click')); await flushNative();
  const placement = e.panel.style.left, count = initializations, opened = e.counts().opened;
  for (let i = 0; i < 3; i++) e.launchers()[0].dispatchEvent(new Event('click'));
  await flushNative();
  assert(initializations === count && e.panel.style.left === placement, 'Visible Native geometry must not be reset');
  assert(e.counts().opened === opened && !e.panel.hidden && !e.panel.inert, 'Repeat must not reopen or toggle an already open View');
  await e.requestClose(); e.launchers()[0].dispatchEvent(new Event('click')); await flushNative();
  assert(initializations === count + 1 && e.counts().opened === opened + 1, 'Hidden reopen still initializes and opens the View');
  await source.dispose();
});

test('Optional API2 notification lease is acquired for the active scope and withdrawn on handoff', async () => {
  for (const capability of ['missing', 'false', 'throws', 'works']) {
    const e = environment(), calls: string[] = [];
    const handle = {
      setForeground: () => true, upsertTask: () => true, finishTask: () => true, removeTask: () => true,
      pushTemporary: () => true, upsertPanel: () => true, removePanel: () => true,
      dispose: () => { calls.push('withdraw'); },
    };
    const h = hubMock();
    const original = h.hub.extensions.provide;
    h.hub.extensions.provide = (manifest, factory) => original(manifest, api => factory({
      ...api,
      ...(capability === 'missing' ? {} : {registerNotifications: () => {
        calls.push('register');
        if (capability === 'throws') throw new Error('optional failure');
        return capability === 'false' ? false : handle;
      }}),
    }));
    const source = startDualMode(e.host, e.frame, async () => {
      calls.push('create');
      return {view:e.view, setHubNoticeSource(lease) { calls.push(lease ? 'hub' : 'local'); },
        dispose() { calls.push('dispose'); e.view.dispose(); }};
    });
    await source.settled();
    e.host.__MieMieHub = h.hub;
    e.emit('miemie:hub-ready', h.hub);
    await source.settled();
    const works = capability === 'works';
    assert(calls.filter(type => type === 'register').length === (capability === 'missing' ? 0 : 1), 'Only advertised capability is registered');
    assert(calls.includes('hub') === works && h.panels.length === 1, 'Only a successful lease moves notices; all activate the view');
    if (works) assert(e.launchers().length === 0, 'Hub runtime owns the preset launcher');
    delete e.host.__MieMieHub;
    e.emit('miemie:hub-disposed', h.hub);
    await source.settled();
    assert(calls.filter(item => item === 'create').length === 1, 'Hot handoff keeps the active business');
    assert(works ? calls.slice(-2).join(',') === 'withdraw,local' : !calls.includes('local'), 'Only an acquired lease is relinquished');
    assert(e.launchers().length === 1, 'Standalone launcher comes back after complete Hub teardown');
    const disposal = source.dispose();
    assert(!e.host.__MieMiePresetManagerSource, 'Frame teardown erases its parent reference synchronously');
    await disposal;
    assert(calls.at(-1) === 'dispose', 'Physical shutdown disposes the business');
  }
});

test('API2 accepts a disabled source without starting it and explicit disable never starts standalone', async () => {
  const e = environment();
  const instances: TestInstance[] = [];
  let runtimeState = 'disabled', starts = 0, stops = 0, releases = 0, notificationDisposals = 0, localResumes = 0;
  let factory: (api: unknown) => TestInstance;
  let signal: AbortController;
  const hub = {apiVersion:2, whenDisposed:Promise.resolve(), extensions:{
    get: () => ({state:runtimeState}),
    provide(_manifest:unknown, create: typeof factory) {
      factory = create;
      return {ok:true, ready:Promise.resolve({ok:true}), release() { releases++; }};
    },
  }};
  async function enable() {
    signal = new AbortController(); runtimeState = 'enabling';
    const instance = factory({
      signal:signal.signal, onCleanup() {}, attachPanel() {}, showPanel() {}, closePanel() {},
      registerNotifications:()=>({
        setForeground:()=>true, upsertTask:()=>true, finishTask:()=>true, removeTask:()=>true,
        pushTemporary:()=>true, upsertPanel:()=>true, removePanel:()=>true, dispose() { notificationDisposals++; },
      }),
    });
    instances.push(instance);
    await instance.activate(); runtimeState = 'enabled';
  }
  e.host.__MieMieHub = hub;
  const source = startDualMode(e.host, e.frame, async () => {
    starts++;
    const view = starts === 1 ? e.view : {...e.view, panel:e.panel.ownerDocument.createElement('section') as unknown as HTMLElement};
    return {view, setHubNoticeSource(lease) { if (!lease) localResumes++; }, dispose() { stops++; }};
  });
  await source.settled();
  assert(starts === 0 && e.launchers().length === 0, 'Disabled preference prevents even initial construction');
  await enable();
  assert(starts === 1 && stops === 0, 'Explicit enable constructs one business');
  signal!.abort(); runtimeState = 'disabling';
  await Promise.resolve();
  assert(stops === 1 && notificationDisposals === 1 && localResumes === 0, 'Explicit disable clears without a local notification flash');
  await enable();
  assert(starts === 2, 'Re-enabling creates one fresh business');
  signal!.abort(); runtimeState = 'uninstalling';
  await Promise.resolve();
  delete e.host.__MieMieHub;
  e.emit('miemie:hub-disposed', hub);
  await source.settled();
  assert(starts === 2 && stops === 2 && releases === 1 && e.launchers().length === 0,
    'Hub teardown cannot bypass previously disabled or uninstalled Runtime');
  const work = source.dispose();
  assert(e.host.__MieMiePresetManagerSource === undefined, 'Global source is removed immediately');
  await work;
  assert(instances.length === 2, 'No retired Session was activated again');
});

test('Physical iframe teardown immediately starts Hub source release even when it remains pending', async () => {
  const e = environment(), h = hubMock({neverRelease:true});
  e.host.__MieMieHub = h.hub;
  const source = startDualMode(e.host, e.frame, e.view);
  await source.settled();
  e.frame.dispatchEvent(new Event('unload'));
  assert(source.disposed && !e.host.__MieMiePresetManagerSource && h.releases() === 1,
    'Frame teardown must retire source marker and begin Hub release before an async wait');
  await source.settled();
});

function stagedHub() {
  const mock = hubMock();
  const activation = Promise.withResolvers<void>(), shutdown = Promise.withResolvers<void>();
  const cleanup = Promise.withResolvers<void>();
  const hub = { ...mock.hub, whenDisposed: shutdown.promise, extensions: {
    ...mock.hub.extensions, get() { return { state: 'enabling' }; },
    provide(...args: Parameters<typeof mock.hub.extensions.provide>) {
      const lease = mock.hub.extensions.provide(...args);
      return { ...lease, ready: Promise.all([lease.ready, activation.promise]).then(() => ({ ok: true })),
        release() { lease.release?.(); return cleanup.promise; } };
    },
  }};
  return { ...mock, hub, activation, shutdown, cleanup };
}

test('API2 a live slow source completes on its original Hub, even after 120 seconds', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const e=environment(), h=stagedHub();
  e.host.__MieMieHub=h.hub;
  const source=startDualMode(e.host,e.frame,e.view);
  try {
    await flushNative();
    t.mock.timers.tick(121000); await flushNative();
    assert(h.releases()===0 && e.launchers().length===0, 'Time alone must not withdraw a live activation or duplicate its entry');
    h.activation.resolve();await source.settled();
    h.instances[0].open({signal:h.controllers[0].signal,isCurrent:()=>true});
    assert(e.counts().opened===1 && h.panels.length===1, 'The real completion must be accepted without a second enable');
  } finally { h.activation.resolve();h.cleanup.resolve();h.shutdown.resolve();await source.dispose(); }
});

test('API2 replacement retires pending activation immediately and waits for the old Runtime',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const e=environment(), h=stagedHub(), next=stagedHub();
  e.host.__MieMieHub=h.hub;
  const source=startDualMode(e.host,e.frame,e.view);
  try {
    await flushNative(); e.host.__MieMieHub=next.hub; e.emit('miemie:hub-ready',next.hub);
    await flushNative();
    assert(h.releases()===1, 'A new owner must retire the old lease before its delayed ready callback');
    h.cleanup.resolve();await flushNative(); t.mock.timers.tick(121000);await flushNative();
    assert(next.instances.length===0 && e.launchers().length===0, 'Do not give the live View to two Runtimes');
    h.shutdown.resolve();next.activation.resolve();await source.settled();
    h.activation.resolve();await flushNative();
    assert(next.panels[0]===e.view.panel&&next.releases()===0&&e.launchers().length===0,'Only the new Hub owns this same View');
    h.instances[0].open({signal:h.controllers[0].signal,isCurrent:()=>true});
    assert(!e.counts().opened,'An obsolete activation has no presentation rights');
  } finally {
    for(const s of [h,next]){s.activation.resolve(); s.cleanup.resolve(); s.shutdown.resolve();}
    await source.dispose();
  }
});

test('API2 source release and Hub disposal have actual completion boundaries, not a 1.5 s cut-off',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const e=environment(),h=stagedHub();
  h.activation.resolve();e.host.__MieMieHub=h.hub;
  const source=startDualMode(e.host,e.frame,e.view);
  try {
    await source.settled();delete e.host.__MieMieHub;e.emit('miemie:hub-disposed',h.hub);
    await flushNative();
    for (let i=0;i<2;i++){t.mock.timers.tick(121000);await flushNative();}
    assert(h.releases()===1&&e.launchers().length===0,'No premature takeover while cleanup is in progress');
    h.cleanup.resolve();await flushNative();
    assert(e.launchers().length===0,'The Runtime has not finished disposing');
    h.shutdown.resolve();await source.settled();
    assert(e.launchers().length===1 && e.panel.isConnected,'The local entry must return once disposal completes');
  }finally{h.cleanup.resolve();h.shutdown.resolve();await source.dispose();}
});

test('API2 fast re-enable does not re-register while the same ID is withdrawing',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const e=environment(),h=stagedHub();
  h.activation.resolve();e.host.__MieMieHub=h.hub;
  const old=startDualMode(e.host,e.frame,e.view);await old.settled();
  const ending=old.dispose();
  const replacement=startDualMode(e.host,e.frame,e.view);
  try {
    await flushNative();t.mock.timers.tick(121000);await flushNative();
    assert(h.instances.length===1,'A second source would be rejected while the first one is still withdrawing');
    h.cleanup.resolve();await ending;await replacement.settled();
    assert(h.panels[1]===e.view.panel&&e.launchers().length===0&&h.releases()===1,'One lease must resume on the same Hub');
  }finally{h.cleanup.resolve();h.shutdown.resolve();await replacement.dispose();}
});

test('API2 replacement needs both acknowledgements even if Hub disposal completes before source release',async()=>{
  const e=environment(),h=stagedHub(),next=stagedHub();
  e.host.__MieMieHub=h.hub;
  h.activation.resolve();next.activation.resolve();
  const source=startDualMode(e.host,e.frame,e.view);
  try {
    await source.settled();
    e.host.__MieMieHub=next.hub;e.emit('miemie:hub-ready',next.hub);
    await flushNative();h.shutdown.resolve();await flushNative();
    assert(h.releases()===1 && !next.instances.length,'Do not take the old panel until source release finishes');
    h.cleanup.resolve();await source.settled();
    assert(next.panels[0]===e.view.panel,'The same View must follow the successful release');
  }finally{for(const s of [h,next]){s.cleanup.resolve();s.shutdown.resolve();}await source.dispose();}
});
