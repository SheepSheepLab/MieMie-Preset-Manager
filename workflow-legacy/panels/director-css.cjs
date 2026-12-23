// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from MieMie Story Director 1.1.0 assets/official-ui.css; original contributors retain attribution.
module.exports = String.raw`
/* MieMie official language: Polisher 1.2.1 layout/type/navigation, Owner-approved Starsea Blue palette.
   Scoped to this product. Legacy CSS is removed only from the official mount. */
#meeme-story-director-embedded[data-miemie-director-ui]{
  --md-safe-top:env(safe-area-inset-top,0px);--md-safe-bottom:env(safe-area-inset-bottom,0px);
  --md-surface:var(--mm-panel);--md-input:var(--mm-bg);
  --md-line:var(--mm-line);--md-accent:var(--mm-accent);--md-highlight:var(--mm-accent);
  --md-text:var(--mm-text);--md-muted:var(--mm-muted);
  position:fixed;inset:0;pointer-events:none;z-index:2147483600;
  color:var(--md-text);font:14px/1.55 system-ui,sans-serif;color-scheme:dark;
}
#meeme-story-director-embedded *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
#meeme-story-director-embedded [hidden]{display:none!important}
#meeme-story-director-embedded [data-director-window]{
  position:fixed;pointer-events:auto;left:16px;top:20px;width:min(600px,calc(100vw - 32px));
  height:min(780px,calc(100dvh - 32px));max-height:calc(var(--md-viewport-height,100dvh) - 24px);
  display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--mm-accent);border-radius:16px;
  background:var(--mm-bg);box-shadow:0 12px 45px #0009;
}
#meeme-story-director-embedded [data-director-content]{display:flex;flex:1;min-height:0;overflow:hidden}
#meeme-story-director-embedded .sp-panel{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0}
#meeme-story-director-embedded .sp-panel button:where(:not(.mm-floating-dock button)),#meeme-story-director-embedded input,#meeme-story-director-embedded select,#meeme-story-director-embedded textarea{
  font:inherit;color:var(--mm-text);border:1px solid var(--md-line);border-radius:10px;background:var(--mm-panel);padding:10px 12px;margin:0;
}
#meeme-story-director-embedded .sp-panel button:where(:not(.mm-floating-dock button)){cursor:pointer;min-height:44px;transition:background .16s,border-color .16s,box-shadow .16s}
#meeme-story-director-embedded .sp-panel button:where(:not(.mm-floating-dock button)):hover:not(:disabled){background:var(--mm-tonal);border-color:var(--md-accent)}
#meeme-story-director-embedded .sp-panel button:where(:not(.mm-floating-dock button)):active:not(:disabled){background:var(--mm-tonal)}
#meeme-story-director-embedded .sp-panel button:where(:not(.mm-floating-dock button)):disabled{opacity:.4;cursor:not-allowed}
#meeme-story-director-embedded .sp-panel :is(button:where(:not(.mm-floating-dock button)),input,textarea,select):focus-visible{outline:2px solid var(--mm-accent);outline-offset:2px}
#meeme-story-director-embedded input:not([type=checkbox]),#meeme-story-director-embedded textarea,#meeme-story-director-embedded select{display:block;width:100%;min-width:0;min-height:42px;background:var(--md-input)}
#meeme-story-director-embedded textarea{resize:vertical;line-height:1.65}
#meeme-story-director-embedded input::placeholder,#meeme-story-director-embedded textarea::placeholder{color:var(--mm-muted);opacity:1}
#meeme-story-director-embedded label{display:block;color:var(--mm-text)}
#meeme-story-director-embedded label>input:not([type=checkbox]),#meeme-story-director-embedded label>textarea,#meeme-story-director-embedded label>select{margin-top:6px}
#meeme-story-director-embedded small,#meeme-story-director-embedded .md-caption{color:var(--md-muted);font-size:12px;line-height:1.6}
#meeme-story-director-embedded h3,#meeme-story-director-embedded h4,#meeme-story-director-embedded p{margin:0}
#meeme-story-director-embedded .sp-panel svg{display:block;width:20px;height:20px;flex-shrink:0}
#meeme-story-director-embedded .md-icon-button{display:inline-flex;align-items:center;justify-content:center;gap:6px}
#meeme-story-director-embedded [data-sp-cancel]{border-color:var(--mm-line-strong);color:var(--mm-text);font-size:12px}
#meeme-story-director-embedded .sp-workspace{display:flex;flex:1;flex-direction:column;gap:8px;min-height:0;min-width:0;padding:12px 16px}
#meeme-story-director-embedded .sp-tab-content{flex:1;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;padding:16px;background:var(--md-surface);border:1px solid var(--md-line);border-radius:12px;scrollbar-color:var(--mm-line-strong) transparent}
#meeme-story-director-embedded [role=tabpanel]:not([hidden]){animation:md-page-in .2s ease-out}
#meeme-story-director-embedded .sp-page-heading{font-size:16px;font-weight:700;margin:0 0 16px;letter-spacing:.025em}
#meeme-story-director-embedded :is(.sp-prompt-sections,.sp-prompt-libraries){display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
#meeme-story-director-embedded .sp-library-box{min-width:0;border:1px solid var(--mm-line);border-radius:12px;background:var(--mm-panel);overflow:hidden}
#meeme-story-director-embedded .sp-library-tools{display:flex;align-items:center;gap:8px;padding:10px calc(12px + var(--md-orb-clearance,0px)) 10px 12px;border-bottom:1px dashed var(--mm-line);background:var(--mm-panel)}
#meeme-story-director-embedded .sp-library-tools :is(h3,h4){margin:0 auto 0 0;line-height:1.35;font-weight:700}
#meeme-story-director-embedded .sp-library-tools h4{font-size:14px}
#meeme-story-director-embedded .sp-library-actions{display:flex;gap:2px;flex-shrink:0}
#meeme-story-director-embedded .sp-library-actions button{background:transparent;border-color:transparent;padding:6px;min-width:36px;min-height:36px;font-size:12px;border-radius:8px}
#meeme-story-director-embedded .sp-library-actions button:hover:not(:disabled){background:var(--mm-tonal);border-color:var(--md-accent)}
#meeme-story-director-embedded .sp-library-actions svg{width:17px;height:17px}
#meeme-story-director-embedded .md-readonly{font-size:10px}
#meeme-story-director-embedded :is([data-sp-rules-preview],[data-sp-plannings],[data-sp-requirements],[data-sp-writers]){padding:8px;max-height:242px;overflow:auto;overscroll-behavior:contain}
#meeme-story-director-embedded [role=list]>p{font-size:12px;padding:12px 6px;color:var(--md-muted)}
#meeme-story-director-embedded .sp-rule{padding:10px 8px;border-bottom:1px solid var(--mm-line)}
#meeme-story-director-embedded .sp-rule:last-child{border-bottom:0}
#meeme-story-director-embedded .sp-rule>div{display:block;font-size:13px;font-weight:500}
#meeme-story-director-embedded .sp-rule small{display:block;color:var(--mm-muted);font:11px/1.5 ui-monospace,monospace;margin-top:3px}
#meeme-story-director-embedded .sp-requirement{position:relative;display:flex;align-items:center;gap:6px;min-height:54px;padding:5px calc(6px + var(--md-orb-clearance,0px)) 5px 6px;margin-bottom:6px;border:1px solid var(--mm-line);border-radius:10px;background:var(--mm-bg);transition:background .16s,border-color .16s,box-shadow .16s}
#meeme-story-director-embedded .sp-requirement:last-child{margin-bottom:0}
#meeme-story-director-embedded .sp-requirement[data-active=true]{border-color:var(--mm-accent);background:var(--mm-tonal);box-shadow:inset 0 1px var(--mm-tonal)}
#meeme-story-director-embedded .sp-requirement:hover{border-color:var(--md-accent)}
#meeme-story-director-embedded .sp-requirement[data-selected=true]{border-color:var(--mm-accent);box-shadow:0 0 0 1px var(--mm-tonal)}
#meeme-story-director-embedded .sp-requirement[data-dragging=true]{opacity:.5}
#meeme-story-director-embedded .sp-requirement[data-touch-drag=true]{z-index:2;box-shadow:0 10px 24px #0007;opacity:.88}
#meeme-story-director-embedded .sp-requirement[data-drop-target=true]{border-color:var(--mm-accent);box-shadow:inset 0 -2px var(--mm-accent)}
#meeme-story-director-embedded .sp-requirement .sp-requirement-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:0;border-radius:7px;background:transparent;text-align:left;font-size:13px;padding:8px 4px;cursor:grab;touch-action:none}
#meeme-story-director-embedded .sp-requirement .sp-requirement-name:is(:hover,:active):not(:disabled){background:transparent}
#meeme-story-director-embedded .sp-requirement .sp-requirement-name:active{cursor:grabbing}
#meeme-story-director-embedded .sp-requirement>.md-icon-button{background:transparent;border-color:transparent;padding:0;width:36px;min-height:36px;flex:0 0 36px;border-radius:8px;color:var(--mm-muted)}
#meeme-story-director-embedded .sp-requirement>.md-icon-button:hover{border-color:var(--md-accent)}
#meeme-story-director-embedded .sp-requirement svg{width:18px;height:18px}
#meeme-story-director-embedded .sp-jelly-check{display:grid;place-items:center;position:relative;width:32px;height:40px;flex:0 0 32px;cursor:pointer}
#meeme-story-director-embedded .sp-jelly-check input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer;z-index:1}
#meeme-story-director-embedded .sp-jelly-face{display:grid;place-items:center;width:22px;height:22px;border-radius:7px;border:1.5px solid var(--mm-line-strong);background:var(--mm-bg);box-shadow:inset 0 1px #fff1}
#meeme-story-director-embedded .sp-jelly-tick{width:12px;height:7px;border:solid var(--mm-bg);border-width:0 0 2.5px 2.5px;transform:rotate(-45deg) scale(0);transition:transform .15s}
#meeme-story-director-embedded .sp-jelly-check input:checked+.sp-jelly-face{border-color:var(--mm-accent);background:var(--mm-accent);box-shadow:0 2px 8px var(--mm-tonal)}
#meeme-story-director-embedded .sp-jelly-check input:checked+.sp-jelly-face .sp-jelly-tick{transform:rotate(-45deg) scale(1)}
#meeme-story-director-embedded .sp-jelly-check input:focus-visible+.sp-jelly-face{outline:2px solid var(--mm-accent);outline-offset:3px}
#meeme-story-director-embedded .sp-jelly-check[data-animate=true] input:checked+.sp-jelly-face{animation:md-jelly .5s ease-out}
#meeme-story-director-embedded [data-sp-status]{flex:1;min-width:0;font-size:12px;color:var(--mm-muted);overflow-wrap:anywhere;max-height:60px;overflow:auto}
#meeme-story-director-embedded .md-runtime-status{display:flex;align-items:center;gap:10px;min-width:0;padding:0 16px 12px}
#meeme-story-director-embedded .md-runtime-status:not(:has([data-sp-status]:not(:empty),[data-sp-cancel]:not([hidden]))){display:none}
#meeme-story-director-embedded .md-runtime-status [data-sp-cancel]{flex-shrink:0}
#meeme-story-director-embedded input[type=checkbox]{accent-color:var(--md-accent);width:18px;height:18px;flex-shrink:0}
#meeme-story-director-embedded .sp-row{display:flex;align-items:flex-end;gap:12px}
#meeme-story-director-embedded .sp-row>label{flex:1;min-width:0;font-size:12px}
#meeme-story-director-embedded .md-editor-layer{position:absolute;inset:0;z-index:8;display:flex;align-items:center;justify-content:center;border-radius:inherit;background:#030b18b8;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)}
#meeme-story-director-embedded .md-dialog{position:relative;inset:auto;width:94%;max-height:94%;min-height:0;overflow:hidden;margin:0;padding:0;color:var(--md-text);background:var(--mm-panel);border:1px solid var(--mm-accent);border-radius:16px;box-shadow:0 18px 46px #0009}
#meeme-story-director-embedded .md-editor{height:94%}
#meeme-story-director-embedded .md-dialog[open]{display:flex;flex-direction:column;animation:md-dialog-in .18s cubic-bezier(.2,.75,.3,1) both}
#meeme-story-director-embedded .md-editor-head{flex:none;padding:15px 16px 12px;border-bottom:1px solid var(--mm-line)}
#meeme-story-director-embedded .md-editor-head strong{display:block;font-size:17px;line-height:1.4;outline:none}
#meeme-story-director-embedded .sp-editor-body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scroll-padding-block:10px;padding:12px 16px;display:flex;flex-direction:column;gap:10px}
#meeme-story-director-embedded .sp-editor-body label{font-size:14px;flex:none}
#meeme-story-director-embedded .sp-editor-body .md-editor-content{display:flex;flex:1 0 auto;flex-direction:column}
#meeme-story-director-embedded .sp-editor-body :is(input,textarea){font-size:16px}
#meeme-story-director-embedded .md-editor-content textarea{flex:1;min-height:108px;resize:none}
#meeme-story-director-embedded .sp-editor-footer:where(:not(.mm-dock-fixed)){flex:none;padding:10px 16px;border-top:1px solid var(--mm-line);background:var(--mm-bg)}
#meeme-story-director-embedded .sp-editor-footer:where(:not(.mm-dock-fixed)) button{width:100%;background:var(--mm-panel)}
#meeme-story-director-embedded .md-template p{font-size:12px;color:var(--md-muted);margin:0}
#meeme-story-director-embedded .sp-template-options{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
#meeme-story-director-embedded .sp-template-options button{background:var(--mm-panel);min-height:62px;border-color:var(--md-line)}
#meeme-story-director-embedded .md-debug-page{display:flex;flex-direction:column;gap:10px;min-width:0}
#meeme-story-director-embedded .md-debug-page .sp-page-heading{margin-bottom:0}
#meeme-story-director-embedded .md-debug-privacy{padding:10px 12px;color:var(--mm-text);font-size:12px;background:var(--mm-tonal);border-left:2px solid var(--md-accent);border-radius:4px}
#meeme-story-director-embedded .md-debug-page>.sp-row{align-items:center;flex-shrink:0;flex-wrap:wrap}
#meeme-story-director-embedded .md-debug-page select{flex:1;min-width:160px;font-size:12px}
#meeme-story-director-embedded .md-debug-page [data-sp-clear]{font-size:12px;flex-shrink:0}
#meeme-story-director-embedded [data-sp-debug]{white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;font:12px/1.75 ui-monospace,SFMono-Regular,Consolas,monospace;background:var(--mm-bg);border:1px solid var(--mm-line);border-radius:10px;padding:14px;margin:0;overflow:auto;overscroll-behavior:contain;min-height:100px;max-height:320px;min-width:0}
#meeme-story-director-embedded .sp-entry-menu{pointer-events:auto;inset:auto;position:fixed;margin:0;min-width:130px;padding:6px;max-width:calc(100vw - 16px);border:1px solid var(--mm-accent);border-radius:12px;color:var(--md-text);background:var(--mm-panel);box-shadow:0 12px 36px #0008;overflow:visible}
#meeme-story-director-embedded .sp-entry-menu:popover-open{animation:md-popover-in .16s ease-out}
#meeme-story-director-embedded .sp-entry-menu::backdrop{background:transparent;backdrop-filter:none;pointer-events:none}
#meeme-story-director-embedded .sp-entry-menu[data-menu-fallback]::backdrop{pointer-events:auto}
#meeme-story-director-embedded .sp-entry-menu[data-menu-fallback][open]{animation:md-popover-in .16s ease-out}
#meeme-story-director-embedded .sp-entry-menu button{display:flex;width:100%;justify-content:flex-start;background:transparent;border-color:transparent;min-height:40px;padding:8px 10px}
#meeme-story-director-embedded .sp-entry-menu button:last-child{color:#e4bdcc}
#meeme-story-director-embedded :is(.sp-tab-content,[role=list],dialog,pre,[data-sp-status]){scrollbar-width:thin;scrollbar-color:var(--mm-line-strong) transparent}
#meeme-story-director-embedded ::-webkit-scrollbar{width:5px;height:5px}
#meeme-story-director-embedded ::-webkit-scrollbar-track{background:transparent}
#meeme-story-director-embedded ::-webkit-scrollbar-thumb{background:var(--mm-line-strong);border-radius:6px}
@keyframes md-page-in{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}
@keyframes md-dialog-in{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}
@keyframes md-popover-in{from{opacity:0;transform:translateY(5px) scale(.96)}to{opacity:1;transform:none}}
@keyframes md-jelly{0%,100%{transform:scale(1)}30%{transform:scale(1.22,.8)}55%{transform:scale(.86,1.14)}75%{transform:scale(1.07,.94)}}
@media(max-width:420px){
 #meeme-story-director-embedded [data-director-window]{left:8px;top:8px;width:calc(100vw - 16px);height:calc(100dvh - 16px)}
 #meeme-story-director-embedded [data-sp-cancel]{padding:8px}
 #meeme-story-director-embedded .sp-workspace{padding:8px}
 #meeme-story-director-embedded .sp-tab-content{padding:10px}#meeme-story-director-embedded .sp-page-heading{font-size:14px;margin-bottom:12px}
 #meeme-story-director-embedded :is(.sp-prompt-sections,.sp-prompt-libraries){gap:12px}#meeme-story-director-embedded .sp-library-tools{padding:8px calc(8px + var(--md-orb-clearance,0px)) 8px 8px;gap:4px}
 #meeme-story-director-embedded .sp-library-tools h4{font-size:12px}
 #meeme-story-director-embedded .sp-library-actions{gap:0}
 #meeme-story-director-embedded .sp-library-actions button{min-width:44px;min-height:44px;padding:8px}#meeme-story-director-embedded .sp-library-actions span{display:none}
 #meeme-story-director-embedded .md-readonly{font-size:9px}#meeme-story-director-embedded [role=list]{padding:6px;max-height:230px}
 #meeme-story-director-embedded .sp-requirement{padding:3px calc(3px + var(--md-orb-clearance,0px)) 3px 3px;gap:1px;min-height:54px}#meeme-story-director-embedded .sp-requirement>.md-icon-button{width:44px;min-height:44px;flex-basis:44px}
 #meeme-story-director-embedded .sp-jelly-check{width:36px;height:44px;flex-basis:36px}#meeme-story-director-embedded .sp-requirement-name{font-size:12px!important;min-height:44px}
#meeme-story-director-embedded .sp-row{gap:8px}
 #meeme-story-director-embedded .md-dialog{border-radius:14px}
 #meeme-story-director-embedded :is(.md-editor-head,.sp-editor-body,.sp-editor-footer:where(:not(.mm-dock-fixed))){padding-inline:12px}
 #meeme-story-director-embedded .sp-template-options{gap:6px}#meeme-story-director-embedded .sp-template-options button{min-height:48px;padding-inline:4px}
 #meeme-story-director-embedded .md-debug-page select{flex-basis:100%;min-width:0}
}
@media(max-width:340px){
 #meeme-story-director-embedded .sp-library-tools:has(.sp-library-actions){padding-inline:6px;gap:2px}
}
@media(max-height:560px){
 #meeme-story-director-embedded .sp-workspace{padding-block:8px}
}
@media(prefers-reduced-motion:reduce){#meeme-story-director-embedded *,#meeme-story-director-embedded *::before,#meeme-story-director-embedded *::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}

`;
