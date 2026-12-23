// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from MieMie Story Director 1.1.0 src/host/business-runtime.generated.js; original contributors retain attribution.
const StoryPlannerCore = require('../director.cjs');

function mountDirectorRuntime(options) {
  'use strict';
  const {host, resources, helpers, editorPresentation, embedded}=options;
  const {getVariables,replaceVariables,getPreset}=helpers;
  const doc=resources.document(host.document);
  const STORE={type:'extension',extension_id:'meeme_story_planner_v1'};
  let saved={};try{saved=getVariables(STORE)||{}}catch(_){}
  let config={custom:'',writerPrompt:StoryPlannerCore.DEFAULT_WRITER,...saved},disposed=false,diagnostic=null,debugPage='overview';
  const box=doc.createElement('section');box.className='sp-panel';box.innerHTML=`
<div class="sp-workspace"><nav class="sp-tabs" role="tablist" aria-label="故事导演设置"><button type="button" data-sp-tab-expert role="tab" aria-label="提示词" title="提示词"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="14" rx="3"/><path d="M8 9h8M8 13h5M8 17h3"/></svg></button><button type="button" data-sp-tab-api role="tab" aria-label="接口与调试" title="接口与调试"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg></button></nav><div class="sp-tab-content"><section data-sp-page-expert role="tabpanel" aria-label="提示词"><div class="sp-prompt-sections">
<section aria-labelledby="md-writer-heading">
<h3 id="md-writer-heading" class="sp-page-heading">主 API 提示词</h3>
<div class="sp-library-box"><header class="sp-library-tools"><h4>执笔要求</h4><div class="sp-library-actions"><button type="button" data-sp-writer-add aria-label="新建主 API 提示词" title="新建">+</button><button type="button" data-sp-writer-import>导入</button><button type="button" data-sp-writer-export>导出全部</button></div></header>
<input type="file" data-sp-writer-file accept=".json,application/json" hidden><div data-sp-writers role="list" aria-label="主 API 提示词列表"></div></div></section>
<section aria-labelledby="md-expert-heading">
<h3 id="md-expert-heading" class="sp-page-heading">副 API 提示词</h3>
<div class="sp-prompt-libraries">
<section class="sp-library-box"><header class="sp-library-tools"><h4>预设规划</h4></header><div data-sp-rules-preview role="list" aria-label="当前启用的规划条目"></div></section>
<section class="sp-library-box"><header class="sp-library-tools"><h4>导演规划</h4><div class="sp-library-actions"><button type="button" data-sp-planning-add aria-label="新建导演规划" title="新建">+</button><button type="button" data-sp-planning-import>导入</button><button type="button" data-sp-planning-export>导出全部</button></div></header>
<input type="file" data-sp-planning-file accept=".json,application/json" hidden><div data-sp-plannings role="list" aria-label="导演规划列表"></div></section>

<section class="sp-library-box"><header class="sp-library-tools"><h4>最高指令</h4><div class="sp-library-actions"><button type="button" data-sp-requirement-add aria-label="新建最高指令" title="新建">+</button><button type="button" data-sp-requirement-import>导入</button><button type="button" data-sp-requirement-export>导出全部</button></div></header>
<input type="file" data-sp-requirement-file accept=".json,application/json" hidden><div data-sp-requirements role="list" aria-label="最高指令列表"></div></section>

</div></section>
</div></section><section data-sp-page-api role="tabpanel" aria-label="接口与调试">
</section></div></div><dialog data-sp-planning-editor aria-label="编辑导演规划"><div class="sp-editor-body"><strong>编辑导演规划</strong><label>名称<input data-sp-planning-name></label><label>内容<textarea data-sp-planning-content placeholder="填写本条导演规划"></textarea></label></div><footer class="sp-editor-footer"><button type="button" data-sp-planning-close>完成</button></footer></dialog><dialog data-sp-requirement-editor aria-label="编辑最高指令"><div class="sp-editor-body"><strong>编辑最高指令</strong><label>名称<input data-sp-requirement-name></label><label>内容<textarea data-sp-requirement-content placeholder="填写本条最高指令"></textarea></label></div><footer class="sp-editor-footer"><button type="button" data-sp-requirement-close>完成</button></footer></dialog><dialog data-sp-writer-editor aria-label="编辑主 API 提示词"><div class="sp-editor-body"><strong>编辑主 API 提示词</strong><label>名称<input data-sp-writer-name></label><label>内容<textarea data-sp-writer-content placeholder="填写本条主 API 提示词"></textarea></label></div><footer class="sp-editor-footer"><button type="button" data-sp-writer-close>完成</button></footer></dialog><dialog data-sp-planning-template aria-label="选择导演规划模板"><strong data-sp-planning-template-heading tabindex="-1" autofocus>新建导演规划</strong><p>选择一种起始格式，内容可以自由修改。</p><div class="sp-template-options"><button type="button" data-sp-planning-single>单一</button><button type="button" data-sp-planning-multi>多合一</button><button type="button" data-sp-planning-custom>自定义</button></div><button type="button" class="sp-template-cancel" data-sp-planning-template-close>取消</button></dialog>
<p data-sp-status role="status"></p>
<button type="button" data-sp-open-debug>打开导演调试窗口</button>
<dialog data-sp-dialog aria-label="故事导演调试"><div class="sp-debug-head"><strong>故事导演 · 本轮检测</strong><button type="button" data-sp-close-debug>关闭</button></div><p>只读显示，不截断消息正文；不包含授权头。仅当前页面保存，清除或切换聊天后清空。</p><div class="sp-row"><select data-sp-debug-page aria-label="选择检测内容"><option value="overview">状态与用量</option><option value="rules">预设规划规则与来源</option><option value="expert">发给副API的完整请求</option><option value="task">副API完整报告</option><option value="writer">主API实际收到的消息</option></select><button type="button" data-sp-clear>清除记录</button></div><pre data-sp-debug></pre></dialog>
`;
  const directorRoot=doc.createElement('div');directorRoot.id='meeme-story-director-embedded';
  directorRoot.innerHTML='<section data-director-window><div data-director-content></div></section>';
  embedded.hostLayer.appendChild(directorRoot);resources.add(()=>directorRoot.remove());
  const directorWindow=directorRoot.querySelector('[data-director-window]');
  directorRoot.querySelector('[data-director-content]').appendChild(box);

  const el=n=>box.querySelector('[data-sp-'+n+']'),say=s=>{if(!disposed)el('status').textContent=s;};
  function debug(){if(disposed)return;
    let data='还没有故事规划请求。';
    if(diagnostic){
      const d=diagnostic;
      if(debugPage==='rules')data={planningRules:d.planningRules||null,contextFilter:d.contextFilter||null};
      else if(debugPage==='expert')data=d.expertRequest||'副API尚未发送';
      else if(debugPage==='task')data={rawResponse:d.expertResponse??null,report:d.report??null,handoff:d.handoff??null};
      else if(debugPage==='writer')data=d.writerMessages?{status:d.status,messages:d.writerMessages}:'主API尚未发送';
      else data={status:d.status,preset:d.preset,generationType:d.generationType,httpStatus:d.httpStatus,usage:d.usage,finishReason:d.finishReason,contextCharacters:d.contextCharacters,writerCharacters:d.writerCharacters,responsePreview:d.responsePreview};
    }
    el('debug').textContent=typeof data==='string'?data:JSON.stringify(data,null,2);
  }
  function closeDebug(){el('dialog').close?.();}
  el('open-debug').onclick=resources.guard(()=>{const dialog=el('dialog');if(!dialog.open)dialog.showModal?.();debug();});
  el('close-debug').onclick=resources.guard(closeDebug);
  el('debug-page').onchange=resources.guard(()=>{debugPage=el('debug-page').value;debug();});
  let renderedRules;
  function renderRules(variables){
    const signature=JSON.stringify(variables.flatMap(v=>v.sources.map(source=>[source.name,v.name])));
    if(signature===renderedRules)return;
    renderedRules=signature;
    const list=el('rules-preview');list.replaceChildren();
    for(const v of variables)for(const source of v.sources){const row=doc.createElement('div');row.className='sp-rule';row.setAttribute('role','listitem');const title=doc.createElement('div');title.textContent=source.name;const meta=doc.createElement('small');meta.textContent=v.name;row.appendChild(title);row.appendChild(meta);list.appendChild(row);}
    if(!list.children.length)list.textContent='当前没有启用的规划条目。';
  }
  function inspectRules(){if(disposed)return;try{renderRules(StoryPlannerCore.planningSources(getPreset('in_use')));}catch(e){renderedRules=undefined;el('rules-preview').textContent=e.message;}}
  const tabKeys=['expert','api'];
  // The integrated view docks this same tablist outside the content pane.
  const tabList=box.querySelector('.sp-tabs');
  const tab=key=>tabList.querySelector('[data-sp-tab-'+key+']');
  function selectTab(key,focus=false){
    closeDebug();
    for(const item of tabKeys){const button=tab(item);button.setAttribute('aria-selected',String(item===key));button.tabIndex=item===key?0:-1;el('page-'+item).hidden=item!==key;}
    if(key==='expert')inspectRules();if(focus)tab(key).focus?.();
  }
  for(const key of tabKeys){
    tab(key).onclick=resources.guard(()=>{closeRequirementEditor();selectTab(key);});
  }
  selectTab('api');

  // Page UI state is separate from persisted activation. Selecting a row does not toggle it.
  const newId=()=>host.crypto?.randomUUID?.()||('req-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
  const migrated=!Array.isArray(config.requirements);
  if(migrated){config.requirements=StoryPlannerCore.defaultRequirements();if(config.custom?.trim())config.requirements.push({id:newId(),name:'原导演补充要求',content:config.custom,enabled:true});}
  const upgraded=StoryPlannerCore.upgradeRequirements(config.requirements);config.requirements=upgraded.entries;
  if(!Array.isArray(config.plannings))config.plannings=[];
  const writerMigrated=!Array.isArray(config.writers);if(writerMigrated){const content=StoryPlannerCore.writerContent(config.writerPrompt??StoryPlannerCore.DEFAULT_WRITER);config.writers=content.trim()?[{id:newId(),name:'大纲扩写要求',enabled:true,content}]:[];}
  delete config.writerPrompt;
  delete config.custom;
  const persistRequirements=()=>{replaceVariables(config,STORE);};
  if((writerMigrated&&Object.prototype.hasOwnProperty.call(saved,'writerPrompt'))||upgraded.changed||(migrated&&saved.custom?.trim()))persistRequirements();
  function showLibraryDialog(dialog,opener,entryId) {
    if(editorPresentation)editorPresentation.open(dialog,opener,entryId);
    else if(!dialog.open)dialog.showModal();
  }
  function closeLibraryDialog(dialog,restore=true) {
    if(editorPresentation)editorPresentation.close(dialog,restore);
    else dialog.close?.();
  }
  const rootEl=el;
  function mountLibrary(kind,key,label){
  const el=n=>rootEl(kind==='requirement'?n:n.replace('requirements',kind+'s').replace('requirement',kind));
  let selectedRequirement=null,draggedRequirement=null,touchDrag=null,menuInvoker=null;
  const popover=doc.createElement('div');
  const nativePopover=typeof popover.showPopover==='function';
  const menu=nativePopover?popover:doc.createElement('dialog');
  menu.className='sp-entry-menu';
  if(nativePopover)menu.setAttribute('popover','auto');
  else menu.dataset.menuFallback='';
  menu.setAttribute('aria-label',label+'条目操作');box.appendChild(menu);
  const closeDialog=nativePopover?null:menu.close.bind(menu);
  menu.isOpen=()=>nativePopover?menu.matches(':popover-open'):menu.open;
  menu.close=()=>{
    if(menu.isOpen()){
      if(nativePopover)menu.hidePopover();
      else closeDialog();
    }
    if(nativePopover)menu.open=false;
    menuInvoker=null;
  };
  if(!nativePopover){
    menu.oncancel=resources.guard(event=>{event.preventDefault();menu.close();});
    menu.onclick=resources.guard(event=>{if(event.target===menu)menu.close();});
  }
  function openMenu(button,exp,remove){
    menu.replaceChildren();for(const item of [exp,remove])menu.appendChild(item);
    if(nativePopover){menu.showPopover();menu.open=true;}
    else menu.showModal();
    menuInvoker=button;
    const anchor=button.getBoundingClientRect(),size=menu.getBoundingClientRect();
    const bounds=embedded.hostLayer.getBoundingClientRect();
    menu.style.left=Math.max(bounds.left+8,Math.min(anchor.right-size.width,bounds.right-size.width-8))+'px';
    menu.style.transformOrigin=anchor.bottom+size.height+8>bounds.bottom?'bottom right':'top right';
    menu.style.top=Math.max(bounds.top+8,Math.min(anchor.bottom+size.height+8>bounds.bottom?anchor.top-size.height-6:anchor.bottom+6,bounds.bottom-size.height-8))+'px';

  }

  const selectedEntry=()=>config[key].find(e=>e.id===selectedRequirement);
  function closeRequirementEditor(){closeLibraryDialog(el('requirement-editor'));}
  function selectRequirement(id,opener=el('requirement-add')){selectedRequirement=id;paintRequirements();const entry=selectedEntry();if(entry){el('requirement-name').value=entry.name;el('requirement-content').value=entry.content;showLibraryDialog(el('requirement-editor'),opener,id);}else closeRequirementEditor();}
  function clearDrag(){if(touchDrag){touchDrag.row.style.transform='';delete touchDrag.row.dataset.touchDrag;touchDrag=null;}draggedRequirement=null;for(const row of el('requirements').children){delete row.dataset.dragging;delete row.dataset.dropTarget;}}
  function moveRequirement(fromId,toId){const from=config[key].findIndex(e=>e.id===fromId),to=config[key].findIndex(e=>e.id===toId);if(from<0||to<0||from===to)return;const [item]=config[key].splice(from,1);config[key].splice(to,0,item);persistRequirements();paintRequirements(fromId);}
  function exportRequirements(entries){
    const data={type:'meeme-director-requirements',version:1,library:kind,entries:entries.map(({name,content,enabled})=>({name,content,enabled}))};
    const url=resources.objectURL(new host.Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const link=doc.createElement('a');link.href=url;link.download='咩咩'+label+'.json';doc.body.appendChild(link);link.click();link.remove();resources.timeout(()=>resources.revokeURL(url),1000);
  }
  function paintRequirements(replayId=null){
    menu.close?.();const list=el('requirements');list.replaceChildren();el('requirement-export').disabled=!config[key].length;
    if(!config[key].length){const empty=doc.createElement('p');empty.textContent='暂无'+label+'，点击 + 新建。';list.appendChild(empty);}
    for(const entry of config[key]){
      const row=doc.createElement('div');row.className='sp-requirement';row.draggable=true;row.dataset.selected=String(selectedRequirement===entry.id);row.dataset.active=String(entry.enabled);row.setAttribute('role','listitem');
      const startDrag=e=>{e.stopPropagation?.();draggedRequirement=entry.id;const rect=row.getBoundingClientRect?.()||{left:0,top:0,width:240,height:48};if(e.dataTransfer){e.dataTransfer.setData('text/plain',entry.id);e.dataTransfer.effectAllowed='move';e.dataTransfer.setDragImage?.(row,Math.max(0,Math.min(rect.width,(e.clientX||rect.left)-rect.left)),Math.max(0,Math.min(rect.height,(e.clientY||rect.top)-rect.top)));}row.dataset.dragging='true';};
      row.ondragstart=resources.guard(startDrag);row.ondragend=resources.guard(clearDrag);
      row.ondragover=resources.guard(e=>{if(!draggedRequirement||draggedRequirement===entry.id)return;e.preventDefault();for(const item of list.children)delete item.dataset.dropTarget;row.dataset.dropTarget='true';if(e.dataTransfer)e.dataTransfer.dropEffect='move';});
      row.ondragleave=resources.guard(()=>{delete row.dataset.dropTarget;});row.ondrop=resources.guard(e=>{e.preventDefault();if(draggedRequirement)moveRequirement(draggedRequirement,entry.id);clearDrag();});
      const moveWithKeys=e=>{if(!['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();const index=config[key].findIndex(x=>x.id===entry.id),target=config[key][index+(e.key==='ArrowUp'?-1:1)];if(target)moveRequirement(entry.id,target.id);};
      const active=doc.createElement('input');active.type='checkbox';active.checked=entry.enabled;active.setAttribute('aria-label','启用 '+entry.name);active.onchange=resources.guard(()=>{entry.enabled=active.checked;row.dataset.active=String(entry.enabled);check.dataset.animate=String(entry.enabled);persistRequirements();});
      const check=doc.createElement('label');check.className='sp-jelly-check';if(replayId===entry.id)check.dataset.animate='true';const face=doc.createElement('span');face.className='sp-jelly-face';face.setAttribute('aria-hidden','true');const tick=doc.createElement('span');tick.className='sp-jelly-tick';face.appendChild(tick);check.appendChild(active);check.appendChild(face);
      const name=doc.createElement('button');name.type='button';name.className='sp-requirement-name';name.textContent=entry.name||'未命名要求';name.setAttribute('aria-label',entry.name+'，可拖拽或用上下方向键排序');name.draggable=true;name.ondragstart=resources.guard(startDrag);name.ondragend=resources.guard(clearDrag);name.onkeydown=resources.guard(moveWithKeys);
      for(const grip of [name]){
        grip.onpointerdown=resources.guard(e=>{if(e.pointerType==='mouse'||e.button>0)return;clearDrag();touchDrag={row,id:entry.id,startY:e.clientY,target:entry.id,moved:false};grip.setPointerCapture?.(e.pointerId);});
        grip.onpointermove=resources.guard(e=>{if(!touchDrag||touchDrag.id!==entry.id)return;const dy=e.clientY-touchDrag.startY;if(!touchDrag.moved&&Math.abs(dy)<6)return;e.preventDefault();touchDrag.moved=true;row.dataset.touchDrag='true';row.style.transform='translateY('+dy+'px)';const bounds=list.getBoundingClientRect();if(e.clientY<bounds.top+30)list.scrollTop-=12;if(e.clientY>bounds.bottom-30)list.scrollTop+=12;for(const item of list.children){delete item.dataset.dropTarget;const r=item.getBoundingClientRect();if(item!==row&&e.clientY>=r.top&&e.clientY<=r.bottom){touchDrag.target=item.dataset.entryId;item.dataset.dropTarget='true';}}});
        grip.onpointerup=resources.guard(()=>{if(!touchDrag)return;const {id,target,moved}=touchDrag;clearDrag();if(moved)moveRequirement(id,target);});grip.onpointercancel=resources.guard(clearDrag);
      }
      row.dataset.entryId=entry.id;
      const edit=doc.createElement('button');edit.type='button';edit.textContent='✎';edit.title='编辑';edit.setAttribute('aria-label','编辑 '+entry.name);edit.onclick=resources.guard(()=>selectRequirement(entry.id,edit));
      const exp=doc.createElement('button');exp.type='button';exp.textContent='↥ 导出';exp.title='导出此条目';exp.setAttribute('aria-label','导出 '+entry.name);exp.onclick=resources.guard(()=>{menu.close();exportRequirements([entry]);});
      const remove=doc.createElement('button');remove.type='button';remove.textContent='× 删除';remove.title='删除此条目';remove.setAttribute('aria-label','删除 '+entry.name);remove.onclick=resources.guard(()=>{menu.close();config[key]=config[key].filter(e=>e.id!==entry.id);persistRequirements();if(selectedRequirement===entry.id)selectRequirement(null);else paintRequirements();});
      const more=doc.createElement('button');more.type='button';more.textContent='···';more.title='更多操作';more.setAttribute('aria-label','更多操作 '+entry.name);let dismissOnClick=false;more.onpointerdown=resources.guard(()=>{dismissOnClick=menuInvoker===more&&menu.isOpen();});more.onclick=resources.guard(()=>{const dismiss=dismissOnClick||(menuInvoker===more&&menu.isOpen());dismissOnClick=false;if(dismiss)menu.close();else openMenu(more,exp,remove);});more.onpointercancel=resources.guard(()=>{dismissOnClick=false;});
      for(const node of [check,name,edit,more])row.appendChild(node);list.appendChild(row);
    }
  }
  function addEntry(content=''){const entry={id:newId(),name:'新建'+label,enabled:true,content};config[key].unshift(entry);persistRequirements();selectRequirement(entry.id);el('requirement-name').focus?.();}
  el('requirement-add').onclick=resources.guard(()=>{if(kind==='planning'){showLibraryDialog(rootEl('planning-template'),el('requirement-add'));rootEl('planning-template-heading').focus?.({preventScroll:true});}else addEntry();});
  if(kind==='planning'){
    const templates={single:'[输入标题]: (规则内容)',multi:'[输入标题]:(**逐条列出本回合将如何执行以下规则，不得改写或省略原规则内容。**)\n- 【输入标题】: 规则内容\n- 【输入标题】: 规则内容\n- 【输入标题】: 规则内容',custom:''};
    for(const [type,content] of Object.entries(templates))rootEl('planning-'+type).onclick=resources.guard(()=>{closeLibraryDialog(rootEl('planning-template'),false);addEntry(content);});
    rootEl('planning-template-close').onclick=resources.guard(()=>closeLibraryDialog(rootEl('planning-template')));
  }

  el('requirement-close').onclick=resources.guard(closeRequirementEditor);
  el('requirement-editor').oncancel=resources.guard(e=>{e.preventDefault();closeRequirementEditor();});
  for(const [field,key] of [['requirement-name','name'],['requirement-content','content']])el(field).oninput=resources.guard(()=>{const entry=selectedEntry();if(!entry)return;entry[key]=el(field).value;persistRequirements();if(key==='name')paintRequirements();});
  el('requirement-export').onclick=resources.guard(()=>exportRequirements(config[key]));
  el('requirement-import').onclick=resources.guard(()=>el('requirement-file').click());
  el('requirement-file').onchange=resources.guard(async()=>{try{const file=el('requirement-file').files?.[0];if(!file)return;const value=JSON.parse(await file.text());if(disposed)return;
    if(value?.format==='miemie-workflow-prompts'){
      embedded.importPrompts(value);const next=getVariables(STORE);
      for(const group of ['plannings','requirements','writers'])config[group]=next[group];
      for(const library of [planningLibrary,requirementLibrary,writerLibrary])library.refresh();
      return;
    }
    if(value?.library&&value.library!==kind)throw Error('请选择与当前提示词分类相符的文件。');
    const entries=StoryPlannerCore.importRequirements(value);const added=entries.map(e=>({...e,id:newId()}));config[key].unshift(...added);persistRequirements();selectRequirement(added[0]?.id||selectedRequirement);}catch(e){say(e.message);}finally{if(!disposed)el('requirement-file').value='';}});
  paintRequirements();

  return {refresh:paintRequirements,close:()=>{menu.close?.();clearDrag();closeRequirementEditor();if(kind==='planning')closeLibraryDialog(rootEl('planning-template'));},clearDrag};
  }
  const requirementLibrary=mountLibrary('requirement','requirements','最高指令');
  const planningLibrary=mountLibrary('planning','plannings','导演规划');
  const writerLibrary=mountLibrary('writer','writers','主 API 提示词');
  function closeRequirementEditor(){requirementLibrary.close();planningLibrary.close();writerLibrary.close();}
  function clearDrag(){requirementLibrary.clearDrag();planningLibrary.clearDrag();writerLibrary.clearDrag();}

  el('clear').onclick=resources.guard(()=>{embedded.clearDiagnostic();diagnostic=null;debug()});
  function refresh(report) {
    diagnostic=report;
    if(tab('api')?.getAttribute('aria-selected')==='true')debug();
  }
  resources.add(()=>{disposed=true;closeDebug();closeRequirementEditor();clearDrag();});
  refresh(embedded.diagnostic());inspectRules();
  return {panel:directorWindow,refresh};
}

module.exports = {mountDirectorRuntime};
