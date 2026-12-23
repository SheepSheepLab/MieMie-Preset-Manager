// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from MieMie Story Director 1.1.0 src/ui/official-presentation.js; original contributors retain attribution.

const {mountWorkflowTabs} = require('./workflow-tabs.cjs');

// Presentation only: relocate the already-bound controls, never clone their
// handlers, rewrite config, call a provider or rebuild business state.
function mountOfficialDirectorPresentation({panel:window,host,resources,embedded}) {
  const panel=window.querySelector('.sp-panel');
  const doc=panel.ownerDocument, root=window.closest('#meeme-story-director-embedded');
  root.dataset.miemieDirectorUi='official';
  const q=name=>panel.querySelector(`[data-sp-${name}]`);
  const make=(tag,className,text)=>{const node=doc.createElement(tag);node.className=className;if(text)node.textContent=text;return node;};
  const svg=path=>`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  const icons={add:svg('<path d="M12 5v14M5 12h14"/>'),import:svg('<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>'),export:svg('<path d="M12 15V3m-4 4 4-4 4 4M4 16v4h16v-4"/>'),
    edit:svg('<path d="m14 5 5 5M4 20l5-1L20 8a2.8 2.8 0 0 0-4-4L5 15l-1 5z"/>'),more:svg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
    delete:svg('<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/>'),close:svg('<path d="m6 6 12 12M18 6 6 18"/>')};
  function iconButton(button,key,label,withText=false) {
    button.classList.add('md-icon-button');button.title=label;button.setAttribute('aria-label',label);
    button.innerHTML=icons[key]+(withText?`<span>${label}</span>`:'');
  }
  const oldCancelRow=panel.querySelector(':scope > .sp-row');
  const runtimeStatus=make('div','md-runtime-status');runtimeStatus.append(q('status'),q('cancel'));panel.append(runtimeStatus);
  if(oldCancelRow&&!oldCancelRow.children.length)oldCancelRow.remove();
  q('status').setAttribute('aria-live','polite');
  const tabs=panel.querySelector('.sp-tabs');
  // Reuse the live diagnostic controls below the connection picker.
  const debugDialog=q('dialog'),debugPage=make('section','md-debug-page');
  debugPage.setAttribute('data-sp-page-debug','');debugPage.setAttribute('aria-label','导演调试');
  debugPage.append(make('h3','sp-page-heading','导演调试'));
  debugPage.append(make('p','md-debug-privacy','隐私提醒：Debug 可能包含完整聊天上下文、角色资料及其他私人内容。分享或截图前请检查并删除敏感信息。'));
  const note=debugDialog.querySelector(':scope > p');note.classList.add('md-caption');debugPage.append(note,debugDialog.querySelector('.sp-row'),q('debug'));
  debugDialog.hidden=true;debugDialog.setAttribute('aria-hidden','true');q('open-debug').remove();

  const tabKeys=['expert','api'];
  const originalSelect=Object.fromEntries(tabKeys.map(name=>[name,q('tab-'+name).onclick]));
  const scroll=new Map(),content=panel.querySelector('.sp-tab-content');
  let selectedPage='api';
  function selectPage(name,focus=false) {
    if(!tabKeys.includes(name))return;
    // Original navigation closes editors/menus and keeps its existing refresh.
    if(name!==selectedPage)scroll.set(selectedPage,content.scrollTop);
    originalSelect[name]();
    const changed=selectedPage!==name;
    selectedPage=name;
    selectTab(name,focus);
    content.dataset.page=name;
    if(changed){
      embedded.connectionTab(name==='api'?apiPage:undefined);
      if(name==='api')q('debug-page').onchange();
      content.scrollTop=scroll.get(name)||0;
    }
  }
  const tabLabels={expert:'提示词',api:'接口与调试'};
  const selectTab=mountWorkflowTabs(tabs,tabKeys.map(key=>{
    const button=q('tab-'+key),page=q('page-'+key);
    button.id='md-tab-'+key;page.id='md-page-'+key;
    return {key,button,page,label:tabLabels[key]};
  }),resources.guard(selectPage));
  // One shared library card presentation for all three independent libraries.
  for(const kind of ['planning','requirement','writer']) {
    for(const action of ['add','import','export']) {
      const label=action==='add'?'新建':action==='import'?'导入':'导出全部';
      const button=q(kind+'-'+action),accessible=button.getAttribute('aria-label');
      iconButton(button,action,label,action!=='add');if(accessible)button.setAttribute('aria-label',accessible);
    }
  }
  const readonly=panel.querySelector('[data-sp-rules-preview]').closest('.sp-library-box');readonly.classList.add('md-preset-library');
  readonly.querySelector('header').append(make('small','md-readonly','只读 · 来自当前预设'));
  const apiPage=q('page-api');
  apiPage.append(debugPage);
  q('debug').tabIndex=0;q('debug').setAttribute('aria-label','检测日志');
  const editorLayer=make('div','md-editor-layer');editorLayer.hidden=true;panel.append(editorLayer);
  for(const kind of ['planning','requirement','writer']) {
    const dialog=q(kind+'-editor'),title=dialog.querySelector('strong');
    dialog.classList.add('md-dialog','md-editor');dialog.setAttribute('aria-modal','true');
    const header=make('header','md-editor-head');title.tabIndex=-1;header.append(title);dialog.prepend(header);
    editorLayer.append(dialog);
    q(kind+'-name').setAttribute('aria-label','名称');
    const content=q(kind+'-content');content.setAttribute('aria-label','内容');content.closest('label').classList.add('md-editor-content');
  }
  const template=q('planning-template'),templateTitle=q('planning-template-heading');
  template.classList.add('md-dialog','md-template');template.setAttribute('aria-modal','true');
  const templateHead=make('header','md-editor-head'),templateBody=make('div','sp-editor-body'),templateFooter=make('footer','sp-editor-footer');
  templateTitle.removeAttribute('autofocus');
  templateHead.append(templateTitle);
  templateBody.append(template.querySelector('p'),template.querySelector('.sp-template-options'));
  templateFooter.append(q('planning-template-close'));
  template.append(templateHead,templateBody,templateFooter);editorLayer.append(template);
  let activeEditor=null,covered=[];
  function openEditor(dialog,opener,entryId) {
    if(activeEditor?.dialog===dialog && activeEditor.entryId===entryId)return;
    if(activeEditor)closeEditor(activeEditor.dialog,false);
    activeEditor={dialog,opener,entryId};
    // Keep the host chrome and other windows outside the editor's inert scope.
    for(let node=editorLayer;node!==window;node=node.parentElement) {
      for(const sibling of node.parentElement.children) {
        if(sibling===node||sibling.inert||sibling.hasAttribute('inert'))continue;
        sibling.setAttribute('inert','');covered.push(sibling);
      }
    }
    editorLayer.hidden=false;dialog.open=true;
    dialog.querySelector('.sp-editor-body').scrollTop=0;
    dialog.querySelector('.md-editor-head strong').focus({preventScroll:true});
  }
  function closeEditor(dialog,restore=true) {
    if(activeEditor?.dialog!==dialog)return false;
    const {opener,entryId}=activeEditor;
    activeEditor=null;dialog.open=false;editorLayer.hidden=true;
    for(const node of covered)node.removeAttribute('inert');
    covered=[];
    if(restore&&!window.hidden&&!window.inert) {
      const pencil=entryId&&[...panel.querySelectorAll('.sp-requirement')].find(row=>row.dataset.entryId===entryId)?.children[2];
      (opener?.isConnected?opener:pencil)?.focus({preventScroll:true});
    }
    return true;
  }
  function dismissEditor(){return activeEditor?closeEditor(activeEditor.dialog):false;}
  resources.listen(editorLayer,'keydown',e=>{
    if(e.key!=='Tab'||e.defaultPrevented||!activeEditor)return;
    const dialog=activeEditor.dialog,controls=[...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled)')];
    const edge=e.shiftKey?controls[0]:controls.at(-1);
    if(doc.activeElement!==edge&&doc.activeElement!==dialog.querySelector('.md-editor-head strong'))return;
    e.preventDefault();(e.shiftKey?controls.at(-1):controls[0])?.focus();
  });
  const editorObserver=new host.MutationObserver(()=>{
    if(activeEditor&&(window.hidden||window.inert))closeEditor(activeEditor.dialog,false);
  });
  editorObserver.observe(window,{attributes:true,attributeFilter:['hidden','inert']});
  resources.add(()=>{editorObserver.disconnect();if(activeEditor)closeEditor(activeEditor.dialog,false);});
  const done=new WeakSet();
  function enhance(node) {
    if(node.nodeType!==1||!panel.contains(node))return;
    const rows=node.matches('.sp-requirement')?[node]:node.querySelectorAll('.sp-requirement');
    for(const row of rows) {
      if(done.has(row))continue;done.add(row);
      const name=row.querySelector('.sp-requirement-name');name.title='拖动排序；也可用上下方向键';
      const buttons=[...row.querySelectorAll(':scope > button')];
      iconButton(buttons[1],'edit','编辑 '+name.textContent);iconButton(buttons[2],'more','更多操作 '+name.textContent);buttons[2].setAttribute('aria-haspopup','true');
    }
    const menus=node.matches('.sp-entry-menu')?[node]:node.querySelectorAll('.sp-entry-menu');
    for(const menu of menus) {
      const buttons=menu.querySelectorAll('button');if(buttons.length!==2||done.has(buttons[0]))continue;done.add(buttons[0]);
      const labels=[...buttons].map(b=>b.getAttribute('aria-label'));
      iconButton(buttons[0],'export','导出',true);iconButton(buttons[1],'delete','删除',true);
      buttons.forEach((button,index)=>button.setAttribute('aria-label',labels[index]));
    }
  }
  // Escape dismisses a menu or editor before reaching the host's window-close shortcut.
  resources.listen(doc,'keydown',e=>{
    if(e.key!=='Escape'||e.isComposing||e.keyCode===229)return;
    const menu=[...panel.querySelectorAll('.sp-entry-menu')].find(m=>m.isOpen());
    if(menu){e.preventDefault();e.stopImmediatePropagation();menu.close();}
    else if(activeEditor&&!window.hidden&&!window.inert&&(window.contains(e.target)||e.target===doc)){
      e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)dismissEditor();
    }
  },true);
  // Chromium hands a mouse pointer over to HTML drag-and-drop by emitting
  // pointercancel (sometimes on the destination name). Do not let the touch
  // drag's cancellation handler discard an already-active HTML drag. Genuine
  // touch/pen cancellation and the unchanged drop/reorder handlers still run.
  resources.listen(doc,'pointercancel',e=>{
    if(e.pointerType!=='mouse')return;
    const name=e.target.closest?.('.sp-requirement-name');
    if(name&&panel.contains(name)&&name.parentElement.parentElement.querySelector('[data-dragging=true]'))e.stopImmediatePropagation();
  },true);
  enhance(panel);selectPage('expert');
  const observer=new host.MutationObserver(records=>{
    for(const record of records){
      if(record.target.matches?.('.sp-entry-menu'))enhance(record.target);
      for(const node of record.addedNodes)enhance(node);
    }
  });
  observer.observe(panel,{childList:true,subtree:true});
  resources.add(()=>observer.disconnect());
  return {capturePage:()=>selectedPage,restorePage:(name,debugSelection)=>{if(debugSelection)q('debug-page').value=debugSelection;selectPage(name);},
    openEditor,closeEditor,dismissEditor,
    activeEditor:()=>activeEditor?.dialog};
}

module.exports = {mountOfficialDirectorPresentation};
