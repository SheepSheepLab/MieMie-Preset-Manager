// SPDX-License-Identifier: GPL-3.0-or-later
import type { Row } from './contracts';
import type { PresetTools } from './preset-tools';
import { createIcon } from './icons';
import { mountActionCapsule, refreshCapsuleTabs } from './action-capsule';
import { createParameterPresentation } from './parameter-presentation';
import { observePromptUsage, usageFor, type BodyCache, type Books, type Assembly } from './prompt-usage';
import { fmt, usageElements, mountMeters } from './prompt-usage-chart';
import { usageLists } from './prompt-usage-list';
import { mountContextLog } from './context-log-view';
import { cacheMetrics, cachePercent } from './cache-analysis';
import { mountSafety } from './safety-analysis-view';
import { requestSelection } from './context-log';
import { mountCacheAnalysis } from './cache-analysis-view';

export function mountPromptUsage(host: Window, panel: HTMLElement, frame: HTMLElement,
  heading: { head: HTMLElement; title: HTMLElement; name: HTMLElement },
  actions: (back: () => void) => HTMLElement, prepare: () => void,
  logHeading: () => typeof heading,
  tools?: Pick<PresetTools, 'lastReply' | 'onReplyChange' | 'contextLog'>) {
  const doc = host.document;
  const el = usageElements(doc);
  const entry = el('button', 'entry');
  entry.type = 'button';
  entry.setAttribute('aria-haspopup', 'dialog');
  entry.hidden = true;
  const layer = el('div', 'layer mm-modal-layer');
  layer.hidden = true;
  const box = el('section', 'dialog mm-dialog mm-capsule-surface');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', heading.title.id);
  const body = el('div', 'body mm-dialog-body mm-capsule-scroll');
  const chart = el('div', 'chart'), receipt = el('section', 'receipt');
  const books = el('section', 'books'), prompts = el('section', 'prompts');
  const meters = mountMeters(doc, heading.title.id, entry, chart, heading.head, receipt);
  const lists = usageLists(doc, prompts, books);
  const tabs = el('nav', 'tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', '用量明细');
  let selected = 0;
  const log = tools?.contextLog, selection = requestSelection();
  const journal = mountContextLog(host,box,layer,logHeading,actions,log,selection);
  const analysis = mountCacheAnalysis(doc,box,heading.title.id,log,selection);
  const safety = mountSafety(host,box,layer,logHeading,actions,log,selection,()=>choose(2));
  const pages = [prompts, books, analysis.page, safety.page, journal.page];
  const tabIcons = ['view','library','cache','safety','journal'] as const;
  const controls = pages.map((page, index) => {
    const tab = el('button', 'tab');
    tab.type = 'button';
    const label = ['预设条目','世界书','缓存分析','安全分析','上下文日志'][index];
    tab.append(createIcon(doc,tabIcons[index]), doc.createTextNode(label));
    tab.id = heading.title.id + '-tab-' + index;
    page.id = heading.title.id + '-detail-' + index;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', page.id);
    page.setAttribute('role', 'tabpanel');
    page.setAttribute('aria-labelledby', tab.id);
    tab.addEventListener('click', () => choose(index));
    tab.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      // ST's document hotkeys would also swipe the current reply (and can
      // generate a new one) when navigating this tablist with the keyboard.
      event.stopPropagation();
      choose(event.key === 'Home' ? 0 : event.key === 'End' ? pages.length-1 :
        (index + (event.key === 'ArrowLeft' ? -1 : 1) + pages.length) % pages.length);
      controls[selected].focus({ preventScroll: true });
    });
    tabs.append(tab);
    return tab;
  });
  function revealCurrentTab() {
    if (!tabs.clientWidth) return;
    if (selected === 3 && controls[4].offsetWidth+controls[3].offsetWidth+12 <= tabs.clientWidth)
      tabs.scrollLeft = tabs.scrollWidth - tabs.clientWidth;
    refreshCapsuleTabs(tabs,controls[selected]);
  }
  const Resize = doc.defaultView?.ResizeObserver;
  const dockResize = Resize ? new Resize(revealCurrentTab) : undefined;
  function select(index: number) {
    selected = index;
    chart.hidden = index >= 2;
    box.toggleAttribute('data-journal',index >= 2);
    journal.select(index === 4);
    safety.select(index === 3);
    analysis.select(index === 2);
    controls.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      pages[i].hidden = i !== index;
    });
    revealCurrentTab();
  }
  function choose(index: number) {
    if (selected === index) return;
    // A display:none tab would restart its CSS animations on return.
    prompts.querySelector('[data-entrance]')?.removeAttribute('data-entrance');
    const wasAtTop = body.scrollTop <= 1;
    select(index);
    paint();
    // Preserve the shared HUD on tall screens. On a short screen or after scrolling,
    // show the selected list controls instead of landing midway through its items.
    const top = pages[index].offsetTop;
    body.scrollTop = index >= 2 || (wasAtTop && top + 160 < body.clientHeight) ? 0 : top - 10;
  }
  body.append(chart, ...pages);
  box.append(heading.head, body, mountActionCapsule(actions(() => close()), tabs));
  layer.prepend(box);
  const motion = createParameterPresentation(host, layer, entry);
  function returnFace({ width, height }: { width: number; height: number }) {
    const surface = el('div', 'return-surface');
    const face = entry.cloneNode(true) as HTMLElement;
    face.className = 'mm-usage-return';
    face.style.removeProperty('visibility');
    face.style.width = width + 'px';
    face.style.height = height + 'px';
    // Keep the live card's SVG paint server unique while its face is in flight.
    const gradient = face.querySelector('linearGradient')!;
    gradient.id += '-return';
    face.querySelector('.mm-usage-pod circle:last-child')!.setAttribute('stroke', 'url(#' + gradient.id + ')');
    surface.append(face);
    return surface;
  }
  const estimates: BodyCache = new Map();
  const observer = observePromptUsage(host as Parameters<typeof observePromptUsage>[0], schedule);
  let name = '', rows: Row[] = [], request = 0, revision = 0;
  let closing = false, disposed = false;
  let findMeta: (id: string) => HTMLElement | undefined = () => undefined;
  let currentBooks: Books | undefined;
  let shownRows: Row[] | undefined, shownAssembly: Assembly | undefined;
  let receiptKey = '', booksDrawn = false;
  let unsubscribe: (() => void) | undefined;
  let receiptFrame = 0;

  function renderReceipt() {
    if (disposed || panel.hidden || layer.hidden || closing) return;
    let report;
    try { report = tools?.lastReply?.(name); } catch { /* The host may be switching chats. */ }
    const current = report && !report.manualWorkflow && !report.noticeLevel && report.workflowStage !== 'director'
      ? report : undefined;
    const parts: [string, number | undefined][] = [
      ['输入', current?.inputTokens], ['输出', current?.outputTokens], ['合计', current?.totalTokens],
    ];
    if (current?.thinkingTokens != null) parts.splice(2, 0, ['思考', current.thinkingTokens]);
    const values = parts.filter(([, n]) => n != null);
    const waiting = !!current?.phase && !current.workflowStage;
    const empty = waiting ? '等待接口回报' : currentBooks || current?.attempts ? '未收到用量数据' : '生成后显示';
    const attempts = current?.attempts ?? 0;
    const cache = cacheMetrics(current);
    const key = JSON.stringify([values, empty, attempts, cache.hit]);
    if (receiptKey === key) return;
    receiptKey = key;
    meters.updateApi(current?.totalTokens != null ? fmt(current.totalTokens) :
      values.length || cache.hit != null ? '部分回报' : waiting || !currentBooks && !attempts ? '待回报' : '未回报');
    const head = el('div', 'receipt-head');
    head.append(createIcon(doc, 'api'), el('strong', 'receipt-title', '最近一次主 API'));
    head.append(el('span', 'receipt-source', values.length || cache.hit != null ? '接口回报 · Token' : empty));
    receipt.replaceChildren(head);
    if (!values.length && cache.hit == null) return;
    const grid = el('div', 'receipt-grid');
    for (const [label, n] of values) {
      const cell = el('span', 'receipt-cell');
      cell.append(el('span', 'receipt-label', label), el('strong', 'receipt-number', fmt(n!)));
      grid.append(cell);
    }
    if (values.length) receipt.append(grid);
    const cached = el('p','cache-line',cache.hit == null ? '输入缓存 · 未回报' :
      '命中缓存 ' + fmt(cache.hit) + (cache.rate != null ? '（' + cachePercent(cache.rate) + '）' : '') +
      (cache.miss == null ? '' : ' · 未命中 ' + fmt(cache.miss)));
    receipt.append(cached);
    if (attempts > 1 || current?.thinkingTokens != null) {
      receipt.append(el('p', 'note', (attempts > 1 ? '仅显示最后一次请求的用量。' : '') +
        (current?.thinkingTokens != null ? '思考可能已计入输出，按接口回报展示。' : '')));
    }
  }

  function paint() {
    if (disposed || panel.hidden || !name) return;
    const data = observer.read(name);
    const detail = !layer.hidden && !closing;
    const needPrompts = selected === 0 && detail && (shownRows !== rows || shownAssembly !== data.assembly);
    const summary = usageFor(rows, data.assembly, estimates, needPrompts ? 'active' : false);
    meters.update(summary, detail);
    for (const [id, length] of summary.lengths) {
      const node = findMeta(id);
      if (!node) continue;
      const text = length != null ? ' · ' + fmt(length) + ' 字' : '';
      if (node.textContent !== text) node.textContent = text;
    }
    if (!detail) return;
    heading.name.textContent = heading.name.title = selected === 4 ? '当前聊天 · 最终发送' :
      selected === 3 ? '安全分析 · 当前聊天' :
      selected === 2 ? '缓存分析 · 当前聊天' : name;
    if (currentBooks !== data.actual) {
      currentBooks = data.actual;
      booksDrawn = false;
      lists.resetBooks();
      books.replaceChildren();
    }
    if (selected === 1 && (!booksDrawn || !currentBooks)) {
      lists.renderBooks(currentBooks ?? data.configured(), !!currentBooks);
      booksDrawn = true;
    }
    if (needPrompts) {
      lists.renderPrompts(summary, rows);
      shownRows = rows;
      shownAssembly = data.assembly;
    }
    renderReceipt();
  }
  function schedule() {
    if (disposed || panel.hidden || request) return;
    request = host.requestAnimationFrame(() => { request = 0; paint(); });
  }
  function open() {
    if (disposed || !name || panel.hidden || panel.inert || frame.inert || !layer.hidden) return;
    prepare();
    frame.inert = true;
    layer.hidden = false;
    select(0);
    dockResize?.observe(tabs);
    tabs.scrollLeft = 0;
    unsubscribe = tools?.onReplyChange?.(() => {
      if (!receiptFrame && !disposed && !closing) receiptFrame = host.requestAnimationFrame(() => {
        receiptFrame = 0;
        renderReceipt();
      });
    });
    paint();
    // Mark only this first list. Filtering/sorting replaces it with a settled list.
    prompts.querySelector('.mm-usage-hits')?.setAttribute('data-entrance', '');
    body.scrollTop = 0;
    const epoch = ++revision;
    void motion.run(box, true).then(() => {
      if (epoch === revision && !disposed) heading.title.focus({ preventScroll: true });
    });
  }
  function close(restoreFocus = true) {
    if (layer.hidden || (closing && restoreFocus)) return;
    if (restoreFocus && (journal.close() || safety.close())) return;
    if (!restoreFocus) {journal.select(false); safety.select(false);}
    closing = true;
    dockResize?.disconnect();
    unsubscribe?.();
    unsubscribe = undefined;
    if (receiptFrame) host.cancelAnimationFrame(receiptFrame);
    receiptFrame = 0;
    const epoch = ++revision;
    const finish = () => {
      if (epoch !== revision) return;
      layer.hidden = true;
      frame.inert = closing = false;
      currentBooks = undefined;
      shownRows = shownAssembly = undefined;
      receiptKey = '';
      booksDrawn = false;
      lists.reset();
      journal.select(false);
      analysis.select(false);
      safety.select(false);
      safety.reset();
      selection.sync("");
      meters.reset();
      books.replaceChildren();
      receipt.replaceChildren();
      prompts.replaceChildren();
      if (restoreFocus && !panel.hidden && !panel.inert && !disposed) entry.focus({ preventScroll: true });
    };
    if (!restoreFocus) { motion.cancel(); finish(); }
    else void motion.run(box, false, returnFace).then(finish);
  }
  entry.addEventListener('click', open);
  return { entry, layer, close, schedule,
    get transition() { return journal.transition || safety.transition || layer.dataset.parameterMotion; },
    cancelMotion() { motion.cancel(); journal.cancelMotion(); safety.cancelMotion(); },
    update(preset: string, allRows: Row[], meta: typeof findMeta) {
      if (name !== preset) { close(false); estimates.clear(); }
      entry.hidden = !preset;
      name = preset;
      rows = allRows;
      findMeta = meta;
      if (request) { host.cancelAnimationFrame(request); request = 0; }
      paint();
    },
    dispose() {
      disposed = true;
      if (request) host.cancelAnimationFrame(request);
      close(false);
      observer.dispose();
      motion.dispose();
      estimates.clear();
    },
  };
}
