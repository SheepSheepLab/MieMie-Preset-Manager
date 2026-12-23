// SPDX-License-Identifier: GPL-3.0-or-later
export const safetyStyles = String.raw`/* SPDX-License-Identifier: GPL-3.0-or-later */
/* The window, title, picker, grid, switch, metrics and floating controls all use PM primitives. */
.miemie-pm .mm-usage-safety {--sep:#c4aaff25;--guide:#c4aaff40;--ink:#f2ecff;--mute:#c4b9de;min-width:0}
.miemie-pm .mm-usage-safety :is(p,strong,b,small) {letter-spacing:normal}
.miemie-pm .mm-usage-safety-top {display:grid;align-items:center;grid-template-columns:clamp(58px,21cqi,78px) minmax(0,1fr);gap:8px}
.miemie-pm .mm-usage-safety-emblem {display:block;color:var(--state)}
.miemie-pm .mm-usage-safety-emblem .mm-usage-safety-seal {width:100%;height:auto;display:block;overflow:visible;filter:drop-shadow(0 0 5px color-mix(in srgb,var(--state) 22%,transparent))}
.miemie-pm .mm-usage-safety-seal .glint {transform-origin:40px 40px}
.miemie-pm .mm-usage-safety-description {min-width:0;font:500 11px/1.5 system-ui;color:var(--mute);overflow-wrap:anywhere}
.miemie-pm .mm-usage-safety-status {display:flex;align-items:center;justify-content:space-between;gap:1px 5px;flex-wrap:wrap}
.miemie-pm .mm-usage-safety-state {font:750 16px/1.4 system-ui;color:var(--ink)}
.miemie-pm .mm-usage-safety button.mm-usage-safety-receipt {
  position:relative;display:inline-flex;align-items:center;justify-content:center;gap:4px;
  color:var(--state);background:#ffffff09;background:color-mix(in srgb,var(--state) 8%,transparent);
  min-height:23px;padding:2px 7px;border:1px solid #aa95df66;border-color:color-mix(in srgb,var(--state) 35%,transparent);
  font:650 10.5px/1.35 system-ui;white-space:nowrap;border-radius:50px;cursor:pointer;
}
.miemie-pm .mm-usage-safety-receipt::after,.miemie-pm .mm-safety-cache::after {content:'';width:5px;height:5px;flex:none;border-right:1.35px solid;border-top:1.35px solid;transform:rotate(45deg);margin-right:1px}
.miemie-pm .mm-usage-safety-receipt::before {content:'';position:absolute;inset:-6px 0}
.miemie-pm .mm-usage-safety-signal {margin:3px 0 1px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.miemie-pm .mm-usage-safety-signal b {color:var(--state);font-family:system-ui;font-weight:720}
.miemie-pm .mm-safety-hud .mm-usage-cache-hint {margin:0;color:var(--mute)}
.miemie-pm .mm-usage-safety-ratings {border-top:1px dashed var(--guide);padding-top:7px}
.miemie-pm .mm-usage-safety-ratings .mm-usage-cache-head {align-items:center}
.miemie-pm .mm-usage-safety-ratings .mm-usage-filters {flex:0 0 110px;min-width:0;grid-template-columns:repeat(2,minmax(0,1fr))}
.miemie-pm .mm-usage-safety-ratings .mm-usage-cache-legend {align-items:center;gap:5px 13px;padding:6px 0 7px}
.miemie-pm .mm-usage-safety-scale {margin-left:auto;color:var(--mute);font:500 10.5px/1.5 system-ui;white-space:nowrap}
.miemie-pm .mm-usage-safety-row {display:grid;align-items:center;grid-template-columns:clamp(77px,24cqi,119px) minmax(0,1fr);gap:3px 8px;padding:7px 0;border-top:1px solid var(--sep);min-height:50px}
.miemie-pm .mm-usage-safety-row:last-child {padding-bottom:1px}
.miemie-pm .mm-usage-safety-category {grid-area:1/1/span 2/2;display:flex;flex-direction:column;gap:1px}
.miemie-pm .mm-usage-safety-kind {color:var(--ink);font:680 12px/1.5 system-ui}
.miemie-pm .mm-usage-safety-hit {font:550 10.5px/1.45 system-ui;color:var(--mute)}
.miemie-pm .mm-usage-safety-category[data-block="true"] .mm-usage-safety-hit {color:#ff97b4}
.miemie-pm .mm-usage-safety-category[data-block="false"] .mm-usage-safety-hit {color:#75e5d3}
.miemie-pm .mm-usage-safety-gauge {
 display:grid;align-items:center;grid-column:2;grid-template-columns:minmax(0,1fr) 35px 36px;
 gap:5px;color:#eee7ff;font:600 11.5px/1.45 system-ui;text-align:end;
}
.miemie-pm .mm-usage-safety-gauge:only-of-type,.miemie-pm .mm-usage-safety-gauge:nth-child(2):last-child,
.miemie-pm .mm-usage-safety-absent {grid-row:1/span 2}
.miemie-pm .mm-usage-safety-score {font-weight:700}
.miemie-pm .mm-usage-safety-level {color:#dcd2ee;font-size:10.5px;grid-column:3;overflow-wrap:anywhere}
.miemie-pm .mm-usage-safety-track {height:6px;display:block;position:relative;border-radius:8px;background:#090719a8;box-shadow:inset 0 0 0 1px #ccbaff18}
.miemie-pm .mm-usage-safety-track::before {content:'';position:absolute;top:15%;bottom:15%;left:50%;width:1px;background:#b8aad334}
.miemie-pm .mm-usage-safety-fill {display:block;position:relative;height:100%;border-radius:8px;transform-origin:left;background:var(--tone);background:linear-gradient(0deg,var(--tone),color-mix(in srgb,var(--tone) 76%,white));box-shadow:0 0 7px color-mix(in srgb,var(--tone) 39%,transparent),inset 0 -1px 1px #1509383d}
.miemie-pm .mm-usage-safety-none,.miemie-pm .mm-usage-safety-absent {grid-column:1/-1;text-align:end;color:#bcafcf;font:500 11px/1.5 system-ui}
.miemie-pm .mm-usage-safety-absent {grid-column:2}
.miemie-pm .mm-usage-safety-none:not(:last-child) {grid-column:1/3;text-align:start}
.miemie-pm .mm-usage-safety-none+b {color:var(--tone)}
.miemie-pm .mm-usage-safety-missing {margin:0;padding:12px 0 6px;font:500 12px/1.55 system-ui;color:var(--mute)}
.miemie-pm .mm-safety-hud .mm-usage-strip {grid-template-columns:repeat(3,minmax(0,1fr));border-color:var(--guide);gap:6px;padding-top:9px}
.miemie-pm .mm-safety-hud .mm-usage-cap small {font:500 10.5px/1.4 system-ui;color:#bcafd5}
.miemie-pm .mm-safety-hud .mm-usage-cap b {font:750 13.5px/1.45 system-ui}
.miemie-pm .mm-usage-safety-composition {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px 18px;margin:9px 0 11px}
.miemie-pm .mm-usage-safety-pair,.miemie-pm .mm-safety-facts .mm-usage-safety-stat {display:flex;align-items:center;justify-content:space-between;gap:6px;text-align:start}
.miemie-pm .mm-usage-safety-number {color:var(--ink);font:680 12px/1.55 system-ui;text-align:end}
.miemie-pm .mm-safety-facts .mm-usage-safety-stat {border:none;border-radius:0;background:transparent;border-top:1px solid var(--sep);min-height:36px;padding:6px 0;color:var(--mute);font:500 12px/1.5 system-ui;width:100%}
.miemie-pm .mm-usage-safety-stat strong {margin-left:auto;color:var(--ink);font-weight:670;text-align:end}
.miemie-pm .mm-safety-facts button.mm-safety-cache {margin-bottom:-6px;min-height:39px;cursor:pointer}
.miemie-pm .mm-usage-safety .mm-safety-cache strong,.miemie-pm .mm-safety-cache::after {color:#75e5d3}
.miemie-pm .mm-usage-safety-changes {margin-top:8px}
.miemie-pm .mm-safety-history button.mm-usage-safety-round,.miemie-pm .mm-usage-safety-headings {
  width:100%;display:grid;align-items:center;grid-template-columns:1.2fr 1fr 1fr 1.05fr;gap:4px;
  padding:7px 6px;font:570 11px/1.5 system-ui;color:#e7dff8;background:none;border:1px solid transparent;border-radius:9px;text-align:right;
}
.miemie-pm .mm-safety-history button.mm-usage-safety-round {min-height:38px;cursor:pointer}
.miemie-pm .mm-safety-history button.mm-usage-safety-round .mm-usage-cache-chip {font:inherit;color:inherit;gap:5px}
.miemie-pm .mm-safety-history .mm-usage-safety-headings {font-weight:500;color:var(--mute);padding-block:3px 5px}
.miemie-pm .mm-usage-safety-headings span:first-child {text-align:left}
.miemie-pm .mm-safety-history button[aria-current=true] {background:linear-gradient(100deg,#9669f437,#a385ff14);border-color:#b191ff57;color:white}
.miemie-pm .mm-usage-safety-elapsed {position:relative}
.miemie-pm .mm-usage-safety-elapsed::after {content:'';position:absolute;bottom:-3px;right:0;height:2px;width:var(--bar,0%);background:var(--led);opacity:.68;border-radius:4px}
.miemie-pm .mm-safety-history button:hover,.miemie-pm .mm-safety-facts button:hover {background-color:#d7bcff0c}
.miemie-pm .mm-usage-safety-scroll {flex:1;min-height:0;overflow:auto;scrollbar-width:thin;padding:12px 13px}
.miemie-pm .mm-usage-safety-scroll .mm-usage-cache-hint {margin:4px 0}
.miemie-pm .mm-usage-safety-scroll .mm-usage-safety-code {margin:10px 0 0;border:none;background:#09071988;color:#ddd3ef;padding:12px;border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;text-shadow:none;font:500 12px/1.6 ui-monospace,Menlo,monospace}
@container (min-width:420px) {
 .miemie-pm .mm-usage-safety-top {gap:13px}
 .miemie-pm .mm-usage-safety-description,.miemie-pm .mm-usage-safety-kind,.miemie-pm .mm-safety-facts .mm-usage-safety-stat {font-size:13px}
 .miemie-pm .mm-usage-safety-state {font-size:17px}
 .miemie-pm .mm-usage-safety button.mm-usage-safety-receipt,.miemie-pm .mm-usage-safety-level,.miemie-pm .mm-usage-safety-scale,
 .miemie-pm .mm-safety-history button.mm-usage-safety-round,.miemie-pm .mm-safety-history .mm-usage-safety-headings {font-size:12px}
 .miemie-pm .mm-usage-safety-gauge {font-size:12.5px;grid-template-columns:minmax(0,1fr) 39px 40px;column-gap:10px}
 .miemie-pm .mm-usage-safety-row {padding-block:8px}
 .miemie-pm .mm-usage-safety-composition {grid-template-columns:repeat(4,1fr)}
 .miemie-pm .mm-usage-safety-pair {gap:4px;justify-content:start;flex-wrap:wrap}
}
@container (max-width:285px) {
 .miemie-pm .mm-usage-safety-top {grid-template-columns:46px minmax(0,1fr);gap:5px}
 .miemie-pm .mm-usage-safety-state {font-size:14px}
 .miemie-pm .mm-usage-safety-description,.miemie-pm .mm-usage-safety-scale,.miemie-pm .mm-usage-safety-ratings .mm-usage-cache-chip {font-size:10px}
 .miemie-pm .mm-usage-safety-row {grid-template-columns:67px minmax(0,1fr);gap:2px 5px}
 .miemie-pm .mm-usage-safety-kind {font-size:11.5px}
 .miemie-pm .mm-usage-safety-gauge {grid-template-columns:minmax(0,1fr) 30px 33px;gap:4px;font-size:11px}
 .miemie-pm .mm-usage-safety-composition {gap:6px 10px}
 .miemie-pm .mm-usage-safety .mm-usage-safety-round,.miemie-pm .mm-safety-history .mm-usage-safety-headings {font-size:10px;gap:2px;padding-inline:3px}
}
@media (prefers-reduced-motion:no-preference){
 .miemie-pm .mm-usage-safety-seal .glint {animation:mm-safety-arrive .68s var(--mm-ease) both}
 .miemie-pm .mm-usage-safety-fill {animation:mm-usage-grow .42s var(--mm-ease) both}
}
@keyframes mm-safety-arrive {from {opacity:.1;transform:rotate(-32deg)}to{opacity:1;transform:rotate(0)}}
/* The fifth stop fits the standard desktop panel without changing the dock height or icons. */
@container (min-width:498px) and (max-width:595px) {
 .miemie-pm .mm-usage-dialog .mm-floating-dock {--mm-dock-face-gap:4px}
 .miemie-pm .mm-usage-dialog .mm-floating-dock nav.mm-dock-tabs>button {padding-inline:8px}
}
/* A full trailing group on phones. Keep the native overflow rail and edge masks. */
@container (max-width:544px) {
 .miemie-pm .mm-usage-dialog .mm-floating-dock nav.mm-usage-tabs {--mm-visible:4}
 .miemie-pm .mm-usage-dialog .mm-floating-dock nav.mm-usage-tabs>button {
   min-inline-size:max-content;
   flex-basis:calc((100% + var(--mm-dock-face-gap))/var(--mm-visible) - var(--mm-dock-face-gap));
 }
}
@container (max-width:402px) {
 .miemie-pm .mm-usage-dialog .mm-floating-dock nav.mm-usage-tabs {--mm-visible:3}
}
.miemie-pm .mm-usage-safety-scores[data-grade-only] .mm-usage-safety-row {min-height:39px;padding-block:7px;grid-template-columns:1fr 1fr}
.miemie-pm .mm-usage-safety-scores[data-grade-only] .mm-usage-safety-gauge {display:flex;justify-content:flex-end}
.miemie-pm .mm-usage-safety-scores[data-grade-only] .mm-usage-safety-none:not(:last-child) {display:none}
.miemie-pm .mm-usage-safety-scores[data-grade-only] .mm-usage-safety-level {font-size:12px;color:var(--tone)}
.miemie-pm .mm-usage-safety-fallback {font:500 11.5px/1.5 system-ui;color:var(--mute);margin:10px 0 3px}
.miemie-pm .mm-usage-safety-round:focus-visible {outline-offset:-2px}

/* Let the existing floating glass stay legible over scrolling numbers. */
.miemie-pm .mm-usage-dialog:has(.mm-usage-safety:not([hidden]))>.mm-floating-dock-wrap::before,
.miemie-pm .mm-usage-safety-dialog>.mm-floating-dock-wrap::before {
 content:"";position:absolute;inset:-9px 0 calc(-1 * var(--mm-dock-bottom)) 0;pointer-events:none;
 background:linear-gradient(#100d1e00,#100d1edb 30%,#100d1eeb 88%,#100d1ef0);
}
.miemie-pm .mm-usage-dialog:has(.mm-usage-safety:not([hidden])) .mm-floating-badge {
 flex:none;margin-left:auto;border-radius:99px;color:#d9c6ff;font:600 10px/1.5 system-ui;
 padding:1px 5px;border:1px solid #c6a8ff45;background:#b99aff15;
}
.miemie-pm .mm-usage-safety[data-entered] :is(.glint,.mm-usage-safety-fill,.mm-usage-cache-rail),
.miemie-pm .mm-usage-safety[data-entered] .mm-usage-cap::before {animation:none}
.miemie-pm .mm-log-rows:has([aria-current="true"]) .mm-log-round:first-child[aria-current="false"] {border-color:#b79adb38;background:linear-gradient(120deg,#211a33,#161323)}
.miemie-pm .mm-log-rows .mm-log-round:first-child[aria-current="false"]::before {width:6px;height:6px;background:#786799;box-shadow:0 0 0 3px #151124}
.miemie-pm .mm-log-rows button.mm-log-round[aria-current="true"] {border-color:#bf9fff70;background:linear-gradient(112deg,#35265a,#211834)}
.miemie-pm .mm-log-rows .mm-log-round[aria-current="true"]::before {width:8px;height:8px;background:#c4a8ff;box-shadow:0 0 0 3px #291d42,0 0 13px #b084faab}

.miemie-pm .mm-usage-dialog:has(.mm-usage-safety:not([hidden])) .mm-floating-option {gap:7px;padding-inline:10px}
.miemie-pm .mm-usage-dialog:has(.mm-usage-safety:not([hidden])) .mm-floating-option>span:first-child {word-break:keep-all;overflow-wrap:anywhere}
@container (max-width:337px) {
 .miemie-pm .mm-usage-dialog:has(.mm-usage-safety:not([hidden])) .mm-floating-option {font-size:12px}
}
@media (prefers-reduced-motion:reduce){
 .miemie-pm .mm-usage-safety .mm-usage-cap::before,.miemie-pm .mm-usage-safety .mm-usage-cache-rail {animation:none}
}
`;
