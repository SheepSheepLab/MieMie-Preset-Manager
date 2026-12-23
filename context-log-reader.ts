// SPDX-License-Identifier: GPL-3.0-or-later
import { categories, show } from './prompt-usage-chart';
import { createIcon, type IconName } from './icons';
import { refreshCapsuleTabs } from './action-capsule';
import { logBlockTokens, type LogBlock } from './context-log-content';

// A blank macro result is still a real message. Describe it in the view
// only, leaving the exact characters available for search and copying.
function blankDescription(text: string) {
  if (/\S/u.test(text)) return;
  if (!text) return '正文为空';
  let lines = 0, spaces = 0, other = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\r' || text[i] === '\n') {
      lines++;
      if (text[i] === '\r' && text[i+1] === '\n') i++;
    } else if (text[i] === ' ') spaces++;
    else other++;
  }
  return '仅含 ' + [lines && lines + ' 个换行', spaces && spaces + ' 个空格',
    other && other + ' 个空白字符'].filter(Boolean).join('、');
}

export function logElements(doc: Document) {
  return function make<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, text = '') {
    const node = doc.createElement(tag);
    node.className = 'mm-log-' + name;
    if (text) node.textContent = text;
    return node;
  };
}

function clipboard(host: Window, parent: HTMLElement, text: string) {
  const doc = host.document;
  function fallback() {
    // iPhones accessing the tavern over a LAN may have no Clipboard API.
    const area = doc.createElement('textarea');
    area.readOnly = true;
    area.value = text;
    area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px';
    const previous = doc.activeElement as HTMLElement | null;
    parent.append(area);
    try {
      area.focus({ preventScroll: true });
      area.select();
      area.setSelectionRange(0,text.length);
      return doc.execCommand('copy');
    } finally { area.remove(); previous?.focus?.({ preventScroll: true }); }
  }
  if (host.navigator.clipboard?.writeText)
    return host.navigator.clipboard.writeText(text).then(() => true, () => parent.isConnected && fallback());
  return Promise.resolve(fallback());
}

export function makeLogReader(host: Window) {
  const doc = host.document, el = logElements(doc);
  const toolbar = el('div','search'), scroll = el('div','scroll mm-dialog-body mm-capsule-scroll');
  const rail = el('nav','rail'), toast = el('div','toast');
  rail.setAttribute('aria-label','按来源跳转');
  scroll.tabIndex = 0;
  scroll.setAttribute('aria-label','最终发送的上下文');
  toast.setAttribute('role','status');
  toast.hidden = true;
  let hideToast = 0, update = 0, revision = 0;
  function tell(message: string) {
    host.clearTimeout(hideToast);
    toast.textContent = message;
    toast.hidden = false;
    hideToast = host.setTimeout(() => { toast.hidden = true; },1800);
  }
  function button(cls: string, name: string, icon: IconName, action: () => void) {
    const b = el('button',cls);
    b.type = 'button';
    b.title = name;
    b.setAttribute('aria-label',name);
    b.append(createIcon(doc,icon));
    b.addEventListener('click',action);
    return b;
  }
  async function copy(text: string) {
    const own = revision;
    let ok = false;
    try { ok = await clipboard(host,scroll,text); } catch { /* A denied clipboard is local to this button. */ }
    if (own === revision) tell(ok ? '已复制' : '浏览器未允许复制，可长按正文手动复制');
  }

  const input = el('input','query');
  input.type = 'search';
  input.placeholder = '搜索上下文';
  input.setAttribute('aria-label',input.placeholder);
  input.autocomplete = 'off';
  input.spellcheck = false;
  const count = el('output','count');
  const prev = button('previous','上一个匹配','chevron',() => cycle(-1));
  const next = button('next','下一个匹配','chevron',() => cycle(1));
  toolbar.append(createIcon(doc,'search'),input,count,prev,next);
  let messages: LogBlock[] = [];
  const copyAll = button('copy-all','复制全文','copy',() =>
    void copy(messages.map(b => '[' + b.role + (b.name ? ' · ' + b.name : '') + ']\n' + b.text).join('\n\n')));
  copyAll.append(doc.createTextNode('复制全文'));
  const rows: HTMLElement[] = [], texts: HTMLElement[] = [];
  const groups = categories.map(() => [] as number[]);
  let last: { group: number; index: number } | undefined;
  const nav = categories.map(([name, color], group) => {
    const b = el('button','jump');
    b.type = 'button';
    b.style.setProperty('--log-hue',color);
    b.append(el('span','dot'),doc.createTextNode(name));
    b.addEventListener('click',() => jump(group));
    rail.append(b);
    return b;
  });
  // A rotation can change the overflow without firing a scroll event.
  const resize = doc.defaultView?.ResizeObserver && new doc.defaultView.ResizeObserver(() => {
    refreshCapsuleTabs(rail, last && nav[last.group]);
  });
  rail.addEventListener('keydown',event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    const enabled = nav.filter(b => !b.disabled);
    const index = enabled.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length-1 :
      (index + (event.key === 'ArrowLeft' ? -1 : 1) + enabled.length) % enabled.length;
    enabled[next].focus({ preventScroll:true });
  });
  const instant = () => host.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function offset(node: HTMLElement) {
    const frame = scroll.getBoundingClientRect();
    const scale = frame.height / scroll.offsetHeight || 1;
    return Math.round((node.getBoundingClientRect().top - frame.top) / scale + scroll.scrollTop);
  }
  function move(y: number) {
    const target = Math.max(0,Math.min(y,scroll.scrollHeight - scroll.clientHeight));
    const distance = target - scroll.scrollTop;
    if (instant()) return scroll.scrollTo({top:target,behavior:'instant'});
    // A long prompt can span hundreds of screens. Land near the hit first
    // instead of playing a long fly-through while the next tap is arriving.
    if (Math.abs(distance) > scroll.clientHeight) {
      const approach = Math.min(150,scroll.clientHeight * .35);
      scroll.scrollTo({top:target-Math.sign(distance)*approach,behavior:'instant'});
    }
    scroll.scrollTo({top:target,behavior:'smooth'});
  }
  function clearJump() {
    if (last) {
      nav[last.group].removeAttribute('aria-pressed');
      rows[groups[last.group][last.index]]?.removeAttribute('data-located');
      last = undefined;
    }
  }
  for (const event of ['wheel','touchstart','pointerdown','keydown']) scroll.addEventListener(event,clearJump,{ passive:true });
  function jump(group: number) {
    const indices = groups[group];
    if (!indices.length) return;
    // Keep the logical selection at the end even if several short messages
    // fit above the bottom dock and cannot scroll all the way to the top.
    let index = last?.group === group ? (last.index+1) % indices.length :
      indices.findIndex(i => offset(rows[i]) > scroll.scrollTop + 2);
    if (index < 0) index = 0;
    clearJump();
    const item = rows[indices[index]];
    nav[group].setAttribute('aria-pressed','true');
    refreshCapsuleTabs(rail,nav[group]);
    item.setAttribute('data-located','');
    last = { group, index };
    move(offset(item)-9);
    tell(categories[group][0] + '  ' + (index+1) + ' / ' + indices.length);
  }

  // Only split the text node of the current result. A common search term in a
  // book-sized log must not turn into thousands of styled DOM elements.
  let matches: { row: number; offsets: number[] }[] = [];
  let active = -1, total = 0, length = 0, marked = -1;
  function unmark() {
    if (marked !== -1) texts[marked].textContent = messages[marked].text;
    marked = -1;
  }
  function locate(index: number) {
    unmark();
    clearJump();
    active = index;
    count.textContent = !input.value ? '' : total ? (index+1) + '/' + total : '无结果';
    prev.disabled = next.disabled = !total;
    if (index < 0) return;
    for (const { row,offsets } of matches) {
      if (index >= offsets.length) { index -= offsets.length; continue; }
      const text = messages[row].text, start = offsets[index];
      const mark = el('mark','found',text.slice(start,start+length));
      marked = row;
      texts[row].replaceChildren(text.slice(0,start),mark,text.slice(start+length));
      move(offset(mark) - Math.max(8,(scroll.clientHeight-64)*.28));
      break;
    }
  }
  function search() {
    host.cancelAnimationFrame(update);
    update = 0;
    const query = input.value;
    matches = [];
    total = 0;
    length = query.length;
    if (query) {
      const escaped = query.replace(/[.*+?^$()|[\]{}\\]/g,'\\$&');
      const pattern = new RegExp(escaped,'gi');
      messages.forEach(({ text },row) => {
        const offsets: number[] = [];
        for (let hit; (hit = pattern.exec(text));) offsets.push(hit.index);
        if (offsets.length) matches.push({row,offsets});
        total += offsets.length;
      });
    }
    locate(total ? 0 : -1);
  }
  function cycle(delta: number) {
    if (update) { search(); return; }
    if (total) locate((active+delta+total)%total);
  }
  input.addEventListener('input',event => {
    if ((event as InputEvent).isComposing) return;
    host.cancelAnimationFrame(update);
    update = host.requestAnimationFrame(search);
  });
  input.addEventListener('keydown',event => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    event.stopPropagation();
    cycle(event.shiftKey ? -1 : 1);
  });

  function clear(message?: string) {
    revision++;
    resize?.disconnect();
    clearJump();
    host.clearTimeout(hideToast);
    toast.hidden = true;
    host.cancelAnimationFrame(update);
    total = update = 0;
    matches = [];
    active = marked = -1;
    count.textContent = input.value = '';
    scroll.replaceChildren();
    scroll.scrollTop = 0;
    messages = [];
    rows.length = texts.length = 0;
    for (const indices of groups) indices.length = 0;
    for (const b of nav) b.disabled = true;
    copyAll.disabled = input.disabled = prev.disabled = next.disabled = true;
    if (message) scroll.append(el('p','empty-text',message));
  }
  function render(blocks: LogBlock[]) {
    clear();
    messages = blocks;
    const fragment = doc.createDocumentFragment();
    blocks.forEach((b,i) => {
      const row = el('article','block'), [name,color] = categories[b.section];
      row.style.setProperty('--log-hue',color);
      row.dataset.section = name;
      if (b.nested) row.dataset.nested = '';
      const top = el('div','block-top');
      const title = el('span','source',b.label || (b.section === 4 ? '其他 · 来源未识别' : name));
      title.title = name + (b.label ? ' · ' + b.label : '');
      top.append(title,button('copy','复制第 ' + (i+1) + ' 段','copy',() => void copy(b.text)));
      const text = el('div','text',b.text);
      text.dir = 'auto';
      const foot = el('footer','block-foot');
      foot.append(el('span','role',b.role + (b.name ? ' · ' + b.name : '')),
        el('span','tokens',show(logBlockTokens(b)) + ' Token'));
      row.append(top);
      const blank = blankDescription(b.text);
      if (blank) row.append(el('span','blank',blank));
      row.append(text,foot);
      fragment.append(row);
      rows.push(row);
      texts.push(text);
      groups[b.section].push(i);
    });
    if (!blocks.length) fragment.append(el('p','empty-text','本次发送没有消息正文。'));
    scroll.append(fragment);
    resize?.observe(rail);
    copyAll.disabled = input.disabled = !blocks.length;
    nav.forEach((b,i) => {
      const n = groups[i].length;
      b.disabled = !n;
      b.setAttribute('aria-label',categories[i][0]);
      b.title = n ? categories[i][0] + ' · ' + n + ' 段，点击跳转' : '本次没有单独的' + categories[i][0] + '消息';
    });
  }
  return { toolbar,scroll,rail,toast,copyAll,render,clear,tell };
}
