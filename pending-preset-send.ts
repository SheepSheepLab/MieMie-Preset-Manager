import type { PresetHubNoticeSource } from './hub-notice';

/** A real send can be waiting before ST exposes its native stop button. */
export function mountPendingPresetSend(doc: Document) {
  let source: PresetHubNoticeSource | null = null;
  let active: { run(): void; button: HTMLButtonElement; restoreAnchor?(): void } | undefined;
  const task = 'waiting-for-native-preset-send';
  function removeNotice() {
    try { source?.removeTask(task); } catch { /* A previous Hub session may have closed. */ }
  }
  function updateNotice() {
    if (!active) return;
    try {
      source?.upsertTask(task, { title: '正在应用预设', actions: [{ label: '取消本次发送', run: active.run }] });
    } catch { /* The composer action is available without Hub. */ }
  }
  function clear() {
    active?.button.remove();
    active?.restoreAnchor?.();
    active = undefined;
    removeNotice();
  }
  return {
    show(cancel: () => void) {
      if (active) clear();
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'menu_button';
      button.dataset.miemieCancelPendingSend = '';
      button.textContent = '取消本次发送';
      Object.assign(button.style, { position:'absolute', bottom:'100%', left:'50%', transform:'translateX(-50%)',
        minHeight:'36px', width:'max-content', maxWidth:'95%', padding:'4px 12px', zIndex:'2' });
      const run = () => { if (active?.button === button) { clear(); cancel(); } };
      button.addEventListener('click', run);
      const form = doc.querySelector<HTMLElement>('#send_form');
      const anchor = form?.querySelector<HTMLElement>('#nonQRFormItems') ?? form;
      let restoreAnchor: (() => void) | undefined;
      if (anchor && doc.defaultView?.getComputedStyle(anchor).position === 'static') {
        const original = anchor.style.getPropertyValue('position');
        const priority = anchor.style.getPropertyPriority('position');
        anchor.style.setProperty('position', 'relative');
        restoreAnchor = () => {
          if (anchor.style.position === 'relative' && !anchor.style.getPropertyPriority('position')) {
            if (original) anchor.style.setProperty('position', original, priority);
            else anchor.style.removeProperty('position');
          }
        };
      }
      active = { button, run, restoreAnchor };
      anchor?.append(button);
      updateNotice();
      return () => { if (active?.button === button) clear(); };
    },
    setSource(next: PresetHubNoticeSource | null) {
      if (next === source) return;
      if (active) removeNotice();
      source = next;
      updateNotice();
    },
    dispose() { if (active) clear(); source = null; },
  };
}
