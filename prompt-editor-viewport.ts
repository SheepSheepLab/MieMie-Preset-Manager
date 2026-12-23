// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import { promptEditorSelection, textLayout } from './prompt-editor-selection';

// WebKit may leave a selection behind the keyboard. Measure the active
// endpoint on occlusion or when an edit adds lines, not on each keystroke.
function measureCaret(host: Window, input: HTMLTextAreaElement, pos: number) {
  const value = input.value, next = value.indexOf('\n', pos);
  const doc = input.ownerDocument, { mirror, text, style } = textLayout(host, input, next < 0 ? value : value.slice(0,next + 1));
  input.parentElement!.append(mirror);
  try {
    const range = doc.createRange();
    range.setStart(text, pos);
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    if (!rect.height) return;
    const y = rect.top - mirror.getBoundingClientRect().top;
    const pad = parseFloat(style.paddingTop);
    return { pos, width:input.clientWidth, top:y - pad, bottom:Math.ceil(y + rect.height + pad) };
  } finally { mirror.remove(); }
}

type Field = HTMLInputElement | HTMLTextAreaElement;

// A textarea without scroll range passes a vertical swipe to Safari's
// keyboard-panned viewport, even with overscroll-behavior set. Mark only
// surfaces that fit. Scrollable text keeps native momentum and selection.
function measureScroll(el: HTMLElement) {
  const height = el.scrollHeight;
  el.toggleAttribute('data-writing-fit', height <= el.clientHeight);
  return height;
}

function onEditorWheel(event: WheelEvent) {
  if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  const surface = (event.target as Element).closest('textarea,.mm-editor-sheet,[data-writing] > .mm-capsule-scroll,.mm-floating-menu');
  if (surface?.hasAttribute('data-writing-fit')) event.preventDefault();
}

// The workflow dialogs are created lazily. Track the focused field on the
// manager rather than mounting a second set of viewport listeners per dialog.
export function promptEditorViewport(host: Window, panel: HTMLElement) {
  const doc = panel.ownerDocument;
  let rest: { box: HTMLElement; width: number; height: number; panelHeight: number; boxHeight: number; top: number } | undefined;
  let field: Field | undefined;
  const selection = promptEditorSelection(host, panel, () => field);
  let insetField: HTMLTextAreaElement | undefined;
  let frame: number | undefined;
  let previousHeight = 0;
  let unobscuredHeight = Infinity;
  let textHeight = 0;
  let caret: ReturnType<typeof measureCaret>;
  let inputFrame: number | undefined;
  let placement: MutationObserver | undefined;
  let screenRelative = false;

  function anchorPanel() {
    const v = host.visualViewport;
    if (!rest || !v || panel.hidden || !rest.box.isConnected) return;
    // The sidebar places the panel on both window and visual viewport
    // scroll. In Safari a fixed rect moves first, offsetTop catches up later.
    // Measure the applied pan once, never add both offsets to the same top.
    const current = parseFloat(panel.style.top);
    const shift = current - panel.getBoundingClientRect().top;
    if (Math.abs(shift) > .5 && (Math.abs(shift - host.scrollY) < 1 || Math.abs(shift - v.offsetTop) < 1))
      screenRelative = true;
    const top = rest.top + (screenRelative && Number.isFinite(shift) ? shift : v.offsetTop);
    if (!Number.isFinite(current) || Math.abs(current - top) > .5) {
      panel.style.setProperty('top', top + 'px', panel.style.getPropertyPriority('top'));
      placement?.takeRecords();
    }
  }
  function revealCaret(content: HTMLTextAreaElement, visible: number) {
    if (content.scrollHeight <= content.clientHeight) return;
    const pos = content.selectionDirection === 'backward' ? content.selectionStart : content.selectionEnd;
    if (!pos) { content.scrollTop = 0; return; }
    if (pos === content.textLength) { content.scrollTop = content.scrollHeight; return; }
    // Several viewport changes can belong to one keyboard animation.
    if (!caret || caret.pos !== pos || caret.width !== content.clientWidth)
      caret = measureCaret(host, content, pos);
    if (!caret) return;
    if (caret.top < content.scrollTop) content.scrollTop = caret.top;
    else if (caret.bottom > content.scrollTop + visible) content.scrollTop = caret.bottom - visible;
  }
  function clearInset() {
    if (inputFrame !== undefined) host.cancelAnimationFrame(inputFrame);
    inputFrame = undefined;
    if (!insetField) return;
    delete insetField.dataset.writingInset;
    insetField.style.removeProperty('--mm-text-height');
    insetField.style.removeProperty('--mm-text-inset');
    insetField = undefined;
    textHeight = 0;
  }
  function reset() {
    selection.reset();
    if (frame !== undefined) host.cancelAnimationFrame(frame);
    frame = undefined;
    placement?.disconnect();
    placement = undefined;
    host.removeEventListener('scroll', anchorPanel);
    screenRelative = false;
    const box = rest?.box;
    clearInset();
    rest = undefined;
    field = undefined;
    caret = undefined;
    previousHeight = 0;
    unobscuredHeight = Infinity;
    if (!box?.hasAttribute('data-writing')) return;
    box.removeEventListener('wheel', onEditorWheel);
    for (const el of box.querySelectorAll('[data-writing-fit]')) el.removeAttribute('data-writing-fit');
    panel.style.removeProperty('--mm-writing-height');
    box.style.removeProperty('--mm-writing-box-height');
    box.style.removeProperty('--mm-keyboard-cover');
    box.querySelector('[data-writing-pan]')?.removeAttribute('data-writing-pan');
    delete box.dataset.writing;
    const sheet = box.querySelector<HTMLElement>('.mm-editor-sheet');
    if (sheet) sheet.scrollTop = 0;
  }
  function focus(target: EventTarget | null) {
    const v = host.visualViewport;
    const next = target as Field | null;
    if (next && next === field && doc.activeElement === next && rest?.box.hasAttribute('data-writing')) return;
    if (!v || !next?.matches?.('textarea,input:not([type]),input[type=text],input[type=number]') ||
      next.disabled || next.readOnly || !panel.contains(next)) return;
    const box = next.closest<HTMLElement>('.mm-editor-dialog,.mm-tool-editor-dialog,.md-editor,.mt-prompt-dialog form,#meeme-translation-embedded > section,.mm-migration-child');
    if (!box) return;
    if (rest && rest.box !== box) reset();
    if (!rest || (!box.hasAttribute('data-writing') && v.height >= rest.height - 1)) {
      const bounds = panel.getBoundingClientRect();
      rest = { box, width:v.width, height:v.height, panelHeight:bounds.height,
        boxHeight:box.getBoundingClientRect().height, top:bounds.top - v.offsetTop };
    }
    if (next !== field) {
      // Keep the last visible lines in place while editing the title.
      if (next.tagName === 'TEXTAREA' && next !== insetField) clearInset();
      field = next;
      caret = undefined;
      previousHeight = box.hasAttribute('data-writing') ? Infinity : field.clientHeight;
    }
    if (box.hasAttribute('data-writing') && frame === undefined) frame = host.requestAnimationFrame(align);
  }
  const onFocus = (event: Event) => focus(event.target);
  function onBlur(event: Event) {
    if (event.target === field && frame === undefined) frame = host.requestAnimationFrame(align);
  }
  function onInput(event: Event) {
    if (!field || event.target !== field || field.tagName !== 'TEXTAREA') return;
    const content = field as HTMLTextAreaElement;
    caret = undefined;
    if (!rest?.box.hasAttribute('data-writing') || inputFrame !== undefined) return;
    // A paste or line wrap in the middle may not get native caret scrolling.
    // Coalesce edits and let the browser handle ordinary typing and selection.
    inputFrame = host.requestAnimationFrame(() => {
      inputFrame = undefined;
      if (doc.activeElement !== content || field !== content) return;
      const height = measureScroll(content);
      if ((content === insetField && height > textHeight) || content.selectionStart === content.textLength)
        revealCaret(content, previousHeight);
      textHeight = height;
    });
  }
  function revealField(scroll: HTMLElement, input: Field, edge = Infinity) {
    const start = scroll.getBoundingClientRect().top + scroll.clientTop;
    const rect = input.getBoundingClientRect();
    const bottom = Math.min(start + scroll.clientHeight, edge);
    // Do not scroll the whole form to bring the bottom of a long editor
    // into view. Only pan if we cannot even show the first two lines.
    const needed = input.tagName === 'TEXTAREA'
      ? Math.min(rect.height, 2 * (parseFloat(host.getComputedStyle(input).lineHeight) || 24) + 20)
      : rect.height;
    if (rect.top < start) scroll.scrollTop -= start - rect.top;
    else if (rect.top + needed > bottom) {
      if (bottom < start + scroll.clientHeight && !scroll.hasAttribute('data-writing-pan'))
        scroll.dataset.writingPan = 'true';
      scroll.scrollTop += Math.min(rect.top - start, rect.top + needed - bottom);
    }
  }
  function alignText(content: HTMLTextAreaElement, bottom: number) {
    // Only the text scrolls. Insets add scroll range even for a short
    // paragraph which fits in the resting frame but not above the IME.
    const rect = content.getBoundingClientRect();
    const visible = Math.max(0, Math.min(content.clientHeight, Math.floor(bottom - rect.top - content.clientTop)));
    const inset = Math.max(0, content.clientHeight - visible);
    if (inset && !content.hasAttribute('data-writing-inset')) {
      insetField = content;
      content.style.setProperty('--mm-text-height', rect.height + 'px');
      content.dataset.writingInset = 'true';
    }
    if (inset) {
      const padding = inset + 8 + 'px';
      if (content.style.getPropertyValue('--mm-text-inset') !== padding)
        content.style.setProperty('--mm-text-inset', padding);
    } else if (insetField) clearInset();
    if (visible < previousHeight) revealCaret(content, visible);
    previousHeight = visible;
    textHeight = measureScroll(content);
  }
  function align() {
    if (frame !== undefined) host.cancelAnimationFrame(frame);
    frame = undefined;
    const v = host.visualViewport;
    if (!v || panel.hidden) return;
    if (!rest) {
      // The system can dismiss the keyboard without blurring the field.
      focus(doc.activeElement);
      return;
    }
    const { box } = rest;
    if (!box.isConnected || box.closest('[hidden],[inert],dialog:not([open])') ||
      (doc.activeElement !== field && !box.hasAttribute('data-writing'))) {
      reset();
      return;
    }
    if (!box.hasAttribute('data-writing')) return;
    anchorPanel();
    const sheet = box.querySelector<HTMLElement>(':scope > .mm-editor-sheet,:scope > .mm-capsule-scroll,:scope > .mm-migration-body,:scope > .mt-body .mt-tab-content');
    if (!sheet) return;
    // Safari can report client rects relative to the panned viewport, then
    // add the keyboard toolbar to the reported height while it still covers
    // the text. Keep the clear height measured during this pan only.
    const origin = panel.getBoundingClientRect().top - rest.top;
    unobscuredHeight = v.offsetTop > origin + 1 ? Math.min(unobscuredHeight, v.height) : v.height;
    const edge = origin + unobscuredHeight;
    const cover = Math.max(0, Math.ceil(box.getBoundingClientRect().bottom - edge)) + 'px';
    if (box.style.getPropertyValue('--mm-keyboard-cover') !== cover)
      box.style.setProperty('--mm-keyboard-cover', cover);
    if (!field || doc.activeElement !== field) return;
    // Comparison has two independent panes. Move the field in its own pane
    // before bringing that part of the pair above the keyboard.
    const pane = field.closest<HTMLElement>('.mm-migration-editor');
    if (pane) revealField(pane, field);
    const scroll = box.dataset.editorTab === 'advanced' ? field.closest<HTMLElement>('.mm-dialog-body')! : sheet;
    revealField(scroll, field, edge);
    // Keep short landscape and multi-field forms scrollable when needed.
    if (box.matches('.mm-prompt-editor[data-editor-tab=content],.md-editor,.mt-prompt-dialog form,.mm-tool-editor-dialog')) {
      measureScroll(sheet);
      if (field.tagName === 'INPUT') {
        const text = sheet.querySelector('textarea');
        if (text) measureScroll(text);
      }
    }
    if (field.tagName === 'TEXTAREA') {
      const lowerEdge = Math.min(edge, scroll.getBoundingClientRect().bottom, pane?.getBoundingClientRect().bottom ?? Infinity);
      alignText(field as HTMLTextAreaElement, lowerEdge);
    }
  }
  function height(width: number, height: number) {
    if (!rest) return height;
    const { box } = rest;
    if (!box.isConnected || box.closest('[hidden],[inert],dialog:not([open])') || Math.abs(width - rest.width) > 1 ||
      (!host.navigator.maxTouchPoints && host.innerHeight <= height + 1)) {
      reset();
      return height;
    }
    if (height >= rest.height - 1) {
      // The launcher can receive a window resize after the visual viewport
      // has already recovered. Re-sample after its final placement even when
      // focus stayed on the same field through keyboard dismissal.
      reset();
      return height;
    }
    if (!box.hasAttribute('data-writing')) {
      if (doc.activeElement !== field) { reset(); return height; }
      panel.style.setProperty('--mm-writing-height', rest.panelHeight + 'px');
      box.style.setProperty('--mm-writing-box-height', rest.boxHeight + 'px');
      box.dataset.writing = 'true';
      box.addEventListener('wheel', onEditorWheel, { passive:false });
      // A Hub placement can occur between two viewport callbacks, or even
      // without a viewport event. Reconcile just this window before paint.
      if (panel.dataset.presentation === 'hub') {
        placement = new MutationObserver(anchorPanel);
        placement.observe(panel, { attributes:true, attributeFilter:['style'] });
        // When the keyboard closes the fixed origin can move even though
        // the launcher writes exactly the same CSS value.
        host.addEventListener('scroll', anchorPanel, { passive:true });
      }
    }
    return rest.height;
  }
  panel.addEventListener('focusin', onFocus);
  panel.addEventListener('focusout', onBlur);
  panel.addEventListener('pointerdown', onFocus, true);
  panel.addEventListener('input', onInput);
  function dispose() {
    reset();
    selection.dispose();
    panel.removeEventListener('focusin', onFocus);
    panel.removeEventListener('focusout', onBlur);
    panel.removeEventListener('pointerdown', onFocus, true);
    panel.removeEventListener('input', onInput);
  }
  return { height, reset, align, dispose,
    get awaitingKeyboard() { return !!rest && !rest.box.hasAttribute('data-writing'); },
  };
}
