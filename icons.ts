// Copyright (C) 2026 louisSSR
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

export type IconName =
  'usage' | 'library' | 'journal' | 'search' | 'cache' | 'safety' |
  'sheep' | 'api' | 'key' | 'close' | 'edit' | 'copy' | 'unlock' | 'link' | 'trash' | 'plus' | 'import' | 'download' | 'export' | 'more' | 'back' | 'refresh' | 'save' | 'default' | 'settings' | 'sliders' | 'chevron' | 'check' | 'migration' | 'tools' | 'transfer' | 'insert-top' | 'insert-bottom' | 'transfer-all' | 'transfer-text' | 'view' | 'regex' | 'stop' | 'clapperboard' | 'polish' | 'heart' | 'status-card' | 'globe';

const paths: Record<Exclude<IconName, 'sheep'>, string[]> = {
  usage: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z', 'M7.5 12h2.2l1.6-3.4 2.4 6.8 1.5-3.4h2.3'],
  library: ['M3 4h4v16H3zM9 4h4v16H9zM15 5l3.6-1L22 19l-3.6 1z'],
  journal: ['M4 7a9 9 0 1 1-.7 8M4 3v5h5M12 7v5l3 2'],
  safety: ['M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5Z','M8.5 11.8l2.4 2.4 4.8-5.1'],
  cache: ['M3 6a9 3.5 0 1 0 18 0a9 3.5 0 1 0-18 0M3 6v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0'],
  search: ['M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15.2 15.2 21 21'],
  api: ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM9 9h6v6H9Z'],
  key: ['M14 10l6-6m-3 3 3 3 2-2-3-3M13 15a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-1-3 2-2'],
  heart: ['M20.3 5.8a4.5 4.5 0 0 0-6.4 0L12 7.7l-1.9-1.9a4.5 4.5 0 0 0-6.4 6.4L12 20.5l8.3-8.3a4.5 4.5 0 0 0 0-6.4Z'],
  'status-card': ['M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 5h10M7 13h10M7 17h6'],
  globe: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18m-9-9c2 2.5 3 5.5 3 9s-1 6.5-3 9c-2-2.5-3-5.5-3-9s1-6.5 3-9Z'],
  clapperboard: ['M4 10h16v10H4zM4 10 3 6l16-4 1 4-16 4M7 5l3 3m3-5 3 3M8 15h8'],
  polish: ['m4 20 2-5L17 4a2 2 0 0 1 3 3L9 18l-5 2Zm9-12 3 3M5 3v6M2 6h6m11 7v6m-3-3h6'],
  view: ['M3 3h12l6 6v12H3zM15 3v6h6M7 12h10M7 16h8'],
  regex: ['M5 8 1 12l4 4m14-8 4 4-4 4', 'M8 15h.01M14 7v8m-3.5-6 7 4m-7 0 7-4'],
  migration: ['M8 4H3v16h5M16 4h5v16h-5', 'M7 12h10m-4-4 4 4-4 4'],
  tools: ['M3 8h18v12H3zM8 8V4h8v4M3 13h18M10 13v2h4v-2'],
  'transfer-all': ['M3 3h10v18H3zM6 7h4M6 11h4M6 15h3', 'M14 12h7m-3-3 3 3-3 3'],
  'transfer-text': ['M3 6h10M3 10h10M3 14h7M3 18h7', 'M14 12h7m-3-3 3 3-3 3'],
  transfer: ['M4 7v10M20 7v10M7 12h10m-4-4 4 4-4 4'],
  'insert-top': ['M4 4h16M12 20V8m-5 5 5-5 5 5'],
  'insert-bottom': ['M4 20h16M12 4v12m-5-5 5 5 5-5'],
  chevron: ['m6 9 6 6 6-6'],
  check: ['m5 12 4 4 10-10'],
  sliders: ['M4 7h6m5 0h5M4 17h10m5 0h1', 'M15 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm4 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z'],
  settings: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z', 'M9.5 2h5l.5 2.5 2 1.2 2.4-.7 2.5 4.3-1.9 1.7v2l1.9 1.7-2.5 4.3-2.4-.7-2 1.2-.5 2.5h-5L9 19.5l-2-1.2-2.4.7-2.5-4.3L4 13v-2l-1.9-1.7L4.6 5l2.4.7 2-1.2.5-2.5Z'],
  default: ['M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z'],
  close: ['M6 6l12 12M18 6 6 18'],
  edit: ['m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15v5Z'],
  copy: ['M9 9h11v11H9z', 'M15 5V3H3v12h2'],
  link: ['M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2', 'M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2'],
  unlock: ['M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2', 'M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2', 'M4 4l16 16'],
  trash: ['M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7'],
  plus: ['M12 5v14M5 12h14'],
  import: ['M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5'],
  download: ['M7 17H6a4 4 0 0 1-.2-8A6.4 6.4 0 0 1 18 8.6a4.2 4.2 0 0 1 0 8.4h-1', 'M12 11v10m-3-3 3 3 3-3'],
  stop: ['M8 8h8v8H8z'],
  export: ['M12 15V3m-5 5 5-5 5 5M4 16v5h16v-5'],
  more: ['M5 11v2M12 11v2M19 11v2'],
  back: ['m10 5-7 7 7 7M3 12h18'],
  refresh: ['M20 8a8 8 0 1 0 0 8M20 3v5h-5'],
  save: ['M5 3h12l4 4v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a2 2 0 0 1 2-2Z', 'M7 3v6h10V3', 'M7 21v-7h10v7'],
};

/** Only fixed, bundled SVG geometry enters the DOM. Preset data never does. */
export function createIcon(doc: Document, name: IconName): SVGSVGElement {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const data =
    name === 'sheep'
      ? [
          'M7 7a3 3 0 0 1 5-3 3 3 0 0 1 5 3 3 3 0 0 1 2 5 3 3 0 0 1-3 4H8a3 3 0 0 1-3-4 3 3 0 0 1 2-5Z',
          'M8 12v5a4 4 0 0 0 8 0v-5',
          'm8 13-4-2m12 2 4-2M10 16h.01M14 16h.01M11 19h2',
        ]
      : paths[name];
  for (const d of data) {
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
