// SPDX-License-Identifier: GPL-3.0-or-later
import { createIcon } from './icons';
import { createParameterPresentation } from './parameter-presentation';
import { mountActionCapsule } from './action-capsule';
import { createFloatingPicker } from './floating-picker';
import type { RequestSelection, ContextLog, LogList, LogReceipt } from './context-log';
import { recentRounds, type LogRound, type LogSend } from './context-log-store';
import { logTotal, type LogBlock } from './context-log-content';
import { compact, show } from './prompt-usage-chart';
import type { Reading } from './prompt-usage';
import { logElements, makeLogReader } from './context-log-reader';
import { cacheMetrics, cachePercent } from './cache-analysis';

type Heading = { head: HTMLElement; title: HTMLElement; name: HTMLElement };
const two = (n: number) => String(n).padStart(2,'0');
function timestamp(at: number) {
  const d = new Date(at);
  return d.getFullYear() + '/' + two(d.getMonth()+1) + '/' + two(d.getDate()) + '  ' +
    two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
}

export function mountContextLog(host: Window, parent: HTMLElement, layer: HTMLElement,
  heading: () => Heading, actions: (back: () => void) => HTMLElement, log?: ContextLog, shared?: RequestSelection) {
  const doc = host.document, el = logElements(doc);
  const page = el('section','page');
  const detail = el('div','layer mm-modal-layer');
  detail.hidden = true;
  layer.append(detail);
  const list = el('div','rows');
  const local = el('span','local','仅本机');
  const title = el('div','list-head');
  title.append(el('strong','list-name','上下文日志'), local);
  const note = el('p','note','每个聊天保留最近 ' + recentRounds + ' 轮，重试和接写收在原来那一轮。');
  page.append(title,list,note);
  let refresh = 0, inspect = 0, viewing = '', openScope = '';
  let selected = false, dirty = false, closing = false;
  let origin: HTMLButtonElement | undefined;
  let motion: ReturnType<typeof createParameterPresentation> | undefined;
  let picker: ReturnType<typeof createFloatingPicker> | undefined;
  let reader: ReturnType<typeof makeLogReader> | undefined;
  let unsubscribe: (() => void) | undefined;
  let updateOpenReceipt: ((receipt: LogReceipt) => void) | undefined;
  // Old local logs have no summary. Read just the last packet of each visible
  // round once, sharing an in-flight read if the player opens it immediately.
  const legacy = new Map<string, Reading>();
  let reading: { key: string; promise: Promise<LogBlock[] | undefined> } | undefined;
  const packetKey = (row: LogRound, send: LogSend) => row.id + ':' + send.packet;
  function readPacket(scope: string, row: LogRound, send: LogSend) {
    const key = scope + ':' + packetKey(row,send);
    if (reading?.key === key) return reading.promise;
    const promise = log!.read(scope,row.id,send.packet).catch(() => undefined)
      .finally(() => { if (reading?.promise === promise) reading = undefined; });
    reading = { key, promise };
    return promise;
  }
  function paintTotal(node: HTMLElement, total: Reading, latest = false) {
    node.textContent = (total.estimate ? '≈' : '') + compact(total.value) + ' Token';
    node.title = (latest ? '最后一次发送 · ' : '') + '上下文合计 ' + show(total) + ' Token';
    node.setAttribute('aria-label',node.title);
  }
  async function backfill(scope: string, missing: Map<LogRound, HTMLElement>) {
    for (const [row, badge] of missing) {
      if (!selected || !list.contains(badge) || scope !== log?.key()) return;
      const send = row.sends.at(-1)!;
      const blocks = await readPacket(scope,row,send);
      if (!selected || !list.contains(badge) || scope !== log?.key()) return;
      if (!blocks) continue;
      const total = logTotal(blocks);
      legacy.set(packetKey(row,send),total);
      paintTotal(badge,total,row.sends.length > 1);
    }
  }
  function empty(text: string) {
    const area = el('div','empty');
    area.append(createIcon(doc,'journal'),el('strong','empty-title','暂无发送记录'),el('p','empty-text',text));
    list.replaceChildren(area);
  }
  function showRows({ scope, rows, temporary, issue }: LogList) {
    viewing = scope;
    shared?.sync(scope);
    if (shared?.row && !rows.some(r=>r.id===shared.row)) shared.choose("");
    const current = shared?.current(rows);
    const missing = new Map<LogRound, HTMLElement>();
    if (legacy.size) {
      const visible = new Set(rows.map(row => packetKey(row,row.sends.at(-1)!)));
      for (const key of legacy.keys()) if (!visible.has(key)) legacy.delete(key);
    }
    local.textContent = temporary ? '仅本次打开' : '仅本机';
    local.title = temporary ? '本机存储不可用，刷新后临时日志会消失。' : '只保存在当前浏览器里，不写入聊天。';
    note.textContent = temporary ? local.title : '每个聊天保留最近 ' + recentRounds + ' 轮，重试和接写收在原来那一轮。';
    if (!rows.length) {
      empty(issue || '在这个聊天里发送消息后，就能看到当时发给酒馆的上下文。');
      return;
    }
    const fragment = doc.createDocumentFragment();
    for (const row of rows) {
      const item = el('button','round');
      item.type = 'button';
      item.setAttribute('aria-haspopup','dialog');
      if (current) item.setAttribute('aria-current',String(row.id===current.id));
      const text = el('strong','title',row.title);
      text.dir = 'auto';
      text.title = row.title;
      const meta = el('span','meta');
      const stamp = timestamp(row.at);
      const time = el('time','time');
      time.title = stamp;
      time.setAttribute('aria-label',stamp);
      time.append(el('span','time-edge',stamp.slice(0,5)),stamp.slice(5,-3),el('span','time-edge',stamp.slice(-3)));
      time.dateTime = new Date(row.at).toISOString();
      meta.append(time);
      const kind = row.sends[0]?.kind;
      if (kind && kind !== '发送') meta.append(el('span','kind',kind));
      if (row.sends.length > 1) meta.append(el('span','number',row.sends.length + ' 次发送'));
      const badge = el('span','total','—');
      const last = row.sends.at(-1)!;
      const {hit,rate} = cacheMetrics(last.usage);
      if (hit != null) meta.append(el('span','cache','命中 ' + (rate == null ? compact(hit) + ' Token' : cachePercent(rate))));
      const total = last.total ?? legacy.get(packetKey(row,last));
      if (total) paintTotal(badge,total,row.sends.length > 1);
      else missing.set(row,badge);
      item.append(text,badge,meta,createIcon(doc,'chevron'));
      item.addEventListener('click',() => open(item,scope,row));
      fragment.append(item);
    }
    list.replaceChildren(fragment);
    if (missing.size) void backfill(scope,missing);
  }
  async function load(receipt?: LogReceipt) {
    if (!selected) return;
    const run = ++refresh;
    if (!log) { empty('当前环境没有可用的发送记录。'); return; }
    if (viewing !== log.key()) {
      close(false);
      list.replaceChildren();
      if (viewing) legacy.clear();
      viewing = log.key();
    }
    if (origin) {
      dirty = true;
      if (receipt && !closing) updateOpenReceipt?.(receipt);
      return;
    }
    dirty = false;
    try {
      const result = await log.list();
      if (run === refresh && selected && result.scope === log.key()) showRows(result);
    } catch {
      if (run === refresh) empty('本机日志暂时无法读取，你仍可以正常发送消息。');
    }
  }

  function open(button: HTMLButtonElement, scope: string, row: LogRound) {
    if (!log || origin || scope !== log.key() || !selected) return;
    ++refresh;
    origin = button;
    if(shared) for(const entry of list.querySelectorAll('.mm-log-round'))entry.setAttribute('aria-current',String(entry===button));
    openScope = scope;
    const dialog = el('section','dialog mm-dialog mm-capsule-surface');
    const head = heading();
    dialog.setAttribute('role','dialog');
    dialog.setAttribute('aria-modal','true');
    dialog.setAttribute('aria-labelledby',head.title.id);
    const view = reader = makeLogReader(host);
    const badge = el('button','total');
    badge.type = 'button';
    badge.addEventListener('click',() => view.tell(badge.title));
    head.name.after(badge);
    const attempts = el('button','attempt');
    const cached = el('div','cache-summary');
    attempts.type = 'button';
    attempts.hidden = row.sends.length < 2;
    let current = shared?.row===row.id && row.sends[shared.attempt] ? shared.attempt : row.sends.length-1;
    const back = actions(() => close());
    head.head.append(view.copyAll);
    dialog.append(head.head,attempts,cached,view.toolbar,view.scroll,view.toast,mountActionCapsule(back,view.rail));
    detail.replaceChildren(dialog);
    parent.inert = true;
    detail.hidden = false;
    motion = createParameterPresentation(host,detail,button);
    const showCache = (send: LogSend) => {
      const {hit,miss,rate} = cacheMetrics(send.usage);
      cached.hidden = hit == null;
      cached.textContent = hit == null ? '' : '缓存命中 ' + compact(hit) + ' Token' +
        (rate != null ? ' · ' + cachePercent(rate) : '') + (miss == null ? '' : ' · 未命中 ' + compact(miss));
    };
    // Leave the displayed packet, search selection and scroll position intact.
    updateOpenReceipt = ({ref,usage}) => {
      const index = row.sends.findIndex(send => send.ref === ref);
      if (index < 0) return;
      const sends = row.sends.slice();
      sends[index] = { ...sends[index],usage };
      row = { ...row,sends };
      if (index === current) showCache(sends[index]);
    };
    const read = async () => {
      const request = ++inspect;
      const send = row.sends[current];
      if(shared) {
        if(shared.row!==row.id || (shared.attempt>=0 && shared.attempt!==current)) shared.candidate=0;
        shared.row=row.id;shared.attempt=current;
      }
      const time = timestamp(send.at);
      showCache(send);
      head.name.textContent = [time.slice(5,-3),send.unicode && 'Unicode 已还原',send.model].filter(Boolean).join(' · ');
      head.name.title = [time,send.model,send.unicode && 'Unicode 已还原'].filter(Boolean).join(' · ');
      const total = send.total ?? legacy.get(packetKey(row,send));
      badge.hidden = !total;
      if (total) paintTotal(badge,total);
      view.clear('正在读取本次发送…');
      const data = await readPacket(scope,row,send);
      if (request !== inspect || closing || scope !== log.key()) return;
      if (!data) { view.clear('这次发送已不在本机记录中。'); dirty = true; return; }
      if (!total) {
        paintTotal(badge,legacy.get(packetKey(row,send)) ?? logTotal(data));
        badge.hidden = false;
      }
      view.render(data);
    };
    if (!attempts.hidden) picker = createFloatingPicker(doc,dialog,attempts,'本轮发送记录',
      row.sends.map((send,index) => [String(index),'第 ' + (index+1) + ' 次 · ' + send.kind + '　' + timestamp(send.at).slice(-8)]),
      String(current), id => {
        if (Number(id) === current) return;
        current = Number(id);
        void read();
      },undefined,true);
    void motion.run(dialog,true).then(() => {
      if (origin === button && !closing && dialog.isConnected) head.title.focus({ preventScroll:true });
    });
    void read();
  }
  function close(animate = true) {
    if (!origin) return false;
    if (closing && animate) return true;
    closing = true;
    const own = ++inspect, button = origin;
    const finish = () => {
      if (own !== inspect) return;
      picker?.dispose();
      picker = undefined;
      motion?.dispose();
      reader?.clear();
      reader = motion = origin = undefined;
      updateOpenReceipt = undefined;
      openScope = '';
      closing = parent.inert = false;
      detail.hidden = true;
      detail.replaceChildren();
      if (dirty && selected) void load();
      if (animate && !parent.closest('[hidden]')) button.focus({preventScroll:true});
    };
    if (!animate || !motion || openScope !== log?.key()) finish();
    else void motion.run(detail.querySelector<HTMLElement>('.mm-log-dialog')!,false,({width,height}) => {
      const surface = el('div','return');
      const face = button.cloneNode(true) as HTMLElement;
      face.style.visibility = '';
      face.style.width = width + 'px';
      face.style.height = height + 'px';
      surface.append(face);
      return surface;
    }).then(finish);
    return true;
  }
  return {
    page, close,
    select(show: boolean) {
      if (show === selected) return;
      selected = show;
      unsubscribe?.();
      if (!show) {
        ++refresh;
        close(false);
        list.replaceChildren();
        // Keep only the scope and totals between tab visits. A different
        // chat will clear these before its first list is drawn.
      } else {
        unsubscribe = log?.subscribe(receipt => void load(receipt));
        void load();
      }
    },
    get transition() { return detail.dataset.parameterMotion; },
    cancelMotion() { motion?.cancel(); },
  };
}
