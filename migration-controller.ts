// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later
import type { ManagerState, NativePrompt, PresetAdapter, PromptPatch, RawPreset, Row, Snapshot, SourcePreset } from './contracts';
import type { PresetBindingService } from './chat-preset-coordinator';
import { clone, definitions, rowsFor } from './model';
import { newPresetId } from './preset-id';
import { applyEditorDelta, applyMigrationPlans, contentEditable, editorDelta, fullOverride, fullOverrideReason, insertionCategories, insertionSource, insertPrompt, matchingPrompts, sameMigrationSource, sameMigrationTarget, sourcePrompt, type MigrationPlan, type MigrationPosition } from './migration-model';
export interface BatchItem { sourceId:string; status:'ready'|'pending'|'confirmed'|'skipped'|'blocked'; reason:string; matches:string[]; plan:MigrationPlan|null; left:NativePrompt|null; right:NativePrompt|null }
export interface MigrationState {
  open:boolean; step:'list'|'batch-position'|'batch'|'candidates'|'compare'|'insert'; error:string; loading:boolean; checking:boolean;
  names:string[]; source:SourcePreset|null; selected:string|null; selectedIds:string[]; candidates:NativePrompt[];
  target:string; revision:string; groupId:string|number; bindingToken:string;
  targetId:string|null; left:string; leftPrompt:NativePrompt|null; rightPrompt:NativePrompt|null; position:MigrationPosition|null;
  batch:BatchItem[]|null; batchPosition:MigrationPosition|null; itemId:string|null; mode:string;
}
export interface MigrationController {
  state:MigrationState; open():Promise<boolean>; close(lifecycle?:boolean|'discard'):void; dispose():void;
  load(name:string):Promise<void>; select(id:string):void; bridge():void; chooseTarget(id:string):void;
  left(content:string):void; right(content:string):void; patchLeft(patch:PromptPatch):void; patchRight(patch:PromptPatch):void;
  overwrite():void; overwriteAll():void; fullReason():string;
  choosePosition(position:MigrationPosition):void; confirm():Promise<boolean>; back():void;
  editItem(id:string):void; skipItem(id:string):void; cancelBatch():void; editPosition():void; batchSummary():{ready:number;pending:number;confirmed:number;skipped:number;blocked:number;canConfirm:boolean}; confirmBatch():Promise<boolean>;
  adoptSnapshot(next:Snapshot):boolean;
  valid():boolean; sourceRows():Row[]; targetRows():Row[]; categories():ReturnType<typeof insertionCategories>;
}
interface Hooks { state:ManagerState; accept(next:Snapshot):void; snapshot():Snapshot; raw():RawPreset; revision():string; notify():void; dirty():void; captureChatScope():string|undefined; stage(raw:RawPreset,chatScope:string|undefined,source:SourcePreset):void; }
export function createMigrationController(adapter:PresetAdapter,binding:PresetBindingService|undefined,hooks:Hooks):MigrationController {
  const state:MigrationState={open:false,step:'list',error:'',loading:false,checking:false,names:[],source:null,selected:null,selectedIds:[],candidates:[],target:'',revision:'',groupId:100001,bindingToken:'',targetId:null,left:'',leftPrompt:null,rightPrompt:null,position:null,batch:null,batchPosition:null,itemId:null,mode:'手动核对'};
  let disposed=false,serial=0,sourceRequest=0,chatScope:string|undefined;
  const bindingToken=()=>binding?`${binding.state.chat.key}:${binding.state.epoch}`:'';
  const notify=()=>hooks.notify();
  const fail=(error:unknown)=>{state.error=error instanceof Error?error.message:'迁移未完成，草稿仍保留。';notify();};
  const validTarget=()=>state.target===hooks.state.snapshot?.name&&state.revision===hooks.revision()&&String(state.groupId)===String(hooks.state.snapshot?.activeGroupId)&&bindingToken()===state.bindingToken;
  const valid=()=>!disposed&&state.open&&!hooks.state.conflict&&validTarget();
  function guard(){if(!valid())throw Error('目标预设、活动分组、对话或版本已改变，旧确认已失效；草稿仍保留，请先处理冲突。');}
  function cancelDraft(){hooks.state.migrationDraft=null;hooks.dirty();}
  const item=()=>state.batch?.find(i=>i.sourceId===state.itemId);
  function batchDirty(){return !!state.batch?.some(i=>(i.status==='confirmed'||i.status==='ready')&&i.plan&&(i.plan.kind==='insert'||Object.keys(i.plan.delta.patch).length||i.plan.delta.unset.length));}
  function trackDraft(){
    if(state.step==='compare'&&state.rightPrompt){
      const base=definitions(hooks.raw()).find(p=>p.identifier===state.targetId)!;
      const delta=editorDelta(base,state.rightPrompt);
      hooks.state.migrationDraft={content:state.rightPrompt.content??'',baseline:base.content,patch:delta.patch,baselinePrompt:base,batchDirty:batchDirty()||!!delta.unset.length};
    }else if(state.batch||state.step==='insert')hooks.state.migrationDraft={content:'',baseline:'',batchDirty:batchDirty()||(['insert','batch-position'].includes(state.step)&&!!state.position)};
    else hooks.state.migrationDraft=null;
    hooks.dirty();
  }
  function clearItem(){state.targetId=null;state.leftPrompt=null;state.rightPrompt=null;state.left='';state.position=null;state.candidates=[];state.itemId=null;state.mode='手动核对';}
  let verification: AbortController | undefined;
  function cancelVerification(){
    const active=verification;
    verification=undefined; state.checking=false;
    active?.abort();
  }
  function back(){if(hooks.state.busy)return;cancelVerification();if(state.step==='batch-position'&&!state.batchPosition){cancelBatch();return;}state.step=state.batch?'batch':'list';clearItem();state.error='';trackDraft();notify();}
  function cancelBatch(){if(hooks.state.busy)return;cancelVerification();state.batch=null;state.batchPosition=null;state.step='list';clearItem();state.error='';cancelDraft();notify();}
  function close(lifecycle:boolean|'discard'=false){
    cancelVerification();++serial;++sourceRequest;state.open=false;state.loading=false;
    if(lifecycle==='discard'||(!hooks.state.conflict&&validTarget())){state.batch=null;state.batchPosition=null;state.step='list';clearItem();cancelDraft();}
    else if(!lifecycle)state.error='外部状态已改变，未确认草稿仍保留；请处理冲突或明确重新读取。';notify();
  }
  function chooseTarget(id:string){try{
    guard();if((hooks.state.busy||state.checking))return;
    const p=state.candidates.find(p=>p.identifier===id);if(!p||!contentEditable(p))throw Error('该目标正文受原生保护，不能覆盖，也不会自动转为新增。');
    state.targetId=id;state.step='compare';const saved=item();
    state.leftPrompt=clone(saved?.left??sourcePrompt(state.source!,state.selected!));state.left=state.leftPrompt.content??'';
    state.rightPrompt=clone(saved?.plan?.kind==='replace'&&saved.plan.targetId===id&&saved.right?saved.right:p);
    state.mode=saved?.plan?.kind==='replace'?saved.plan.mode:'手动核对';trackDraft();state.error='';notify();
  }catch(e){fail(e);}}
  function route(id:string){
    state.selected=id;const p=sourcePrompt(state.source!,id);state.candidates=matchingPrompts(hooks.raw(),p);state.error='';
    if(state.candidates.length===1)chooseTarget(state.candidates[0].identifier);
    else {state.step=state.candidates.length?'candidates':'insert';state.position=item()?.plan?.kind==='insert'?(item()!.plan as Extract<MigrationPlan,{kind:'insert'}>).position:null;trackDraft();notify();}
  }
  function selectedSource(source:SourcePreset,plans:MigrationPlan[]):SourcePreset {
    return {name:source.name,raw:source.raw,activeGroupId:source.activeGroupId,
      get fingerprint(){return source.fingerprint;},uses:plans.map(use)};
  }
  const use=(plan:MigrationPlan)=>({id:plan.sourceId,insert:plan.kind==='insert'});
  // A review is a set of edits against specific prompts. When the host
  // refreshes unrelated fields, carry those forward as the new save base.
  // A previously staged full preset still has its own write protection.
  function adoptSnapshot(next:Snapshot):boolean {
    const manager=hooks.state;
    if(!state.open||!valid()||manager.pendingRaw||manager.draft||manager.parametersDraft||
      state.target!==next.name||String(state.groupId)!==String(next.activeGroupId))return false;
    const replacements=new Set<string>(),search=new Set<string>();
    if(state.targetId)replacements.add(state.targetId);
    if(state.selected&&(state.step==='insert'||state.step==='candidates'))search.add(state.selected);
    for(const row of state.batch??[]){
      if(row.status==='skipped'||row.status==='blocked')continue;
      if(row.plan?.kind==='replace')replacements.add(row.plan.targetId);
      else search.add(row.sourceId);
    }
    const matches:NativePrompt[]=[];
    if(search.size){
      if(!state.source)return false;
      for(const prompt of definitions(state.source.raw))
        if(search.has(prompt.identifier))matches.push(prompt);
      if(matches.length!==search.size)return false;
    }
    if(!sameMigrationTarget(hooks.snapshot(),next,[...replacements],matches))return false;
    hooks.accept(next);
    state.revision=hooks.revision();
    return true;
  }
  async function checked(action:(fresh:SourcePreset)=>void):Promise<boolean>{
    if(disposed||hooks.state.busy||state.checking||state.loading)return false;
    const session=serial,request=sourceRequest;
    const check=verification=new AbortController();
    const current=()=>!disposed && verification===check && session===serial && request===sourceRequest && state.open;
    try{guard();if(!state.source)throw Error('请重新加载来源。');state.checking=true;state.error='';notify();
      const fresh=adapter.readLoadedPresetByName?.(state.source.name)??await adapter.readPresetByName!(state.source.name,check.signal);
      if(!current()||hooks.state.busy)return false;guard();
      const uses=state.step==='batch-position'?
        state.batch!.filter(i=>!i.matches.length&&i.status!=='blocked').map(i=>({id:i.sourceId,insert:true})):
        state.step==='batch'?state.batch!.flatMap(i=>i.plan&&(i.status==='ready'||i.status==='confirmed')?[use(i.plan)]:[]):
        [{id:state.selected!,insert:state.step==='insert'}];
      if(!sameMigrationSource(state.source,fresh,uses))throw Error('来源已修改，旧确认失效；临时草稿仍保留，请取消本次操作后重新加载来源。');
      const expected=hooks.snapshot();
      const loaded=adapter.listLoadedPresets?.();
      let actual:Pick<Snapshot,'name'|'raw'|'activeGroupId'>, latest:Snapshot|undefined;
      if(adapter.readLoadedPresetByName&&loaded){
        if(loaded.name!==expected.name)actual={...expected,name:loaded.name};
        else if(adapter.captureAppliedPreset&&!hooks.state.pendingRaw)actual=latest=adapter.captureAppliedPreset(loaded.name);
        else actual=adapter.readLoadedPresetByName(loaded.name);
      }else{
        try { actual=latest=await adapter.read(check.signal); } catch(error) {
          // Only legacy adapters without an in-memory view require a fresh
          // snapshot here. Keep the open migration draft recoverable.
          if(current())hooks.state.conflict=true;
          throw error;
        }
        if(!current()||hooks.state.busy)return false;guard();
      }
      const replacements=state.step==='compare'?[state.targetId!]:
        state.step==='batch'?state.batch!.flatMap(i=>i.plan?.kind==='replace'?[i.plan.targetId]:[]):[];
      const inserts=uses.filter(i=>i.insert).map(i=>sourcePrompt(fresh,i.id));
      const targetMatches=actual.name===expected.name&&String(actual.activeGroupId)===String(expected.activeGroupId)
        &&sameMigrationTarget(expected,actual,replacements,inserts);
      if(!targetMatches||latest&&latest.revision!==hooks.snapshot().revision&&!hooks.state.pendingRaw&&!adoptSnapshot(latest)){hooks.state.conflict=true;throw Error('原生目标已修改或切换，旧确认失效；草稿仍保留。');}
      action(fresh);state.error='';notify();return true;
    }catch(e){if(current())fail(e);return false;}
    finally{if(verification===check){verification=undefined;state.checking=false;notify();}}
  }
  const api:MigrationController={state,valid,adoptSnapshot,close,back,cancelBatch,chooseTarget,
    async open(){
      if(disposed||hooks.state.busy)return false;
      if(hooks.state.draft||hooks.state.parametersDraft){hooks.state.error='请先确认或取消当前条目／参数编辑，再打开预设条目迁移。';notify();return false;}
      if(state.open)return true;if(hooks.state.migrationDraft){state.open=true;notify();return true;}
      if(hooks.state.conflict){hooks.state.error='请先处理外部冲突；已有修改没有丢弃。';notify();return false;}
      if(!adapter.readPresetByName||(!adapter.directory&&!adapter.listLoadedPresets)){hooks.state.error='宿主未提供安全的来源只读能力。';notify();return false;}
      const snap=hooks.snapshot(),request=++serial;
      chatScope=hooks.captureChatScope();
      Object.assign(state,{open:true,step:'list',error:'',loading:true,names:[],source:null,selected:null,selectedIds:[],batch:null,batchPosition:null,target:snap.name,revision:hooks.revision(),groupId:snap.activeGroupId,bindingToken:bindingToken()});clearItem();notify();
      try{const names=adapter.listLoadedPresets?.()?.names??(await adapter.directory?.())?.supported;
        if(disposed||request!==serial||!state.open)return false;guard();state.names=(names??[]).filter(n=>n!==state.target);if(!state.names.length)state.error='没有其他可安全读取的已保存预设。';}
      catch(e){if(!disposed&&request===serial)fail(e);}finally{if(!disposed&&request===serial){state.loading=false;notify();}}return state.open;
    },
    async load(name){if(disposed||(hooks.state.busy||state.checking)||state.step!=='list')return;const request=++sourceRequest,session=serial;
      try{guard();if(name===state.target||!state.names.includes(name))throw Error('请选择其他已保存预设作为来源。');state.loading=true;state.error='';state.source=null;state.selected=null;state.selectedIds=[];notify();
        const result=adapter.readLoadedPresetByName?.(name)??await adapter.readPresetByName!(name);
        if(disposed||request!==sourceRequest||session!==serial||!state.open)return;guard();state.source=result;
      }catch(e){if(!disposed&&request===sourceRequest&&session===serial)fail(e);}finally{if(!disposed&&request===sourceRequest&&session===serial){state.loading=false;notify();}}
    },
    select(id){try{guard();if(state.loading||(hooks.state.busy||state.checking)||state.step!=='list')return;if(!state.source||!definitions(state.source.raw).some(p=>p.identifier===id))throw Error('来源条目已不存在。');
      state.selectedIds=state.selectedIds.includes(id)?state.selectedIds.filter(p=>p!==id):[...state.selectedIds,id];state.selected=state.selectedIds.at(-1)??null;state.error='';notify();}catch(e){fail(e);}},
    bridge(){try{guard();if(state.loading||(hooks.state.busy||state.checking)||state.step!=='list'||!state.source||!state.selectedIds.length)return;
      if(state.selectedIds.length===1){route(state.selectedIds[0]);return;}
      const selected=new Set(state.selectedIds),rows=api.sourceRows().filter(r=>selected.has(r.prompt.identifier));
      state.batchPosition=null;
      state.batch=rows.map(r=>{
        let reason='',matches:string[]=[];try{const p=sourcePrompt(state.source!,r.prompt.identifier);matches=matchingPrompts(hooks.raw(),p).map(p=>p.identifier);
          if(!matches.length)insertionSource(state.source!,p.identifier);
          else if(!matches.some(id=>contentEditable(definitions(hooks.raw()).find(p=>p.identifier===id)!)))reason='全部同名目标均受原生保护。';
        }catch(e){reason=e instanceof Error?e.message:'该条目不可安全迁移。';}
        return {sourceId:r.prompt.identifier,status:reason?'blocked':'pending',reason,matches,plan:null,left:null,right:null};
      });state.step=state.batch.some(i=>!i.matches.length&&i.status!=='blocked')?'batch-position':'batch';trackDraft();state.error='';notify();
    }catch(e){fail(e);}},
    editItem(id){try{guard();if((hooks.state.busy||state.checking))return;const next=state.batch?.find(i=>i.sourceId===id);if(state.step!=='batch'||!next||!next.matches.length||next.status==='blocked')throw Error(next?.reason??'批次条目已不存在。');state.itemId=id;route(id);}catch(e){fail(e);}},
    skipItem(id){try{guard();if((hooks.state.busy||state.checking))return;const next=state.batch?.find(i=>i.sourceId===id);if(state.step!=='batch'||!next||!next.matches.length)throw Error('只有同名条目需要手动跳过。');next.status='skipped';next.plan=null;next.left=null;next.right=null;trackDraft();state.error='';notify();}catch(e){fail(e);}},
    editPosition(){try{guard();if((hooks.state.busy||state.checking)||state.step!=='batch'||!state.batchPosition)return;clearItem();state.position=clone(state.batchPosition);state.step='batch-position';state.error='';notify();}catch(e){fail(e);}},
    batchSummary(){const items=state.batch??[],count=(status:BatchItem['status'])=>items.filter(i=>i.status===status).length;
      const ready=count('ready'),confirmed=count('confirmed'),pending=count('pending');
      return {ready,confirmed,pending,skipped:count('skipped'),blocked:count('blocked'),canConfirm:pending===0&&ready+confirmed>0};},
    left(content){api.patchLeft({content});},right(content){api.patchRight({content});},
    patchLeft(patch){if(state.step!=='compare'||(hooks.state.busy||state.checking)||!state.leftPrompt)return;Object.assign(state.leftPrompt,clone(patch));state.left=state.leftPrompt.content??'';notify();},
    patchRight(patch){if(state.step!=='compare'||(hooks.state.busy||state.checking)||!state.rightPrompt)return;Object.assign(state.rightPrompt,clone(patch));state.mode='手动核对';trackDraft();notify();},
    overwrite(){if(valid()&&state.step==='compare'&&!(hooks.state.busy||state.checking)){api.patchRight({content:state.left});state.mode='仅覆盖提示词';notify();}},
    fullReason(){return state.leftPrompt&&state.rightPrompt?fullOverrideReason(state.leftPrompt,state.rightPrompt):'请先选择目标。';},
    overwriteAll(){try{guard();if(state.step!=='compare'||(hooks.state.busy||state.checking))return;state.rightPrompt=fullOverride(state.leftPrompt!,state.rightPrompt!);state.mode='覆盖全部属性';trackDraft();state.error='';notify();}catch(e){fail(e);}},
    choosePosition(position){try{guard();if((hooks.state.busy||state.checking)||!['insert','batch-position'].includes(state.step))return;state.position=position;trackDraft();state.error='';notify();}catch(e){fail(e);}},
    async confirm(){if(!['compare','insert','batch-position'].includes(state.step))return false;
      return checked(fresh=>{
        if(state.step==='batch-position'){
          if(!state.position)throw Error('请选择统一插入位置。');
          if(state.position.kind==='category'&&!api.categories().some(c=>c.name===(state.position as {name:string}).name&&c.available))throw Error('该分类没有当前已挂接条目，请选择顶部或底部。');
          const position=clone(state.position);
          const additions=state.batch!.filter(i=>!i.matches.length&&i.status!=='blocked');
          for(const i of additions)insertionSource(fresh,i.sourceId);
          for(const i of additions){i.plan={sourceId:i.sourceId,kind:'insert',position:clone(position)};i.status='ready';}
          state.batchPosition=position;state.step='batch';clearItem();trackDraft();return;
        }
        let plan:MigrationPlan;
        if(state.step==='compare'){const original=definitions(hooks.raw()).find(p=>p.identifier===state.targetId)!;
          const delta=editorDelta(original,state.rightPrompt!);applyEditorDelta(hooks.raw(),state.targetId!,delta);
          // Validate left edits too; never mutate or write the source.
          const leftBase=sourcePrompt(fresh,state.selected!);applyEditorDelta(fresh.raw,leftBase.identifier,editorDelta(leftBase,state.leftPrompt!));
          plan={sourceId:state.selected!,kind:'replace',targetId:state.targetId!,delta,mode:state.mode};
        }else {if(!state.position)throw Error('请选择插入位置。');plan={sourceId:state.selected!,kind:'insert',position:clone(state.position)};insertPrompt(hooks.raw(),state.groupId,fresh,state.selected!,newPresetId(),state.position);}
        if(state.batch){const next=item()!;next.plan=plan;next.status='confirmed';next.left=clone(state.leftPrompt);next.right=clone(state.rightPrompt);state.step='batch';clearItem();trackDraft();}
        else {const next=plan.kind==='replace'?applyEditorDelta(hooks.raw(),plan.targetId,plan.delta):insertPrompt(hooks.raw(),state.groupId,fresh,plan.sourceId,newPresetId(),plan.position);
          cancelDraft();state.step='list';clearItem();if(next!==hooks.raw()){hooks.stage(next,chatScope,selectedSource(state.source!,[plan]));state.revision=hooks.revision();}}
      });
    },
    async confirmBatch(){if(state.step!=='batch'||!state.batch)return false;
      return checked(fresh=>{const summary=api.batchSummary();if(summary.pending)throw Error(`还有 ${summary.pending} 项需要核对或跳过。`);const plans=state.batch!.filter(i=>(i.status==='confirmed'||i.status==='ready')&&i.plan).map(i=>i.plan!);if(!plans.length)throw Error('本批次没有已确认的迁移方案。');
        const next=applyMigrationPlans(hooks.raw(),state.groupId,fresh,plans,newPresetId);
        state.batch=null;state.batchPosition=null;state.step='list';clearItem();cancelDraft();if(next!==hooks.raw()){hooks.stage(next,chatScope,selectedSource(state.source!,plans));state.revision=hooks.revision();}
      });
    },
    sourceRows(){return state.source?rowsFor(state.source.raw,state.source.activeGroupId):[];},
    targetRows(){return hooks.state.snapshot?.name===state.target?rowsFor(hooks.raw(),state.groupId):[];},categories(){return insertionCategories(hooks.raw(),state.groupId);},
    dispose(){disposed=true;cancelVerification();++serial;++sourceRequest;state.open=false;cancelDraft();state.source=null;state.names=[];state.batch=null;}
  };return api;
}
