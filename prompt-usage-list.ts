// SPDX-License-Identifier: GPL-3.0-or-later
import type { Row } from './contracts';
import type { Books, Reading } from './prompt-usage';
import { fmt, usageElements, type Summary } from './prompt-usage-chart';

type Item = { title: string; book?: string; length?: number; tokens?: Reading };
type Kind = 'active' | 'dynamic' | 'off';
type Options = { kind?: Kind; total?: number; sort: boolean; preview?: boolean };

function share(n: number, total?: number) {
  if (!total) return '—';
  if (n === 0) return '0%';
  const pct = n / total * 100;
  if (pct < .1) return '<0.1%';
  return (pct < 1 ? pct.toFixed(1) : Math.round(pct)) + '%';
}

export function usageLists(doc: Document, prompts: HTMLElement, books: HTMLElement) {
  const el = usageElements(doc);
  let filter: Kind = 'active', promptSort = true, bookSort = true;
  let selected: string | undefined;
  const expanded = new Set<string | undefined>();

  function control(cls: string, label: string) {
    const button = el('button', cls, label);
    button.type = 'button';
    return button;
  }
  function showFirst(results: HTMLElement) {
    // The shared scroll padding already includes the floating capsule.
    results.querySelector('.mm-usage-hit,.mm-usage-empty')?.scrollIntoView({ block: 'nearest' });
  }
  function sortButton(active: boolean, change: (sorted: boolean) => void) {
    const button = control('sort', '');
    function sync() {
      button.textContent = active ? '↓ 耗量' : '原顺序';
      button.setAttribute('aria-pressed', String(active));
      button.title = active ? '恢复原顺序' : '按 Token 从多到少排列';
    }
    sync();
    button.addEventListener('click', () => {
      active = !active;
      sync();
      change(active);
    });
    return button;
  }
  function heatList(items: Item[], { kind, total, sort, preview }: Options) {
    const list = el('div', 'hits');
    const peak = items.reduce((max, item) => Math.max(max, item.tokens?.value ?? 0), 0);
    const ordered = sort ? items.slice().sort((a, b) => (b.tokens?.value ?? -1) - (a.tokens?.value ?? -1)) : items;
    const view = preview ? ordered.slice(0, 8) : ordered;
    for (const [index, item] of view.entries()) {
      const { title, length, tokens, book } = item;
      const row = el('div', 'hit');
      row.dataset.kind = kind ?? 'book';
      if (tokens?.value && peak && kind !== 'off') {
        const fill = el('span', 'fill');
        fill.style.width = (tokens.value / peak * 100) + '%';
        row.append(fill);
      }
      const rank = el('span', 'rank', String(index + 1).padStart(2, '0'));
      const meta = el('div', 'hit-meta'), heading = el('div', 'hit-title');
      const name = el('strong', 'hit-name', title);
      name.title = title;
      heading.append(name);
      if (book) {
        const chip = el('span', 'source', book);
        chip.title = book;
        heading.append(chip);
      }
      const formula = el('div', 'hit-count');
      if (length != null) formula.append(el('span', 'hit-chars', fmt(length) + ' 字'));
      if (tokens) {
        if (length != null) formula.append(el('span', 'operator', tokens.estimate ? '≈' : '='));
        formula.append(el('b', 'hit-tokens', fmt(tokens.value) + ' Token'));
      } else {
        formula.append(el('span', 'waiting', '动态插槽 · 等待酒馆组装'));
      }
      const badge = kind === 'off' ? '未启用' : tokens ? share(tokens.value, total) : '动态';
      meta.append(heading, formula);
      row.append(rank, meta, el('span', 'share', badge));
      list.append(row);
    }
    return list;
  }

  function renderPrompts(summary: Summary, rows: Row[]) {
    const groups: Record<Kind, Item[]> = { active: [], dynamic: [], off: [] };
    const slots: string[] = [], inactive: Row['prompt'][] = [];
    for (const { prompt, attached, enabled } of rows) {
      const id = prompt.identifier, length = summary.lengths.get(id);
      const title = typeof prompt.name === 'string' && prompt.name.trim() ? prompt.name : id;
      if (length == null) {
        const count = summary.assembly?.counts.get(id);
        groups.dynamic.push({ title, tokens: count != null && count >= 0 ? { value: count } : undefined });
        slots.push(id);
      } else {
        if (!attached || !enabled) inactive.push(prompt);
        groups[attached && enabled ? 'active' : 'off'].push({ title, length, tokens: summary.readings?.get(id) });
      }
    }
    const head = el('div', 'controls'), switcher = el('div', 'filters'), results = el('div', 'results');
    switcher.setAttribute('role', 'group');
    switcher.setAttribute('aria-label', '预设条目分类');
    const options = [['active', '已启用'], ['dynamic', '动态'], ['off', '未启用']] as const;
    const filters = options.map(([kind, label]) => {
      const button = control('filter', label);
      button.append(el('span', 'filter-count', ' ' + fmt(groups[kind].length)));
      button.dataset.filter = kind;
      button.addEventListener('click', () => {
        if (filter === kind) return;
        filter = kind;
        populate();
        showFirst(results);
      });
      switcher.append(button);
      return button;
    });
    function populate() {
      for (const b of filters) b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
      const current = groups[filter];
      if (filter === 'dynamic') {
        const sizes = summary.assembly?.dynamicLengths?.();
        current.forEach((item, i) => { if (item.tokens) item.length = sizes?.get(slots[i]); });
      }
      if (filter === 'off') current.forEach((item, i) => { item.tokens ??= summary.inactiveReading(inactive[i]); });
      const note = filter === 'active' ? '已启用正文共 ' + fmt(summary.chars) + ' 字。占比按预设正文计算，≈ 表示估算。' :
        filter === 'dynamic' ? '动态内容随酒馆组装更新，占比按组装总量计算。' : '未启用的正文不计入预设 Token。';
      results.replaceChildren(current.length ? heatList(current, {
        kind: filter, total: filter === 'dynamic' ? summary.assembly?.total : summary.preset.value, sort: promptSort,
      }) : el('div', 'empty', filter === 'dynamic' ? '这份预设没有动态条目' : filter === 'active' ? '还没有启用的正文' : '没有未启用的正文'),
      el('p', 'note', note));
    }
    head.append(switcher, sortButton(promptSort, value => { promptSort = value; populate(); showFirst(results); }));
    prompts.replaceChildren(head, results);
    populate();
  }

  function renderBooks(data: Books | undefined, actual: boolean) {
    const heading = el('div', 'books-heading'), tally = el('span', 'tally');
    heading.append(el('strong', 'books-title', '世界书激活明细'), tally);
    books.replaceChildren(heading);
    const entries = Array.from(data ?? []);
    if (!actual) {
      tally.textContent = '等待本回合记录';
      const list = el('div', 'hits');
      entries.forEach(([name, book], i) => {
        const row = el('div', 'pending-book');
        const label = el('strong', 'pending-name', name);
        row.append(el('span', 'rank', String(i + 1).padStart(2, '0')), label, el('span', 'source', book.source));
        list.append(row);
      });
      books.append(entries.length ? list : el('div', 'empty', '当前没有启用世界书'),
        el('p', 'note', '实际生成后才会记录激活条目，预览不会改写记录。'));
      return;
    }

    const all: Item[] = [];
    let peak = 0, grand = 0;
    const byBook = new Map(entries.map(([name, book]) => {
      let total = 0;
      for (const hit of book.hits) {
        total += hit.tokens.value;
        all.push({ ...hit, book: name });
      }
      peak = Math.max(peak, total);
      grand += total;
      return [name, { ...book, total }];
    }));
    tally.textContent = fmt(entries.length) + ' 本 · ' + fmt(all.length) + ' 条 · ≈' + fmt(grand) + ' Token';
    if (!entries.length) {
      books.append(el('div', 'empty', '本回合没有激活世界书条目'));
      return;
    }
    if (selected != null && !byBook.has(selected)) selected = undefined;
    const rail = el('div', 'pill-strip'), activeBar = el('div', 'book-bar'), results = el('div', 'results');
    rail.setAttribute('role', 'group');
    rail.setAttribute('aria-label', '按世界书筛选');
    const selection = el('strong', 'selection');
    activeBar.append(selection, sortButton(bookSort, value => { bookSort = value; populate(); showFirst(results); }));
    const pills = new Map<string | undefined, HTMLButtonElement>();
    function pill(name: string | undefined, count: number, ratio: number) {
      const button = control('book', '');
      const label = el('span', 'book-name', name ?? '全部 ' + entries.length + ' 本');
      button.title = label.textContent!;
      button.append(label, el('b', 'book-count', fmt(count)));
      const load = el('span', 'load');
      load.style.width = (ratio * 100) + '%';
      button.append(load);
      button.addEventListener('click', () => {
        if (selected === name) return;
        selected = name;
        const r = button.getBoundingClientRect(), track = rail.getBoundingClientRect();
        if (r.left < track.left) rail.scrollLeft += r.left - track.left - 6;
        else if (r.right > track.right) rail.scrollLeft += r.right - track.right + 6;
        populate();
        showFirst(results);
      });
      rail.append(button);
      pills.set(name, button);
    }
    pill(undefined, all.length, grand ? 1 : 0);
    for (const [name, book] of byBook) pill(name, book.hits.length, peak ? book.total / peak : 0);
    function populate() {
      for (const [name, button] of pills) button.setAttribute('aria-pressed', String(selected === name));
      const book = selected == null ? undefined : byBook.get(selected);
      const items = book?.hits ?? all;
      selection.textContent = (book ? book.source + ' · ' + selected : '全部 ' + entries.length + ' 本汇总') +
        ' (' + fmt(items.length) + ' 条)';
      const open = expanded.has(selected);
      results.replaceChildren(items.length ? heatList(items, {
        total: book?.total ?? grand, sort: bookSort, preview: !open,
      }) : el('div', 'empty', '本回合没有激活条目'));
      if (items.length > 8) {
        const more = control('more', open ? '收起至前 8 条' : '+ 展开其余 ' + fmt(items.length - 8) + ' 条激活条目');
        more.setAttribute('aria-expanded', String(open));
        more.addEventListener('click', () => {
          if (open) expanded.delete(selected);
          else expanded.add(selected);
          populate();
          if (open) activeBar.scrollIntoView({ block: 'nearest' });
        });
        results.append(more);
      }
      results.append(el('p', 'note', '按激活时的正文估算，占比按当前筛选范围计算。插入历史的条目计入「聊天历史」。'));
    }
    books.append(rail, activeBar, results);
    populate();
    const chosen = pills.get(selected);
    if (selected != null && chosen) rail.scrollLeft = chosen.offsetLeft - rail.offsetLeft;
  }
  return { renderPrompts, renderBooks,
    resetBooks() { selected = undefined; expanded.clear(); },
    reset() {
      filter = 'active';
      selected = undefined;
      expanded.clear();
      promptSort = bookSort = true;
    },
  };
}
