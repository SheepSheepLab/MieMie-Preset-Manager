// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

import { createIcon } from './icons';
import type { ReplyNoticeProgress, ReplyNoticeState } from './reply-notice-state';

type Channel = ReplyNoticeState['channels'][number];
export interface ReplyNoticeControls {
  active: boolean;
  mode?: 'polish' | 'translate';
  sendOriginal?: boolean;
  running?: boolean;
  displayedOriginal?: boolean;
  canSetOriginal: boolean;
  canRedo: boolean;
  canView: boolean;
  canCancel: boolean;
  setOriginal(next: boolean): void;
  redo(): void;
  view(): void;
  cancel(): void;
}

const channelNames = { main: '主 API', director: '故事导演', polisher: '润色工具' };
const states = { idle: '待机', running: '进行中', complete: '已完成',
  error: '处理失败', pending: '待确认', canceled: '已取消', unknown: '未采集' };
const phases: Readonly<Record<string, string>> = { sending: '等待接口', receiving: '接收结果', retrying: '等待重试',
  continuing: '正在接续', applying: '正在写回' };

function node<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, name: string, text?: string) {
  const element = doc.createElement(tag);
  if (name) element.className = name;
  if (text) element.textContent = text;
  return element;
}

function control(doc: Document, id: string, text: string) {
  const button = node(doc, 'button', 'mm-reply-button', text);
  button.type = 'button';
  button.id = 'mm-reply-' + id;
  return button;
}

function measurement(doc: Document, value: number | string, unit: string) {
  const reading = node(doc, 'span', 'mm-reply-measure');
  reading.append(node(doc, 'strong', '', String(value)), doc.createTextNode('\u00a0'), node(doc, 'span', '', unit));
  return reading;
}

function write(target: Node, value: string) {
  if (target.textContent !== value) target.textContent = value;
}

function millis(target: HTMLElement, ms?: number) {
  target.hidden = ms === undefined;
  if (ms === undefined) return;
  const value = ms < 1000 ? String(Math.round(ms)) : (ms / 1000).toFixed(1);
  const unit = ms < 1000 ? 'ms' : '秒';
  const reading = target.firstElementChild ?? target.appendChild(measurement(target.ownerDocument, value, unit));
  write(reading.firstElementChild!, value);
  write(reading.lastElementChild!, unit);
}

export function updateReplyNoticeClock(root: HTMLElement, state: ReplyNoticeState) {
  for (const time of root.querySelectorAll<HTMLElement>('[data-mm-reply-elapsed]')) {
    const id = time.dataset.mmReplyElapsed;
    millis(time, state.channels.find(channel => channel.id === id)?.elapsedMs);
  }
  if (root.matches('.mm-reply-reading')) updateReading(root, state.progress);
  for (const reading of root.querySelectorAll<HTMLElement>('.mm-reply-reading')) updateReading(reading, state.progress);
}

function updateReading(reading: HTMLElement, progress?: ReplyNoticeProgress) {
  if (!progress || reading.hasAttribute('data-terminal')) return;
  const track = reading.querySelector<HTMLElement>('.mm-reply-progress')!;
  if (!track) return;
  write(reading.querySelector('.mm-reply-reading-title')!, progress.title);
  write(reading.querySelector('.mm-reply-reading-retry')!, progress.retry ? `${progress.retry}${progress.time ? ' · ' : ''}` : '');
  write(reading.querySelector('.mm-reply-reading-time')!, progress.time ?? '');
  reading.toggleAttribute('data-retry', progress.waiting);
  track.style.setProperty('--mm-reply-fill', (progress.width * 100).toFixed(3) + '%');
  track.toggleAttribute('data-overrun', progress.overrun);
  const terminal = progress.terminal;
  if (!terminal) return;
  reading.style.setProperty('--mm-reply-terminal-age', Math.max(0, Date.now() - terminal.startedAt) + 'ms');
  reading.toggleAttribute('data-terminal', true);
  reading.toggleAttribute('data-' + terminal.kind, true);
  track.removeAttribute('data-overrun');
  write(reading.querySelector('.mm-reply-terminal-title')!, terminal.title ?? '');
  write(reading.querySelector('.mm-reply-terminal-detail')!, terminal.detail ?? '');
}

export function renderReplyReading(doc: Document, progress?: ReplyNoticeProgress, result?: { title: string; summary?: string; warning?: boolean }, icon?: string) {
  const reading = node(doc, 'div', 'mm-reply-reading');
  const body = progress ? node(doc, 'div', 'mm-reply-reading-body') : reading;
  const top = node(doc, 'div', 'mm-reply-reading-top');
  if (icon) {
    const image = node(doc, 'img', 'mm-reply-reading-icon');
    image.src = icon;
    image.alt = '';
    image.draggable = false;
    (progress ? reading : top).append(image);
  }
  body.append(top);
  const bottom = node(doc, 'div', 'mm-reply-reading-bottom');
  body.append(bottom);
  if (progress) {
    reading.dataset.progress = '';
    const effect = node(doc, 'span', 'mm-reply-reading-effect');
    effect.setAttribute('aria-hidden', 'true');
    reading.append(body, effect);
    const titles = node(doc, 'div', 'mm-reply-reading-titles');
    titles.append(node(doc, 'strong', 'mm-reply-reading-title'), node(doc, 'strong', 'mm-reply-terminal-title'));
    const meta = node(doc, 'div', 'mm-reply-reading-meta');
    const running = node(doc, 'span', 'mm-reply-reading-running');
    running.append(node(doc, 'span', 'mm-reply-reading-retry'), node(doc, 'span', 'mm-reply-reading-time'));
    const check = node(doc, 'span', 'mm-reply-reading-check');
    check.setAttribute('aria-hidden', 'true');
    meta.append(running, node(doc, 'span', 'mm-reply-terminal-detail'), check);
    top.append(titles, meta);
    const track = node(doc, 'div', 'mm-reply-progress');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', '本轮请求进度');
    track.append(node(doc, 'span', 'mm-reply-fill'));
    bottom.append(track);
    updateReading(reading, progress);
  } else {
    top.append(node(doc, 'strong', 'mm-reply-reading-title', result?.title));
    if (result?.summary) {
      const summary = node(doc, 'p', 'mm-reply-reading-summary', result.summary);
      if (result.warning) summary.dataset.warning = '';
      bottom.append(summary);
    }
  }
  return reading;
}

function buildChannel(doc: Document, channel: Channel) {
  const row = node(doc, 'li', 'mm-reply-channel');
  row.dataset.channel = channel.id;
  const label = node(doc, 'span', 'mm-reply-channel-name', channelNames[channel.id]);
  const facts = node(doc, 'div', 'mm-reply-channel-facts');
  const request = [channel.requestedService, channel.requestedModel].filter(Boolean).join(' · ');
  const reported = [channel.reportedService, channel.reportedModel].filter(Boolean).join(' · ');
  const configured = [channel.configuredService, channel.configuredModel].filter(Boolean).join(' · ');
  for (const line of [request ? '请求 ' + request : configured ? '配置 ' + configured : '',
    reported ? '回报 ' + reported : ''].filter(Boolean)) {
    const item = node(doc, 'span', 'mm-reply-line', line);
    item.title = line;
    facts.append(item);
  }
  if (!facts.children.length) facts.textContent = '本轮未采集';

  const meta = node(doc, 'div', 'mm-reply-channel-meta');
  const badge = node(doc, 'span', 'mm-reply-badge mm-reply-channel-status',
    channel.phase ? phases[channel.phase] : states[channel.state]);
  badge.dataset.status = channel.state;
  const time = node(doc, 'span', 'mm-reply-channel-time');
  time.dataset.mmReplyElapsed = channel.id;
  millis(time, channel.elapsedMs);
  meta.append(badge, time);
  if (channel.httpStatus !== undefined && channel.problem?.httpStatus === undefined)
    meta.append(node(doc, 'span', 'mm-reply-channel-http', 'HTTP ' + channel.httpStatus));
  row.append(label, facts, meta);
  if (channel.problem) row.append(node(doc, 'p', 'mm-reply-channel-problem', channel.problem.detail));
  return row;
}

function requestDetails(doc: Document, state: ReplyNoticeState, controls: ReplyNoticeControls) {
  const content = node(doc, 'div', 'mm-reply-request');
  const channels = node(doc, 'ul', 'mm-reply-channels');
  channels.setAttribute('aria-label', '请求通道');
  channels.append(...state.channels.map(channel => buildChannel(doc, channel)));
  const header = node(doc, 'div', 'mm-reply-request-header');
  header.append(node(doc, 'h5', 'mm-reply-section-title', 'API 通道'));
  if (controls.canCancel) {
    const cancel = control(doc, 'cancel', '取消本轮请求');
    cancel.onclick = () => {
      cancel.focus({preventScroll: true});
      controls.cancel();
    };
    header.append(cancel);
  }
  content.append(header);
  if (state.problem) content.append(node(doc, 'p', 'mm-reply-channel-problem', state.problem));
  content.append(channels);
  if (state.features.length) {
    const section = node(doc, 'section', 'mm-reply-preset-tools');
    const chips = node(doc, 'ul', 'mm-reply-chips');
    for (const feature of state.features) {
      const chip = node(doc, 'li', 'mm-reply-chip');
      chip.dataset.feature = feature.id;
      chip.dataset.status = feature.state;
      const callMode = feature.id === 'toolReply' && feature.mode;
      const label = callMode ? `${feature.label}-${callMode}` : feature.label;
      const mode = callMode ? undefined : feature.mode;
      chip.setAttribute('aria-label', [label, mode, feature.text,
        feature.measure && `${feature.measure.value} ${feature.measure.unit}`, feature.detail].filter(Boolean).join(' · '));
      chip.append(node(doc, 'span', 'mm-reply-chip-name', label));
      const readings = [mode, feature.text === '仅启用' ? undefined : feature.text].filter(Boolean);
      if (readings.length || feature.measure) {
        const state = node(doc, 'span', 'mm-reply-chip-state', readings.join(' · '));
        if (feature.measure)
          state.append(doc.createTextNode(' '), measurement(doc, feature.measure.value, feature.measure.unit));
        chip.append(state);
      }
      chips.append(chip);
    }
    section.append(node(doc, 'h5', 'mm-reply-section-title', '预设工具'), chips);
    for (const {detail} of state.features) {
      if (detail) section.append(node(doc, 'p', 'mm-reply-chip-detail', detail));
    }
    content.append(section);
  }
  return content;
}

export function renderPolisherControls(doc: Document, controls: ReplyNoticeControls) {
  const group = node(doc, 'div', 'mm-reply-controls');
  const toggle = control(doc, 'send-original', '发送原文');
  toggle.classList.add('mm-reply-switch');
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', String(Boolean(controls.sendOriginal)));
  toggle.disabled = !controls.canSetOriginal;
  const rail = node(doc, 'span', 'mm-reply-switch-rail');
  rail.setAttribute('aria-hidden', 'true');
  toggle.append(rail);
  toggle.onclick = () => {
    toggle.focus({preventScroll: true});
    controls.setOriginal(!controls.sendOriginal);
  };

  const pair = node(doc, 'div', 'mm-reply-pair');
  const redo = control(doc, 'redo', polisherRedoLabel(controls));
  redo.prepend(createIcon(doc, 'refresh'));
  redo.disabled = !controls.canRedo;
  redo.setAttribute('aria-busy', String(Boolean(controls.running)));
  redo.onclick = () => {
    redo.focus({preventScroll: true});
    controls.redo();
  };
  const view = control(doc, 'view-original', polisherViewLabel(controls));
  view.prepend(createIcon(doc, 'view'));
  view.disabled = !controls.canView;
  view.onclick = () => {
    view.focus({preventScroll: true});
    controls.view();
  };
  pair.append(redo, view);
  group.append(toggle, pair);
  if (!controls.canRedo || !controls.canView) {
    const message = !controls.canRedo && !controls.canView ? '当前轮次无可用结果' :
      controls.canView ? '当前回复暂不可重做' : '当前轮次尚无可查看原文';
    const hint = node(doc, 'div', 'mm-reply-muted mm-reply-control-hint', message);
    hint.id = 'mm-reply-control-hint';
    for (const button of [redo, view]) if (button.disabled) button.setAttribute('aria-describedby', hint.id);
    group.append(hint);
  }
  return group;
}

export function polisherRedoLabel(controls: ReplyNoticeControls) {
  if (controls.running) {
    const label = controls.mode === 'translate' ? '翻译中' : '润色中';
    return label + (controls.canRedo ? ' · 点击取消' : '');
  }
  return controls.mode === 'translate' ? '翻译最后回复' : '重做最后回复';
}

export function polisherViewLabel(controls: ReplyNoticeControls) {
  return controls.displayedOriginal ? '查看处理结果' : '查看原文';
}

export function renderReplyNoticeCard(doc: Document, state: ReplyNoticeState, controls: ReplyNoticeControls, includeControls = true) {
  const card = node(doc, 'section', 'mm-reply-card mm-reply-dashboard');
  card.setAttribute('aria-label', '预设工具状态');
  card.append(requestDetails(doc, state, controls));
  if (includeControls && controls.active) card.append(renderPolisherControls(doc, controls));
  return card;
}
