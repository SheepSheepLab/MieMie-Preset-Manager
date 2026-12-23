// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

export const replyNoticeProblemRecordStyles = `
.mm-reply-problem-record strong { color:var(--mm-notice-text);font-size:12px;font-weight:650;overflow-wrap:anywhere; }
.mm-reply-problem-record p { margin:2px 0 0;color:var(--mm-notice-muted);font-size:11px;overflow-wrap:anywhere; }
.mm-reply-problem-record p[hidden] { display:none; }
`;

export const replyNoticeGroupStyles = `
.mm-reply-card {
  --mm-reply-accent:#8b75d6;--mm-reply-text:#f4f1fa;--mm-reply-body:#d8d1ea;
  --mm-reply-muted:#b9adc9;--mm-reply-edge:#b9a6f632;--mm-reply-surface:#1a1426;
  box-sizing:border-box;color:var(--mm-reply-body);color-scheme:dark;text-align:start;
  font:400 12px/1.45 system-ui,-apple-system,"PingFang SC","Noto Sans SC",sans-serif;
  font-variant-numeric:tabular-nums;text-shadow:none;letter-spacing:normal;
}
.mm-reply-card {
  min-width:0;max-width:100%;position:relative;
}
.mm-reply-card * { box-sizing:border-box; }
.mm-reply-card [hidden] { display:none!important; }
.mm-reply-title { color:var(--mm-reply-text);font-size:13px;font-weight:600; }
.mm-reply-muted { color:var(--mm-reply-muted);font-size:11px; }
/* Also included in the Hub custom renderer's isolated stylesheet. */
.mm-reply-reading {
  box-sizing:border-box;position:relative;display:grid;align-content:center;height:52px;
  padding:0 12px 4px;min-width:0;overflow:hidden;color:#f3f0fa;
  text-align:start;font:500 11px/1.3 system-ui,-apple-system,"PingFang SC","Noto Sans SC",sans-serif;
  font-variant-numeric:tabular-nums;text-shadow:none;
}
.mm-reply-reading:not([data-progress]):has(.mm-reply-reading-summary) { align-content:center;gap:3px;padding-bottom:0; }
.mm-reply-reading :is(.mm-reply-reading-top,.mm-reply-reading-bottom) { display:flex;align-items:center;gap:8px;min-width:0; }
.mm-reply-reading-icon { width:19px;height:19px;flex:none;object-fit:contain;border-radius:50%; }
.mm-reply-reading-title { min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:600; }
.mm-reply-reading-time { flex:none;margin-inline-start:auto;white-space:nowrap;color:#b8b0c8; }
.mm-reply-reading-time:empty { display:none; }
.mm-reply-reading-summary { margin:0;font-size:11px;color:#b8b0c8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis; }
.mm-reply-reading-summary[data-warning] { color:#f8a5b0; }
.mm-reply-reading[data-progress] {
  --mm-reply-terminal-age:0ms;
  display:flex;align-items:center;gap:10px;padding:9px 14px 9px 10px;border:1px solid transparent;
  border-radius:26px;isolation:isolate;
}
.mm-reply-reading[data-progress] .mm-reply-reading-icon {
  box-sizing:border-box;width:32px;height:32px;object-fit:cover;border:1px solid #d6c8f547;background:#251f36;
}
.mm-reply-reading-body { display:grid;align-content:center;gap:7px;flex:1;height:32px;min-width:0; }
.mm-reply-reading[data-progress] .mm-reply-reading-top { align-items:baseline;justify-content:space-between;line-height:1.2; }
.mm-reply-reading-titles,.mm-reply-reading-meta { display:grid;min-width:0;align-items:center; }
.mm-reply-reading-titles > *,.mm-reply-reading-meta > * { grid-area:1/1; }
.mm-reply-reading-meta { flex:none;justify-items:end;color:#b8b0c8;font-size:12px;white-space:nowrap; }
.mm-reply-reading-meta .mm-reply-reading-time { color:inherit; }
.mm-reply-reading[data-retry] .mm-reply-reading-running { color:#d6bc8b; }
.mm-reply-reading[data-progress] :is(.mm-reply-reading-title,.mm-reply-terminal-title) {
  min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px;font-weight:600;
}
.mm-reply-reading-effect { position:absolute;z-index:-1;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none; }
.mm-reply-reading-effect::before,.mm-reply-reading-effect::after {
  content:"";position:absolute;inset:0;border-radius:inherit;opacity:0;
}
.mm-reply-reading-effect::before { background:linear-gradient(108deg,transparent 25%,#71e1b813 40%,#adf8d657 52%,#71e1b810 65%,transparent 79%); }
.mm-reply-reading-effect::after { box-shadow:inset 0 0 0 1px #4edba36b,inset 0 0 18px #4edba31e; }
.mm-reply-progress { flex:1;min-width:20px;height:3px;overflow:hidden;border-radius:99px;background:#2c2540; }
.mm-reply-fill {
  position:relative;display:block;width:var(--mm-reply-fill,0%);height:100%;border-radius:inherit;
  transition:width 450ms cubic-bezier(.22,1,.36,1);
}
.mm-reply-fill::before {
  content:"";position:absolute;inset:0;border-radius:inherit;background:linear-gradient(90deg,#8b72e8,#d9a85b);
}
.mm-reply-progress[data-overrun] .mm-reply-fill::after {
  content:"";position:absolute;inset-block:0;inset-inline-end:0;width:12px;
  background:linear-gradient(90deg,transparent,#fff5d6b8);
}
.mm-reply-terminal-title,.mm-reply-terminal-detail,.mm-reply-reading-check { visibility:hidden; }
.mm-reply-reading-check { position:relative;box-sizing:border-box;width:14px;height:14px; }
.mm-reply-reading-check::after {
  content:"";position:absolute;top:1px;left:4px;width:5px;height:9px;
  border:solid #34d399;border-width:0 2px 2px 0;transform:rotate(42deg);
}
.mm-reply-reading[data-terminal] .mm-reply-fill { transition:none; }
.mm-reply-reading[data-terminal] .mm-reply-fill::before {
  animation:mm-reply-gradient-out 200ms ease-out calc(0ms - var(--mm-reply-terminal-age)) both;
}
.mm-reply-reading[data-complete] .mm-reply-fill {
  width:100%;background:#34d399;
  animation:mm-reply-finish-fill 280ms cubic-bezier(.22,1,.36,1) calc(0ms - var(--mm-reply-terminal-age)) both;
}
.mm-reply-reading[data-complete] .mm-reply-fill::before { animation-duration:240ms;animation-delay:calc(40ms - var(--mm-reply-terminal-age)); }
.mm-reply-reading[data-failed] .mm-reply-fill { background:#ec638f; }
.mm-reply-reading[data-canceled] .mm-reply-fill { background:#777084; }
.mm-reply-reading[data-canceled] :is(.mm-reply-reading-icon,.mm-reply-reading-top) {
  animation:mm-reply-dim 220ms ease-out calc(0ms - var(--mm-reply-terminal-age)) both;
}
.mm-reply-reading:is([data-complete],[data-failed]) :is(.mm-reply-reading-title,.mm-reply-reading-running) {
  animation:mm-reply-text-out 110ms ease-in calc(80ms - var(--mm-reply-terminal-age)) forwards;
}
.mm-reply-reading:is([data-complete],[data-failed]) .mm-reply-terminal-title,
.mm-reply-reading[data-failed] .mm-reply-terminal-detail {
  animation:mm-reply-text-in 160ms ease-out calc(200ms - var(--mm-reply-terminal-age)) forwards;
}
.mm-reply-reading[data-failed] :is(.mm-reply-terminal-title,.mm-reply-terminal-detail) { color:#f8a5b0;animation-duration:180ms; }
.mm-reply-reading[data-complete] .mm-reply-reading-check {
  animation:mm-reply-check-in 200ms cubic-bezier(.22,1,.36,1) calc(200ms - var(--mm-reply-terminal-age)) forwards;
}
.mm-reply-reading[data-complete] .mm-reply-reading-effect::before {
  animation:mm-reply-sweep 640ms cubic-bezier(.33,.15,.67,.85) calc(220ms - var(--mm-reply-terminal-age)) both;
}
.mm-reply-reading[data-complete] .mm-reply-reading-effect::after {
  animation:mm-reply-rim 960ms ease-out calc(200ms - var(--mm-reply-terminal-age)) both;
}
@keyframes mm-reply-finish-fill { from {width:var(--mm-reply-fill)} to {width:100%} }
@keyframes mm-reply-gradient-out { to {opacity:0} }
@keyframes mm-reply-dim { to {opacity:.5} }
@keyframes mm-reply-text-out {
  0% { opacity:1;visibility:visible; }
  99% { opacity:0;visibility:visible; }
  100% { opacity:0;visibility:hidden; }
}
@keyframes mm-reply-text-in { from {opacity:0;visibility:visible} to {opacity:1;visibility:visible} }
@keyframes mm-reply-check-in { from {opacity:0;visibility:visible;transform:scale(.76)} to {opacity:1;visibility:visible;transform:scale(1)} }
@keyframes mm-reply-sweep {
  0% {opacity:0;transform:translateX(-84%)}
  38%,62% {opacity:1}
  100% {opacity:0;transform:translateX(84%)}
}
@keyframes mm-reply-rim { 0% {opacity:0} 28% {opacity:1} 100% {opacity:.48} }
@media(max-width:360px) {
  .mm-reply-reading[data-progress] { padding-inline:9px 11px;gap:8px; }
  .mm-reply-reading[data-progress] :is(.mm-reply-reading-title,.mm-reply-terminal-title) { font-size:13px; }
  .mm-reply-reading-meta { font-size:11px; }
}
.mm-reply-request-header { display:flex;align-items:center;justify-content:space-between;gap:8px; }
.mm-reply-channels,.mm-reply-chips { list-style:none;margin:0;padding:0;min-width:0; }
.mm-reply-section-title { margin:0;padding:4px 0;color:#b9adc9;font-weight:600;font-size:12px; }
.mm-reply-channel { min-width:0;margin:0;padding-block:7px;line-height:16px; }
.mm-reply-channel + .mm-reply-channel,.mm-reply-preset-tools,.mm-reply-controls { border-top:1px solid #2d2642; }
.mm-reply-channel {
  display:grid;grid-template-columns:72px minmax(0,1fr) auto;
  grid-template-areas:"channel facts meta";gap:3px 8px;align-items:baseline;
}
.mm-reply-channel-name { color:#f3f0fa;font-size:12px;font-weight:600;line-height:18px; }
.mm-reply-channel-name { grid-area:channel;white-space:nowrap; }
.mm-reply-channel-facts { grid-area:facts;display:flex;gap:6px;min-width:0;color:#b9adc9;font-size:12px;white-space:nowrap; }
.mm-reply-line { min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis; }
.mm-reply-channel-meta { display:flex;grid-area:meta;gap:4px;justify-self:end;white-space:nowrap;color:#b9adc9; }
.mm-reply-channel-meta span:not([hidden]) + .mm-reply-channel-http::before,
.mm-reply-channel-time:not([hidden])::before { content:"·";margin-inline-end:4px; }
.mm-reply-channel-http { font-size:11px; }
.mm-reply-channel-problem { grid-column:1/-1;margin:1px 0 0;color:#f3c0cb;font-size:12px;line-height:1.45;overflow-wrap:anywhere; }
.mm-reply-channel:has(.mm-reply-channel-status[data-status=running]) .mm-reply-channel-problem { color:#ead099; }
.mm-reply-measure { white-space:nowrap;font-size:11px;line-height:16px; }
.mm-reply-measure strong { font-size:inherit;font-weight:600;font-variant-numeric:tabular-nums; }
.mm-reply-badge { color:var(--mm-reply-muted);font-size:11px;line-height:16px;text-align:end;overflow-wrap:anywhere; }
.mm-reply-badge::before {
  content:"";display:inline-block;width:5px;height:5px;margin-inline-end:4px;
  border-radius:50%;background:currentColor;vertical-align:.12em;
}
.mm-reply-badge[data-status=running] { color:#e8bb70; }
.mm-reply-badge:is([data-status=complete],[data-status=applied]) { color:#9ddbb9; }
.mm-reply-badge:is([data-status=warning],[data-status=pending]) { color:#e8bb70; }
.mm-reply-badge[data-status=error] { color:#ff9fb3; }
.mm-reply-preset-tools { padding:6px 0 8px; }
.mm-reply-chips { display:flex;flex-wrap:wrap;gap:5px; }
.mm-reply-chips .mm-reply-chip {
  --chip:#c3a8f4;display:flex;align-items:center;justify-content:center;flex:1 0 min(108px,100%);
  min-inline-size:max-content;min-block-size:25px;padding:0 4px;
  border-radius:7px;border:1px solid color-mix(in srgb,var(--chip) 30%,transparent);
  color:var(--chip);background:color-mix(in srgb,var(--chip) 12%,transparent);
  font-size:11px;font-weight:500;line-height:16px;white-space:nowrap;
}
.mm-reply-chip-name::before {
  content:"";display:inline-block;width:5px;height:5px;margin-inline-end:4px;
  border-radius:50%;background:currentColor;vertical-align:.12em;box-shadow:0 0 4px currentColor;
}
.mm-reply-chip-state { color:#d8d1ea; }
.mm-reply-chip-state::before { content:"·";margin-inline:4px; }
.mm-reply-chip[data-status=applied] .mm-reply-chip-state { color:#9ddbb9; }
.mm-reply-chip[data-status=warning] .mm-reply-chip-state { color:#ead099; }
.mm-reply-chip-detail { margin:5px 0 0;color:#ead099;font-size:11px;line-height:1.4;overflow-wrap:anywhere; }
.mm-reply-chip[data-feature=affinity] { --chip:#f28fb1; }
.mm-reply-chip[data-feature=status] { --chip:#6fd0e8; }
.mm-reply-chip[data-feature=worldReport] { --chip:#e8b866; }
@media(max-width:480px) {
  .mm-reply-channel { grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"channel meta" "facts facts"; }
}
.mm-reply-controls { padding-top:7px;margin-top:5px; }
.mm-reply-controls { display:grid;gap:7px; }
.mm-reply-dashboard .mm-reply-controls { grid-template-columns:minmax(90px,.85fr) minmax(0,2fr); }
.mm-reply-dashboard .mm-reply-control-hint { grid-column:1/-1; }
.mm-reply-pair { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px; }
.mm-reply-card .mm-reply-button {
  appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:0;min-height:33px;
  box-sizing:border-box;margin:0;padding:4px 7px;border:1px solid var(--mm-reply-edge);border-radius:8px;
  background:#b995ff1a;color:var(--mm-reply-text);font:inherit;font-weight:550;cursor:pointer;
  white-space:normal;box-shadow:none;text-shadow:none;letter-spacing:normal;text-transform:none;
}
.mm-reply-card .mm-reply-button svg { inline-size:14px;block-size:14px;flex:none; }
.mm-reply-card .mm-reply-button:disabled {
  opacity:.42;border-color:rgba(255,255,255,.08);cursor:default;
}
.mm-reply-card .mm-reply-button:not(:disabled):hover:hover {
  border-color:#f472b692;background:#f472b621;
}
.mm-reply-card .mm-reply-button:focus-visible {
  outline:2px solid #d9c3ff;outline-offset:-2px;
}
.mm-reply-card .mm-reply-switch {
  justify-content:space-between;min-height:26px;padding:0 2px;background:none;border-color:transparent;
}
.mm-reply-switch-rail {
  flex:0 0 29px;width:29px;height:16px;padding:2px;border:1px solid #b9a6f668;border-radius:15px;
  background:#b9a6f622;color:#c1aedc;
}
.mm-reply-switch-rail::before {
  content:"";display:block;width:10px;height:10px;border-radius:50%;background:currentColor;
  transition:transform 180ms cubic-bezier(.22,1,.36,1),color 180ms ease-out;
}
.mm-reply-switch[aria-checked=true] .mm-reply-switch-rail { background:#e575b766;border-color:#f59acdba;color:#fce7f6; }
.mm-reply-switch[aria-checked=true] .mm-reply-switch-rail::before { transform:translateX(13px); }
.mm-reply-control-hint { padding-inline:2px; }
.mm-reply-request-header .mm-reply-button { color:#ffdde6;border-color:#f472b64d;background:#f472b616; }
@media(max-width:479px) {
  .mm-reply-card .mm-reply-button { min-height:44px; }
  .mm-reply-dashboard .mm-reply-controls { grid-template-columns:minmax(0,1fr); }
}
@media(prefers-reduced-motion:reduce) {
  .mm-reply-card,.mm-reply-switch-rail::before {
    animation:none!important;transition:opacity 120ms ease!important;
  }
  .mm-reply-reading[data-progress] .mm-reply-fill { animation:none;transition:none; }
  .mm-reply-reading[data-terminal] .mm-reply-fill::before { animation:none;opacity:0; }
  .mm-reply-reading[data-canceled] :is(.mm-reply-reading-icon,.mm-reply-reading-top) { animation-duration:140ms; }
  .mm-reply-reading:is([data-complete],[data-failed]) :is(.mm-reply-reading-title,.mm-reply-reading-running) { animation:none;visibility:hidden; }
  .mm-reply-reading:is([data-complete],[data-failed]) .mm-reply-terminal-title,
  .mm-reply-reading[data-failed] .mm-reply-terminal-detail,
  .mm-reply-reading[data-complete] .mm-reply-reading-check {
    animation:mm-reply-text-in 120ms linear calc(20ms - var(--mm-reply-terminal-age)) forwards;
  }
  .mm-reply-reading[data-complete] .mm-reply-reading-effect::before { animation:none; }
  .mm-reply-reading[data-complete] .mm-reply-reading-effect::after { animation-duration:120ms; }
}
`;

export const replyNoticeStyles = `
.mm-reply-standalone-anchor {
  --mm-reply-anchor-top:calc(max(var(--mm-reply-top,40px),env(safe-area-inset-top,0px)) + var(--mm-reply-toast-offset,0px));
  --mm-reply-complete-hold:1280ms;--mm-reply-cancel-hold:220ms;--mm-reply-exit-duration:220ms;
  position:fixed;z-index:2147482999;left:50%;transform:translateX(-50%);
  top:var(--mm-reply-anchor-top);width:min(360px,var(--mm-reply-width,calc(100vw - 24px)));
  margin:0;padding:0;border:0;border-inline-start:2px solid #e8bb70;border-radius:18px;
  color-scheme:dark;background:#161122;color:#f3effa;box-shadow:0 8px 24px #06040c7a;
  animation:mm-reply-capsule-in 220ms cubic-bezier(.22,1,.36,1) both;
}
.mm-reply-standalone-anchor:has(.mm-reply-reading[data-progress]) { border-inline-start:0;border-radius:26px; }
.mm-reply-standalone-anchor[data-progress-exit] {
  animation:mm-reply-capsule-out var(--mm-reply-exit-duration) cubic-bezier(.4,0,.2,1) var(--mm-reply-local-exit) forwards;
}
.mm-reply-standalone-anchor:has(.mm-reply-capsule-state[aria-expanded=true]) {
  z-index:2147483001;width:min(400px,var(--mm-reply-width,calc(100vw - 24px)));
}
.mm-reply-standalone-anchor[popover] { inset:auto;top:var(--mm-reply-anchor-top);overflow:visible; }
.mm-reply-standalone-anchor[popover]::backdrop { display:none; }
.mm-reply-standalone-anchor .mm-reply-capsule-state {
  position:relative;display:block;width:100%;height:52px;margin:0;padding:0;border:0;border-radius:16px;
  background:transparent;color:inherit;cursor:pointer;touch-action:manipulation;
}
.mm-reply-standalone-anchor .mm-reply-capsule-state:focus-visible { outline:2px solid #e8bb70;outline-offset:-3px; }
/* The status row and shortcuts reserve space together. Diagnostics scroll below. */
.mm-reply-capsule-compact:has(.mm-reply-capsule-shortcuts:not([hidden])) .mm-reply-reading { padding-inline-end:26px; }
.mm-reply-capsule-compact:has(.mm-reply-capsule-shortcuts:not([hidden])) .mm-reply-reading[data-progress] .mm-reply-reading-bottom { margin-inline-end:-12px; }
.mm-reply-capsule-compact:has(.mm-reply-capsule-shortcuts:not([hidden])) .mm-reply-capsule-state::after {
  content:"";position:absolute;inset-inline-end:12px;inset-block-start:15px;width:6px;height:6px;
  border:solid #b8b0c8;border-width:0 1px 1px 0;transform:rotate(45deg);pointer-events:none;
}
.mm-reply-capsule-compact .mm-reply-capsule-state[aria-expanded=true]::after { transform:rotate(225deg); }
.mm-reply-capsule-shortcuts .mm-reply-controls {
  grid-template-columns:minmax(90px,1.05fr) minmax(0,2fr);align-items:stretch;gap:8px;
  padding:7px 10px 8px;margin:0;
}
.mm-reply-capsule-shortcuts .mm-reply-button { min-height:33px;line-height:1.25;padding-inline:5px; }
.mm-reply-capsule-shortcuts .mm-reply-switch { justify-content:center;padding-inline:2px;gap:4px; }
.mm-reply-capsule-shortcuts .mm-reply-control-hint { grid-column:1/-1; }
.mm-reply-capsule-shortcuts .mm-reply-button:active:not(:disabled) { background:#f472b632; }
@media(pointer:coarse),(max-width:479px) {
  .mm-reply-capsule-shortcuts .mm-reply-button { min-height:44px;min-width:44px; }
}
.mm-reply-capsule-details {
  max-height:max(0px,min(calc(320px - var(--mm-reply-compact-height,52px)),
    calc(var(--mm-reply-viewport-bottom,100dvh) - var(--mm-reply-anchor-top) - var(--mm-reply-compact-height,52px) - 12px - env(safe-area-inset-bottom,0px))));
  display:flex;flex-direction:column;min-height:0;
  border-top:1px solid #2d2642;animation:mm-reply-capsule-in 180ms ease-out both;
}
.mm-reply-capsule-apps {
  min-height:0;max-height:320px;overflow:auto;overscroll-behavior:contain;
  padding:6px calc(11px + var(--mm-reply-dock-right,0px)) 10px calc(11px + var(--mm-reply-dock-left,0px));scrollbar-width:thin;
}
.mm-reply-capsule-state[aria-expanded=true] .mm-reply-reading-bottom { display:none; }
.mm-reply-capsule-details .mm-reply-result-summary { color:#e7c9cd;margin:0 0 4px; }
.mm-reply-capsule-apps > .mm-reply-button,.mm-reply-history { margin-top:8px; }
.mm-reply-history-label { cursor:pointer;color:#b8b0c8;padding:4px 0; }
.mm-reply-history-list { margin:2px 0 0;padding-inline-start:16px;color:#b8b0c8; }
.mm-reply-history-row { padding:4px 0; }
.mm-reply-announcement { position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden;white-space:nowrap; }
@keyframes mm-reply-capsule-in { from {opacity:0} to {opacity:1} }
@keyframes mm-reply-capsule-out { to {opacity:0;translate:0 -4px;scale:.985} }
@keyframes mm-reply-fade-out { to {opacity:0} }
@media(prefers-reduced-motion:reduce) {
  .mm-reply-standalone-anchor,.mm-reply-capsule-details { animation:none; }
  .mm-reply-standalone-anchor {
    --mm-reply-complete-hold:1020ms;--mm-reply-cancel-hold:140ms;--mm-reply-exit-duration:120ms;
  }
  .mm-reply-standalone-anchor[data-progress-exit] {
    animation:mm-reply-fade-out var(--mm-reply-exit-duration) linear var(--mm-reply-local-exit) forwards!important;
  }
}
`;
