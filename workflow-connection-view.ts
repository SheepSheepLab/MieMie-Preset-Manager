// SPDX-License-Identifier: GPL-3.0-or-later
import { createFloatingPicker } from './floating-picker';
import { createIcon } from './icons';
import { workflowProfileChoices, workflowProfileInfo, testRetryConnection, watchWorkflowProfiles } from './retry-native';
import type { WorkflowKind, WorkflowStore } from './workflow-settings';

/** Both tools use the same selector, without activating a profile in the main chat. */
export function mountWorkflowConnection(page: HTMLElement, kind: WorkflowKind, store: WorkflowStore, check: () => void) {
  const doc = page.ownerDocument, host = doc.defaultView as Window & typeof globalThis;
  const dialog = page.closest<HTMLElement>('[role=dialog]')!;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = '') => {
    const node = doc.createElement(tag);
    node.className = css;
    node.textContent = text;
    return node;
  };
  function button(css: string, text: string) {
    const node = el('button', 'mm-button ' + css, text);
    node.type = 'button';
    return node;
  }
  const card = el('div', 'mm-api-card'), head = el('h3', 'mm-api-head', 'API 连接');
  const mainBadge = el('span', 'mm-api-main', '主 API');
  mainBadge.setAttribute('aria-hidden', 'true'); // Included in the combobox description.
  const line = el('div', 'mm-api-line');
  const trigger = button('mm-api-choose', '');
  const test = button('mm-api-test', '测试链接');
  line.append(trigger, test);
  const hint = el('div', 'mm-api-hint'), status = el('div', 'mm-api-result');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  card.append(head, line, hint, status);
  page.prepend(card);
  let picker: ReturnType<typeof createFloatingPicker> | undefined;
  let pending: AbortController | undefined;
  let unwatch: (() => void) | undefined;

  function message(value = '', state: 'pass' | 'fail' | 'pending' | '' = '') {
    status.textContent = value;
    status.dataset.state = state;
  }
  function stop() {
    const job = pending;
    pending = undefined;
    job?.abort();
    test.textContent = '测试链接';
  }
  function refresh(changed?: { id: string } | string) {
    picker?.dispose();
    const id = store.connection(kind).profileId;
    // A profile edit or deletion invalidates only that connection's probe.
    // CONNECTION_PROFILE_LOADED carries a name, not an edited profile.
    if (changed && typeof changed !== 'string' && changed.id === id) { stop(); message(); }
    const selected = id ? workflowProfileInfo(host, id) : undefined;
    const choices = workflowProfileChoices(host);
    // Sort the display copy only. The tavern's connection order and active profile stay untouched.
    const mainIndex = choices.findIndex(item => item.main);
    if (mainIndex > 0) choices.unshift(...choices.splice(mainIndex, 1));
    mainBadge.hidden = mainIndex < 0 || choices[0].id !== id;
    const values: [string, string, boolean, string?][] = choices.map(item => [
      item.id, item.text ? item.name + ' · 文本补全（此工具需聊天补全）' : item.name, item.text, item.main ? '主 API' : undefined,
    ]);
    picker = createFloatingPicker(doc, dialog, trigger, '选择 API', values, id ?? '', choose, () => {
      const pane = page.parentElement!.getBoundingClientRect();
      const dock = dialog.querySelector(':scope > .mm-floating-dock-wrap')?.getBoundingClientRect();
      const height = dock && dock.top > pane.top + 70 ? Math.min(dock.top, pane.bottom) - pane.top : pane.height;
      if (picker) picker.layer.style.minWidth = Math.min(line.getBoundingClientRect().width, 295) + 'px';
      return new host.DOMRect(pane.left, pane.top, pane.width, height);
    }, mainIndex >= 0);
    picker.layer.classList.add('mm-api-menu');
    trigger.prepend(createIcon(doc, 'link'));
    const value = trigger.querySelector<HTMLElement>('.mm-floating-value')!;
    value.after(mainBadge);
    if (id && (!selected || selected.text)) value.textContent = '连接不可用，请重新选择';
    if (!id) value.textContent = choices.length ? '选择酒馆里的连接' : '暂无可选连接';
    value.title = value.textContent ?? '';
    const configured = !!selected && !selected.text;
    trigger.setAttribute('aria-description', [value.title, mainBadge.hidden ? '' : '主 API'].filter(Boolean).join(' · '));
    trigger.disabled = !values.length;
    test.disabled = !configured;
    const fee = '测试只发一条短消息，可能产生少量费用。';
    hint.textContent = id && !configured ? '请核对酒馆连接管理器中的方案，或选择其他连接。' :
      !choices.length ? '请先在酒馆的连接管理器保存 API 连接。' :
      selected?.model ? selected.model + ' · ' + fee : configured ? fee : '选择后自动保存，无需再填写地址和密钥。';
    unwatch ??= watchWorkflowProfiles(host, refresh);
  }
  function choose(id: string) {
    try {
      check();
      const info = id ? workflowProfileInfo(host, id) : undefined;
      if (!info || info.text) throw Error('这条连接已变化，请重新选择聊天补全连接。');
      store.selectProfile(kind, id);
      stop(); message();
    } catch (error) { message((error as Error).message, 'fail'); }
    refresh();
  }
  test.onclick = async () => {
    if (pending) { stop(); message('已取消测试。'); return; }
    try { check(); } catch (error) { message((error as Error).message, 'fail'); return; }
    const config = store.connection(kind);
    const job = pending = new host.AbortController();
    test.textContent = '取消测试'; message('正在测试这条连接…', 'pending');
    const result = await testRetryConnection(host, kind, config.profileId, job.signal, store);
    if (pending !== job) return;
    pending = undefined;
    test.textContent = '测试链接';
    message(result.ok ? '连接成功，已收到模型回复。' : result.summary, result.ok ? 'pass' : 'fail');
  };
  function leave() {
    unwatch?.(); unwatch = undefined;
    picker?.dispose(); picker = undefined;
    stop(); message();
  }
  return { refresh, leave };
}
