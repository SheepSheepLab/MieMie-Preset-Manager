// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

export const capsuleStyles = `
.mm-capsule-surface {
  --mm-dock-control: 44px;
  --mm-dock-face-inset: 4px;
  --mm-dock-height: calc(var(--mm-dock-control) + 2px);
  --mm-dock-bottom: calc(11px + env(safe-area-inset-bottom,0px));
  --mm-dock-reserve: calc(var(--mm-dock-height) + var(--mm-dock-bottom) + 10px);
  --mm-dock-accent: #9b6be8;
  --mm-dock-accent-end: #7d4cc9;
}
.mm-capsule-surface .mm-capsule-scroll {
  padding-block-end: var(--mm-dock-reserve) !important;
  scroll-padding-block-end: var(--mm-dock-reserve);
}
.mm-capsule-surface .mm-floating-dock-wrap {
  position: absolute;
  z-index: 3;
  inset-inline: 0;
  bottom: var(--mm-dock-bottom);
  display: flex;
  justify-content: center;
  padding-inline: 9px;
  pointer-events: none;
}
.mm-capsule-surface .mm-floating-dock {
  --mm-dock-edge: calc(1px + var(--mm-dock-face-inset));
  --mm-dock-face-gap: 8px;
  --mm-dock-icon-inset: 4px;
  --mm-dock-frost: blur(14px) saturate(190%) brightness(1.08) contrast(1.04);
  isolation: isolate;
  box-sizing: border-box;
  position: relative;
  display: flex;
  align-items: center;
  max-width: 100%;
  min-width: 0;
  gap: 5px;
  padding: 1px var(--mm-dock-edge);
  border-radius: 999px;
  background: rgba(16,14,28,.52);
  box-shadow:
    0 18px 42px -6px rgba(0,0,0,.56),
    0 4px 14px rgba(0,0,0,.32),
    0 0 0 .75px rgba(0,0,0,.42),
    inset 0 1.25px 1px rgba(255,255,255,.52),
    inset 0 -1.25px 1.5px rgba(255,255,255,.14);
  -webkit-backdrop-filter: var(--mm-dock-frost);
  backdrop-filter: var(--mm-obsidian-lens,) var(--mm-dock-frost);
  pointer-events: auto;
}
.mm-capsule-surface .mm-floating-dock:has(> .mm-dock-fixed > .mm-icon:first-child) {
  padding-inline-start: max(1px, calc(var(--mm-dock-edge) - var(--mm-dock-icon-inset)));
}
.mm-capsule-surface .mm-floating-dock:has(> .mm-dock-fixed > .mm-icon:last-child):not(:has(> .mm-dock-tab-rail)) {
  padding-inline-end: max(1px, calc(var(--mm-dock-edge) - var(--mm-dock-icon-inset)));
}
.mm-capsule-surface .mm-floating-dock::before,
.mm-capsule-surface .mm-floating-dock::after {
  content: '';
  position: absolute;
  border-radius: inherit;
  pointer-events: none;
}
.mm-capsule-surface .mm-floating-dock::before {
  inset: 0;
  z-index: 2;
  padding: 1.25px;
  background: linear-gradient(132deg,rgba(255,255,255,.66) 0%,rgba(210,232,255,.2772) 18%,rgba(255,255,255,.0528) 46%,rgba(255,255,255,.0792) 66%,rgba(236,206,255,.3564) 86%,rgba(255,255,255,.5808) 100%);
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
}
.mm-capsule-surface .mm-floating-dock::after {
  inset: 1px;
  background: linear-gradient(180deg,rgba(255,255,255,.26),rgba(255,255,255,.04) 36%,transparent 62%,rgba(255,255,255,.08));
}
.mm-capsule-surface .mm-dock-optics {
  position: absolute;
  inset: 0 auto auto 0;
  pointer-events: none;
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 1 auto;
  width: auto;
  min-width: 0;
  padding: 0;
  margin: 0;
  gap: 0;
  border: 0;
  background: transparent;
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed:not(:has(+ .mm-dock-tab-rail)) {justify-content:safe center;overflow-x:auto;scrollbar-width:none;border-radius:999px}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed:has(+ .mm-dock-tab-rail) {flex:none}
.mm-capsule-surface .mm-dock-divider {
  flex: 0 0 1px;
  height: 19px;
  margin-inline: 6px;
  background: linear-gradient(transparent,rgba(255,255,255,.33),transparent);
}
.mm-capsule-surface .mm-dock-divider:has(+ .mm-icon) {
  margin-inline-end: calc(6px - var(--mm-dock-icon-inset));
}
.mm-capsule-surface .mm-dock-tab-rail {
  position: relative;
  z-index: 1;
  min-width: 0;
  display: flex;
  padding-inline-start: 5px;
  background: linear-gradient(transparent,rgba(255,255,255,.27),transparent) left center / 1px 80% no-repeat;
}
.mm-capsule-surface .mm-dock-tab-rail[data-before=true] nav {--mm-tab-left-edge: transparent}
.mm-capsule-surface .mm-dock-tab-rail[data-after=true] nav {--mm-tab-right-edge: transparent}
.mm-capsule-surface .mm-floating-dock nav.mm-dock-tabs {
  display: flex;
  gap: var(--mm-dock-face-gap);
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  scroll-padding-inline: 5px;
  mask-image: linear-gradient(90deg,var(--mm-tab-left-edge,#000),#000 10px,#000 calc(100% - 10px),var(--mm-tab-right-edge,#000));
  overscroll-behavior-inline: contain;
  border-radius: 999px;
  -webkit-overflow-scrolling: touch;
}
.mm-capsule-surface .mm-dock-tabs::-webkit-scrollbar {display:none}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > :is(button,a),
.mm-capsule-surface .mm-floating-dock nav.mm-dock-tabs > button {
  box-sizing: border-box;
  position: relative;
  isolation: isolate;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  gap: 5px;
  width: auto;
  min-width: 36px;
  height: var(--mm-dock-control);
  min-height: var(--mm-dock-control);
  margin: 0;
  padding: 0 11px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--mm-text,#fbf7ff);
  font: 600 12.5px/1.2 system-ui,-apple-system,sans-serif;
  text-shadow: 0 1px 2px rgba(0,0,0,.38);
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > :is(button,a)::before,
.mm-capsule-surface .mm-floating-dock nav.mm-dock-tabs > button::before {
  position: absolute;
  z-index: -1;
  inset: var(--mm-dock-face-inset) 0;
  border: 1px solid var(--mm-dock-button-rim,transparent);
  border-radius: inherit;
  background: var(--mm-dock-button-bg,transparent);
  box-shadow: var(--mm-dock-button-shadow,none);
  content: '';
  pointer-events: none;
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > :is(button:not(.mm-icon),a) {
  min-inline-size: 76px;
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > button.mm-icon {
  width: 44px;
  padding: 0;
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > button.mm-icon::before {
  inset-inline: var(--mm-dock-icon-inset);
}
/* Measure the gap between painted faces while keeping the icon hit boxes intact. */
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > :is(button,a) + :is(button,a) {
  margin-inline-start: var(--mm-dock-face-gap);
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > :is(.mm-icon + :is(button,a), :is(button,a) + .mm-icon) {
  margin-inline-start: calc(var(--mm-dock-face-gap) - var(--mm-dock-icon-inset));
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > .mm-icon + .mm-icon {
  margin-inline-start: calc(var(--mm-dock-face-gap) - 2 * var(--mm-dock-icon-inset));
}
.mm-capsule-surface .mm-floating-dock :is(button,a) svg {
  width: 15.5px;
  height: 15.5px;
  flex: none;
}
.mm-capsule-surface .mm-floating-dock :is(button,a):focus-visible {
  outline: 2px solid var(--mm-accent,#b990ff);
  outline-offset: -5px;
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > :is(.mm-dock-back,.mm-secondary) {
  --mm-dock-button-bg: linear-gradient(180deg,rgba(255,255,255,.085),rgba(255,255,255,.045));
}
.mm-capsule-surface .mm-floating-dock nav.mm-dock-tabs > button[aria-selected=true] {
  --mm-dock-button-bg: rgba(255,255,255,.18);
  --mm-dock-button-rim: rgba(255,255,255,.28);
  --mm-dock-button-shadow: inset 0 1px .5px rgba(255,255,255,.23);
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > :is(button,a):hover:not(:disabled),
.mm-capsule-surface .mm-floating-dock nav.mm-dock-tabs > button:hover:not([aria-selected=true]):not(:disabled) {
  --mm-dock-button-bg: rgba(255,255,255,.13);
  --mm-dock-button-rim: rgba(255,255,255,.17);
  background: transparent;
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > :is(.mm-primary,.mm-dock-primary,[type=submit],[data-sp-planning-save],[data-sp-requirement-save],[data-sp-writer-save]) {
  --mm-dock-button-bg: linear-gradient(180deg,var(--mm-dock-accent),var(--mm-dock-accent-end));
  --mm-dock-button-rim: rgba(245,236,255,.5);
  --mm-dock-button-shadow: 0 2px 7px #0003,inset 0 1px rgba(255,255,255,.4);
  color: #fff;
  background: transparent;
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > :is(.mm-primary,.mm-dock-primary,[type=submit],[data-sp-planning-save],[data-sp-requirement-save],[data-sp-writer-save]):hover:not(:disabled) {
  --mm-dock-button-bg: linear-gradient(180deg,var(--mm-dock-accent),var(--mm-dock-accent-end));
  --mm-dock-button-rim: rgba(245,236,255,.5);
  filter: brightness(1.07);
}
.mm-capsule-surface .mm-floating-dock .mm-dock-fixed > button:disabled {opacity:.4;cursor:default}

.miemie-pm .mm-frame.mm-capsule-surface :is(.mm-menu,.mm-preset-options) {z-index:4}
.miemie-pm .mm-frame.mm-capsule-surface .mm-header {
  background: #181426;
  border-bottom: 1px solid var(--mm-line);
}
.miemie-pm .mm-frame.mm-capsule-surface .mm-brandline {
  height: 49px;
  min-height: 49px;
  padding: 4px 12px 1px;
  gap: 9px;
  border-bottom: 0;
}
.miemie-pm .mm-frame.mm-capsule-surface .mm-logo,
.miemie-pm .mm-frame.mm-capsule-surface .mm-logo img {width:29px;height:29px;flex-basis:29px}
.miemie-pm .mm-frame.mm-capsule-surface .mm-brand h2 {font:680 14.5px/1.2 system-ui,-apple-system,sans-serif}
.miemie-pm .mm-brand-version {font-size:11px;letter-spacing:.035em;color:#cab5f5}
.miemie-pm .mm-frame.mm-capsule-surface .mm-subtitle {font-size:11px;margin-top:2px;color:#ac9cbd}
.miemie-pm .mm-frame.mm-capsule-surface .mm-launcher-settings-button {
  position:relative;
  isolation:isolate;
  display:grid;
  place-items:center;
  width:44px;
  min-width:44px;
  height:44px;
  min-height:44px;
  padding:0;
  border-radius:50%;
  background:transparent;
}
.miemie-pm .mm-frame.mm-capsule-surface .mm-launcher-settings-button::before {
  position:absolute;
  inset:4px;
  z-index:-1;
  border-radius:50%;
  background:rgba(255,255,255,.065);
  content:'';
}
.miemie-pm .mm-frame.mm-capsule-surface .mm-launcher-settings-button svg {width:21px;height:21px}
.miemie-pm .mm-frame.mm-capsule-surface .mm-toolbar {
  display:grid;
  grid-template-columns:minmax(0,1fr) auto;
  align-items:center;
  padding:1px 12px 4px;
  gap:6px;
}
.miemie-pm .mm-frame.mm-capsule-surface .mm-preset-label {
  position:absolute;
  width:1px;
  height:1px;
  overflow:hidden;
  clip-path:inset(50%);
}
.miemie-pm .mm-frame.mm-capsule-surface .mm-preset-control {border-radius:11px;background:#0d0b16}
.miemie-pm .mm-frame.mm-capsule-surface .mm-preset-control .mm-preset-picker {
  min-height:44px;
  padding-block:4px;
  background:#12101d;
  font-size:14px;
}
.miemie-pm[data-binding=true] .mm-frame.mm-capsule-surface .mm-preset-control .mm-preset-picker {padding-inline-end:56px}
.miemie-pm .mm-frame.mm-capsule-surface :is(.mm-actions,.mm-preset-control) .mm-icon {
  width:44px;
  min-width:44px;
  min-height:44px;
  padding:0;
}
.miemie-pm .mm-frame.mm-capsule-surface .mm-toolbar .mm-icon svg {width:18px;height:18px}
.miemie-pm .mm-frame.mm-capsule-surface .mm-category-row {padding:0 12px;gap:6px;border-bottom:1px solid rgba(196,170,255,.08)}
.miemie-pm .mm-entry-search {
  flex:none;
  position:relative;
  display:flex;
  align-items:center;
  width:44px;
  height:44px;
  margin-inline:-6px;
  overflow:hidden;
  transition:width .28s cubic-bezier(.22,.74,.2,1);
}
.miemie-pm .mm-entry-search::before {
  content:'';
  position:absolute;
  inset:6px;
  pointer-events:none;
  border:1px solid var(--mm-line);
  border-radius:999px;
  transition:border-color .18s,background-color .18s;
}
.miemie-pm .mm-entry-search[data-open] {width:min(260px,62%)}
.miemie-pm .mm-entry-search[data-open]::before {border-color:var(--mm-accent);background:var(--mm-tonal)}
.miemie-pm .mm-entry-search .mm-button.mm-icon {
  position:relative;
  padding:0;
  border:none;
  color:var(--mm-muted);
  background:transparent;
  border-radius:999px;
  outline-offset:-5px;
  transition:color .18s;
}
.miemie-pm .mm-entry-search .mm-icon svg {width:18px;height:18px}
.miemie-pm .mm-entry-search .mm-entry-clear svg {width:16px;height:16px}
.miemie-pm .mm-entry-search .mm-icon:is(:hover,[aria-expanded=true]) {color:var(--mm-accent)}
.miemie-pm .mm-entry-search input.mm-entry-query {
  appearance:none;
  -webkit-appearance:none;
  position:relative;
  flex:1 1 0;
  width:0;
  min-width:0;
  height:44px;
  padding:0;
  outline:none;
  border:0;
  border-radius:0;
  background:transparent;
  color:var(--mm-text);
  caret-color:var(--mm-accent);
  font-size:14px;
}
.miemie-pm .mm-entry-query::placeholder {color:var(--mm-muted);font-size:13px;opacity:1}
.miemie-pm .mm-entry-query::-webkit-search-cancel-button {display:none}
@media (pointer:coarse) {
  .miemie-pm .mm-entry-search input.mm-entry-query {font-size:16px}
}
@media (prefers-reduced-motion:reduce) {
  .miemie-pm .mm-entry-search,.miemie-pm .mm-entry-search::before,.miemie-pm .mm-entry-search .mm-button.mm-icon {transition:none}
}
.miemie-pm .mm-scroll.mm-searching {overflow-anchor:none}
.miemie-pm .mm-searching .mm-entry-results {min-height:100%;display:flex;flex-direction:column}
.miemie-pm .mm-searching .mm-entry-results .mm-scroll-footnote {margin-top:auto;padding-top:11px}
.miemie-pm .mm-entry-matches {
  display:flex;
  align-items:center;
  gap:10px;
  padding:8px 2px;
  color:var(--mm-muted);
  font-size:12px;
  font-variant-numeric:tabular-nums;
}
.miemie-pm .mm-entry-matches::after {content:'';height:1px;flex:1;background:var(--mm-line)}
.miemie-pm .mm-entry-matches.mm-no-matches {padding:36px 0 16px;flex-direction:column;font-size:13px}
.miemie-pm .mm-no-matches svg {width:28px;height:28px;color:var(--mm-accent)}
.miemie-pm .mm-no-matches::after {display:none}
.miemie-pm .mm-frame.mm-capsule-surface .mm-categorybar {scrollbar-width:none;gap:6px}
.miemie-pm .mm-frame.mm-capsule-surface .mm-categorybar::-webkit-scrollbar {display:none}
.miemie-pm .mm-frame.mm-capsule-surface .mm-tab {
  position:relative;
  isolation:isolate;
  min-height:44px;
  min-width:44px;
  padding:4px 12px;
  border:0;
  background:transparent;
  font-size:12px;
}
.miemie-pm .mm-frame.mm-capsule-surface .mm-tab::before {
  position:absolute;
  inset:6px 0;
  z-index:-1;
  border:1px solid var(--mm-line);
  border-radius:inherit;
  content:'';
}
.miemie-pm .mm-frame.mm-capsule-surface .mm-tab[aria-pressed=true] {color:#edddff;background:transparent}
.miemie-pm .mm-frame.mm-capsule-surface .mm-tab[aria-pressed=true]::before {border-color:var(--mm-accent);background:var(--mm-tonal)}
.miemie-pm .mm-frame.mm-capsule-surface .mm-scroll {padding-block-start:7px}
.miemie-pm[data-compact=true] .mm-frame .mm-card {padding-block:6px}
.miemie-pm .mm-scroll-footnote {margin:11px 2px 0;font-size:11px}
.miemie-pm .mm-frame.mm-capsule-surface .mm-scroll {overscroll-behavior:contain}

/* Same two-line, 49px border box as Hub. The 44px inner row also fits icon actions.
   Migration dialogs live in the document top layer, outside .miemie-pm. */
.miemie-pm .mm-dialog-head,
.mm-migration-dialog > .mm-migration-head,
.miemie-pm :is(#meeme-story-director-embedded .md-dialog .md-editor-head,#meeme-translation-embedded .mt-editor-head) {
  box-sizing:border-box;flex:none;min-width:0;height:49px;min-height:49px;margin:0;
  display:flex;align-items:center;gap:9px;padding:4px 12px 1px;
  border-bottom:0;box-shadow:inset 0 -1px var(--mm-tool-chrome-line,var(--mm-line));
}
.miemie-pm .mm-dialog-head h3,
.mm-migration-dialog > .mm-migration-head h2,
.miemie-pm :is(#meeme-story-director-embedded .md-dialog .md-editor-head strong,#meeme-translation-embedded .mt-editor-head h3) {
  margin:0;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  font-size:14.5px;font-weight:680;line-height:1.2;
}
.miemie-pm .mm-dialog-head .mm-tools-icon {width:29px;height:29px;border-radius:9px}
.miemie-pm .mm-dialog-head .mm-tools-icon svg {width:16px;height:16px}
.miemie-pm #meeme-translation-embedded .mt-editor-head > div:first-child {min-width:0}
.miemie-pm #meeme-translation-embedded .mt-prompt-dialog .mt-editor-head small {
  display:block;margin:2px 0 0;font-size:11px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.miemie-pm .mm-dialog.mm-capsule-surface > .mm-dialog-body {gap:11px}
/* Keep all three 76px actions and the painted rim visible at 320px. */
.miemie-pm .mm-dialog.mm-draft-close > .mm-floating-dock-wrap {padding-inline:4px}
.miemie-pm .mm-modal-layer:has(> .mm-prompt-editor) {padding:0}
.miemie-pm .mm-editor-dialog.mm-prompt-editor {height:95%;width:95%;max-width:580px}
.miemie-pm .mm-prompt-editor .mm-floating-dock nav.mm-dock-tabs > button {padding-inline:9px}
.miemie-pm .mm-editor-sheet {display:flex;flex:1;flex-direction:column;min-height:0;overflow:hidden}
.miemie-pm .mm-prompt-editor .mm-editor-sheet > .mm-dialog-body {
  display:flex;
  flex-direction:column;
  margin-block:0;
  padding:8px 10px;
  gap:8px;
}
.miemie-pm .mm-prompt-editor[data-editor-tab=content] .mm-editor-sheet > .mm-dialog-body {
  padding-block-end: 6px !important;
  overflow:hidden;
}
.miemie-pm .mm-editor-content-page {display:flex;flex:1;flex-direction:column;gap:8px;min-height:0}
.miemie-pm .mm-editor-meta-row {display:grid;grid-template-columns:minmax(0,1fr) minmax(94px,29%);gap:7px}
.miemie-pm .mm-editor-meta-row .mm-field {position:relative;gap:0}
.miemie-pm .mm-editor-meta-row .mm-field > span {position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}
.miemie-pm .mm-editor-meta-row :is(input,button.mm-parameter-picker) {min-height:36px;padding-block:6px}
.miemie-pm .mm-editor-content-field {position:relative;display:flex;flex:1;min-height:0;flex-direction:column;gap:4px}
.miemie-pm .mm-editor-content-field > span {font-size:11px;color:var(--mm-muted)}
.miemie-pm .mm-editor-content-field .mm-editor-char-count {position:absolute;inset-block-start:0;inset-inline-end:2px}
.miemie-pm .mm-editor-content-field textarea {
  flex:1;
  min-height:0;
  resize:none;
  padding:8px 10px var(--mm-dock-reserve);
  background:#100d1d;
  font-size:16px;
  line-height:1.5;
  scroll-padding-block-end:var(--mm-dock-reserve);
}
/* The Hub's notification area animates companion panel height for 180ms.
   Do not interpolate keyboard insets twice or measure a half-restored panel
   when the player taps from title to body during keyboard dismissal. */
.miemie-pm:has(.mm-editor-dialog,.md-editor[open],.mt-prompt-dialog[open],.mm-tool-editor-layer:not([hidden]),[data-writing]) {
  transition-property:none!important;
}
/* A keyboard covers the page. Keep the textarea's border box and the dock
   in place, and give its text enough scroll range to clear the keyboard. */
.miemie-pm:has([data-writing]) {min-height:var(--mm-writing-height)}
.miemie-pm .mm-tool-editor-dialog[data-writing]:has(.mm-tool-tags-content) {height:var(--mm-writing-box-height)}
.miemie-pm #meeme-translation-embedded > section[data-writing] > .mt-body .mt-tab-content {
  margin-block-end:var(--mm-keyboard-cover,0px);
}
@media (pointer:coarse) {
  .miemie-pm #meeme-translation-embedded [data-prompts-pane] textarea {font-size:16px}
}
.miemie-pm .mm-parameters-dialog[data-writing] > .mm-capsule-scroll,
.miemie-pm .mm-prompt-editor[data-writing][data-editor-tab=advanced] > .mm-editor-sheet {
  margin-block-end:max(var(--mm-keyboard-cover,0px),var(--mm-dock-reserve) - 8px);
}
.miemie-pm .mm-parameters-dialog[data-writing] > .mm-capsule-scroll {
  padding-block-end:6px !important;
  scroll-padding-block-end:6px;
}
.miemie-pm .mm-prompt-editor[data-writing][data-editor-tab=content] .mm-editor-sheet[data-writing-pan] {
  overflow-y:auto;
  overscroll-behavior:contain;
}
/* A fitted layer has no native scroll boundary on iOS. Exclude vertical
   page panning there, leaving zoom, horizontal gestures and selection alone. */
.miemie-pm [data-writing] [data-writing-fit],
.miemie-pm [data-writing] .mm-editor-sheet[data-writing-fit] > .mm-dialog-body,
.mm-migration-child[data-writing] textarea[data-writing-fit] {
  touch-action:pan-x pinch-zoom;
}
.miemie-pm [data-writing] textarea,
.mm-migration-child[data-writing] textarea {
  overflow-y:auto;
  overscroll-behavior-y:none;
}
.miemie-pm .mm-prompt-editor[data-writing][data-editor-tab=advanced] .mm-dialog-body {
  padding-block-end:6px !important;scroll-padding-block-end:6px;
}
/* Only very short viewports or stacked fields need additional sheet scroll.
   An out-of-flow spacer doesn't take any of the textarea's flex space. */
.miemie-pm [data-writing] > [data-writing-pan] {position:relative}
.miemie-pm [data-writing] > [data-writing-pan]::after {
  content:"";position:absolute;top:100%;left:0;width:1px;height:var(--mm-keyboard-cover);pointer-events:none;
}
.miemie-pm .mm-editor-advanced-page .mm-advanced {border:0;background:none;padding:0}
.miemie-pm .mm-prompt-editor .mm-inline-error:empty {display:none}
.miemie-pm .mm-prompt-editor .mm-inline-error:not(:empty) {margin-bottom:var(--mm-dock-reserve)}

.miemie-pm .mm-tools-dialog .mm-tools-group {
  padding:11px 13px;
  border-color:#312945;
  border-radius:17px;
  background:linear-gradient(153deg,#1b152d,#151125);
}
.miemie-pm .mm-tools-dialog .mm-tools-group > h4 {padding:0;margin:0 0 6px;border:0;color:#d5c1ee;font-size:13px}
.miemie-pm .mm-tools-dialog .mm-engine-group {padding-block:13px 10px}
.miemie-pm .mm-tools-dialog .mm-tool-feature {padding-block:9px;margin-inline:0}
.miemie-pm .mm-tools-dialog .mm-tool-input-modes .mm-tool-choice-row {
  --mm-input-format-index:0;
  position:relative;
  grid-template-columns:repeat(3,minmax(0,1fr));
  align-items:stretch;
  padding:3px;
  gap:0;
  border:0;
  border-radius:999px;
  background:#0e0b1a;
}
.miemie-pm .mm-tools-dialog .mm-tool-input-modes .mm-tool-choice-row:has([value=pinyin]:checked) {--mm-input-format-index:1}
.miemie-pm .mm-tools-dialog .mm-tool-input-modes .mm-tool-choice-row:has([value=unicode]:checked) {--mm-input-format-index:2}
.miemie-pm .mm-tools-dialog .mm-tool-input-modes .mm-tool-choice-row::before {
  position:absolute;
  inset-block:3px;
  inset-inline-start:3px;
  width:calc((100% - 6px)/3);
  border-radius:999px;
  background:linear-gradient(180deg,#5e477d,#3d2d57);
  transform:translateX(calc(100% * var(--mm-input-format-index)));
  transition:transform .24s cubic-bezier(.2,.83,.26,1);
  content:'';
  pointer-events:none;
}
.miemie-pm .mm-tools-dialog .mm-tool-input-modes .mm-tool-choice-option {margin:0;border:0;background:none}
.miemie-pm .mm-tools-dialog .mm-tool-input-modes .mm-tool-choice-option span {
  border:0;
  border-radius:999px;
  min-height:35px;
  padding-inline:5px;
  box-shadow:none;
}
.miemie-pm .mm-tools-dialog .mm-tool-input-modes .mm-tool-choice-option input:checked + span {
  background:transparent;
  color:#f7edff;
}
.miemie-pm .mm-engine-list {display:grid}
.miemie-pm .mm-engine-row {
  display:flex;
  align-items:center;
  min-width:0;
  padding:11px 0;
  gap:10px;
  border-bottom:1px solid #332944;
}
.miemie-pm .mm-engine-row:last-child {border-bottom:0;padding-bottom:7px}
.miemie-pm .mm-engine-icon {
  display:grid;
  place-items:center;
  flex:0 0 33px;
  height:33px;
  border-radius:9px;
  background:linear-gradient(150deg,#463466,#302149);
  box-shadow:inset 0 1px 1px #b6a2df55;
  color:#e1cfff;
}
.miemie-pm .mm-engine-icon svg {width:17px;height:17px}
.miemie-pm .mm-engine-copy {flex:1;min-width:0;display:grid;gap:2px}
.miemie-pm .mm-engine-copy h5 {font-size:14px;line-height:1.3;margin:0;overflow-wrap:anywhere}
.miemie-pm .mm-engine-copy .mm-hint {font-size:11px;line-height:1.45;color:#ac9bbf}
.miemie-pm :is(.mm-engine-row,.mm-retry-mode) .mm-button.mm-engine-edit {
  width:33px;
  min-width:33px;
  min-height:33px;
  padding:0;
  border:1px solid #574965;
  border-radius:50%;
  background:#251d36;
  color:#ddc9f5;
}
.miemie-pm :is(.mm-engine-row,.mm-retry-mode) .mm-button.mm-engine-edit:hover:not(:disabled) {background:#362845;border-color:#7b6592}
.miemie-pm .mm-engine-row .mm-launcher-mode-switch {flex:none}
.miemie-pm .mm-engine-track {
  position:relative;
  display:block;
  width:44px;
  height:26px;
  border-radius:999px;
  background:#41384d;
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.12);
}
.miemie-pm .mm-engine-track::after {
  content:'';
  position:absolute;
  width:20px;
  height:20px;
  top:3px;
  left:3px;
  border-radius:50%;
  background:#bcb0c6;
  box-shadow:0 2px 3px #0003;
  transition:transform .16s ease,background-color .16s ease;
}
.miemie-pm .mm-engine-row .mm-launcher-mode-switch[aria-checked=true] .mm-launcher-mode-track {
  background:linear-gradient(140deg,#a678ff,#7549e7);
  border-color:#c39fff;
}
.miemie-pm .mm-engine-row .mm-launcher-mode-switch[aria-checked=true] .mm-launcher-mode-track::after {background:#fbf5ff}

.miemie-pm .mm-workflow-layer[data-workflow=director] .mm-capsule-surface {--mm-dock-accent:#418ed7;--mm-dock-accent-end:#285892}
.miemie-pm .mm-workflow-layer[data-workflow=polisher] .mm-capsule-surface {--mm-dock-accent:#ce5c9f;--mm-dock-accent-end:#8c3c76}
.miemie-pm .mm-workflow-layer .mm-capsule-surface > .mm-floating-dock-wrap {z-index:4}
.miemie-pm .mm-workflow-layer form.mm-capsule-surface {position:relative}

/* Workflow prompt editors share the preset editor's floating actions and text insets. */
.miemie-pm :is(#meeme-story-director-embedded .md-editor,#meeme-translation-embedded .mt-prompt-dialog) {
  width:95%;height:95%;max-width:580px;max-height:95%;
}
.miemie-pm :is(#meeme-story-director-embedded .md-editor .sp-editor-body,#meeme-translation-embedded .mt-prompt-dialog .mt-editor-body) {
  gap:8px;padding:8px 10px;padding-block-end:6px !important;
  scroll-padding-block-end:6px;
}
.miemie-pm #meeme-translation-embedded .mt-editor-meta {
  display:grid;grid-template-columns:minmax(0,1fr) minmax(94px,29%);gap:7px;
}
.miemie-pm :is(#meeme-story-director-embedded .md-editor,#meeme-translation-embedded .mt-editor-body) :is(label,.mt-editor-mode) {
  margin:0;min-width:0;font-size:12px;
}
.miemie-pm :is(#meeme-story-director-embedded .md-editor,#meeme-translation-embedded .mt-editor-body) input:not([type=checkbox]) {
  min-height:36px;margin-top:4px;padding:6px 10px;
}
.miemie-pm :is(#meeme-story-director-embedded .md-editor .md-editor-content,#meeme-translation-embedded .mt-editor-body .mt-editor-rules) {
  flex:1 0 auto;margin:0;gap:4px;font-size:11px;color:var(--mm-muted);
}
.miemie-pm :is(#meeme-story-director-embedded .md-editor-content,#meeme-translation-embedded .mt-editor-rules) textarea {
  flex:1;margin:0;min-height:calc(var(--mm-dock-reserve) + 2lh);resize:none;
  padding:8px 10px var(--mm-dock-reserve);scroll-padding-block-end:var(--mm-dock-reserve);
  font-size:16px;line-height:1.5;
}
.miemie-pm [data-writing] textarea[data-writing-inset],
.mm-migration-child[data-writing] textarea[data-writing-inset] {
  box-sizing:border-box;
  min-height:var(--mm-text-height) !important;
  max-height:var(--mm-text-height) !important;
  padding-block-end:var(--mm-text-inset) !important;
  scroll-padding-block-end:var(--mm-text-inset);
}
@media(max-width:370px) {
  .mm-capsule-surface .mm-floating-dock .mm-dock-fixed > :is(button,a),
  .mm-capsule-surface .mm-floating-dock nav.mm-dock-tabs > button {padding-inline:8px;font-size:12px}
  .miemie-pm .mm-prompt-editor .mm-floating-dock :is(.mm-dock-fixed, .mm-dock-tabs) > button {padding-inline:6px;gap:3px;font-size:12px}
  .miemie-pm .mm-prompt-editor .mm-floating-dock button svg {width:13px;height:13px}
  .miemie-pm .mm-engine-row {gap:6px}
  .miemie-pm .mm-engine-icon {flex-basis:28px;height:28px}
  .miemie-pm .mm-engine-copy h5 {font-size:13px}
  .miemie-pm :is(.mm-engine-row,.mm-retry-mode) .mm-button.mm-engine-edit {width:30px;min-width:30px;min-height:30px}
}
@supports not ((-webkit-backdrop-filter:blur(1px)) or (backdrop-filter:blur(1px))) {
  .mm-capsule-surface .mm-floating-dock {background:#1d182b}
}
`;
