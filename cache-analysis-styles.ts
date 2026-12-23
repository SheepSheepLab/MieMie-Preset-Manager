// SPDX-License-Identifier: GPL-3.0-or-later
export const cacheAnalysisStyles = `
.miemie-pm .mm-usage-cache {color:#e8e1ff;font-variant-numeric:tabular-nums}
.miemie-pm .mm-usage-cache-controls:not(:empty) {display:flex;flex-wrap:wrap;gap:7px;margin-bottom:10px}
.miemie-pm .mm-usage-cache-controls .mm-usage-cache-picker {
  display:flex;align-items:center;justify-content:space-between;flex:1 1 170px;gap:8px;min-height:38px;width:100%;
  color:#e6dbff;background:linear-gradient(120deg,#2f2449,#19152a);border:1px solid #bfa4fc55;
  border-radius:12px;padding:6px 11px;font:600 12px/1.42 system-ui;text-align:left;
}
.miemie-pm .mm-usage-cache-picker .mm-floating-value {min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.miemie-pm .mm-usage-cache-picker svg {width:15px;height:15px;color:#c7acf9;flex:none}
.miemie-pm .mm-usage-cache-picker[aria-expanded=true] svg {transform:rotate(180deg)}
.miemie-pm .mm-usage-cache-controls .mm-usage-cache-picker:is([aria-expanded=true],:focus-visible) {
  border-color:#bc98ff;box-shadow:0 0 0 2px #ba96ff30;
}
.miemie-pm .mm-usage-cache-head {display:flex;align-items:baseline;justify-content:space-between;gap:6px 10px;min-width:0}
.miemie-pm .mm-usage-cache-title {color:#f3edff;font:700 14px/1.5 system-ui;white-space:nowrap}
.miemie-pm .mm-usage-cache-model {overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#bdaddb;font:500 11px/1.5 system-ui}
.miemie-pm .mm-cache-hud .mm-usage-key:nth-child(2){--led:#65e7ca}
.miemie-pm .mm-cache-hud .mm-usage-key:nth-child(2) b {color:#7ce8d2}
.miemie-pm .mm-cache-hud .mm-usage-key:nth-child(3){--led:#ad91ff}
.miemie-pm .mm-cache-hud .mm-usage-key:nth-child(3) b {color:#d2baff}
.miemie-pm .mm-cache-hud .mm-usage-key b {white-space:normal;overflow-wrap:anywhere;text-align:end}
.miemie-pm .mm-cache-hud .mm-usage-center strong {font-size:clamp(9px,14.5cqi,16px)}
.miemie-pm .mm-usage-cache-hint,.miemie-pm .mm-usage-cache-prior,.miemie-pm .mm-usage-cache-line {
  margin:0;font:500 11px/1.55 system-ui;color:#b5accd;overflow-wrap:anywhere;
}
.miemie-pm .mm-cache-hud .mm-usage-cache-hint {padding-top:7px;border-top:1px dashed #c4aaff2b}
.miemie-pm .mm-usage-cache-compare,.miemie-pm .mm-cache-wait {
  margin-top:10px;padding:12px;border-radius:15px;border:1px solid #bba3f733;
  background:linear-gradient(140deg,#211a36bb,#100e20bf);overflow-wrap:anywhere;
}
.miemie-pm .mm-usage-cache-compare .mm-usage-cache-head {flex-wrap:wrap}
.miemie-pm .mm-usage-cache-shared {color:#d1baff;font-size:14px;font-weight:750}
.miemie-pm .mm-usage-cache-prior {margin-top:2px}
.miemie-pm .mm-usage-cache-rail {
  display:flex;gap:2px;height:7px;border-radius:9px;overflow:hidden;background:#090719;
  margin:12px 0 8px;box-shadow:0 0 12px #b69fff24;transform-origin:left;animation:mm-usage-grow .58s var(--mm-ease);
}
.miemie-pm .mm-usage-cache-slice {border-radius:6px;box-shadow:inset 0 1px 1px #ffffff80;min-width:1px}
.miemie-pm .mm-usage-cache-legend {display:flex;flex-wrap:wrap;gap:5px 14px}
.miemie-pm .mm-usage-cache-chip {display:inline-flex;align-items:center;gap:5px;color:#c0b7d9;font:500 11px/1.45 system-ui}
.miemie-pm .mm-usage-cache-chip::before {content:'';width:6px;height:6px;border-radius:50%;background:var(--led);box-shadow:0 0 6px var(--led)}
.miemie-pm .mm-usage-cache-size {color:var(--led)}
.miemie-pm .mm-usage-cache-change {
  --accent:#65e7ca;background:#0d0a1caa;margin:12px 0 9px;border-radius:4px 11px 11px 4px;
  padding:10px 11px;border-left:3px solid var(--accent);font:500 12px/1.5 system-ui;
}
.miemie-pm .mm-usage-cache-at,.miemie-pm .mm-usage-cache-tag {color:#ada1ca;font-size:11px}
.miemie-pm .mm-usage-cache-source {color:var(--accent);font-weight:600;margin-top:3px}
.miemie-pm .mm-usage-cache-fragment {display:grid;grid-template-columns:max-content minmax(0,1fr);gap:9px;margin-top:6px}
.miemie-pm .mm-usage-cache-snippet {color:#baafd4;white-space:pre-wrap}
.miemie-pm .mm-usage-cache-mark {color:#ffd2ae;background:#ffaf7720;border-radius:3px}
.miemie-pm .mm-usage-cache-fragment:last-child .mm-usage-cache-mark {color:#96f5e3;background:#65e7ca18}
.miemie-pm .mm-cache-empty {padding-block:32px;align-items:center;text-align:center}
.miemie-pm .mm-cache-empty svg {width:30px;height:30px;color:#bd9bff;filter:drop-shadow(0 0 8px #b487ff61)}
.miemie-pm .mm-log-cache,.miemie-pm .mm-log-cache-summary,.miemie-pm .mm-usage-cache-line {color:#8deada}
.miemie-pm .mm-log-cache {white-space:nowrap;font-size:10.5px}
.miemie-pm .mm-log-cache-summary,.miemie-pm .mm-usage-cache-line {flex:none;margin:7px 0 0;font:550 11px/1.45 system-ui;text-align:center}
@container (min-width:420px) {
  .miemie-pm .mm-usage-cache-compare {padding:15px 16px}
  .miemie-pm .mm-usage-cache-change {font-size:13px;padding:12px 14px}
  .miemie-pm .mm-usage-cache-chip,.miemie-pm .mm-usage-cache-hint,.miemie-pm .mm-usage-cache-prior {font-size:12px}
}
@media (prefers-reduced-motion:reduce) { .miemie-pm .mm-usage-cache-rail {animation:none} }
`;
