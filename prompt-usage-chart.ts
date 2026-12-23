// SPDX-License-Identifier: GPL-3.0-or-later
import { createIcon } from './icons';
import { composition, type Reading, type usageFor } from './prompt-usage';

const formatter = new Intl.NumberFormat('zh-CN');
export const fmt = (n: number) => formatter.format(n);
export const show = (n: Reading) => (n.estimate ? '≈' : '') + fmt(n.value);
export type Summary = ReturnType<typeof usageFor>;
export const compact = (n: number) => n < 1000 ? fmt(n) : n < 999950 ? (n / 1000).toFixed(1) + 'k' :
  n < 999950000 ? (n / 1e6).toFixed(1) + 'M' : (n / 1e9).toFixed(1) + 'B';
export const categories = [
  ['预设', '#6acafc', '酒馆上次组装时单独计数的预设提示，和当前编辑的正文可能不同。'],
  ['聊天历史', '#ad91ff', '包括插入聊天记录中的提示词和世界书条目。'],
  ['世界书', '#f193cb', '酒馆在世界书前、后两个位置的用量。深度插入的内容已计入聊天历史。'],
  ['角色人设', '#65e7ca', '包括角色描述、性格、场景和玩家人设。'],
  ['其他', '#ffbd86', '包括对话示例和其余由酒馆组装的提示。'],
] as const;

export function usageElements(doc: Document) {
  return function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') {
    const node = doc.createElement(tag);
    node.className = 'mm-usage-' + cls;
    if (text) node.textContent = text;
    return node;
  };
}

function svgNodes(doc: Document) {
  return function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
    const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  };
}

function activationRing(doc: Document, id: string) {
  const svg = svgNodes(doc);
  const art = svg('svg', { viewBox: '0 0 52 52', 'aria-hidden': 'true' });
  const gradient = svg('linearGradient', { id, x1: 0, y1: 0, x2: 1, y2: 1 });
  gradient.append(svg('stop', { offset: 0, 'stop-color': '#9e7bff' }), svg('stop', { offset: 1, 'stop-color': '#643de0' }));
  const geometry = { cx: 26, cy: 26, r: 21, fill: 'none', 'stroke-width': 5 };
  const circle = svg('circle', { ...geometry, stroke: 'url(#' + id + ')', 'stroke-linecap': 'round',
    'stroke-dasharray': Math.PI * 42, transform: 'rotate(-90 26 26)' });
  art.append(gradient, svg('circle', { ...geometry, stroke: '#44347e21' }), circle);
  return { art, set(ratio: number) {
    circle.style.strokeDashoffset = String(Math.PI * 42 * (1 - ratio));
    circle.style.opacity = ratio ? '1' : '0';
  } };
}

type Slice = { color: string; value: number };

// A single clockwise reveal for the relief, the glass and the highlights.
// No JS frame loop, no animation of the dialog or the entire list.
export function glassRing(doc: Document, id: string, slices: Slice[], total: number, rate?: number) {
  const svg = svgNodes(doc);
  const art = svg('svg', { viewBox: '0 0 96 96', 'aria-hidden': 'true' });
  const defs = svg('defs', {});
  const light = svg('linearGradient', { id: id + '-light', x1: '.15', x2: '.85', y1: 0, y2: 1 });
  light.append(svg('stop', { offset: 0, 'stop-color': 'white', 'stop-opacity': .68 }),
    svg('stop', { offset: .45, 'stop-color': 'white', 'stop-opacity': .08 }),
    svg('stop', { offset: 1, 'stop-color': 'black', 'stop-opacity': .42 }));
  const well = svg('radialGradient', { id: id + '-well', cx: '.35', cy: '.28', r: '.75' });
  well.append(svg('stop', { offset: 0, 'stop-color': '#231c3f' }), svg('stop', { offset: 1, 'stop-color': '#0d0a1a' }));
  const geometry = { cx: 48, cy: 48, r: 35, fill: 'none' };
  const circumference = 70 * Math.PI;
  const mask = svg('mask', { id: id + '-sweep', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: 96, height: 96 });
  const reveal = svg('circle', { ...geometry, stroke: 'white', 'stroke-width': rate == null ? 26 : 12.5, 'stroke-dasharray': circumference,
    transform: 'rotate(-90 48 48)', class: 'mm-usage-ring' });
  reveal.style.setProperty('--mm-loop', String(circumference));
  // The unfilled part of a rate is a stationary track, never a second slice.
  if (rate != null) {
    reveal.setAttribute('stroke-linecap', 'round');
    reveal.setAttribute('stroke-dashoffset', String((1 - rate) * circumference));
    art.style.setProperty('--mm-sweep', rate * 360 + 'deg');
  }
  mask.append(reveal);
  defs.append(light, well, mask);
  const arcs = svg('g', { mask: 'url(#' + id + '-sweep)' });
  const visible = (rate == null ? slices : slices.slice(0, 1)).filter(s => s.value > 0);
  let offset = 0;
  for (const { value, color } of visible) {
    const length = value / total * circumference;
    const draw = visible.length === 1 ? circumference : Math.max(Math.min(2.5, length), length - 5.2);
    const attrs = { ...geometry, stroke: color, 'stroke-width': 12.5, 'stroke-linecap': 'round',
      'stroke-dasharray': draw + ' ' + circumference, 'stroke-dashoffset': -offset };
    const shadow = svg('circle', { ...attrs, cy: 50.2, transform: 'rotate(-90 48 50.2)', opacity: .72 });
    shadow.style.filter = 'brightness(.35)';
    const face = svg('circle', { ...attrs, transform: 'rotate(-90 48 48)' });
    face.style.filter = 'drop-shadow(0 0 5px ' + color + '55)';
    arcs.append(shadow, face);
    offset += length;
  }
  const sheen = svg('circle', { ...geometry, stroke: 'url(#' + id + '-light)', 'stroke-width': 11 });
  sheen.style.mixBlendMode = 'overlay';
  if (visible.length) arcs.append(sheen);
  art.append(defs,
    svg('circle', { ...geometry, r: 44.5, stroke: '#cbb6ff42', 'stroke-width': 1.4, 'stroke-dasharray': '1.4 4.5' }),
    svg('circle', { ...geometry, cy: 49.5, stroke: '#06040ed9', 'stroke-width': 15 }));
  if (rate != null) art.append(svg('circle', { ...geometry, stroke: '#332b4d', 'stroke-width': 12.5 }));
  art.append(arcs,
    svg('circle', { ...geometry, r: 27.25, fill: 'url(#' + id + '-well)', stroke: '#ffffff29' }));
  if (visible.length) art.append(svg('circle', { cx: 48, cy: 13, r: 2, fill: '#fff', class: 'mm-usage-spark' }));
  return art;
}

function set(node: HTMLElement, text: string) {
  if (node.textContent !== text) node.textContent = text;
}

export function mountMeters(doc: Document, id: string, entry: HTMLButtonElement, chart: HTMLElement,
  head: HTMLElement, receipt: HTMLElement) {
  const el = usageElements(doc);
  const top = el('span', 'home-top'), title = el('span', 'home-title'), icon = el('span', 'glyph');
  icon.append(createIcon(doc, 'usage'));
  title.append(icon, '提示词用量');
  const pill = el('span', 'total'), totalLabel = el('span', 'total-label'), total = el('span', 'value');
  pill.append(el('i', 'dot'), totalLabel, total, '›');
  top.append(title, pill);

  const mid = el('span', 'home-mid'), hero = el('span', 'hero'), value = el('span', 'hero-value');
  const approx = el('span', 'approx', '≈'), digits = el('span', 'value'), count = el('strong', 'value');
  value.append(approx, digits);
  const meta = el('span', 'hero-meta');
  meta.append('已启用 ', count, ' 条');
  hero.append(el('span', 'hero-label', '预设 Token'), value, meta);
  const pod = el('span', 'pod'), rate = el('strong', 'rate'), readout = el('span', 'readout');
  const smallRing = activationRing(doc, id + '-rate');
  readout.append(rate, el('small', 'rate-label', '启用率'));
  pod.append(smallRing.art, readout);
  mid.append(hero, pod);
  const foot = el('span', 'home-foot'), bar = el('span', 'bar'), link = el('span', 'home-link');
  foot.append(bar, link);
  entry.append(top, mid, foot);

  const status = el('span', 'status');
  head.append(status);
  const upper = el('div', 'upper'), dial = el('div', 'dial'), ledger = el('div', 'ledger');
  const strip = el('div', 'strip'), info = el('div', 'info');
  info.hidden = true;
  info.id = id + '-info';
  const fields = ['启用 / 全部', '预设估算', '组装总量', '最近主 API'].map((label, i) => {
    const row = i === 3 ? el('button', 'key') : el('div', 'key');
    const key = el('span', 'key-name', label), value = el('b', 'key-value');
    row.append(key, value);
    ledger.append(row);
    return { row, key, value };
  });
  const api = fields[3].row as HTMLButtonElement;
  api.type = 'button';
  api.setAttribute('aria-controls', id + '-receipt');
  api.setAttribute('aria-expanded', 'false');
  receipt.id = id + '-receipt';
  receipt.hidden = true;
  api.addEventListener('click', () => {
    receipt.hidden = !receipt.hidden;
    api.setAttribute('aria-expanded', String(!receipt.hidden));
  });
  upper.append(dial, ledger);
  chart.append(upper, strip, info, receipt);
  function breakdown(parts: number[], amount: number) {
    strip.classList.remove('mm-usage-standby');
    strip.replaceChildren();
    info.hidden = true;
    categories.forEach(([label, color, description], i) => {
      const button = el('button', 'cap');
      button.type = 'button';
      button.style.setProperty('--mm-seg', color);
      button.style.setProperty('--mm-order', String(i));
      const exact = label + ' · ' + fmt(parts[i]) + ' Token';
      button.title = exact;
      button.setAttribute('aria-label', exact);
      button.setAttribute('aria-controls', info.id);
      button.setAttribute('aria-expanded', 'false');
      button.append(el('small', 'cap-name', label), el('b', 'cap-value', compact(parts[i])));
      button.addEventListener('click', () => {
        const open = button.getAttribute('aria-expanded') !== 'true';
        strip.querySelector('[aria-expanded=true]')?.setAttribute('aria-expanded', 'false');
        button.setAttribute('aria-expanded', String(open));
        info.hidden = !open;
        if (!open) return;
        info.style.setProperty('--mm-seg', color);
        info.replaceChildren(el('b', 'exact', exact + (amount ? ' · ' + (parts[i] / amount * 100).toFixed(1) + '%' : '')), description);
      });
      strip.append(button);
    });
  }

  let lastBar = '', lastChart = '';
  return {
    update(summary: Summary, detail: boolean) {
      const { assembly, active, count: size, preset } = summary;
      const ratio = size ? active / size : 0;
      const percent = Math.round(100 * ratio) + '%';
      const counts = fmt(active) + ' / ' + fmt(size);
      const totalValue = assembly ? fmt(assembly.total) : '待组装';
      const parts = assembly && composition(assembly);
      // A native total alone cannot describe slices. Both charts then show the
      // live activation rate while the ledger still reports the original total.
      const slices = parts ? categories.map(([, color], i) => ({ value: parts[i], color })) :
        [{ value: active, color: '#9b7bff' }, { value: size - active, color: '#473d68' }];
      set(count, counts);
      approx.hidden = !preset.estimate;
      set(digits, fmt(preset.value));
      set(rate, percent);
      smallRing.set(ratio);
      set(totalLabel, assembly && assembly.origin !== '本轮' ? '总量 · ' + assembly.origin : '总量');
      set(total, totalValue);
      pill.dataset.live = String(!!assembly);
      set(link, parts ? '5 项构成 ›' : '明细 ›');
      const barKey = (parts ? 'tokens:' : 'rate:') + slices.map(s => s.value).join('/');
      if (barKey !== lastBar) {
        lastBar = barKey;
        bar.replaceChildren(...slices.filter(s => s.value).map(({ value, color }) => {
          const part = el('i', 'bar-part');
          part.style.flexGrow = String(value);
          part.style.backgroundColor = color;
          return part;
        }));
      }
      entry.setAttribute('aria-label', '提示词用量，已启用 ' + counts + '，预设 ' + show(preset) +
        ' Token，总量' + (assembly ? totalValue + ' Token，' + assembly.origin : '待组装'));
      if (!detail) return;
      set(status, assembly ? assembly.origin + ' · 已组装' : '等待组装');
      status.dataset.live = String(!!assembly);
      set(fields[0].value, counts);
      set(fields[1].key, preset.estimate ? '预设估算' : '预设正文');
      set(fields[1].value, show(preset));
      set(fields[2].key, assembly ? '组装总量' : '总 Token');
      set(fields[2].value, totalValue);
      const key = barKey + (parts ? '' : !assembly ? ':waiting' : assembly.total ? ':partial' : ':empty');
      if (key === lastChart) return;
      lastChart = key;
      const center = el('div', 'center');
      const number = el('strong', 'number', parts && assembly ? compact(assembly.total) : percent);
      center.append(number, el('small', 'unit', parts ? '总 Token' : '启用率'));
      dial.replaceChildren(glassRing(doc, id, slices, parts && assembly ? assembly.total : size, parts ? undefined : ratio), center);
      if (parts && assembly) breakdown(parts, assembly.total);
      else {
        strip.classList.add('mm-usage-standby');
        info.hidden = true;
        const note = !assembly ? '打开聊天，酒馆组装后就能看到 5 项构成。' :
          assembly.total ? '分项暂不完整，图表显示条目启用率。' : '组装总量为 0，图表显示条目启用率。';
        strip.replaceChildren(el('span', 'note', note));
      }
    },
    updateApi(text: string) { set(fields[3].value, text); },
    reset() {
      lastChart = '';
      dial.replaceChildren();
      strip.replaceChildren();
      receipt.hidden = info.hidden = true;
      api.setAttribute('aria-expanded', 'false');
    },
  };
}
