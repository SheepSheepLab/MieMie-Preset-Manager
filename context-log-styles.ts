// SPDX-License-Identifier: GPL-3.0-or-later
export const contextLogStyles = `
/* Keep the original capsule face and 44px hit targets. Fit the extra stop
   against the panel, not the viewport of the outer tavern. */
.miemie-pm .mm-usage-dialog>.mm-floating-dock-wrap {container-type:inline-size}
.miemie-pm .mm-usage-dialog[data-journal] .mm-usage-status {display:none}
@container (max-width:402px) {
  .miemie-pm .mm-usage-dialog .mm-floating-dock {--mm-dock-face-gap:3px}
  .miemie-pm .mm-usage-dialog .mm-floating-dock :is(.mm-dock-fixed,nav.mm-dock-tabs)>button {
    padding-inline:7px;min-inline-size:0;font-size:12px;gap:4px;
  }
}
@container (max-width:337px) {
  .miemie-pm .mm-usage-dialog .mm-floating-dock {--mm-dock-face-gap:2px;gap:3px}
  .miemie-pm .mm-usage-dialog .mm-dock-tab-rail {padding-inline-start:3px}
  .miemie-pm .mm-usage-dialog .mm-floating-dock :is(.mm-dock-fixed,nav.mm-dock-tabs)>button {
    padding-inline:5px;font-size:11.5px;gap:3px;
  }
  .miemie-pm .mm-usage-dialog .mm-floating-dock button svg {width:14px;height:14px}
}
@container (max-width:290px) {
  .miemie-pm .mm-usage-dialog .mm-floating-dock .mm-dock-fixed>button.mm-dock-back {
    font-size:0;gap:0;min-inline-size:35px;
  }
  .miemie-pm .mm-usage-dialog .mm-floating-dock nav.mm-dock-tabs>button {
    font-size:11px;padding-inline:4px;
  }
}
.miemie-pm .mm-log-page {padding:2px 1px;--log-faint:#a69dbe}
.miemie-pm .mm-log-list-head {display:flex;align-items:center;justify-content:space-between;gap:6px;padding:1px 2px 12px}
.miemie-pm .mm-log-list-name {font-size:15px;font-weight:690;color:#f3edff}
.miemie-pm .mm-log-local,.miemie-pm .mm-log-number,.miemie-pm .mm-log-kind {
  display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border:1px solid #b99aff35;
  background:#af83ff12;border-radius:99px;font:600 10.5px/1.28 system-ui;color:#cbb8ff;white-space:nowrap;
}
.miemie-pm .mm-log-local:before {content:'';width:5px;height:5px;background:#c2aaff;box-shadow:0 0 7px #ac7effbd;border-radius:50%}
.miemie-pm .mm-log-rows {position:relative;display:grid;grid-template-columns:minmax(0,1fr);gap:9px}
.miemie-pm .mm-log-rows:has(.mm-log-round) {padding-left:18px}
.miemie-pm .mm-log-rows:has(.mm-log-round)::before {
  content:'';position:absolute;top:0;bottom:0;left:5px;width:1px;
  background:linear-gradient(transparent,#ae8deb70 10%,#977dc148 89%,transparent);
}
.miemie-pm button.mm-log-round {
  --mm-panel:#1c162d;position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto auto;
  align-items:center;gap:6px 10px;min-height:70px;padding:12px 13px 12px 15px;
  color:#ece7fa;text-align:left;border:1px solid #b79adb38;border-radius:15px;
  background:linear-gradient(120deg,#211a33,#161323);box-shadow:inset 0 1px 0 #ffffff08;
  transition:border-color .16s,background-color .16s;
}
.miemie-pm .mm-log-rows .mm-log-round:before {
  content:'';position:absolute;left:-13.5px;top:50%;transform:translate(-50%,-50%);
  width:6px;height:6px;border-radius:50%;background:#786799;box-shadow:0 0 0 3px #151124;
}
.miemie-pm button.mm-log-round:first-child {border-color:#bf9fff70;background:linear-gradient(112deg,#35265a,#211834)}
.miemie-pm .mm-log-rows .mm-log-round:first-child:before {
  width:8px;height:8px;background:#c4a8ff;box-shadow:0 0 0 3px #291d42,0 0 13px #b084faab;
}
.miemie-pm .mm-log-title {font:600 13.5px/1.45 system-ui;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.miemie-pm .mm-log-round .mm-log-total {
  font:650 11px/17px system-ui;font-variant-numeric:tabular-nums;white-space:nowrap;
  border-radius:999px;padding:0 8px;color:#91e9df;border:1px solid #81e9db40;background:#65e5d710;
}
.miemie-pm .mm-log-meta {grid-column:1/3;display:flex;flex-wrap:wrap;gap:4px 7px;align-items:center;font:500 11px/1.5 system-ui;color:#b9b0d1}
.miemie-pm .mm-log-time {white-space:pre;font-variant-numeric:tabular-nums}
.miemie-pm .mm-log-meta :is(.mm-log-number,.mm-log-kind){font-size:10px;padding:1px 6px}
.miemie-pm .mm-log-meta .mm-log-number {background:#6acafc10;color:#9bdcff;border-color:#6acafc40}
.miemie-pm .mm-log-round>svg {grid-area:1/3/3/4;transform:rotate(-90deg);width:16px;height:16px;color:#bda9e0}
@container (max-width:315px) {
  .miemie-pm button.mm-log-round{column-gap:6px;padding-inline:12px 10px}
  .miemie-pm .mm-log-meta{column-gap:4px}
  .miemie-pm .mm-log-meta :is(.mm-log-number,.mm-log-kind){padding-inline:4px}
  .miemie-pm .mm-log-meta:has(.mm-log-number) .mm-log-time-edge{display:none}
}
.miemie-pm .mm-log-page .mm-log-note {margin:12px 4px 2px;color:var(--log-faint);font:500 11px/1.6 system-ui}
.miemie-pm .mm-log-empty {display:grid;justify-items:center;align-content:center;text-align:center;
  padding:28px 16px;border:1px solid #b493ef37;border-radius:17px;
  background:radial-gradient(65% 80% at 50% 14%,#7a42ff22,transparent),#c8aff905;}
.miemie-pm .mm-log-empty>svg {width:41px;height:41px;padding:9px;border-radius:14px;
  color:#ceb6fd;background:#c29aff17;border:1px solid #c29aff49;margin-bottom:11px}
.miemie-pm .mm-log-empty-title {font-size:14px;font-weight:650}
.miemie-pm .mm-log-empty-text {margin-top:6px;color:#b8adcf;font:400 12px/1.65 system-ui}
.miemie-pm .mm-log-empty .mm-log-empty-text {max-width:22em}

.miemie-pm .mm-modal-layer.mm-log-layer {z-index:7;padding:0}
.miemie-pm .mm-log-layer[data-parameter-motion]>.mm-log-dialog {z-index:2}
.miemie-pm .mm-log-return {position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}
.miemie-pm .mm-log-return .mm-log-round {max-width:none;flex:none;transition:none}
.miemie-pm .mm-dialog.mm-log-dialog {
  container-type:inline-size;position:relative;isolation:isolate;
  width:90.25%;height:90.25%;border:1px solid #c9acff56;border-radius:19px;
  background:radial-gradient(90% 38% at 58% -10%,#7c5be025,transparent 80%),#100d1e;
  box-shadow:0 22px 58px #0009,inset 0 1px 0 #fff1;font-variant-numeric:tabular-nums;
}
.miemie-pm .mm-log-dialog :is(.mm-log-scroll,.mm-log-search) * {text-shadow:none}
.miemie-pm .mm-log-dialog>.mm-dialog-head.mm-preset-dialog-head {--mm-tool-chrome-line:#c4aaff24;background:#171329bd}
.miemie-pm .mm-log-dialog .mm-preset-dialog-copy {
  grid-template-columns:minmax(0,max-content) auto;align-items:center;justify-content:start;column-gap:5px;
}
.miemie-pm .mm-log-dialog>.mm-dialog-head h3 {grid-column:1/-1}
.miemie-pm .mm-log-dialog>.mm-dialog-head .mm-preset-dialog-name {grid-area:2/1;min-width:0}
.miemie-pm .mm-log-dialog button.mm-log-total {
  grid-area:2/2;appearance:none;border:0;background:none;padding:6px 0;margin-block:-6px;
  color:#80e7da;white-space:nowrap;font:650 10.5px/1.35 system-ui;font-variant-numeric:tabular-nums;
}
.miemie-pm .mm-log-dialog button.mm-log-total::before {content:'·';margin-right:5px;color:#b6a7ce}
@container (max-width:395px) {
  .miemie-pm .mm-log-dialog .mm-preset-dialog-copy {
    grid-template-columns:max-content minmax(0,1fr);justify-content:stretch;column-gap:7px;
  }
  .miemie-pm .mm-log-dialog>.mm-dialog-head h3 {grid-column:1;white-space:nowrap}
  .miemie-pm .mm-log-dialog>.mm-dialog-head .mm-preset-dialog-name {grid-column:1/-1}
  .miemie-pm .mm-log-dialog button.mm-log-total {
    grid-row:1;justify-self:start;background:#65e5d710;box-shadow:inset 0 0 0 1px #81e9db40;
    border-radius:999px;padding:2px 6px;margin-block:-2px;line-height:1.3;
  }
  .miemie-pm .mm-log-dialog button.mm-log-total::before {content:none}
}
@container (max-width:350px) {
  .miemie-pm .mm-log-dialog>.mm-dialog-head.mm-preset-dialog-head {gap:6px;padding-inline:9px}
  .miemie-pm .mm-log-dialog button.mm-log-copy-all {padding-inline:7px;gap:4px;font-size:11px}
}
@container (max-width:314px) {
  .miemie-pm .mm-log-dialog>.mm-dialog-head button.mm-log-copy-all {font-size:0;gap:0;width:32px;padding:0}
}
.miemie-pm .mm-log-dialog button.mm-log-copy-all {
  appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:0 10px;
  height:30px;background:#b49aea12;border:1px solid #c9acff4a;border-radius:18px;
  font:600 11.5px/1 system-ui;white-space:nowrap;color:#dacbfa;
}
.miemie-pm .mm-log-copy-all svg {width:14px;height:14px}
.miemie-pm .mm-log-dialog .mm-log-attempt {margin:10px 12px 0;width:calc(100% - 24px);flex:none;
  display:flex;align-items:center;justify-content:space-between;gap:8px;
  font:550 12px/1.4 system-ui;height:35px;border-radius:12px;padding:0 12px;
  background-color:#201932;color:#dfd2ff;border:1px solid #bca1f861}
.miemie-pm .mm-log-dialog .mm-log-attempt svg {width:16px;height:16px}
.miemie-pm .mm-log-dialog .mm-log-attempt[aria-expanded=true] {border-color:#b595f1}
.miemie-pm .mm-log-search {display:flex;align-items:center;flex:none;gap:4px;margin:10px 12px 4px;
  background:#0c0918ce;border:1px solid #baa2ef42;border-radius:14px;padding:0 3px 0 11px}
.miemie-pm .mm-log-search:focus-within{border-color:#b996fcaa;box-shadow:0 0 0 3px #bb9afa10}
.miemie-pm .mm-log-search svg {height:16px;width:16px;color:#bdadde}
.miemie-pm .mm-log-search input.mm-log-query {
  appearance:none;min-width:0;width:100%;flex:1;padding:0 3px;height:36px;min-height:0;line-height:1.25;
  font-size:13px;background:none;border:none;outline:none;box-shadow:none;color:#f6f1ff;
}
.miemie-pm .mm-log-query::placeholder {color:#a69ab9}
.miemie-pm .mm-log-count {font:600 11px/1.25 system-ui;white-space:nowrap;color:#c4aefa}
.miemie-pm .mm-log-dialog :is(.mm-log-previous,.mm-log-next,.mm-log-copy) {
  display:grid;place-items:center;background:none;border:none;border-radius:10px;min-height:0;
  width:32px;height:32px;padding:0;flex:none;appearance:none;
}
.miemie-pm .mm-log-previous svg {transform:rotate(180deg)}
.miemie-pm .mm-log-dialog>.mm-log-scroll {
  display:block;flex:1;min-height:0;position:relative;padding:5px 14px 0;
  scrollbar-width:thin;scrollbar-color:#ba9ef04a transparent;overflow-x:hidden;overflow-anchor:none;
  outline-offset:-3px;overscroll-behavior:contain;
}
.miemie-pm .mm-log-block {
  position:relative;padding:0 10px 9px 14px;min-width:0;border-radius:0 10px 10px 0;
  background:linear-gradient(90deg,color-mix(in srgb,var(--log-hue) 5%,transparent),transparent 84%);
}
.miemie-pm .mm-log-block+.mm-log-block{margin-top:12px}
.miemie-pm .mm-log-block[data-nested]{margin-left:10px}
.miemie-pm .mm-log-block::before {content:'';position:absolute;inset:1px auto 1px 0;width:3px;border-radius:6px;background:var(--log-hue)}
.miemie-pm .mm-log-block-top,.miemie-pm .mm-log-block-foot {display:flex;align-items:center;justify-content:space-between;gap:10px}
.miemie-pm .mm-log-source {font:650 11.5px/1.4 system-ui;color:var(--log-hue);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.miemie-pm .mm-log-copy svg {height:14px;width:14px;color:#baaed0}
.miemie-pm .mm-log-block .mm-log-text {
  color:#ebe6f6;font:400 14px/1.7 system-ui,-apple-system,sans-serif;white-space:pre-wrap;
  word-break:normal;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text;
}
.miemie-pm .mm-log-blank {color:#b9b1ce;font:500 12px/1.7 system-ui}
.miemie-pm .mm-log-blank+.mm-log-text:not(:has(.mm-log-found)) {display:none}
.miemie-pm .mm-log-blank:has(+.mm-log-text .mm-log-found) {display:none}
.miemie-pm .mm-log-block-foot {margin-top:6px;font:500 11px/1.5 system-ui;color:#ab9fc2}
.miemie-pm .mm-log-role {min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.miemie-pm .mm-log-tokens {flex:none}
.miemie-pm .mm-log-found {color:#231336;background:#ffe295;border-radius:3px;box-shadow:0 0 0 1px #fff0be90}
.miemie-pm .mm-log-block[data-located]{background:linear-gradient(90deg,color-mix(in srgb,var(--log-hue) 17%,transparent),transparent)}
.miemie-pm .mm-log-block[data-located]::before {box-shadow:0 0 10px var(--log-hue)}
.miemie-pm .mm-log-toast {position:absolute;bottom:var(--mm-dock-reserve);left:50%;transform:translateX(-50%);
  z-index:3;width:max-content;max-width:90%;border:1px solid #c2a6ff80;border-radius:999px;padding:6px 13px;
  background:#241d36f2;color:#f2ebff;box-shadow:0 4px 16px #0006;pointer-events:none;text-align:center;
  font:600 12px/1.4 system-ui}
/* Keep the desktop face at every width. Only the shared tab rail scrolls. */
.miemie-pm .mm-log-dialog .mm-floating-dock {--mm-dock-face-gap:1px;background-color:#151226eb}
.miemie-pm .mm-log-dialog .mm-floating-dock .mm-dock-fixed>button.mm-dock-back {font-size:12.5px;padding-inline:11px}
.miemie-pm .mm-log-dialog .mm-floating-dock nav.mm-dock-tabs>.mm-log-jump {
  color:var(--log-hue);font-size:12px;padding-inline:8px;gap:5px;
}
.miemie-pm .mm-log-dot {border-radius:50%;width:6px;height:6px;background:currentColor;box-shadow:0 0 6px}
.miemie-pm .mm-log-dialog .mm-floating-dock nav.mm-dock-tabs>.mm-log-jump[aria-pressed=true] {
  --mm-dock-button-rim:color-mix(in srgb,var(--log-hue) 42%,transparent);
  --mm-dock-button-bg:color-mix(in srgb,var(--log-hue) 13%,transparent);
}
@container (max-width:283px) {
  .miemie-pm .mm-log-dialog .mm-log-search {gap:2px;padding-left:7px}
}
@media (pointer:coarse) {
  .miemie-pm .mm-log-search input.mm-log-query {font-size:16px}
}
@media (hover:hover) {
  .miemie-pm .mm-log-rows button.mm-log-round:hover {border-color:#cfb3ff9c}
  .miemie-pm .mm-log-dialog :is(.mm-log-copy,.mm-log-copy-all,.mm-log-previous,.mm-log-next):enabled:hover {background:#ba98ff21}
}
@media (prefers-reduced-motion:no-preference) {
  .miemie-pm .mm-log-block[data-located]::before {animation:mm-log-light .55s ease-out}
  @keyframes mm-log-light {from{box-shadow:0 0 17px 2px var(--log-hue)}}
}
`;
