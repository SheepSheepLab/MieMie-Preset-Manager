// SPDX-License-Identifier: GPL-3.0-or-later
import { createIcon } from './icons';
import { createFloatingPicker } from './floating-picker';
import { createParameterPresentation } from './parameter-presentation';
import { mountActionCapsule } from './action-capsule';
import { usageElements, compact, fmt } from './prompt-usage-chart';
import { cacheMetrics, cachePercent } from './cache-analysis';
import { fields, figures, describeSend, type SafetyView, type Rating } from './safety-summary';
import type { ContextLog, RequestSelection } from './context-log';
import type { LogSend, LogRound } from './context-log-store';

type Heading = {head: HTMLElement; title: HTMLElement; name: HTMLElement};
const names=['仇恨言论','骚扰','露骨性内容','危险内容'];
const levels:Record<string,string> = {NEGLIGIBLE:'可忽略',LOW:'低',MEDIUM:'中',HIGH:'高'};
const accents=['#65e7ca','#ff97b4','#93d5ff','#ffc58c'];
const violet='#b397ff', amber='#ffba80', sky='#84d8ff', mint='#6ae7cf';
const duration=(value?:number)=>value==null?'—':value>0&&value<10?Math.round(value)+' ms':(value/1000).toFixed(2)+' s';
const number=(n?:number)=>n==null?'未返回':fmt(n);
const valueText=(n:number)=>n>0&&n<.01?'<0.01':n<1&&n>.99?'>0.99':n.toFixed(2);
const short=(n?:number)=>n==null?'—':n>=1e5?compact(n):fmt(n);
const identify=(v:SafetyView)=>v.floor==null?(v.historical?'历史版本':'未关联楼层'):'#'+v.floor+' · 分支 '+v.branch;
const isNum=(score?:number|null):score is number=>score!=null&&Number.isFinite(score);
const reason=(m:SafetyView)=>{
 if(m.reason) return ['blockReason',m.reason];
 if(m.data?.hostBlock) return ['酒馆提示',m.data.hostBlock];
 if(m.end) return ['finishReason',m.end];
 if(m.native) return ['native_finish_reason',m.native];
 if(m.compat) return ['finish_reason',m.compat];
 if(m.err) return ['上游错误码',String(m.err)];
 return ['结束原因','未返回'];
};
function seal(m:SafetyView){
 const stroke=m.color===0?'M32 39l6 6 11-12':m.color===1||m.color===3?'M40 31v10m0 6v1':'M40 38v10m0-16v.8';
 return '<svg aria-hidden="true" class="mm-usage-safety-seal" viewBox="0 0 80 80"><defs><linearGradient id="mm-safety-glass" x1=".15" x2=".75" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".43"/><stop offset=".5" stop-color="currentColor" stop-opacity=".13"/><stop offset="1" stop-color="currentColor" stop-opacity=".28"/></linearGradient><linearGradient id="mm-safety-rim" x1=".2" y1="0" x2=".7" y2="1"><stop stop-color="#fff"/><stop offset=".55" stop-color="currentColor"/><stop offset="1" stop-color="currentColor" stop-opacity=".7"/></linearGradient></defs><g fill="none" stroke="currentColor"><circle cx="40" cy="40" r="35" stroke-width="2.5" stroke-dasharray="1 4" opacity=".35"/><circle cx="40" cy="40" r="31" opacity=".2"/><g class="glint"><path d="M11 27A32 32 0 0 1 38 8M69 53A32 32 0 0 1 42 72" stroke-linecap="round" stroke-width="1.7"/><circle cx="10" cy="30" r="1.8" fill="currentColor"/><circle cx="70" cy="50" r="1.8" fill="currentColor"/></g><path d="M40 15Q50 22 61 24V37Q61 54 40 65Q19 54 19 37V24Q30 22 40 15Z" fill="url(#mm-safety-glass)" stroke="url(#mm-safety-rim)" stroke-width="1.6"/><path d="M40 20Q50 26 56 27V38Q56 50 40 59Q24 50 24 38V27Q30 26 40 20Z" fill="#0c0b1a" fill-opacity=".36" stroke-opacity=".4" stroke-width=".85"/><path d="'+stroke+'" stroke-linejoin="round" stroke-linecap="round" stroke-width="3.2"/></g></svg>'
}

export function mountSafety(host: Window, parent: HTMLElement, layer:HTMLElement,
 heading:()=>Heading,actions:(back:()=>void)=>HTMLElement,log:ContextLog|undefined,selection:RequestSelection,openCache:()=>void){
 const doc=host.document, el=usageElements(doc);
 const page=el('section','safety mm-usage-cache');
 const detail=el('div','safety-layer mm-log-layer mm-modal-layer');
 detail.hidden=true; layer.append(detail);
 const controls=el('div','cache-controls'), hud=el('section','chart mm-safety-hud'),
       facts=el('section','cache-compare mm-safety-facts'), history=el('section','cache-compare mm-safety-history');
 let rows:LogRound[]=[], slots=new Set<string>();
 let scope='', revision=0, issue='', temporary=false, dirty=false;
 let unsubscribe:(()=>void)|undefined;
 let side: number|undefined;
 const describe=(send:LogSend)=>describeSend(send,slots);
 const pickers:ReturnType<typeof createFloatingPicker>[]=[];
 const button=(cls:string,label:string,onClick:()=>void)=>{
   const b=el('button',cls,label); b.type='button';b.addEventListener('click',onClick);return b;
 };
 const chip=(title:string,color:string)=>{
   const label=el('span','cache-chip',title);
   label.style.setProperty('--led',color);return label;
 };
 const title=(name:string,side?:HTMLElement)=>{
   const wrap=el('div','cache-head');wrap.append(el('strong','cache-title',name));
   if(side) wrap.append(side);return wrap;
 };
 let motion:ReturnType<typeof createParameterPresentation>|undefined, origin:HTMLElement|undefined;
 let closing=false, generation=0, active=false, entered=false;
 function close(animate=true){
   if(!origin)return false;
   if(animate&&closing)return true;
   const back=origin, own=++generation;
   closing=true;
   const finish=()=>{
     if(own!==generation)return;
     motion?.dispose();motion=undefined;origin=undefined;
     detail.hidden=true;detail.replaceChildren();closing=parent.inert=false;
     if(animate&&active&&dirty)void load();
     if(animate&&back.isConnected&&!parent.closest('[hidden]'))back.focus({preventScroll:true});
   };
   if(!animate||!motion)finish();
   else void motion.run(detail.firstElementChild as HTMLElement,false).then(finish);
   return true;
 }
 function inspect(trigger:HTMLElement,m:SafetyView){
   if(origin||!active)return;
   const head=heading(),dialog=el('section','safety-dialog mm-log-dialog mm-dialog mm-capsule-surface');
   head.title.textContent='接口回报字段';
   head.name.textContent=head.name.title=identify(m)+' · '+new Date(m.at).toLocaleString('zh-CN',{hour12:false});
   head.head.querySelector('.mm-tools-icon')?.replaceChildren(createIcon(doc,'safety'));
   dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');
   dialog.setAttribute('aria-labelledby',head.title.id);
   const scroll=el('div','safety-scroll mm-dialog-body mm-capsule-scroll');
   scroll.tabIndex=0;
   const data=fields(m), raw=JSON.stringify(data,null,2);
   scroll.append(title(m.via,el('span','cache-model',m.http==null?'未收到 HTTP 回报':'HTTP '+m.http)),
    el('p','cache-hint','请求模型 · '+m.model),el('p','cache-hint','仅列已收到的技术字段和本机计时。frame 为回报顺序。'),
    el('p','cache-hint','输入差值 · 未比较，本次没有同一请求的发送前计数。'),
    el('pre','safety-code',raw==='{}'?'本次没有可查看的回报字段。':raw));
   dialog.append(head.head,scroll,mountActionCapsule(actions(()=>close())));
   origin=trigger;parent.inert=true;detail.replaceChildren(dialog);detail.hidden=false;
   motion=createParameterPresentation(host,detail,trigger);
   void motion.run(dialog,true).then(()=>{
     if(origin===trigger&&!closing&&dialog.isConnected)head.title.focus({preventScroll:true});
   });
 }
 function gauge(group:HTMLElement,r:Rating|null,p:boolean){
   const score=r?.[p?1:3], category=r?.[p?0:2];
   const row=el('div','safety-gauge');
   const label=p?'风险概率':'严重程度', reading=category?(Object.hasOwn(levels,category)?levels[category]:category):'未返回';
   row.setAttribute('role','img');
   row.setAttribute('aria-label',label+' · 分数'+(isNum(score)?String(score):'未返回')+' · 等级'+reading);
   row.style.setProperty('--tone',p?violet:amber);
   if(isNum(score)){
     const track=el('span','safety-track');
     const mark=el('span','safety-fill');
     if(score>=0&&score<=1){mark.style.width=(score*100)+'%';track.append(mark)}
     row.append(track,el('b','safety-score',valueText(score)),el('span','safety-level',reading));
   } else {
     row.append(el('span','safety-none',category?'仅返回等级':'未返回'));
     if(category)row.append(el('b','safety-level',reading));
   }
   group.append(row);
 }
 function ratings(m:SafetyView){
   const section=el('section','safety-ratings');
   const tabs=el('div','filters'), scores=el('div','safety-scores');
   tabs.setAttribute('role','group');tabs.setAttribute('aria-label','评分对象');
   scores.setAttribute('aria-live','polite');
   const label=title('安全评分',tabs);
   const render=(side:number)=>{
     Array.from(tabs.children).forEach((b,i)=>b.setAttribute('aria-pressed',String(i===side)));
     const data=side===0?m.input:m.rating;
     scores.replaceChildren();
     scores.removeAttribute('data-grade-only');
     if(!data?.some(Boolean)){
       const copy=side===1&&m.status==='输入被拦截'&&!m.candidate?'输入已被拦截，没有生成候选。':'本次未返回'+(side?'输出':'输入')+'安全评分。';
       scores.append(el('p','safety-missing',copy));
       return;
     }
     const hasValue=data.some(r=>isNum(r?.[1])||isNum(r?.[3]));
     const hasSeverity=data.some(r=>r?.[2]||isNum(r?.[3]));
     const hasBlock=data.some(r=>r?.[4]!=null);
     scores.toggleAttribute('data-grade-only',!hasValue&&!hasSeverity);
     const legend=el('div','cache-legend');
     legend.append(chip('风险概率',violet));
     if(hasSeverity)legend.append(chip('严重程度',amber));
     legend.append(el('span','safety-scale',hasValue?'分数 0 – 1':'仅返回等级'));
     scores.append(legend);
     data.forEach((r,i)=>{
       const item=el('div','safety-row'), cat=el('div','safety-category');
       const blocked=r?.[4], state=r?.[5]&&!blocked?'曾拦截':blocked==null?'未返回':blocked?'已拦截':'未拦截';
       cat.append(el('strong','safety-kind',names[i]));
       if(hasBlock&&r)cat.append(el('span','safety-hit',state));
       cat.dataset.block=r?.[5]?'true':blocked==null?'unknown':String(blocked);
       item.append(cat);
       if(r){gauge(item,r,true);if(hasSeverity)gauge(item,r,false);}
       else item.append(el('span','safety-absent','未返回'));
       scores.append(item);
     });
     const absent=[!hasSeverity?'严重程度':'',!hasBlock?'各项拦截状态':''].filter(Boolean);
     if(absent.length)scores.append(el('p','cache-hint','接口未返回'+absent.join('和')+'。'));
   };
   ['输入','输出'].forEach((name,i)=>tabs.append(button('safety-side',name,()=>{side=i;render(i);})));
   section.append(label,scores);
   render(side??(m.step==='input'?0:1));return section;
 }
 function overview(m:SafetyView,original:SafetyView){
   hud.style.setProperty('--state',accents[m.color]);
   const top=el('div','safety-top'),shield=el('span','safety-emblem');
   shield.innerHTML=seal(m);
   const copy=el('div','safety-description'), heading=el('div','safety-status');
   const fields=button('safety-receipt',m.source,()=>inspect(fields,original));
   fields.setAttribute('aria-label',m.source+'，查看回报字段');fields.setAttribute('aria-haspopup','dialog');
   const [key,signal]=reason(m),line=el('div','safety-signal',key+' · ');
   line.append(el('b','safety-result',signal));
   const v=m.version||('请求 '+m.model);
   heading.append(el('strong','safety-state',m.status),fields);
   copy.append(heading,line,el('div','safety-via',[m.via,m.live==null?'':m.live?'流式':'非流式',v].filter(Boolean).join(' · ')));
   top.append(shield,copy);
   const strip=el('div','strip'), {input}=figures(m);
   const metric=(name:string,value:string,color:string,full?:string)=>{
      const block=el('span','cap');block.style.setProperty('--mm-seg',color);
      block.style.setProperty('--mm-order',String(strip.childElementCount));
      block.append(el('small','safety-label',name),el('b','safety-value',value));
      if(full)block.title=full;strip.append(block);
   };
   metric('输入 Token',input==null?'未返回':short(input),violet,number(input));
   metric('首字响应',original.live===false?'非流式':original.first==null?'未观测':duration(original.first),sky);
   metric('总耗时',original.ms==null?'未观测':duration(original.ms),mint);
   hud.replaceChildren(top);
   if(m.note)hud.append(el('p','cache-hint',m.note));
   if(m.native&&m.compat)hud.append(el('p','cache-hint','finish_reason · '+m.compat));
   hud.append(ratings(m),strip);
 }
 function breakdown(m:SafetyView){
   const {input,output,thought,cached,tool,total}=figures(m);
   const {rate}=cacheMetrics({inputTokens:input,cachedTokens:cached});
   const headline=el('strong','cache-shared',total!=null?fmt(total)+' Token':'总量未返回');
   facts.replaceChildren(title('Token 构成',headline));
   const entries:[string,number|undefined,string][]=[['输入',input,violet],['输出',output,sky]];
   if(m.usage||!m.oa)entries.push(['思考',thought,amber]);
   if(tool!=null)entries.push(['工具输入',tool,mint]);
   const sum=entries.reduce((s,[,v])=>s+(v??0),0);
   const rail=el('div','cache-rail'),grid=el('div','safety-composition');
   rail.setAttribute('aria-hidden','true');
   for(const [term,value,color] of entries){
     const item=el('div','safety-pair');
     item.append(chip(term,color),el('b','safety-number',number(value)));grid.append(item);
     if(value!=null && value>0){
       const slice=el('span','cache-slice');slice.style.cssText='flex:'+value+' 1 0;background:'+color;
       rail.append(slice);
     }
   }
   if(total!=null&&sum===total&&total>0)facts.append(rail);
   if(input==null&&output==null&&thought==null&&tool==null&&total==null&&cached==null) {
     facts.replaceChildren(title('Token 构成'),el('p','safety-fallback','本次未返回 Token 用量。'));
   } else facts.append(grid);
   if(m.oa&&!m.usage&&thought!=null)facts.append(el('p','cache-hint','其中推理 '+fmt(thought)+' Token，已计入输出。'));
   if(m.multi)facts.append(el('p','cache-hint','用量和总耗时按整次请求统计。首字与速度取首个候选。'));
   if(m.version&&m.version!==m.model)facts.append(el('p','cache-hint','请求模型 · '+m.model));
   const stat=(what:string,value:string)=>{
     const line=el('div','safety-stat');
     line.append(el('span','safety-caption',what),el('strong','safety-result',value));
     facts.append(line);
   };
   if(m.source==='酒馆转换'&&m.oa)facts.append(el('p','cache-hint','用量经过宿主转换，缺失字段可能被补为零。'));
   if(input!=null&&cached!=null&&cached>input)facts.append(el('p','cache-hint','缓存比输入多，未计算命中率。'));
   const speed=m.speed!=null?m.speed.toFixed(1)+' 字/秒':m.live===false?'非流式':'未观测';
   stat('正文速度',speed);
   // An assembly estimate or a previous generation is not a paired countTokens result.
   const go=button('safety-stat mm-safety-cache','',openCache);
   const cacheValue=cached==null?'未返回':fmt(cached)+' Token'+(rate==null?'':' · '+cachePercent(rate));
   go.append(el('span','safety-caption','输入缓存命中'),el('strong','safety-result',cacheValue));
   go.setAttribute('aria-label','输入缓存命中 '+cacheValue+'，查看该次缓存分析');
   facts.append(go);
 }
 function recent(current:string){
   const table=el('div','safety-changes'),headers=el('div','safety-headings');
   const values=rows.map(r=>describe(r.sends.at(-1)!));
   const max=Math.max(...values.map(m=>m.ms??0));
   ['发送时间','输入','首字','总耗时'].forEach(name=>headers.append(el('span','safety-col',name)));
   table.append(headers);
   values.forEach((m,k)=>{
     const r=rows[k],selected=current===r.id;
     const b=button('safety-round','',()=>jump(r.id));
     b.title=identify(m)+' · '+m.status;
     const entry=figures(m);
     b.setAttribute('aria-current',String(selected));
     b.setAttribute('aria-label',[identify(m),m.time,m.status,'输入 '+number(entry.input),'首字 '+duration(m.first),'总耗时 '+duration(m.ms)].join('，'));
     b.style.setProperty('--led',accents[m.color]);
     const clock=chip(m.time,accents[m.color]);
     const time=el('span','safety-elapsed',duration(m.ms));
     if(max&&m.ms!=null)time.style.setProperty('--bar',100*m.ms/max+'%');
     b.append(clock,el('span','safety-count',short(entry.input)),el('span','safety-first',duration(m.first)),time);
     table.append(b);
   });
   history.replaceChildren(title('最近 '+rows.length+' 轮',el('span','cache-model','每轮最后一次发送')),table);
 }
 function clear(){for(const picker of pickers.splice(0))picker.dispose();controls.replaceChildren();}
 function jump(id:string,attempt=-1){
   selection.choose(id,attempt);side=undefined;draw();
   const body=page.closest('.mm-usage-body');
   if(body)body.scrollTop=0;
   controls.querySelector('button')?.focus({preventScroll:true});
 }
 function pick(label:string,values:[string,string,boolean?,string?][],selected:string,choose:(id:string)=>void){
   const trigger=el('button','cache-picker');trigger.type='button';
   controls.append(trigger);
   pickers.push(createFloatingPicker(doc,parent,trigger,label,values,selected,choose,undefined,true));
 }
 function draw(){
   clear();
   if(!rows.length){
     const card=el('div','chart mm-cache-empty');
     card.append(createIcon(doc,'safety'),el('strong','cache-title','暂无安全分析'),
      el('p','cache-hint',issue||'当前聊天还没有请求记录。'));
     page.replaceChildren(card);return;
   }
   const row=selection.current(rows)!;
   const i=row.sends[selection.attempt]?selection.attempt:row.sends.length-1;
   const original=describe(row.sends[i]);
   const shown=original.multi?describeSend(row.sends[i],slots,selection.candidate):original;
   pick('分析回合',rows.map(r=>{
     const m=describe(r.sends[0]);
     const latest=describe(r.sends.at(-1)!);
     const mark=r.sends.length>1?r.sends.length+' 次发送':latest.color===1?'已拦截':undefined;
     return [r.id,identify(latest)+' · '+m.time+(m.kind==='发送'?'':' · '+m.kind),false,mark];
   }),row.id,id=>jump(id));
   if(row.sends.length>1)pick('本轮发送记录',row.sends.map((s,k)=>[String(k),'第 '+(k+1)+' 次 · '+s.kind+' · '+describe(s).time]),
     String(i),key=>jump(row.id,Number(key)));
   if(original.multi)pick('输出候选',original.data!.candidates!.map(c=>{
     const info=describeSend(row.sends[i],slots,c.index);
     return [String(c.index),'候选 '+(c.index+1)+' · '+info.status];
   }),String(shown.candidate!.index),key=>{
     selection.candidate=Number(key);
     side=undefined;
     draw();
     controls.querySelector<HTMLButtonElement>('button:last-child')?.focus({preventScroll:true});
   });
   overview(shown,original);breakdown(original);recent(row.id);
   if(temporary)history.append(el('p','cache-hint','本机存储不可用，本次记录仅在此页暂存。'));
   if(!page.contains(hud))page.replaceChildren(controls,hud,facts,history);
 }
 function release(){
   clear();rows=[];slots.clear();side=undefined;
   hud.replaceChildren();facts.replaceChildren();history.replaceChildren();page.replaceChildren();
 }
 async function load(){
   if(!active)return;
   const own=++revision;
   if(!log){issue='当前环境没有可用的发送记录。';draw();return;}
   if(scope!==log.key()){
     close(false);release();
     scope=log.key();selection.sync(scope);
   }
   if(origin){dirty=true;return;}
   dirty=false;
   try {
     const result=await log.list();
     if(!active||own!==revision||scope!==result.scope||scope!==log.key())return;
     if(origin){dirty=true;return;}
     issue=result.issue||'';temporary=result.temporary;
     const current=result.rows.find(r=>r.id===selection.row);
     if(!current&&selection.row)selection.choose('');
     const before=selection.current(rows), after=selection.current(result.rows);
     if(before?.id!==after?.id||selection.attempt<0&&before?.sends.at(-1)?.ref!==after?.sends.at(-1)?.ref){
       side=undefined;selection.candidate=0;
     }
     rows=result.rows.map(row=>{
       // A reload, another tab, or a write interrupted by the host can leave a
       // dispatch with no receipt. Don't present a stale record as live.
       if(!row.sends.some(s=>s.safety&&!s.safety.ending&&!log.observing(s.ref)))return row;
       return {...row,sends:row.sends.map(s=>s.safety&&!s.safety.ending&&!log.observing(s.ref)
         ? {...s,safety:{...s.safety,ending:'unobserved' as const}} : s)};
     });
     slots=log.positions(scope,rows);
     draw();
   } catch {
     if(active&&revision===own){release();issue='本机记录暂时无法读取。';draw();}
   }
 }
 return {page,
   select(current:boolean){
     if(current===active)return;
     active=current;
     unsubscribe?.();unsubscribe=undefined;
     if(active){
       page.toggleAttribute('data-entered',entered);
       entered=true;
       unsubscribe=log?.subscribe(()=>void load());
       void load();
     } else {
       ++revision;dirty=false;close(false);release();
     }
   },
   close, reset(){entered=false;scope="";},get transition(){return detail.dataset.parameterMotion},cancelMotion(){motion?.cancel();}
 };
}
