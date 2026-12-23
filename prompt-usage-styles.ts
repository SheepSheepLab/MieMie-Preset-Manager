// SPDX-License-Identifier: GPL-3.0-or-later
export const promptUsageStyles = `
.miemie-pm .mm-card-usage {color:inherit;font-variant-numeric:tabular-nums;white-space:nowrap}
.miemie-pm :is(.mm-usage-entry,.mm-usage-return,.mm-usage-dialog) {
  --mm-ease:cubic-bezier(.22,.82,.32,1);
  font-variant-numeric:tabular-nums;
}
/* The host paints a dark text halo on every element. Keep the ceramic face crisp. */
.miemie-pm :is(.mm-usage-entry,.mm-usage-return,.mm-usage-body) * {text-shadow:none}
.miemie-pm :is(.mm-usage-entry,.mm-usage-return) .mm-usage-hero-value * {text-shadow:inherit}
/* Ceramic home card */
.miemie-pm :is(.mm-usage-entry,.mm-usage-return) {
  /* The shared transition reads the entry's --mm-panel and the dialog's
     background-color. Both ends need a solid face beneath their gradients. */
  --mm-panel:#efebf9;
  position: relative; width: 100%; padding: 11px 14px; margin:0 0 12px; min-width:0; flex:none;
  line-height:1.5; container-type:inline-size;
  border-radius: 22px; border: 1px solid rgba(255, 255, 255, 0.96);
  box-shadow:
    inset 0 2px 0 #ffffff,
    inset 0 -2px 5px rgba(98, 78, 152, 0.18),
    0 4px 0 #beb4da,
    0 14px 28px rgba(0, 0, 0, 0.56),
    0 6px 22px rgba(155, 123, 255, 0.22);
  color: #16112b; display: flex; flex-direction: column; gap: 9px;
  text-align: left; cursor: pointer;
  transition: transform 0.16s var(--mm-ease), box-shadow 0.16s ease;
}
.miemie-pm :is(.mm-usage-entry,.mm-usage-return-surface) {
  background:
    radial-gradient(95% 70% at 15% 0%, #ffffff 0%, transparent 60%),
    linear-gradient(162deg, #faf8ff 0%, #efebf9 58%, #e1daf3 100%);
}
@media (hover:hover) {
.miemie-pm .mm-usage-entry:hover {
  transform: translateY(-2px);
  box-shadow: inset 0 2px 0 #ffffff, inset 0 -2px 5px rgba(98, 78, 152, 0.18), 0 6px 0 #beb4da, 0 20px 36px rgba(0, 0, 0, 0.62), 0 8px 26px rgba(155, 123, 255, 0.3);
}
}
.miemie-pm .mm-usage-entry:active { transform: translateY(2px); box-shadow: inset 0 2px 4px rgba(45, 32, 92, 0.16), 0 1px 0 #beb4da, 0 6px 14px rgba(0, 0, 0, 0.45); }

.miemie-pm .mm-usage-home-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.miemie-pm .mm-usage-home-title { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 750; color: #2b204d; }
.miemie-pm .mm-usage-glyph {
  width: 22px; height: 22px; border-radius: 7px; display: grid; place-items: center;
  background: linear-gradient(145deg, #3c2c6b, #1d1438); color: #e4d8ff;
  box-shadow: 0 2px 6px rgba(32, 22, 68, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.28);
}
.miemie-pm .mm-usage-glyph svg { width: 12.5px; height: 12.5px; }
.miemie-pm .mm-usage-total {
  display: inline-flex; align-items: center; gap: 5px; padding: 3.5px 9.5px; border-radius: 999px;
  background: linear-gradient(180deg, #ffffff, #ece7f7);
  border: 1px solid rgba(132, 114, 184, 0.25);
  box-shadow: 0 2px 5px rgba(38, 26, 76, 0.12), inset 0 1px 0 #fff;
  font-size: 10.5px; font-weight: 700; color: #463a6e;
}
.miemie-pm .mm-usage-total i { width: 6px; height: 6px; border-radius: 50%; background: #8a6eff; box-shadow: 0 0 6px #8a6eff; }
.miemie-pm .mm-usage-total[data-live=true] { color: #0a746a; }
.miemie-pm .mm-usage-total[data-live=true] i { background: #10b8a8; box-shadow: 0 0 6px #10b8a8; }

.miemie-pm .mm-usage-home-mid { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 0 2px; }
.miemie-pm .mm-usage-hero { display: flex; flex-direction: column; justify-content: center; gap: 3.5px; min-width: 0; }
.miemie-pm .mm-usage-hero-label {
  font-size: 10.5px; font-weight: 720; color: #5f5186; line-height: 1.1; letter-spacing: 0.01em;
}
.miemie-pm .mm-usage-hero-value {
  font-size: 28px; font-weight: 850; letter-spacing: -0.038em; line-height: 1;
  color: #140f28; text-shadow: 0 1px 0 #ffffff; display: inline-flex; align-items: baseline;
}
.miemie-pm .mm-usage-hero-value .mm-usage-approx { font-size: 20px; font-weight: 780; color: #6744e0; margin-right: 1px; }
.miemie-pm .mm-usage-hero-meta {
  display: inline-flex; align-items: center; gap: 5px; font-size: 10.5px; font-weight: 620; color: #625586; line-height: 1.1;
}
.miemie-pm .mm-usage-hero-meta strong { color: #1d143c; font-weight: 780; }
.miemie-pm .mm-usage-pod {
  width: 58px; height: 58px; border-radius: 50%; flex: none; padding: 3px;
  background: linear-gradient(145deg, #ffffff, #dcd4ef);
  box-shadow: -3px -3px 7px rgba(255, 255, 255, 0.94), 4px 5px 11px rgba(48, 34, 96, 0.2), inset 0 1px 1px #ffffff;
  display: grid; place-items: center; position: relative;
}
.miemie-pm .mm-usage-pod svg { display: block; width: 52px; height: 52px; }
.miemie-pm .mm-usage-readout {
  position: absolute; inset: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; pointer-events: none;
}
.miemie-pm .mm-usage-readout strong { font-size: 12.5px; font-weight: 850; color: #1f1442; line-height: 1; letter-spacing: -0.02em; }
.miemie-pm .mm-usage-readout small { font-size: 8px; font-weight: 700; color: #6c5f92; margin-top: 1.5px; line-height: 1; }
.miemie-pm .mm-usage-home-foot {
  display: flex; align-items: center; gap: 9px; padding-top: 1px;
}
.miemie-pm .mm-usage-home-foot .mm-usage-bar { flex: 1; height: 8px; }
.miemie-pm .mm-usage-home-link {
  flex: none; font-size: 10px; font-weight: 700; color: #5f5186; white-space: nowrap;
}
.miemie-pm .mm-usage-bar {
  width: 100%; height: 9px; border-radius: 999px; padding: 1.5px;
  background: linear-gradient(180deg, rgba(46, 36, 86, 0.16), rgba(46, 36, 86, 0.06));
  box-shadow: inset 0 1.5px 3px rgba(32, 22, 68, 0.2), inset 0 -1px 0 rgba(255, 255, 255, 0.9);
  display: flex; gap: 2px; overflow: hidden;
}
.miemie-pm .mm-usage-bar > i {
  display:block; flex-basis:0; min-width:1px; height:100%; border-radius:999px;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.52), 0 1px 2px rgba(24, 16, 56, 0.22);
}
.miemie-pm .mm-usage-home-title {white-space:nowrap}
.miemie-pm .mm-usage-total {line-height:1.5;justify-content:center;min-width:0;flex-wrap:wrap;row-gap:0}
.miemie-pm .mm-usage-total-label,.miemie-pm .mm-usage-total .mm-usage-value {white-space:nowrap}
.miemie-pm .mm-usage-hero-value {overflow-wrap:anywhere}
.miemie-pm .mm-usage-pod circle:last-child {transition:stroke-dashoffset .48s var(--mm-ease),opacity .25s}
.miemie-pm .mm-usage-home-foot .mm-usage-bar {min-width:0}
.miemie-pm .mm-usage-bar-part {transform-origin:left;animation:mm-usage-grow .7s .1s var(--mm-ease) backwards}
.miemie-pm .mm-usage-return-surface {
  position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;
}
.miemie-pm .mm-usage-return {
  margin:0;max-width:none;border-color:transparent;box-shadow:none;background:none;transition:none;
}
.miemie-pm .mm-usage-return .mm-usage-bar-part {animation:none}

/* Shared 95% panel, the existing dock and its icons remain untouched. */
.miemie-pm .mm-usage-layer {padding:0}
.miemie-pm .mm-dialog.mm-usage-dialog {
  --mm-sky:#9ad8ff;
  --fill-bg: linear-gradient(90deg, rgba(124, 82, 244, 0.22) 0%, rgba(168, 128, 255, 0.35) 100%);
  --fill-edge: rgba(214, 190, 255, 0.88);
  --fill-glow: rgba(168, 128, 255, 0.42);
  --fill-dyn-bg: linear-gradient(90deg, rgba(56, 146, 255, 0.2) 0%, rgba(106, 202, 252, 0.34) 100%);
  --fill-dyn-edge: rgba(148, 220, 255, 0.88);
  --rank-bg: rgba(168, 138, 255, 0.14);
  --rank-bd: rgba(203, 182, 255, 0.34);
  --rank-fg: #dfd0ff;
  --pct-bg: rgba(155, 123, 255, 0.16);
  --pct-bd: rgba(203, 182, 255, 0.34);
  --pct-fg: #e8dcff;
  --tok-fg: #e7dcff;
  --bracket: rgba(196, 170, 255, 0.62);
  position: relative; width: 95%; height: 95%; border-radius: 20px;
  border: 1px solid rgba(196, 170, 255, 0.28);
  background:
    radial-gradient(80% 35% at 50% 0%, rgba(124, 92, 224, 0.16), transparent 65%),
    linear-gradient(155deg, #161226, #0d0b18 52%, #0c0a16) #120f21;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.75), inset 0 1px 0 rgba(255, 255, 255, 0.1);
  max-width:none;isolation:isolate;
}
.miemie-pm .mm-usage-layer[data-parameter-motion]>.mm-usage-dialog {z-index:2}
.miemie-pm .mm-usage-dialog>.mm-dialog-head.mm-preset-dialog-head {
  --mm-tool-chrome-line:#c4aaff1f;background:#141024e0;
}
.miemie-pm .mm-usage-status {
  display:inline-flex;align-items:center;gap:5px;padding:4px 8px;border-radius:999px;border:1px solid #c4aaff47;
  background:#c4aaff14;color:#cbb6ff;font:700 9.5px/1.1 system-ui;white-space:nowrap;
}
.miemie-pm .mm-usage-status[data-live=true] {border-color:#7ae2da57;background:#7ae2da17;color:#8ceae2}
.miemie-pm .mm-usage-status::before {content:'';width:5px;height:5px;border-radius:50%;background:currentColor;box-shadow:0 0 7px}
.miemie-pm .mm-dialog.mm-usage-dialog>.mm-usage-body {
  flex:1;display:block;position:relative;min-width:0;padding:10px 11px;scrollbar-width:thin;
  scrollbar-color:#c4aaff3d transparent;overflow-x:hidden;overflow-anchor:none;container-type:inline-size;
}
.miemie-pm .mm-usage-body button {appearance:none;min-height:0;min-width:0;letter-spacing:normal}
/* Shared Digital Twin Blueprint Chassis (Corner Brackets + Subtle Grid) */
.miemie-pm .mm-usage-chart {
  position: relative; padding: 10px 11px; border-radius: 15px;
  border: 1px solid rgba(196, 170, 255, 0.22);
  background:
    linear-gradient(90deg, rgba(182, 166, 255, 0.04) 1px, transparent 1px) 0 0 / 16px 16px,
    linear-gradient(rgba(182, 166, 255, 0.03) 1px, transparent 1px) 0 0 / 16px 16px,
    linear-gradient(150deg, rgba(28, 22, 50, 0.92), rgba(13, 11, 25, 0.96));
  display: flex; flex-direction: column; gap: 8px;
}
.miemie-pm .mm-usage-chart::before, .miemie-pm .mm-usage-chart::after {
  content: ""; position: absolute; width: 9px; height: 9px; pointer-events: none;
  border-color: var(--bracket); border-style: solid;
}
.miemie-pm .mm-usage-chart::before { top: 4px; left: 4px; border-width: 1.5px 0 0 1.5px; border-radius: 3px 0 0 0; }
.miemie-pm .mm-usage-chart::after { bottom: 4px; right: 4px; border-width: 0 1.5px 1.5px 0; border-radius: 0 0 3px 0; }

/* Shared Precision SVG Ring Shell */
.miemie-pm .mm-usage-dial {
  position: relative; display: grid; place-items: center; flex: none;
}
.miemie-pm .mm-usage-dial svg { display: block; overflow: visible; }
.miemie-pm .mm-usage-center {
  position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; pointer-events: none;
}
.miemie-pm .mm-usage-center strong { font-size: 15px; font-weight: 800; color: #fff; line-height: 1.05; letter-spacing: -0.02em; }
.miemie-pm .mm-usage-center small { font-size: 8.5px; color: #a79bc9; margin-top: 2px; font-weight: 600; }
/* --- H3: 3D Volumetric Beveled Glass Torus + Hairline Ledger + 5-Column Equal Strip --- */
.miemie-pm .mm-usage-upper {
  display: grid; grid-template-columns: min(33%, 96px) minmax(0, 1fr); align-items: center; gap: 12px;
}
.miemie-pm .mm-usage-ledger { display: flex; flex-direction: column; min-width: 0; }
.miemie-pm .mm-usage-key {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 4.5px 2px; font-size: 10.5px; color: #b5a9d4;
}
.miemie-pm .mm-usage-key + .mm-usage-key { border-top: 1px solid rgba(196, 170, 255, 0.1); }
.miemie-pm .mm-usage-key span { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.miemie-pm .mm-usage-key b { font-size: 12px; font-weight: 780; color: #f8f5ff; white-space: nowrap; }

.miemie-pm .mm-usage-strip {
  display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px;
  padding-top: 7px; border-top: 1px dashed rgba(196, 170, 255, 0.16);
}
.miemie-pm .mm-usage-cap {
  position:relative; border:none; padding:5px 2px 3px; border-radius: 7px; text-align: center;
  background: rgba(255, 255, 255, 0.03); overflow: hidden; min-width: 0;
}
.miemie-pm .mm-usage-cap::before {
  content: ""; position: absolute; top: 0; left: 5px; right: 5px; height: 2.5px;
  border-radius: 0 0 3px 3px; background: var(--mm-seg); box-shadow: 0 0 7px var(--mm-seg);
}
.miemie-pm .mm-usage-cap small { display: block; font-size: 8.5px; color: #a99dc9; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.miemie-pm .mm-usage-cap b { display: block; font-size: 10.5px; font-weight: 760; color: #f8f5ff; margin-top: 1px; white-space: nowrap; }
.miemie-pm .mm-usage-dial {width:100%;aspect-ratio:1;isolation:isolate;container-type:inline-size}
.miemie-pm .mm-usage-dial svg {width:100%;height:100%}
.miemie-pm .mm-usage-center strong {font-size:clamp(10px,15.625cqi,18px)}
.miemie-pm .mm-usage-center small {font-size:clamp(7px,9cqi,10px)}
.miemie-pm .mm-usage-key {--led:#cbb6ff;line-height:1.5;min-width:0}
.miemie-pm .mm-usage-key-name::before {content:'';width:5px;height:5px;border-radius:50%;background:var(--led);flex:none}
.miemie-pm .mm-usage-key:nth-child(2) {--led:#ad91ff}
.miemie-pm .mm-usage-key:nth-child(2) b {color:#d6c4ff}
.miemie-pm .mm-usage-key:nth-child(3) {--led:#7ae2da}
.miemie-pm button.mm-usage-key {--led:#8ad2ff;border:0;border-radius:0;background:transparent;text-align:left}
.miemie-pm .mm-usage-key:nth-child(n+3) b {color:var(--led)}
.miemie-pm button.mm-usage-key .mm-usage-key-name::after {
  content:'';width:4px;height:4px;border:solid currentColor;border-width:0 1px 1px 0;
  transform:translateY(-1px) rotate(45deg);transition:transform .18s;
}
.miemie-pm button.mm-usage-key[aria-expanded=true] .mm-usage-key-name::after {transform:translateY(1px) rotate(225deg)}
.miemie-pm .mm-usage-key[aria-expanded=true],.miemie-pm .mm-usage-key:hover:is(button) {color:var(--led)}
.miemie-pm .mm-usage-cap {line-height:1.5}
.miemie-pm .mm-usage-cap:is(:hover,[aria-expanded=true]) {background:#cdb6ff1d}
.miemie-pm .mm-usage-cap[aria-expanded=true] small {color:var(--mm-seg)}
.miemie-pm .mm-usage-strip.mm-usage-standby {display:block}
.miemie-pm .mm-usage-info {font:400 11px/1.55 system-ui;color:#bfb4d5}
.miemie-pm .mm-usage-exact {display:block;color:var(--mm-seg)}
.miemie-pm .mm-usage-receipt {
  margin-top:0;padding:10px 12px;border-radius:12px;
  background:linear-gradient(123deg,#1c2434,#171527);
  border:1px solid #70d9e133;
}
.miemie-pm .mm-usage-receipt-head {display:flex;gap:6px;align-items:center;flex-wrap:wrap;color:var(--mm-sky)}
.miemie-pm .mm-usage-receipt-head svg {width:15px;height:15px}
.miemie-pm .mm-usage-receipt-title {font:600 12px/1.4 system-ui;color:#e2eaff}
.miemie-pm .mm-usage-receipt-source {margin-left:auto;font:500 11px/1.4 system-ui;color:var(--mm-sky)}
.miemie-pm .mm-usage-receipt-grid {display:flex;flex-wrap:wrap;gap:9px 4px;margin-top:10px}
.miemie-pm .mm-usage-receipt-cell {flex:1 0 auto;display:grid;text-align:center;gap:2px}
.miemie-pm .mm-usage-receipt-cell+.mm-usage-receipt-cell {border-left:1px solid #baaff52b}
.miemie-pm .mm-usage-receipt-number {font-size:14px;color:#e6f3ff;font-weight:650}
.miemie-pm .mm-usage-receipt-label {font:500 11px/1.25 system-ui;color:#b4bfd2}
.miemie-pm .mm-usage-receipt .mm-usage-note {margin-top:6px}

/* A1 preset and worldbook lists */
.miemie-pm :is(.mm-usage-prompts,.mm-usage-books,.mm-usage-results) {display:flex;flex-direction:column;gap:10px;min-width:0}
.miemie-pm :is(.mm-usage-prompts,.mm-usage-books) {margin-top:10px}
.miemie-pm .mm-usage-controls { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; }
.miemie-pm .mm-usage-sort {
  height:32px; padding:0 10px; border-radius: 10px; flex: none;
  border: 1px solid rgba(196, 170, 255, 0.22); background: rgba(255, 255, 255, 0.04);
  color: #d6caf5; font-size: 10.5px; font-weight: 650; cursor: pointer; white-space: nowrap;
}
.miemie-pm .mm-usage-sort[aria-pressed=true] { border-color: var(--fill-edge); color: var(--pct-fg); background: var(--pct-bg); }

.miemie-pm .mm-usage-filters {
  flex: 1; min-width: 0; padding: 3px; border-radius: 999px;
  border: 1px solid rgba(203, 182, 255, 0.2);
  background: rgba(14, 11, 26, 0.88);
  box-shadow: inset 0 2px 5px rgba(0, 0, 0, 0.45);
  display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 2px;
}
.miemie-pm .mm-usage-filters button {
  height:28px; padding:0 2px; border: 0; border-radius: 999px; background: transparent;
  color: #a699c6; font-size: 11px; font-weight: 650; cursor: pointer; white-space: nowrap;
  transition: color .16s, box-shadow .16s;
}
.miemie-pm .mm-usage-filters button[aria-pressed=true] {
  background: linear-gradient(145deg, #a888ff, #7755d9);
  color: #fff; box-shadow: 0 3px 10px rgba(132, 98, 224, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.3);
}
/* Unified Formula Heat-Fill Entry Card */
.miemie-pm .mm-usage-hits { display: flex; flex-direction: column; gap: 7px; }
.miemie-pm .mm-usage-hit {
  position: relative; overflow: hidden;
  padding: 9px 11px; border-radius: 13px;
  border: 1px solid rgba(196, 170, 255, 0.16);
  background: rgba(21, 17, 36, 0.88);
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
}
.miemie-pm .mm-usage-fill {
  position: absolute; inset: 0 auto 0 0; pointer-events: none; z-index: 0;
  background: var(--fill-bg);
  border-right: 2px solid var(--fill-edge);
  box-shadow: 3px 0 14px var(--fill-glow);
}
.miemie-pm .mm-usage-hit[data-kind=dynamic] .mm-usage-fill {
  background: var(--fill-dyn-bg);
  border-right-color: var(--fill-dyn-edge);
}
.miemie-pm .mm-usage-hit[data-kind=off] .mm-usage-fill { display: none; }
.miemie-pm .mm-usage-hit[data-kind=off] { opacity: 0.72; }

.miemie-pm .mm-usage-rank {
  min-width:24px; padding:0 3px; height:24px; border-radius: 8px; flex: none; display: grid; place-items: center;
  background: var(--rank-bg); border: 1px solid var(--rank-bd);
  font: 750 10.5px/1 ui-monospace, "SF Mono", monospace; color: var(--rank-fg);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14);
}
.miemie-pm .mm-usage-hit-meta { min-width: 0; flex: 1; }
.miemie-pm .mm-usage-hit-title { display: flex; align-items: center; gap: 5px; min-width: 0; }
.miemie-pm .mm-usage-hit-title strong {
  font-size: 12.5px; font-weight: 650; color: #f8f5ff;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.miemie-pm .mm-usage-source {
  flex: none; padding: 1px 5px; border-radius: 5px;
  font-size: 9px; font-weight: 650;
  background: rgba(14, 11, 26, 0.62); border: 1px solid rgba(203, 182, 255, 0.24);
  color: #d6c8f5;
}
.miemie-pm .mm-usage-hit-count {
  display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px; margin-top: 2px;
  font-size: 10.5px; color: #b5a9d4; line-height: 1.25;
}
.miemie-pm .mm-usage-hit-count b {
  color: var(--tok-fg); font-weight: 760; font-size: 11px;
}
.miemie-pm .mm-usage-hit-count .mm-usage-operator { color: #8c80b2; font-weight: 700; }

.miemie-pm .mm-usage-share {
  flex: none; padding: 3px 7px; border-radius: 8px;
  background: linear-gradient(var(--pct-bg),var(--pct-bg)), #1b162fed; border: 1px solid var(--pct-bd);
  font: 750 10.5px/1.1 ui-monospace, "SF Mono", monospace; color: var(--pct-fg);
}
.miemie-pm .mm-usage-hit[data-kind=off] .mm-usage-share {
  background: rgba(255, 255, 255, 0.04); border-color: rgba(196, 170, 255, 0.16); color: #9c90ba;
}
.miemie-pm .mm-usage-books-heading {
  display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 2px;
}
.miemie-pm .mm-usage-books-heading strong { font-size: 12px; color: #f4eeff; }
.miemie-pm .mm-usage-books-heading span { font-size: 10.5px; color: #8bece4; font-weight: 650; }
.miemie-pm .mm-usage-pill-strip {
  display: flex; gap: 6px; overflow-x: auto; padding: 1px 0 4px;
  scrollbar-width: none;
}
.miemie-pm .mm-usage-pill-strip::-webkit-scrollbar { display: none; }
.miemie-pm .mm-usage-book {
  position: relative; flex: none; padding: 6px 10px 8px; border-radius: 11px; overflow: hidden;
  border: 1px solid rgba(196, 170, 255, 0.18); background: rgba(24, 20, 42, 0.85);
  color: #cabfe6; font-size: 11px; font-weight: 650; cursor: pointer;
  display: inline-flex; align-items: center; gap: 5px; white-space: nowrap;
}
.miemie-pm .mm-usage-book b {
  font-size: 9.5px; padding: 1px 5px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.08); color: #e9e0ff;
}
.miemie-pm .mm-usage-book .mm-usage-load {
  position:absolute;left:0;bottom:0;height:2.5px;background:var(--fill-edge);
}
.miemie-pm .mm-usage-book[aria-pressed=true] {
  border-color: var(--fill-edge); background: var(--pct-bg); color: #fff;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
}
.miemie-pm .mm-usage-book-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 6px 9px; border-radius: 10px;
  background: rgba(255, 255, 255, 0.035); border: 1px solid rgba(196, 170, 255, 0.14);
  font-size: 11px; color: #dcd2f6;
}
.miemie-pm .mm-usage-more {
  width: 100%; height: 30px; border-radius: 9px; cursor: pointer;
  border: 1px dashed rgba(196, 170, 255, 0.28); background: rgba(255, 255, 255, 0.03);
  color: #d6c8f7; font-size: 11px; font-weight: 650;
}
.miemie-pm .mm-usage-more:hover { background: rgba(196, 170, 255, 0.1); color: #fff; }
.miemie-pm .mm-usage-note { margin: 0; font-size: 10.5px; color: #968ab4; line-height: 1.5; }
.miemie-pm .mm-usage-pending-book {
  display:flex;gap:9px;align-items:center;padding:11px;border-radius:13px;
  background:linear-gradient(105deg,#1e274a,#151124 65%);border:1px solid #c4aaff29;
}
.miemie-pm .mm-usage-pending-name {font-size:12.5px;color:#f8f5ff;flex:1;overflow-wrap:anywhere}
.miemie-pm .mm-usage-empty {padding:20px 0;color:#baacd3;text-align:center;font-size:12px}
.miemie-pm .mm-usage-hit {line-height:1.5;isolation:isolate;content-visibility:auto;contain-intrinsic-size:auto 35px}
.miemie-pm .mm-usage-hit>.mm-usage-fill {z-index:-1;transform-origin:left}
.miemie-pm .mm-usage-hit .mm-usage-source {max-width:46%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.miemie-pm .mm-usage-hit-count>* {white-space:nowrap}
.miemie-pm .mm-usage-controls .mm-usage-sort {min-width:54px}
.miemie-pm .mm-usage-filter {line-height:1.2}
.miemie-pm .mm-usage-books-heading {flex-wrap:wrap}
.miemie-pm .mm-usage-tally {margin-left:auto}
.miemie-pm .mm-usage-book-name {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.miemie-pm .mm-usage-book-count {flex:none}
.miemie-pm .mm-usage-pill-strip {overscroll-behavior-inline:contain}
.miemie-pm .mm-usage-book:focus-visible {outline-offset:-3px}
.miemie-pm .mm-usage-selection {min-width:0;overflow-wrap:anywhere}
.miemie-pm .mm-usage-note {overflow-wrap:anywhere}

/* One sweep, with the same easing for the leading glint. */
.miemie-pm .mm-usage-ring {animation:mm-usage-signal 1.08s .28s cubic-bezier(.32,.02,.14,1) backwards}
.miemie-pm .mm-usage-spark {
  transform-origin:48px 48px;opacity:0;filter:drop-shadow(0 0 3px #fff);
  animation:mm-usage-orbit 1.08s .28s cubic-bezier(.32,.02,.14,1) backwards,mm-usage-glow 1.08s .28s linear backwards;
}
.miemie-pm .mm-usage-center {animation:mm-usage-rise .5s .36s var(--mm-ease) backwards}
.miemie-pm .mm-usage-cap::before {animation:mm-usage-grow .58s calc(.33s + .075s * var(--mm-order)) var(--mm-ease) backwards}
.miemie-pm .mm-usage-hits[data-entrance] .mm-usage-hit:nth-child(-n+10) .mm-usage-fill {
  animation:mm-usage-grow .62s .18s var(--mm-ease) backwards;
}
@keyframes mm-usage-orbit {from{transform:rotate(0)}to{transform:rotate(var(--mm-sweep,360deg))}}
@keyframes mm-usage-glow {0%,100%{opacity:0}10%,65%{opacity:.93}}
@keyframes mm-usage-signal {from{stroke-dashoffset:var(--mm-loop);opacity:0}2%{opacity:1}}
@keyframes mm-usage-grow {from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes mm-usage-rise {from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}

@container (min-width:420px) {
  .miemie-pm .mm-usage-upper {grid-template-columns:124px minmax(0,1fr);gap:20px}
  .miemie-pm .mm-usage-chart {padding:12px 16px}
  .miemie-pm .mm-usage-key {font-size:12px}
  .miemie-pm .mm-usage-key b {font-size:14px}
  .miemie-pm .mm-usage-cap small {font-size:10px}
  .miemie-pm .mm-usage-cap b {font-size:12.5px}
  .miemie-pm .mm-usage-hit-name,.miemie-pm .mm-usage-hit-title strong {font-size:13.5px}
  .miemie-pm .mm-usage-filters button,.miemie-pm .mm-usage-hit-count {font-size:12px}
}
/* Leave the row of filters above the unchanged floating dock in phone landscape. */
@media (max-height: 465px) and (orientation: landscape) {
  .miemie-pm .mm-usage-chart {padding:7px 12px;gap:5px}
  .miemie-pm .mm-usage-upper {grid-template-columns:90px minmax(0,1fr);gap:16px}
  .miemie-pm .mm-usage-key {line-height:1.3;padding:3px 1px;font-size:11px}
  .miemie-pm .mm-usage-key b {font-size:12px}
  .miemie-pm .mm-usage-strip {padding-top:5px}
  .miemie-pm .mm-usage-cap {line-height:1.3}
}
@container (max-width:305px) {
  .miemie-pm .mm-usage-chart {padding:9px 8px}
  .miemie-pm .mm-usage-upper {gap:8px;grid-template-columns:31% minmax(0,1fr)}
  .miemie-pm .mm-usage-key {gap:3px;padding:4px 0;font-size:10px}
  .miemie-pm .mm-usage-key b {font-size:11px}
  .miemie-pm .mm-usage-key span {gap:3px}
  .miemie-pm .mm-usage-controls {gap:4px}
  .miemie-pm .mm-usage-controls .mm-usage-sort {padding:0 5px;min-width:48px}
  .miemie-pm .mm-usage-filters button {font-size:10px}
  .miemie-pm .mm-usage-strip {gap:3px}
  .miemie-pm .mm-usage-cap {padding-inline:1px}
  .miemie-pm .mm-usage-cap small {font-size:8.5px}
  .miemie-pm .mm-usage-home-title {gap:5px}
  .miemie-pm .mm-usage-total {padding-inline:7px;gap:4px;font-size:10px}
  .miemie-pm .mm-usage-hit {gap:6px;padding-inline:8px}
  .miemie-pm .mm-usage-share {padding-inline:5px}
}
@container (max-width:250px) {
  .miemie-pm .mm-usage-controls {flex-wrap:wrap}
  .miemie-pm .mm-usage-filters {min-width:100%}
  .miemie-pm .mm-usage-controls .mm-usage-sort {margin-left:auto}
  .miemie-pm .mm-usage-cap small {white-space:normal}
  .miemie-pm .mm-usage-key {flex-wrap:wrap}
  .miemie-pm .mm-usage-key b {margin-left:auto}
  .miemie-pm .mm-usage-home-top {flex-wrap:wrap}
}
`;
