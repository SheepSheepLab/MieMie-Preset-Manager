// SPDX-License-Identifier: GPL-3.0-or-later
import type { RetryCatalog, RetryChoice, RetryScopeSettings, RetryTestResult } from './retry-settings';

interface EditorOptions {
  doc: Document;
  settings(): RetryScopeSettings;
  save(ids: string[]): void;
  catalog(): Promise<RetryCatalog>;
  isCurrent(): boolean;
}

export function createRetryChoiceEditor(options: EditorOptions) {
  const { doc } = options;
  const content = doc.createElement('div');
  content.className = 'mm-retry-editor';
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') {
    const node = doc.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }
  const hint = element('p', 'mm-hint',
    '按勾选顺序尝试备用连接。链接测试会向当前连接和每条已选连接各发一次简短请求，可能产生少量费用。');
  const currentSection = element('section', 'mm-retry-section');
  const currentRow = element('div', 'mm-retry-current');
  currentRow.dataset.retryCurrent = '';
  const currentName = element('strong', 'mm-retry-name');
  const currentResult = element('p', 'mm-retry-result');
  currentResult.hidden = true;
  currentRow.append(currentName, currentResult);
  currentSection.append(element('h4', 'mm-tag-label', '当前连接'), currentRow);
  const list = element('div', 'mm-retry-list');
  const choicesSection = element('section', 'mm-retry-section');
  choicesSection.append(element('h4', 'mm-tag-label', '可选备用连接'), list);
  const status = element('p', 'mm-hint');
  status.setAttribute('role', 'status');
  content.append(currentSection, choicesSection, hint, status);
  currentSection.hidden = choicesSection.hidden = true;
  const button = element('button', 'mm-button mm-primary', '链接测试');
  button.type = 'button';
  button.disabled = true;
  let disposed = false;
  let loaded: RetryCatalog | undefined;
  type Probe = { controller: AbortController; result: HTMLElement; test: ReturnType<RetryCatalog['prepareTest']> };
  let testing: Map<string | undefined, Probe> | undefined;
  const rows = new Map<string, { control: HTMLButtonElement; rank: HTMLElement; result: HTMLElement }>();
  const active = () => !disposed && options.isCurrent();
  const selected = () => {
    const settings = options.settings();
    return settings.profileIds.filter(id => id !== loaded?.current.id);
  };
  function showResult(node: HTMLElement, text: string, state?: 'pass' | 'fail') {
    node.textContent = text;
    node.hidden = !text;
    if (state) node.dataset.state = state;
    else delete node.dataset.state;
  }
  function sync() {
    const order = new Map(selected().map((id, index) => [id, index + 1]));
    for (const [id, { control, rank, result }] of rows) {
      const number = order.get(id);
      control.setAttribute('aria-pressed', String(!!number));
      control.disabled = false;
      if (number) {
        control.dataset.rank = String(number);
        rank.textContent = String(number);
      } else {
        delete control.dataset.rank;
        rank.textContent = '';
        showResult(result, '');
      }
    }
    button.disabled = !loaded;
    button.textContent = testing ? '取消测试' : '链接测试';
  }
  function addEmptyMessage() {
    if (!rows.size) list.replaceChildren(element('p', 'mm-hint',
      '还没有其他连接方案。可在酒馆的连接管理中保存方案。'));
  }
  function addChoice(choice: RetryChoice, unavailable = false) {
    const control = element('button', 'mm-button mm-retry-choice');
    control.type = 'button';
    const rank = element('span', 'mm-retry-rank');
    const result = element('p', 'mm-retry-result');
    result.hidden = true;
    control.append(element('span', 'mm-retry-name', choice.name), rank);
    const row = element('div', 'mm-retry-item');
    row.append(control, result);
    list.append(row);
    rows.set(choice.id, { control, rank, result });
    control.addEventListener('click', () => {
      if (!active()) return;
      const order = selected();
      options.save(order.includes(choice.id) ? order.filter(id => id !== choice.id) : [...order, choice.id]);
      if (!active()) return;
      if (!selected().includes(choice.id)) testing?.get(choice.id)?.controller.abort();
      if (unavailable && !selected().includes(choice.id)) {
        row.remove();
        rows.delete(choice.id);
        addEmptyMessage();
        (list.querySelector('button') ?? button).focus({ preventScroll: true });
      }
      sync();
      if (!testing) status.textContent = '';
    });
  }
  async function load() {
    status.textContent = '正在读取酒馆已保存的连接…';
    try {
      const catalog = await options.catalog();
      if (!active()) return;
      loaded = catalog;
      currentName.textContent = catalog.current.name;
      currentSection.hidden = choicesSection.hidden = false;
      const choices = catalog.profiles.filter(p => p.id !== catalog.current.id);
      for (const choice of choices) if (!rows.has(choice.id)) addChoice(choice);
      for (const id of selected()) {
        if (!rows.has(id)) addChoice({ id, name: '已失效的连接' }, true);
      }
      addEmptyMessage();
      status.textContent = '';
      sync();
    } catch {
      if (active()) status.textContent = '无法读取酒馆的连接目录。请检查连接管理是否可用，再重新打开此页。';
    }
  }
  function cancel() {
    const pending = testing;
    if (!pending) return;
    testing = undefined;
    for (const { controller, result } of pending.values()) {
      if (!controller.signal.aborted) {
        controller.abort();
        showResult(result, '');
      }
    }
    status.textContent = '已取消剩余测试。';
    sync();
  }
  async function runTest() {
    if (!active() || !loaded) return;
    if (testing) return cancel();
    const batch = new Map<string | undefined, Probe>();
    const ids = selected();
    for (const id of [undefined, ...ids]) {
      if (id !== undefined && !rows.has(id)) addChoice({ id, name: '已失效的连接' }, true);
      const result = id === undefined ? currentResult : rows.get(id)!.result;
      batch.set(id, { result, test: loaded.prepareTest(id), controller: new AbortController() });
      showResult(result, '等待测试');
    }
    testing = batch;
    sync();
    let passed = 0, failed = 0, index = 0;
    const total = batch.size;
    for (const [id, { controller, result, test }] of batch) {
      if (!active() || testing !== batch) return;
      index++;
      if (controller.signal.aborted) continue;
      status.textContent = `正在测试 ${index} / ${total}`;
      showResult(result, '正在测试…');
      let outcome: RetryTestResult;
      try { outcome = await test(controller.signal); }
      catch {
        outcome = { ok: false, summary: '未能完成这条连接的测试。请检查酒馆连接，再点「链接测试」。' };
      }
      if (!active() || testing !== batch) return;
      batch.delete(id);
      if (controller.signal.aborted || (id !== undefined && !selected().includes(id))) continue;
      if (outcome.ok) passed++;
      else failed++;
      showResult(result, (outcome.ok ? '通过 · ' : '失败 · ') + outcome.summary, outcome.ok ? 'pass' : 'fail');
    }
    testing = undefined;
    const skipped = total - passed - failed;
    status.textContent = `测试完成，${passed} 条通过，${failed} 条失败${skipped ? '，' + skipped + ' 条已取消' : ''}。`;
    sync();
  }
  button.addEventListener('click', () => { void runTest(); });
  return { content, button, load, dispose() { disposed = true; cancel(); } };
}
