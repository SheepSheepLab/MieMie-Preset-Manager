// SPDX-License-Identifier: GPL-3.0-or-later

type TextField = HTMLInputElement | HTMLTextAreaElement;
type Hit = { offset?: number; point?: { x: number; y: number } };
type Tap = { field: TextField; id: number; x: number; y: number; time: number; hit?: Hit };

const isPart = (c: string | undefined) => !!c && /[A-Za-z0-9_]/.test(c);

// A caret sits between characters. Prefer the native selection at a word
// boundary, so a tap on punctuation does not swallow a neighbouring token.
export function identifierRange(text: string, offset: number, start: number, end: number) {
  let left = offset;
  if (!isPart(text[left]) || (left === end && end > start && isPart(text[left - 1]))) left--;
  if (left < 0 || !isPart(text[left])) return;
  if (start < end && (offset === start || offset === end) && (left < start || left >= end)) return;
  let right = left + 1;
  while (left && isPart(text[left - 1])) left--;
  while (isPart(text[right])) right++;
  return { start:left, end:right };
}

// Mirror only the active control and use a single text node so DOM offsets
// match the control's UTF-16 selection. Never attach listeners or retain text.
export function textLayout(host: Window, input: HTMLTextAreaElement, value: string) {
  const doc = input.ownerDocument, style = host.getComputedStyle(input);
  const mirror = doc.createElement('div');
  mirror.setAttribute('aria-hidden', 'true');
  mirror.style.cssText = 'position:absolute;inset:0 auto auto 0;visibility:hidden;pointer-events:none;box-sizing:border-box;contain:layout paint;';
  for (const key of ['font-kerning','font-variant','font-stretch','font-feature-settings','font-family',
    'font-size','font-weight','font-style','line-height','letter-spacing','word-spacing','white-space',
    'overflow-wrap','word-break','tab-size','padding','text-indent','direction','text-transform','text-rendering'])
    mirror.style.setProperty(key, style.getPropertyValue(key));
  mirror.style.width = input.clientWidth + 'px';
  const text = doc.createTextNode(value);
  mirror.append(text);
  return { mirror, text, style };
}

// WebKit can return an offset local to a fragment after Enter or paste.
// Capture the contact in text coordinates before focus can pan or scroll.
// Resolve a disputed hit only after native selection has settled.
function hit(field: TextField, x: number, y: number) {
  const doc = field.ownerDocument;
  const pos = doc.caretPositionFromPoint?.(x, y);
  if (pos && pos.offsetNode !== field) return;
  // Older WebKit exposes only caretRangeFromPoint. A range inside a
  // textarea is opaque, but a range on the measuring text node is not.
  if (!pos && (field.tagName !== 'TEXTAREA' || !doc.caretRangeFromPoint || doc.elementFromPoint(x,y) !== field)) return;
  const offset = pos?.offset;
  if (field.tagName !== 'TEXTAREA' || pos?.getClientRect?.()?.height) return { offset };
  const rect = field.getBoundingClientRect();
  return { offset, point:{
    x:x - rect.left - field.clientLeft + field.scrollLeft,
    y:y - rect.top - field.clientTop + field.scrollTop,
  }};
}

// Each hard line takes at least one visual row. Start at the closer edge
// and include the whole paragraph even when it wraps over many rows.
function layoutSpan(value: string, rows: number, bottom: boolean) {
  let start = 0, end = value.length;
  if (Number.isFinite(rows)) {
    let edge = bottom ? end : -1;
    for (let i = 0; i <= rows; i++) {
      edge = bottom ? (edge ? value.lastIndexOf('\n', edge - 1) : -1) : value.indexOf('\n', edge + 1);
      if (edge < 0) return { start, end };
    }
    if (bottom) start = edge + 1;
    else end = edge;
  }
  return { start, end };
}

function absoluteOffset(host: Window, field: TextField, hit?: Hit) {
  if (!hit?.point || hit.offset === field.selectionStart) return hit?.offset;
  const input = field as HTMLTextAreaElement;
  const value = input.value;
  if (hit.offset != null && !value.includes('\n')) return hit.offset;
  const line = parseFloat(host.getComputedStyle(input).lineHeight);
  const height = input.scrollHeight, {x,y} = hit.point;
  const bottom = height > input.clientHeight && y > height / 2;
  const distance = bottom ? height - y : y;
  const {start, end} = layoutSpan(value, Math.ceil(distance / line), bottom);
  // Preserve the last empty line for bottom alignment. The sentinel
  // never enters the control, its selection or the stored draft.
  const portion = value.slice(start,end) + (bottom && value.endsWith('\n') ? '\u200b' : '');
  const { mirror, text } = textLayout(host, input, portion);
  // Place the touched line near the top even if a keyboard now covers
  // the original contact. The mirror exists only during this hit test.
  const anchor = input.offsetTop + (line || 0);
  Object.assign(mirror.style, {
    visibility:'visible', opacity:'0', pointerEvents:'auto', zIndex:'2147483647',
    top:(anchor + (bottom ? distance : -distance)) + 'px', left:input.offsetLeft + 'px',
    transform:bottom ? 'translateY(-100%)' : 'none',
  });
  input.parentElement!.append(mirror);
  try {
    const rect = mirror.getBoundingClientRect();
    const doc = input.ownerDocument, left = rect.left + x, top = bottom ? rect.bottom - distance : rect.top + y;
    const pos = doc.caretPositionFromPoint?.(left, top);
    if (pos?.offsetNode === text) return Math.min(start + pos.offset, end);
    const range = doc.caretRangeFromPoint?.(left, top);
    return range?.startContainer === text ? Math.min(start + range.startOffset, end) : undefined;
  } finally { mirror.remove(); }
}

function selectIdentifier(field: TextField, offset?: number) {
  const start = field.selectionStart, end = field.selectionEnd;
  if (start == null || end == null || (offset == null && start === end)) return;
  const range = identifierRange(field.value, offset ?? start, start, end);
  if (range && (start !== range.start || end !== range.end))
    field.setSelectionRange(range.start, range.end);
}

// Use the text control's own hit test before focus, scroll or the keyboard
// changes its coordinates. Never cancel the browser's editing gestures.
export function promptEditorSelection(host: Window, panel: HTMLElement, current: () => TextField | undefined) {
  let down: Tap | undefined, previous: Tap | undefined;
  let second = false;
  let frame: number | undefined;
  let composing = false;

  function cancel() {
    if (frame !== undefined) host.cancelAnimationFrame(frame);
    frame = undefined;
    if (second) down?.field.removeEventListener('selectionchange', nativeWord);
    down = previous = undefined;
    second = false;
  }
  function blur() { composing = false; cancel(); }
  function focusOut(e: Event) { if (e.target === current()) blur(); }
  function compose() { cancel(); composing = true; }
  function start(e: TouchEvent) {
    const last = previous;
    cancel();
    const field = current();
    if (!field || e.target !== field || composing || e.touches.length !== 1 || field.selectionStart == null) return;
    const { identifier:id, clientX:x, clientY:y } = e.touches[0];
    down = { field, id, x, y, time:e.timeStamp, hit:hit(field,x,y) };
    second = last?.field === field && e.timeStamp - last.time < 375 && Math.hypot(last.x - x, last.y - y) < 18;
    if (second) field.addEventListener('selectionchange', nativeWord);
  }
  // Some iOS selections are committed without a click and the touchend
  // arrives only at the next gesture. Watch just that second tap.
  function nativeWord() {
    if (!down || !second) return;
    const {field} = down, start = field.selectionStart!, end = field.selectionEnd!;
    if (start === end) return;
    const offset = down.hit?.offset;
    if (!down.hit?.point && offset != null && (start > offset || end < offset)) return;
    finish(down);
  }
  function move(e: TouchEvent) {
    if (!down) return;
    const touch = e.touches[0];
    if (!touch || touch.identifier !== down.id || Math.hypot(touch.clientX - down.x, touch.clientY - down.y) > 10)
      cancel();
  }
  function end(e: TouchEvent) {
    if (!down) return;
    const touch = e.changedTouches[0];
    // A coalesced iOS touchend may already list the next contact in
    // touches. Match the finger that ended. Multi-touch cancels at start.
    if (!touch || touch.identifier !== down.id || e.timeStamp - down.time > 400 ||
        Math.hypot(touch.clientX - down.x, touch.clientY - down.y) > 10) { cancel(); return; }
    finish(down);
  }
  function click(e: MouseEvent) {
    if (down && down.field === e.target && e.timeStamp - down.time < 400) finish(down);
  }
  function finish(tap: Tap) {
    const {field} = tap, twice = second;
    cancel();
    previous = twice ? undefined : tap;
    if (!twice && !tap.hit) return;
    // Mobile Safari may snap again after touchend and may omit click.
    // Commit at most once, after its selection update. A new gesture,
    // composition, navigation or edit always takes precedence.
    frame = host.requestAnimationFrame(() => {
      frame = host.requestAnimationFrame(() => {
        frame = undefined;
        if (current() !== field || field.ownerDocument.activeElement !== field || field.readOnly || field.disabled) return;
        if (!twice && field.selectionStart !== field.selectionEnd) return;
        const offset = absoluteOffset(host, field, tap.hit);
        if (twice) selectIdentifier(field, offset);
        else if (offset != null && field.selectionStart !== offset)
          field.setSelectionRange(offset, offset);
      });
    });
  }
  function doubleClick(e: MouseEvent) {
    const field = current();
    if (!field || e.target !== field || composing || field.ownerDocument.activeElement !== field ||
        field.disabled || field.readOnly || field.selectionStart == null) return;
    if (frame !== undefined) return;
    selectIdentifier(field, absoluteOffset(host, field, hit(field, e.clientX, e.clientY)));
  }
  const listeners: [string, EventListener][] = [
    ['touchstart',start as EventListener], ['touchmove',move as EventListener], ['touchend',end as EventListener], ['touchcancel',cancel],
    ['pointercancel',cancel], ['contextmenu',cancel], ['click',click as EventListener], ['dblclick',doubleClick as EventListener],
    ['compositionstart',compose], ['compositionend',blur], ['beforeinput',cancel], ['input',cancel],
    ['keydown',cancel], ['focusout',focusOut],
  ];
  for (const [name, listener] of listeners) panel.addEventListener(name, listener, {passive:true});
  return {
    reset:blur,
    dispose() {
      blur();
      for (const [name, listener] of listeners) panel.removeEventListener(name, listener);
    },
  };
}
