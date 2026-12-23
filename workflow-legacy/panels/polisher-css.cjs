// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from MieMie Polisher 1.6.0 assets/theme.css; original contributors retain attribution.
module.exports = String.raw`
#meeme-translation-embedded .mt-picker-line{display:flex;gap:8px;align-items:flex-start}
#meeme-translation-embedded .mt-library-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:14px;flex-wrap:wrap}
#meeme-translation-embedded .mt-library-head .mt-page-heading{margin:0;min-width:0;font-size:16px}
#meeme-translation-embedded .mt-library-actions{display:flex;align-items:center;gap:5px;flex:none}
#meeme-translation-embedded .mt-library-actions button,#meeme-translation-embedded .mt-editor-actions:where(:not(.mm-dock-fixed)) button{margin:0;min-height:36px}
#meeme-translation-embedded .mt-library-new{display:inline-flex;align-items:center;justify-content:center;gap:4px;padding:5px 8px;white-space:nowrap;font-size:12px;background:var(--mm-tonal);color:var(--mm-text)}
#meeme-translation-embedded :is(.mt-library-new,.mt-icon-action,.mt-prompt-icon,.mt-prompt-check) svg{display:block;flex:none;width:17px;height:17px}
#meeme-translation-embedded .mt-icon-action{display:grid;place-items:center;padding:0;width:36px;min-width:36px;height:36px}
#meeme-translation-embedded .mt-prompt-list{display:grid;gap:6px}
#meeme-translation-embedded .mt-prompt-list:empty{display:none}
#meeme-translation-embedded .mt-library-examples{margin-top:17px;padding-top:12px;border-top:1px solid var(--mm-line)}
#meeme-translation-embedded .mt-library-examples h4{font-size:12px;font-weight:550;color:var(--mm-muted);margin:0 0 8px}
#meeme-translation-embedded .mt-prompt-row{position:relative;display:flex;align-items:center;gap:2px;min-width:0;min-height:51px;border:1px solid var(--mm-line);border-radius:12px;background:var(--mm-bg);transition:border-color .15s,background .15s}
#meeme-translation-embedded .mt-prompt-row:hover{border-color:var(--mm-line-strong);background:var(--mm-panel)}
#meeme-translation-embedded .mt-prompt-row[data-selected]{border-color:var(--mm-accent);background:var(--mm-tonal)}
#meeme-translation-embedded .mt-prompt-row:has(.mt-prompt-select:focus-visible){outline:2px solid var(--mm-accent);outline-offset:-2px}
#meeme-translation-embedded .mt-prompt-list{position:relative}
#meeme-translation-embedded .mt-prompt-row[data-dragging]{opacity:.32}
#meeme-translation-embedded .mt-prompt-row[data-drop]::after,#meeme-translation-embedded .mt-prompt-list[data-drop-end]::after{content:'';height:2px;background:var(--mm-accent);position:absolute;z-index:1;inset-inline:0;pointer-events:none}
#meeme-translation-embedded .mt-prompt-row[data-drop]::after{top:-5px}
#meeme-translation-embedded .mt-prompt-list[data-drop-end]::after{bottom:-5px}
#meeme-translation-embedded .mt-prompt-row.mt-prompt-ghost{position:fixed;margin:0;z-index:5;pointer-events:none;box-shadow:0 10px 24px #0e071bcc;border-color:var(--mm-accent);will-change:transform}
#meeme-translation-embedded .mt-prompt-row button{margin:0;border-color:transparent;background:transparent;color:var(--mm-text);box-shadow:none}
#meeme-translation-embedded .mt-prompt-row .mt-prompt-select{flex:1;min-width:0;align-self:stretch;display:flex;gap:8px;align-items:center;text-align:left;padding:4px 4px 4px 8px}
#meeme-translation-embedded [data-template-list] .mt-prompt-select{cursor:grab;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
#meeme-translation-embedded [data-template-list] [data-dragging] .mt-prompt-select{cursor:grabbing}
#meeme-translation-embedded .mt-prompt-row .mt-prompt-select:is(:hover,:focus-visible){background:transparent;border-color:transparent;outline:none;box-shadow:none}
#meeme-translation-embedded .mt-prompt-row .mt-prompt-select:active{transform:none}
#meeme-translation-embedded .mt-prompt-row .mt-prompt-edit:hover{background:var(--mm-tonal);color:#fff}
#meeme-translation-embedded .mt-prompt-row .mt-prompt-edit{margin-right:3px}
#meeme-translation-embedded .mt-prompt-icon{display:grid;place-items:center;flex:none;width:27px;height:27px;border-radius:8px;color:var(--mm-accent);background:var(--mm-tonal)}
#meeme-translation-embedded .mt-prompt-icon[data-kind=polish]{color:var(--mm-text)}
#meeme-translation-embedded .mt-prompt-copy{display:grid;flex:1;min-width:0;line-height:1.35}
#meeme-translation-embedded .mt-prompt-copy :is(strong,small){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#meeme-translation-embedded .mt-prompt-copy strong{font-weight:650;font-size:13px;color:var(--mm-text)}
#meeme-translation-embedded .mt-prompt-copy small{font-size:11px;color:var(--mm-muted)}
#meeme-translation-embedded .mt-prompt-check{display:block;flex:none;visibility:hidden;color:var(--mm-accent)}
#meeme-translation-embedded .mt-prompt-check svg{width:14px;height:14px}
#meeme-translation-embedded [data-selected] .mt-prompt-check{visibility:visible}
#meeme-translation-embedded .mt-editor-layer{position:absolute;inset:0;z-index:8;display:flex;align-items:center;justify-content:center;border-radius:inherit;background:#0d0819b8;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)}
#meeme-translation-embedded .mt-prompt-dialog{position:relative;inset:auto;margin:0;width:94%;height:94%;max-height:100%;min-height:0;padding:0;overflow:hidden;border:1px solid var(--mm-line-strong);border-radius:16px;background:var(--mm-panel);color:var(--mm-text);box-shadow:0 18px 46px #09050c9c}
#meeme-translation-embedded .mt-prompt-dialog[open]{display:flex;flex-direction:column;animation:mt-prompt-enter .18s cubic-bezier(.2,.75,.3,1) both}
#meeme-translation-embedded .mt-prompt-dialog form{display:flex;flex:1;flex-direction:column;min-height:0;margin:0}
#meeme-translation-embedded .mt-editor-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:15px 16px 12px;border-bottom:1px solid var(--mm-line);flex:none}
#meeme-translation-embedded .mt-editor-tools{display:flex;gap:6px;flex:none}
#meeme-translation-embedded .mt-editor-tools button{margin:0}
#meeme-translation-embedded .mt-editor-tools .mt-editor-delete{color:#f3a9c5}
#meeme-translation-embedded .mt-prompt-dialog h3{margin:0;font-size:17px;outline:none}
#meeme-translation-embedded .mt-prompt-dialog header small{margin-top:4px}
#meeme-translation-embedded .mt-editor-head{background:var(--mm-chrome)}
#meeme-translation-embedded .mt-editor-body{display:flex;flex:1;flex-direction:column;min-height:0;overflow:auto;overscroll-behavior:contain;scroll-padding-block:10px;padding:2px 16px 12px}
#meeme-translation-embedded .mt-editor-body>:not(.mt-editor-rules){flex:none}
#meeme-translation-embedded .mt-editor-body :is(input,textarea){display:block;font-size:16px}
#meeme-translation-embedded .mt-editor-body :is(input,textarea):focus{outline:2px solid var(--mm-accent);outline-offset:1px;border-color:var(--mm-accent)}
#meeme-translation-embedded .mt-editor-mode{position:relative;margin:10px 0}
#meeme-translation-embedded .mt-editor-mode label{margin:0 0 5px}
#meeme-translation-embedded button.mt-mode-trigger{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-height:44px;margin:0;padding:6px 10px;border:1px solid var(--mm-line);border-radius:8px;background:var(--mm-bg);color:var(--mm-text);text-align:left;font-size:15px}
#meeme-translation-embedded button.mt-mode-trigger:is(:hover,:focus-visible,[aria-expanded=true]):not(:disabled){background:var(--mm-tonal);border-color:var(--mm-accent)}
#meeme-translation-embedded button.mt-mode-trigger:active{transform:none}
#meeme-translation-embedded button.mt-mode-trigger:disabled{cursor:default;opacity:.85}
#meeme-translation-embedded .mt-mode-value{display:flex;align-items:center;gap:9px}
#meeme-translation-embedded :is(.mt-mode-chevron,.mt-mode-check) svg{display:block;width:16px;height:16px}
#meeme-translation-embedded .mt-mode-chevron{color:var(--mm-muted);transition:transform .16s}
#meeme-translation-embedded [aria-expanded=true] .mt-mode-chevron{transform:rotate(180deg)}
#meeme-translation-embedded .mt-mode-options{position:absolute;z-index:1;inset-inline:0;top:calc(100% + 5px);display:grid;gap:3px;padding:4px;border:1px solid var(--mm-line-strong);border-radius:9px;background:var(--mm-panel);box-shadow:0 6px 18px #0e081785;animation:mt-mode-enter .16s ease-out both}
#meeme-translation-embedded .mt-mode-option{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:9px;min-height:40px;padding:4px 7px;border:1px solid transparent;border-radius:6px;color:var(--mm-text);cursor:pointer}
#meeme-translation-embedded .mt-mode-option[aria-selected=true]{background:var(--mm-tonal);color:var(--mm-text)}
#meeme-translation-embedded .mt-mode-option[data-active]{border-color:var(--mm-line-strong);background:var(--mm-tonal);color:var(--mm-text)}
#meeme-translation-embedded .mt-mode-check{visibility:hidden;color:var(--mm-accent)}
#meeme-translation-embedded [aria-selected=true]>.mt-mode-check{visibility:visible}
@keyframes mt-mode-enter{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:translateY(0)}}
#meeme-translation-embedded label.mt-editor-rules{display:flex;flex:1 0 auto;flex-direction:column;margin-bottom:0}
#meeme-translation-embedded .mt-editor-rules textarea{flex:1;min-height:108px;resize:none}
#meeme-translation-embedded .mt-editor-body [role=status]{color:#ffc9dd;font-size:12px}
#meeme-translation-embedded .mt-editor-actions:where(:not(.mm-dock-fixed)){display:flex;gap:8px;padding:10px 16px;border-top:1px solid var(--mm-line);background:var(--mm-panel);flex:none}
#meeme-translation-embedded .mt-editor-actions:where(:not(.mm-dock-fixed)) button{flex:1;min-width:0;min-height:44px}
#meeme-translation-embedded .mt-editor-actions:where(:not(.mm-dock-fixed)) [data-template-save]{background:var(--mm-tonal);border-color:var(--mm-accent)}
@keyframes mt-prompt-enter{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}
@media(prefers-reduced-motion:reduce){#meeme-translation-embedded .mt-prompt-dialog[open],#meeme-translation-embedded .mt-mode-options{animation:none}}
@media(max-width:400px){#meeme-translation-embedded .mt-library-head{margin-bottom:10px}#meeme-translation-embedded .mt-library-head .mt-page-heading{font-size:14px}#meeme-translation-embedded .mt-prompt-dialog :is(header,.mt-editor-body,.mt-editor-actions:where(:not(.mm-dock-fixed))){padding-inline:12px}}
#meeme-translation-embedded .mt-tab-page:not([hidden]){animation:mt-page-in .2s ease-out}
@keyframes mt-page-in{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}
@media(prefers-reduced-motion:reduce){#meeme-translation-embedded .mt-tab-page:not([hidden]){animation:none}}

`;
