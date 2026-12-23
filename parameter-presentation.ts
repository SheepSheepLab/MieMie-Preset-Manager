// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
export const presetPanelMotion = {
  open: 360,
  close: 280,
  easing: 'cubic-bezier(.22,.8,.22,1)',
};

// Presentation only: never owns dialog state, saves or Hub navigation.
export function createParameterPresentation(host: Window, layer: HTMLElement, entry: HTMLElement,
  landing: 'panel' | 'entry' = 'panel') {
  const doc = host.document;
  layer.tabIndex = -1;
  const animations = new Set<Animation>();
  let release: (() => void) | null = null, disposed = false;
  function cancel() {
    for (const animation of animations) animation.cancel();
    animations.clear(); release?.(); release = null;
  }
  const preference = host.matchMedia?.('(prefers-reduced-motion: reduce)');
  const motionPreferenceChanged = () => { if (preference?.matches) cancel(); };
  preference?.addEventListener('change', motionPreferenceChanged);
  async function run(box: HTMLElement, opening: boolean,
    returnFace?: (size: { width: number; height: number }) => HTMLElement) {
    const priorShell = layer.querySelector<HTMLElement>('.mm-parameter-morph-shell')?.getBoundingClientRect();
    const priorBoxOpacity = layer.dataset.parameterMotion ? host.getComputedStyle(box).opacity : null;
    const priorVeil = layer.querySelector<HTMLElement>('.mm-parameter-morph-veil');
    const priorVeilOpacity = priorVeil ? host.getComputedStyle(priorVeil).opacity : null;
    cancel();
    if (disposed || !box.isConnected || layer.closest('[hidden]') ||
        preference?.matches || typeof box.animate !== 'function') return;
    const parent = layer.getBoundingClientRect(), target = box.getBoundingClientRect();
    if (!parent.width || !parent.height || !target.width || !target.height) return;
    // Rectangles are mapped into the layer, including a scaled native/Hub surface.
    const sx = layer.clientWidth / parent.width, sy = layer.clientHeight / parent.height;
    const rect = (r: DOMRect) => ({ left: (r.left - parent.left) * sx, top: (r.top - parent.top) * sy, width: r.width * sx, height: r.height * sy });
    const source = entry.getBoundingClientRect(), scroll = entry.closest('.mm-scroll')?.getBoundingClientRect();
    const css = host.getComputedStyle(entry);
    const visible = entry.isConnected && !entry.closest('[hidden]') && css.visibility !== 'hidden' && css.display !== 'none' &&
      source.width > 0 && source.height > 0 && source.top >= Math.max(parent.top, scroll?.top ?? parent.top) &&
      source.bottom <= Math.min(parent.bottom, scroll?.bottom ?? parent.bottom) && source.left >= Math.max(parent.left, scroll?.left ?? parent.left) &&
      source.right <= Math.min(parent.right, scroll?.right ?? parent.right);
    const from = visible ? rect(source) : null, to = rect(target), theme = host.getComputedStyle(box);
    const duration = opening ? presetPanelMotion.open : presetPanelMotion.close;
    const { easing } = presetPanelMotion;
    const veil = doc.createElement('div'); veil.className = 'mm-parameter-morph-veil';
    veil.setAttribute('aria-hidden', 'true'); veil.inert = true; layer.prepend(veil);
    const shell = from ? doc.createElement('div') : null;
    const revealEntry = !opening && landing === 'entry';
    const visibility = entry.style.visibility, inert = box.inert;
    if (shell) {
      shell.className = 'mm-parameter-morph-shell'; shell.setAttribute('aria-hidden', 'true'); shell.inert = true;
      shell.style.boxShadow = theme.boxShadow;
      shell.style.borderColor = theme.borderColor;
      layer.append(shell);
      if (!revealEntry) entry.style.visibility = 'hidden';
    }
    // Keep Escape/Tab routed through the manager while form controls are inert.
    layer.focus({ preventScroll: true });
    box.inert = true; layer.dataset.parameterMotion = opening ? 'opening' : 'closing';
    let cleaned = false;
    const own = new Set<Animation>();
    const cleanup = () => {
      if (cleaned) return; cleaned = true;
      for (const animation of own) { animation.cancel(); animations.delete(animation); }
      veil.remove(); shell?.remove();
      entry.style.visibility = visibility; box.inert = inert;
      delete layer.dataset.parameterMotion;
      if (release === cleanup) release = null;
    };
    release = cleanup;
    function play(node: HTMLElement, frames: Keyframe[], ms = duration, delay = 0) {
      const animation = node.animate(frames, { duration: ms, delay, easing, fill: 'both' });
      animations.add(animation); own.add(animation);
      return animation.finished.catch(() => undefined);
    }
    try {
      const jobs = [play(veil, [{ opacity: priorVeilOpacity ?? (opening ? 0 : 1) }, { opacity: opening ? 1 : 0 }])];
      if (from && shell) {
        // Resize the shell; real form text/controls never stretch or reflow.
        // Workflow cards have their own on/off surfaces. Read the actual destination
        // on return, not the editor's theme tokens. Other launchers can be translucent.
        const small = { ...Object.fromEntries(Object.entries(from).map(([key, n]) => [key, `${n}px`])), borderRadius: css.borderRadius,
          backgroundColor: revealEntry ? css.backgroundColor : css.getPropertyValue('--mm-panel').trim() || theme.backgroundColor,
          ...(!opening && (returnFace || revealEntry) ? { borderColor: css.borderColor, boxShadow: css.boxShadow } : {}) };
        const large = { ...Object.fromEntries(Object.entries(to).map(([key, n]) => [key, `${n}px`])), borderRadius: theme.borderRadius, backgroundColor: theme.backgroundColor };
        const current = priorShell ? { ...large, ...Object.fromEntries(Object.entries(rect(priorShell)).map(([key, n]) => [key, `${n}px`])) } : null;
        jobs.push(play(shell, opening ? [current ?? small, large] : [current ?? large, small]));
        jobs.push(play(box, [{ opacity: priorBoxOpacity ?? (opening ? 0 : 1) }, { opacity: opening ? 1 : 0 }],
          opening ? 120 : 90, opening && priorBoxOpacity === null ? 240 : 0));
        if (revealEntry) {
          // Crossfade to the real, still-inert card once the shell is nearly in place.
          // This preserves the live gradient, icon and switch without a second control.
          jobs.push(play(shell, [{ opacity: 1 }, { opacity: 0 }], duration * .35, duration * .65));
        } else if (!opening && returnFace) {
          // Keep the face at its final dimensions, centred on the moving shell.
          // It is inert and is removed with the shell, including on cancellation.
          const face = returnFace(from);
          shell.append(face);
          jobs.push(play(face, [
            { opacity: 0, transform: 'scale(1.045)' },
            { opacity: 1, transform: 'scale(1)' },
          ], duration * .75, duration * .2));
        }
      } else {
        // An off-screen/detached origin cannot be a safe morph destination.
        jobs.push(play(box, opening ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }]));
      }
      await Promise.all(jobs);
    } catch { /* Unsupported/interrupted motion always settles to the caller's state. */ }
    finally { cleanup(); }
  }
  return { run, cancel, dispose() { disposed = true; cancel(); preference?.removeEventListener('change', motionPreferenceChanged); } };
}
