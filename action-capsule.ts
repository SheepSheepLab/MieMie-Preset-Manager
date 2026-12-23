// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

import { createObsidianCapsule } from './capsule-optics';

/** Keep page actions and navigation in separate zones of the same floating surface. */
export function mountActionCapsule(actions: HTMLElement, tabs?: HTMLElement) {
  const doc = actions.ownerDocument;
  const wrap = doc.createElement('div');
  wrap.className = 'mm-floating-dock-wrap';
  const capsule = createObsidianCapsule(doc);
  capsule.className = 'mm-floating-dock';
  actions.classList.add('mm-dock-fixed');
  capsule.append(actions);
  wrap.append(capsule);
  if (tabs) mountCapsuleTabs(capsule, tabs);
  return wrap;
}

export function refreshCapsuleTabs(tabs: HTMLElement, control?: HTMLElement | null) {
  const rail = tabs.parentElement;
  if (!rail) return;
  if (control) {
    const area = tabs.getBoundingClientRect();
    const item = control.getBoundingClientRect();
    if (item.left < area.left) tabs.scrollLeft -= area.left - item.left + 5;
    else if (item.right > area.right) tabs.scrollLeft += item.right - area.right + 5;
  }
  const remaining = tabs.scrollWidth - tabs.clientWidth - tabs.scrollLeft;
  rail.dataset.before = String(tabs.scrollLeft > 2);
  rail.dataset.after = String(remaining > 2);
}

function mountCapsuleTabs(capsule: HTMLElement, tabs: HTMLElement) {
  const rail = tabs.ownerDocument.createElement('div');
  rail.className = 'mm-dock-tab-rail';
  tabs.classList.add('mm-dock-tabs');
  rail.append(tabs);
  capsule.append(rail);
  const updateEdges = () => refreshCapsuleTabs(tabs);
  tabs.addEventListener('scroll', updateEdges, { passive: true });
  tabs.addEventListener('focusin', event => refreshCapsuleTabs(tabs,(event.target as HTMLElement).closest('button')));
  tabs.ownerDocument.defaultView?.requestAnimationFrame(() => {
    refreshCapsuleTabs(tabs,tabs.querySelector<HTMLElement>('button[aria-selected=true]'));
  });
  tabs.addEventListener('pointerenter', updateEdges, { passive: true });
}
