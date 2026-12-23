// SPDX-License-Identifier: GPL-3.0-or-later
import { cacheMetrics, cachePercent, compareLogPrefix, previewChange } from './cache-analysis';
import type { RequestSelection, ContextLog, LogList } from './context-log';
import type { LogRound, LogSend } from './context-log-store';
import type { LogBlock } from './context-log-content';
import { categories, compact, fmt, glassRing, show, usageElements } from './prompt-usage-chart';
import { createIcon } from './icons';
import { createFloatingPicker } from './floating-picker';

const two = (n: number) => String(n).padStart(2,'0');
function when(send: LogSend) {
  const d = new Date(send.at);
  return two(d.getMonth() + 1) + '/' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
}

function usageCard(doc: Document, id: string, send: LogSend) {
  const el = usageElements(doc);
  const { input, hit, miss, rate, conflict } = cacheMetrics(send.usage);
  const card = el('section','chart mm-cache-hud');
  const title = el('div','cache-head');
  const model = el('span','cache-model',send.model || '主 API');
  model.title = model.textContent!;
  title.append(el('strong','cache-title','接口回报'),model);
  const top = el('div','upper'), dial = el('div','dial'), center = el('div','center');
  const value = el('strong','cache-pct',cachePercent(rate));
  center.append(value,el('small','cache-label','命中率'));
  dial.append(glassRing(doc,id + '-cache',[{value:rate ?? 0,color:'#66e5d3'}],1,rate ?? 0),center);
  const ledger = el('div','ledger');
  for (const [label,n] of [['输入 Token', input],['命中缓存', hit],['未命中', miss]] as const) {
    const row = el('div','key');
    row.append(el('span','key-name',label),el('b','cache-count',n == null ? '—' : fmt(n)));
    ledger.append(row);
  }
  top.append(dial,ledger);
  card.append(title,top);
  const note = conflict ? '接口回报的缓存量大于输入量，无法计算比例。' :
    hit == null ? '接口未回报缓存用量，暂时无法判断是否命中。' :
    input == null ? '接口未回报输入量，无法计算比例。' : input === 0 ? '本次输入为 0，无法计算比例。' : '';
  if (note) card.append(el('p','cache-hint',note));
  return card;
}

function comparison(doc: Document, before: LogBlock[], after: LogBlock[], previous: LogSend, send: LogSend) {
  const el = usageElements(doc);
  const {shared, sections, index, reason, offset, opaque} = compareLogPrefix(before,after);
  const area = el('section','cache-compare');
  const heading = el('div','cache-head');
  heading.append(el('strong','cache-title','相同开头'),el('strong','cache-shared',show(shared) + ' Token'));
  const prior = el('p','cache-prior','与上一轮 ' + when(previous) + ' 的最后一次发送对比');
  area.append(heading,prior);
  const rail = el('div','cache-rail');
  const legend = el('div','cache-legend');
  if (shared.value > 0) {
    categories.forEach(([name,color],i) => {
      if (!sections[i]) return;
      const slice = el('i','cache-slice');
      slice.style.flexGrow = String(sections[i]);
      slice.style.backgroundColor = color;
      const chip = el('span','cache-chip',name);
      chip.style.setProperty('--led',color);
      chip.append(el('b','cache-size',compact(sections[i])));
      chip.title = slice.title = name + ' · ' + fmt(sections[i]) + ' Token';
      legend.append(chip);
      rail.append(slice);
    });
    area.append(rail,legend);
  }
  const a = before[index], b = after[index];
  const label = reason === 'same' ? '两轮日志中的消息一致' : reason === 'added' ? '从这里开始新增' :
    reason === 'ended' ? '本轮少了后续消息' : reason === 'role' ? '身份或消息层级发生变化' : '第一处变化';
  const change = el('div','cache-change');
  const head = el('div','cache-head');
  head.append(el('strong','cache-diff-title',label),el('span','cache-at',reason === 'same' ?
    '共 ' + fmt(index) + ' 条' : '第 ' + fmt(index + 1) + ' 条消息'));
  change.append(head);
  if (reason !== 'same') {
    const block = b ?? a;
    change.style.setProperty('--accent',categories[block.section][1]);
    const role = new Map([['system','系统'],['user','玩家'],['assistant','助手'],['tool','工具']]).get(block.role) ?? block.role;
    const source = [categories[block.section][0],block.label || role].filter(Boolean).join(' · ');
    change.append(el('div','cache-source',source));
    for (const [tag, message] of [['上轮',a], ['本轮',b]] as const) {
      const line = el('div','cache-fragment');
      const snippet = el('span','cache-snippet');
      const {leading,changed} = previewChange(message,offset,reason === 'role');
      snippet.append(leading,el('mark','cache-mark',changed));
      line.append(el('span','cache-tag',tag),snippet);
      change.append(line);
    }
  }
  area.append(change);
  const modelChange = previous.model && send.model && previous.model !== send.model;
  const caveat = (modelChange ? '两轮使用了不同模型。' : '') +
    (opaque ? '媒体和工具参数未参与核对。' : '') +
    '按本机日志的文本与身份对比，实际命中以接口回报为准。';
  area.append(el('p','cache-hint',caveat));
  return area;
}

export function mountCacheAnalysis(doc: Document, box: HTMLElement, id: string, log?: ContextLog, shared?: RequestSelection) {
  const el = usageElements(doc);
  const page = el('section','cache');
  const controls = el('div','cache-controls'), summary = el('div','cache-summary'), area = el('div','cache-body');
  page.append(controls,summary,area);
  const pickers: ReturnType<typeof createFloatingPicker>[] = [];
  let active = false, refresh = 0, pair = '', scope = '', picked = '', attempt = -1;
  let summaryKey = '', controlsKey = '';
  let unsubscribe: (() => void) | undefined;
  let rows: LogRound[] = [];
  function resetControls() {
    for (const picker of pickers.splice(0)) picker.dispose();
    controls.replaceChildren();
  }
  function reset() {
    resetControls();
    summary.replaceChildren();
    area.replaceChildren();
    summaryKey = controlsKey = scope = pair = picked = '';
    attempt = -1;
    rows = [];
  }
  function empty(message: string) {
    reset();
    const card = el('div','chart mm-cache-empty');
    card.append(createIcon(doc,'cache'),el('strong','cache-title','暂无缓存分析'),el('p','cache-hint',message));
    area.append(card);
  }
  function pick(label: string, values: [string,string][], key: string, choose: (id: string) => void) {
    const button = el('button','cache-picker');
    button.type = 'button';
    controls.append(button);
    pickers.push(createFloatingPicker(doc,box,button,label,values,key,choose,undefined,true));
  }
  function draw() {
    if (!active || !log || !rows.length || log.key() !== scope) return;
    const idForView = picked || shared?.current(rows)?.id;
    const i = Math.max(0,rows.findIndex(row => row.id === idForView));
    const row = rows[i], prior = rows[i+1];
    const n = row.sends[attempt] ? attempt : row.sends.length-1;
    const send = row.sends[n], previous = prior?.sends.at(-1);
    const key = JSON.stringify([rows.map(r => r.id),row.id,row.sends.length]);
    if (controlsKey !== key) {
      controlsKey = key;
      resetControls();
      pick('分析回合',rows.map((r,k) => [r.id,(k ? '' : '最近 · ') + when(r.sends[0]) + '　' + r.title]),row.id,value => {
        picked = value;
        attempt = -1;
        shared?.choose(picked);
        draw();
        controls.querySelector('button')?.focus({preventScroll:true});
      });
      if (row.sends.length > 1) pick('本轮发送记录',row.sends.map((s,k) =>
        [String(k),'第 ' + (k+1) + ' 次 · ' + s.kind + '　' + when(s).slice(-8)]),String(n),value => {
          attempt = Number(value);
          shared?.choose(row.id,attempt);
          draw();
        });
    }
    const nextSummary = JSON.stringify([row.id,n,send.usage]);
    if (summaryKey !== nextSummary) {
      summaryKey = nextSummary;
      summary.replaceChildren(usageCard(doc,id,send));
    }
    // A late usage receipt updates the meter without fetching either body again.
    const current = JSON.stringify([scope,row.id,send.packet,prior?.id,previous?.packet]);
    if (current === pair) return;
    pair = current;
    if (!previous) {
      area.replaceChildren(el('p','cache-hint mm-cache-wait',rows.length === 1 ?
        '再发送一轮，就能对比两轮的相同开头和第一处变化。' : '这是最早保留的一轮，没有更早的日志可供对比。'));
      return;
    }
    area.replaceChildren(el('p','cache-hint','正在对比两轮日志…'));
    const chat = scope;
    const fresh = () => active && current === pair && log.key() === chat;
    void Promise.all([log.read(chat,prior.id,previous.packet),log.read(chat,row.id,send.packet)]).then(([a,b]) => {
      if (!fresh()) return;
      if (!a || !b) throw new Error('missing log');
      area.replaceChildren(comparison(doc,a,b,previous,send));
    }).catch(() => {
      if (fresh()) {
        pair = '';
        area.replaceChildren(el('p','cache-hint','本机日志暂时无法读取，无法对比两轮。'));
      }
    });
  }
  async function load() {
    if (!active) return;
    if (!log) { empty('当前环境没有可用的发送记录。'); return; }
    const run = ++refresh;
    if (scope !== log.key()) {
      reset();
      if (shared) {
        shared.sync(log.key());
        picked = shared.row;
        attempt = shared.attempt;
      }
    }
    try {
      const result: LogList = await log.list();
      if (run !== refresh || !active || result.scope !== log.key()) return;
      if (!result.rows.length) {
        empty(result.issue || '发送一轮后可查看接口回报，发送两轮后可对比开头。');
        return;
      }
      scope = result.scope;
      if (picked ? !result.rows.some(r => r.id === picked) : rows[0]?.id !== result.rows[0].id) {
        picked = ''; attempt = -1;
        shared?.choose('');
      }
      rows = result.rows;
      draw();
    } catch {
      if (run === refresh && active) empty('本机日志暂时无法读取。');
    }
  }
  return {
    page,
    select(show: boolean) {
      if (active === show) return;
      active = show;
      unsubscribe?.();
      if (show) {
        unsubscribe = log?.subscribe(() => void load());
        void load();
      } else {
        ++refresh;
        reset();
      }
    },
  };
}
