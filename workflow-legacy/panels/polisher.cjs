// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from MieMie Polisher 1.6.0 legacy-tool.js; original contributors retain attribution.
const {mountWorkflowTabs} = require('./workflow-tabs.cjs');
const {mountPromptLibrary, promptLibraryMarkup, promptEditorMarkup} = require('./polisher-library.cjs');
const {DEFAULT_RULES,WUXIA_EXAMPLE,protectedTagNames} = require('../polisher.cjs');

const baseStyles = `
#meeme-translation-embedded{position:fixed;right:16px;bottom:24px;z-index:10000;color:var(--mm-text);font:14px/1.55 system-ui;text-align:left;color-scheme:dark}
#meeme-translation-embedded *{box-sizing:border-box}#meeme-translation-embedded [hidden]{display:none!important}
#meeme-translation-embedded section{width:min(500px,calc(100vw - 32px));height:min(760px,calc(100dvh - 100px));display:flex;flex-direction:column;background:var(--mm-bg);border:1px solid var(--mm-line-strong);border-radius:16px;box-shadow:0 12px 45px #0009;overflow:hidden;margin-bottom:8px}
#meeme-translation-embedded .mt-body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 16px 12px;scrollbar-width:thin;scrollbar-color:var(--mm-line-strong) var(--mm-bg)}
#meeme-translation-embedded button:where(:not(.mm-button,.mm-floating-dock button)){font:inherit;color:var(--mm-text);background:var(--mm-panel);border:1px solid var(--mm-line);border-radius:10px;padding:8px 10px;margin:3px 0;cursor:pointer;transition:background .16s,border-color .16s,transform .16s}
#meeme-translation-embedded button:where(:not(.mm-button,.mm-floating-dock button)):hover{background:var(--mm-tonal);border-color:var(--mm-accent)}#meeme-translation-embedded button:where(:not(.mm-button,.mm-floating-dock button)):active{transform:scale(.98)}#meeme-translation-embedded button:where(:not(.mm-button,.mm-floating-dock button)):focus-visible{outline:2px solid var(--mm-accent);outline-offset:2px}
#meeme-translation-embedded button:where(:not(.mm-button,.mm-floating-dock button)):disabled{opacity:.5;cursor:wait}#meeme-translation-embedded button:where(:not(.mm-button,.mm-floating-dock button)).mt-compact{padding:5px 10px;font-size:12px}
#meeme-translation-embedded label{display:block;margin:10px 0;color:var(--mm-text)}#meeme-translation-embedded input,#meeme-translation-embedded textarea,#meeme-translation-embedded select{font:inherit;width:100%;color:var(--mm-text);background:var(--mm-bg);border:1px solid var(--mm-line);border-radius:10px;min-height:42px;padding:8px;margin-top:5px}
#meeme-translation-embedded input[type=checkbox]{width:auto;margin:0 7px 0 0;accent-color:var(--mm-accent)}#meeme-translation-embedded .mt-check{display:flex;align-items:center}
#meeme-translation-embedded textarea{min-height:130px;resize:vertical;line-height:1.6}#meeme-translation-embedded small{display:block;color:var(--mm-muted);font-size:12px}
#meeme-translation-embedded pre{max-height:300px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--mm-bg);border:1px solid var(--mm-line);border-radius:7px;padding:10px;font-size:12px;scrollbar-width:thin}
#meeme-translation-embedded p:where(:not(.mm-preset-dialog-name)){white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0}#meeme-translation-embedded .mt-actions{display:grid;grid-template-columns:1fr 1fr;gap:4px 8px}
#meeme-translation-embedded .mt-runtime-status{flex:none;margin:0;padding:0 16px 10px;font-size:12px;color:var(--mm-muted);max-height:70px;overflow:auto}
#meeme-translation-embedded .mt-hint{margin:7px 0 3px}
@media(prefers-reduced-motion:reduce){#meeme-translation-embedded *,#meeme-translation-embedded *::before{transition:none!important}}
@media(max-height:560px){#meeme-translation-embedded section{height:calc(100dvh - 70px)}#meeme-translation-embedded{bottom:8px}}
#meeme-translation-embedded .mt-inline-prompts{padding:8px 0 16px}
#meeme-translation-embedded .mt-inline-prompts textarea{min-height:87px;height:87px}
/* Keep the launcher and panel inside the visible viewport, outside body transforms. */
#meeme-translation-embedded{left:calc(var(--mt-vx,0px) + 8px)!important;top:calc(var(--mt-vy,0px) + 8px)!important;right:auto!important;bottom:auto!important;width:calc(var(--mt-vw,100vw) - 16px);height:calc(var(--mt-vh,100dvh) - 16px);pointer-events:none;z-index:2147483000}
#meeme-translation-embedded section{position:absolute;right:0;bottom:52px;width:min(500px,100%);height:min(760px,calc(100% - 52px));max-height:calc(100% - 52px);margin:0;pointer-events:auto}
#meeme-translation-embedded input[data-remember]{appearance:none;-webkit-appearance:none;flex:none;width:22px;height:22px;padding:0;border:1px solid var(--mm-line-strong);border-radius:6px;background:var(--mm-bg);display:inline-grid;place-content:center;cursor:pointer;transition:background .18s,border-color .18s,box-shadow .18s}
#meeme-translation-embedded input[data-remember]:checked{background:var(--mm-accent);border-color:var(--mm-accent);box-shadow:0 0 8px var(--mm-tonal)}
#meeme-translation-embedded input[data-remember]::after{content:"";width:10px;height:6px;border-left:2px solid white;border-bottom:2px solid white;transform:rotate(-45deg) scale(.5);opacity:0;transition:transform .18s,opacity .18s}
#meeme-translation-embedded input[data-remember]:checked::after{opacity:1;transform:rotate(-45deg) scale(1)}
#meeme-translation-embedded input[data-remember]:focus-visible{outline:2px solid var(--mm-accent);outline-offset:3px}
@media(max-height:360px){#meeme-translation-embedded [data-status]{max-height:36px}}
#meeme-translation-embedded .mt-prompt-columns{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
#meeme-translation-embedded .mt-prompt-col{min-width:0;border:1px solid var(--mm-line);border-radius:8px;padding:10px;background:var(--mm-panel)}
#meeme-translation-embedded .mt-prompt-col strong{display:block;color:var(--mm-text);font-size:14px}
#meeme-translation-embedded .mt-prompt-col label{margin:6px 0}#meeme-translation-embedded .mt-prompt-col textarea{display:block;min-height:87px}
/* Isolate the checkmark from host theme pseudo-elements. */
#meeme-translation-embedded input[data-remember]{position:relative;appearance:none!important;-webkit-appearance:none!important;background-image:none!important;color:transparent!important}
#meeme-translation-embedded input[data-remember]::before{content:none!important;display:none!important}
#meeme-translation-embedded input[data-remember]::after{content:""!important;position:absolute!important;display:block!important;left:50%!important;top:45%!important;margin:0!important;width:10px!important;height:6px!important;background:none!important;border:0!important;border-left:2px solid var(--mm-bg)!important;border-bottom:2px solid var(--mm-bg)!important;box-shadow:none!important;transform:translate(-50%,-50%) rotate(-45deg)!important;opacity:0!important}
#meeme-translation-embedded input[data-remember]:checked::after{opacity:1!important}
#meeme-translation-embedded select:disabled{opacity:.45;cursor:not-allowed}
#meeme-translation-embedded #mt-rules .mt-pad{padding-top:16px;padding-bottom:16px}
#meeme-translation-embedded .mt-prompt-notes{margin:12px 0 20px}
#meeme-translation-embedded .mt-protection-settings{display:grid;gap:24px}
#meeme-translation-embedded .mt-setting-block{display:grid;gap:10px}
#meeme-translation-embedded .mt-setting-block label{display:grid;gap:8px;margin:0}
#meeme-translation-embedded .mt-setting-block input,#meeme-translation-embedded .mt-setting-block textarea,#meeme-translation-embedded .mt-setting-block small,#meeme-translation-embedded .mt-setting-block button{margin:0}
#meeme-translation-embedded .mt-setting-block button{justify-self:start}

/* Horizontal tabs fill the existing fixed-height window; only page content scrolls. */
#meeme-translation-embedded .mt-body{display:flex;flex-direction:column;overflow:hidden;padding:12px 16px}
#meeme-translation-embedded .mt-workspace{display:flex;flex:1;min-height:0;min-width:0;flex-direction:column;gap:8px}
#meeme-translation-embedded .mt-tab-content{flex:1;min-width:0;min-height:0;overflow:auto;padding:16px;background:var(--mm-panel);border:1px solid var(--mm-line);border-radius:12px;scrollbar-width:thin;scrollbar-color:var(--mm-line-strong) transparent;overscroll-behavior:contain}
#meeme-translation-embedded .mt-page-heading{font-size:15px;font-weight:650;margin:0 0 14px;color:var(--mm-text)}
#meeme-translation-embedded .mt-inline-prompts{padding:0}
@media(max-width:420px){#meeme-translation-embedded .mt-body{padding:8px}#meeme-translation-embedded .mt-tab-content{padding:10px}#meeme-translation-embedded .mt-prompt-columns{grid-template-columns:minmax(0,1fr)}}
`;
const panelMarkup = `
<section hidden>
  <div class="mt-body" data-scroll>
    <div class="mt-workspace"><nav class="mt-tabs" role="tablist" aria-label="翻译与润色设置"><button type="button" data-rules id="mt-tab-rules" role="tab" aria-controls="mt-rules" aria-selected="false" tabindex="-1" aria-label="翻译/润色提示库" title="翻译/润色提示库"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14"/></svg></button><button type="button" data-prompts id="mt-tab-prompts" role="tab" aria-controls="mt-prompts" aria-selected="false" tabindex="-1" aria-label="提示词" title="提示词"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16M4 19h16M8 9l-3 3 3 3M16 9l3 3-3 3M11 15l2-6"/></svg></button><button type="button" data-config id="mt-tab-config" role="tab" aria-controls="mt-config" aria-selected="false" tabindex="-1" aria-label="接口与调试" title="接口与调试"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg></button></nav><div class="mt-tab-content" data-tab-content><div class="mt-tab-page" data-rules-pane id="mt-rules" role="tabpanel" aria-labelledby="mt-tab-rules" tabindex="0" hidden inert>${promptLibraryMarkup}
    </div>
    <div class="mt-tab-page" data-prompts-pane id="mt-prompts" role="tabpanel" aria-labelledby="mt-tab-prompts" tabindex="0" hidden inert>
      <h3 class="mt-page-heading" data-prompts-heading>前置与后置提示词</h3>
      <div class="mt-inline-prompts">
        <div class="mt-prompt-columns">
          <div class="mt-prompt-col">
            <strong>前置提示词</strong>
            <label>身份<select data-pre-role aria-label="前置提示词身份"><option value="system">系统</option><option value="user">用户</option><option value="assistant">AI助手</option></select></label>
            <textarea data-pre-text placeholder="留空不发送" aria-label="前置提示词内容"></textarea>
          </div>
          <div class="mt-prompt-col">
            <strong>后置提示词</strong>
            <label>身份<select data-post-role aria-label="后置提示词身份"><option value="system">系统</option><option value="user">用户</option><option value="assistant">AI助手</option></select></label>
            <textarea data-post-text placeholder="留空不发送" aria-label="后置提示词内容"></textarea>
          </div>
        </div>
      </div>
      <small class="mt-prompt-notes">用于当前模式的请求，按角色保存。发送顺序：前置 → 当前模式要求与术语 → 正文 → 尾部。身份按所选 role 发送，不启用接口专属预填充；接口是否接受尾部助手消息取决于服务。</small>
      <h3 class="mt-page-heading">保护标签与术语</h3>
      <div class="mt-protection-settings">
        <div class="mt-setting-block"><label>保护标签（翻译／润色共用）<textarea data-protected-tags placeholder="初始为空，按需填写"></textarea></label><small>只填开始标签，自动匹配结束标签；整段保留，不发送给处理API。每行一个标签，留空则不保护；修改自动保存。</small></div>
        <div class="mt-setting-block"><label>本角色术语表（每行：原词 = 译词）<textarea data-term-text placeholder="初始为空，按需填写"></textarea></label><small>修改自动保存。术语作为要求交给模型，不机械替换正文。</small></div>
      </div>
    </div>
    <div class="mt-tab-page" data-config-pane id="mt-config" role="tabpanel" aria-labelledby="mt-tab-config" tabindex="0" hidden inert>
    <div class="mt-debug-page" data-debug-pane><h3 class="mt-page-heading" data-debug-heading>本次调试</h3>
      <small>只在当前页面显示，不包含授权头；内容可能含剧情，请自行决定是否分享。</small><p>处理 API：实际消息、返回与诊断</p><pre data-log></pre><p>主 API：最后正文换回原文</p><p data-outgoing-status></p><pre data-main-log></pre></div>
    </div></div></div>
  </div>
  <p class="mt-runtime-status" data-status role="status" aria-live="polite" hidden></p>
${promptEditorMarkup}
</section>
`;
const panelTemplates = new WeakMap();

function mountPolisherTool(resources, embedded) {
  const {replaceVariables}=embedded;
  const host=embedded.host,doc=host.document;
  const defaults=()=>({mode:'translate',polishRules:'',target:'简体中文',rules:DEFAULT_RULES,terms:'',prePrompt:{text:'',role:'system'},postPrompt:{text:'',role:'system'},sendOriginal:false});
  const saved=embedded.settings();
  let config={protectedTags:'',...saved.config},cards=saved.cards||{};
  let library=Array.isArray(saved.library)?saved.library:[],templateSerial=0;
  const DEFAULT_TEMPLATE_ID='meeme-builtin-translation';
  const POLISH_TEMPLATE_ID='meeme-builtin-polish';
  const isDefault=t=>t.id===DEFAULT_TEMPLATE_ID||t.id===POLISH_TEMPLATE_ID;
  library=library.filter(t=>!isDefault(t));
  library.push({id:DEFAULT_TEMPLATE_ID,mode:'translate',name:'翻译示例',data:{target:'简体中文',rules:DEFAULT_RULES}});
  library.push({id:POLISH_TEMPLATE_ID,mode:'polish',name:'润色示例',data:{target:'简体中文',rules:WUXIA_EXAMPLE}});
  let disposed=false,debug=null,outgoing=null;
  let root=null;
  resources.add(()=>{disposed=true;root?.remove();});
  root=doc.createElement('div');root.id='meeme-translation-embedded';
  let template=panelTemplates.get(doc);
  if(!template){
    template=doc.createElement('template');
    template.innerHTML=panelMarkup;
    panelTemplates.set(doc,template);
  }
  root.append(template.content.cloneNode(true));
  const el=n=>root.querySelector('[data-'+n+']'),panel=root.querySelector('section');
  const say=t=>{if(!disposed&&el('status').textContent!==t){el('status').textContent=t;el('status').hidden=!t;}};
  const cardKey=embedded.card;
  const storedPrefs=()=>({...defaults(),...(cards[cardKey()]||{})});
  const selectedPrompt=(state=storedPrefs())=>library.find(item=>Object.hasOwn(state,'selectedPromptId')
    ? item.id===state.selectedPromptId : item.id===state.selections?.[state.mode??'translate']&&item.mode===(state.mode??'translate'));
  const prefs=()=>{
    const p=storedPrefs(),item=selectedPrompt(p);
    if(item){p.mode=item.mode;p.target=item.data.target;p[p.mode==='polish'?'polishRules':'rules']=item.data.rules;}
    return p;
  };
  function persist(){if(!disposed)replaceVariables({config,cards,library});}
  function paintCard(){const p=prefs();el('term-text').value=p.terms;el('pre-text').value=p.prePrompt?.text||'';el('pre-role').value=p.prePrompt?.role||'system';el('post-text').value=p.postPrompt?.text||'';el('post-role').value=p.postPrompt?.role||'system';paintMode();}
  function paintMode(){say('');promptLibrary.render();}
  function templateGuard(){if(disposed)throw Error('扩展已停用。');}
  function newId(){return Date.now().toString(36)+'-'+(++templateSerial)+'-'+Math.random().toString(36).slice(2,7);}
  function setSelectedPrompt(state,item){
    state.selectedPromptId=item.id;state.mode=item.mode;state.target=item.data.target;
    state[item.mode==='polish'?'polishRules':'rules']=item.data.rules;
    state.selections={...state.selections,[item.mode]:item.id};
  }
  function validatePrompt(item){
    if(!['translate','polish'].includes(item.mode)||typeof item.name!=='string'||!item.name.trim()||
      typeof item.data?.target!=='string'||typeof item.data?.rules!=='string')throw Error('提示词字段不完整或格式不兼容。');
  }
  function exportTemplate(t){
    const data={format:'meeme-prompt',version:1,mode:t.mode,name:t.name,target:t.data.target,rules:t.data.rules};
    const url=host.URL.createObjectURL(new host.Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    resources.add(()=>host.URL.revokeObjectURL(url));
    const a=doc.createElement('a');a.href=url;a.download=t.name.replace(/[\\/:*?"<>|]/g,'_')+'.json';doc.body.appendChild(a);a.click();a.remove();resources.timeout(()=>host.URL.revokeObjectURL(url),1000);
  }
  const promptLibrary=mountPromptLibrary({panel,resources,entries:()=>library,selectedId:()=>selectedPrompt()?.id,isExample:isDefault,say,
    actions:{guard:templateGuard,export:exportTemplate,
      select(id){
        templateGuard();ensureCard();const item=library.find(t=>t.id===id);if(!item||selectedPrompt()?.id===id)return;
        const state=storedPrefs();setSelectedPrompt(state,item);cards[cardKey()]=state;
        persist();paintMode();
      },
      save(id,input){
        templateGuard();validatePrompt(input);if(!input.data.target)throw Error('请填写目标语言。');
        const item={...input,id:id??newId()};
        if(id){
          const previous=library.find(t=>t.id===id);if(!previous||isDefault(previous))throw Error('此条目无法编辑。');
          for(const state of Object.values(cards)){
            const active=selectedPrompt(state)?.id===id;
            if(previous.mode!==item.mode&&state.selections?.[previous.mode]===id){state.selections[previous.mode]=null;}
            if(active)setSelectedPrompt(state,item);
          }
          library=library.map(t=>t.id===id?{...t,...item,data:{...t.data,...item.data}}:t);
        }else{library=[item,...library];}
        persist();paintMode();
      },
      import(value){
        if(value?.format==='miemie-workflow-prompts'){
          embedded.importPrompts(value);
          library=embedded.settings().library;
          paintMode();return;
        }
        if(value?.format!=='meeme-prompt'||value.version!==1)throw Error('提示词文件格式不兼容。');
        const item={id:newId(),mode:value.mode,name:value.name,data:{target:value.target,rules:value.rules}};validatePrompt(item);
        library=[item,...library];persist();paintMode();
      },
      remove(id){
        templateGuard();const item=library.find(t=>t.id===id);if(!item||isDefault(item))throw Error('此条目无法删除。');
        for(const state of Object.values(cards)){
          if(selectedPrompt(state)?.id===id){state.selectedPromptId=null;state.target=item.data.target;state[item.mode==='polish'?'polishRules':'rules']=item.data.rules;}
          for(const mode of ['translate','polish'])if(state.selections?.[mode]===id)state.selections[mode]=null;
        }
        library=library.filter(t=>t.id!==id);persist();paintMode();
      },
      move(id,position){
        templateGuard();const custom=library.filter(t=>!isDefault(t)),from=custom.findIndex(t=>t.id===id);
        if(from<0||position<0||position>=custom.length||from===position)return;
        const [item]=custom.splice(from,1);custom.splice(position,0,item);
        library=[...custom,...library.filter(isDefault)];persist();promptLibrary.render();return true;
      },
    },
  });
  function debugText(value){return typeof value==='string'?value:JSON.stringify(value,null,2);}
  function showDebug(){if(disposed||activeTab!=='config')return;el('log').textContent=debug?debugText(debug):'还没有处理请求。';el('main-log').textContent=outgoing?debugText(outgoing):'还没有处理主请求。';}
  function ensureCard(){if(disposed)throw Error('扩展已停用。');if(!cardKey()||!host.SillyTavern.getContext().chatId)throw Error('请先打开单人角色聊天。');}
  const tabs=['rules','prompts','config'];
  let activeTab=null;
  const tabScroll=new Map();
  function selectTab(name,focus=false){
    if(activeTab===name)return select(name,focus);
    const content=el('tab-content');
    if(activeTab)tabScroll.set(activeTab,content.scrollTop);
    activeTab=name;
    select(name,focus);
    embedded.connectionTab(name==='config'?el('config-pane'):undefined);
    if(name==='config')showDebug();
    content.scrollTop=tabScroll.get(name)||0;
  }
  const labels={rules:'提示库',prompts:'提示词',config:'接口与调试'};
  const select=mountWorkflowTabs(panel.querySelector('.mt-tabs'),tabs.map(key=>({
    key,button:el(key),page:el(key+'-pane'),label:labels[key],
  })),selectTab);
  selectTab('rules');

  el('term-text').oninput=()=>{try{ensureCard();cards[cardKey()]={...prefs(),terms:el('term-text').value};persist();}catch(e){say(e.message);}};
  function savePromptSupplements(){try{ensureCard();const prePrompt={text:el('pre-text').value,role:el('pre-role').value},postPrompt={text:el('post-text').value,role:el('post-role').value};for(const p of [prePrompt,postPrompt])if(!['system','user','assistant'].includes(p.role))throw Error('请选择有效身份。');cards[cardKey()]={...prefs(),prePrompt,postPrompt};persist();}catch(e){say(e.message);}}
  for(const side of ['pre','post']){el(side+'-text').oninput=savePromptSupplements;el(side+'-role').onchange=savePromptSupplements;}

  try{el('protected-tags').value=protectedTagNames(config.protectedTags).map(n=>'<'+n+'>').join('\n');}catch(_){el('protected-tags').value=config.protectedTags;}
  el('protected-tags').oninput=()=>{try{protectedTagNames(el('protected-tags').value);config.protectedTags=el('protected-tags').value;persist();}catch(e){say(e.message);}};
  paintCard();
  function refresh(report) {
    debug=report?.processing ?? null;
    if(report?.outgoing){outgoing=report.outgoing;el('outgoing-status').textContent=outgoing.status;}
    showDebug();
  }
  refresh(embedded.diagnostic());
  embedded.hostLayer.appendChild(root);
  return {panel,refresh,dismissEditor:promptLibrary.dismiss};
}

module.exports = {mountPolisherTool, baseStyles};
