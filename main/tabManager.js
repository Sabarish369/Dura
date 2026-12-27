const wait=ms=>new Promise(r=>setTimeout(r,ms));
function normalizeTabUrl(raw=''){
 try{
  const u=new URL(raw);
  for(const key of [...u.searchParams.keys()])if(/^(utm_.*|gclid|fbclid)$/i.test(key))u.searchParams.delete(key);
  return u.origin+u.pathname.replace(/\/$/,'')+u.search+u.hash;
 }catch{return String(raw).trim()}
}
function safeUrl(raw){
 try{const u=new URL(raw);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password&&!/^(docs|drive)\.google\.com$/i.test(u.hostname)&&!/[?&](?:token|access_token|code|key|auth)=/i.test(raw)}catch{return false}
}
class TabManager{
 constructor({bridgeClient,osHelper,osGate,runLog,sleep=wait}){
  this.bridge=bridgeClient;this.helper=osHelper;this.gate=osGate;this.log=runLog;this.sleep=sleep;this.undoStack=[];
 }
 isProtected(t,p={}){
  return !t||t.id==null||t.pinned||t.active||t.id===p.activeTabId||t.id===p.sourceTabId||!p.allowAudible&&t.audible||t.dirty||/^\s*\*/.test(t.title)||!safeUrl(t.url)||p.keepUrls?.has(normalizeTabUrl(t.url));
 }
 planCleanup(tabs,p={}){
  const mode=p.mode||'duplicates_and_research',seen=new Set(),toClose=[],skipped=[];
  const order=[...tabs].sort((a,b)=>b.index-a.index);
  for(const t of order)if(this.isProtected(t,p))seen.add(normalizeTabUrl(t.url));
  for(const t of order){
   if(this.isProtected(t,p)){skipped.push({id:t.id,reason:'protected'});continue}
   const key=normalizeTabUrl(t.url),dup=seen.has(key),host=new URL(t.url).hostname;
   const research=p.candidateIds?.has(t.id)||t.finished;
   if(mode==='all_non_protected'||mode==='domain'&&p.domain&&(host===p.domain||host.endsWith('.'+p.domain))||
    mode==='duplicates_and_research'&&(dup||research)||mode==='duplicates'&&dup||mode==='research'&&research)toClose.push(t);
   else{seen.add(key);skipped.push({id:t.id,reason:'kept'})}
  }
  return {toClose,skipped};
 }
 async check(action,count,p){
  p.signal?.throwIfAborted();
  const r=await this.gate.check({action,name:action,count},p);
  if(r!=='allow'&&!r?.ok)throw Error('blocked_by_osGate');
 }
 async closeTabsFlawlessly(p={}){
  if(this.busy)return {ok:false,error:'Tab operation in progress'};
  this.busy=true;
  const closed=[],failed=[],b=this.bridge;
  let error;
  try{
   const before=await b.listTabs();
   const {toClose,skipped}=this.planCleanup(before.tabs,{...p,activeTabId:before.activeTabId});
   const beforeCount=before.tabs.length;
   if(p.preview)return {ok:true,planned:toClose.length,skipped,beforeCount};
   try{
    if(toClose.length)await this.check('close_tabs_batch',toClose.length,p);
    for(let i=0;i<toClose.length;i+=8){
     p.signal?.throwIfAborted();
     const group=toClose.slice(i,i+8);
     if(b.closeTabsByIds){
      const res=await b.closeTabsByIds(group.map(t=>t.id),p);
      for(const t of group)if(res.closedIds?.includes(t.id))closed.push(t);else failed.push({id:t.id,reason:'protected_or_changed'});
     }else for(const t of group){
      p.signal?.throwIfAborted();
      if(!b.verifyFocusedSafe||!this.helper)throw Error('No verified close available');
      await b.focusTab(t.id);await this.sleep(90);
      if(!await b.verifyFocusedSafe(t)){failed.push({id:t.id,reason:'focus_changed'});continue}
      await this.check('close_tabs_batch',1,p);
      await this.helper.send({action:'shortcut',keys:['Control','w']});await this.sleep(110);closed.push(t);
     }
     await this.sleep(150);
    }
   }catch(e){error=e.message}
   const after=await b.listTabs(),remaining=new Set(after.tabs.map(t=>t.id));
   for(let i=closed.length-1;i>=0;i--)if(remaining.has(closed[i].id))failed.push({id:closed.splice(i,1)[0].id,reason:'still_open'});
   const counts={beforeCount,afterCount:after.tabs.length,closedCount:closed.length,skippedCount:skipped.length,failedCount:failed.length};
   if(beforeCount-closed.length!==counts.afterCount)error='Tab count changed during cleanup';
   this.log?.append('goal_event',{event:'tabs_cleanup',...counts});
   return {ok:!error&&!failed.length,error:error||(failed.length?'Some tabs changed during cleanup':undefined),...counts,skipped,failed};
  }finally{
   if(closed.length){this.undoStack.unshift({at:Date.now(),tabs:closed.map(({id,url})=>({id,url}))});this.undoStack.splice(5)}
   this.busy=false;
  }
 }
 async undoLastClose(limit=5,p={}){
  const batch=this.undoStack[0];
  if(!batch||this.busy)return {ok:false,error:'Nothing available to restore'};
  this.busy=true;let restoredCount=0;
  try{
   await this.check('restore_tabs_batch',batch.tabs.length,p);
   while(batch.tabs.length&&restoredCount<limit){
    p.signal?.throwIfAborted();
    const tab=batch.tabs.at(-1);
    if(this.bridge.openTab){const r=await this.bridge.openTab(tab.url,{active:false});if(r===false||r?.ok===false)throw Error('Restore failed')}
    else if(this.helper&&await this.bridge.canRestore?.(tab))await this.helper.send({action:'shortcut',keys:['Control','Shift','t']});
    else throw Error('No verified restore available');
    batch.tabs.pop();restoredCount++;await this.sleep(120);
   }
   if(!batch.tabs.length)this.undoStack.shift();
   return {ok:true,restoredCount};
  }finally{this.busy=false}
 }
}
const managers=new WeakMap();
function forBrowser(b){
 if(managers.has(b))return managers.get(b);
 const original=new Map();
 async function inspect(t,index){
  const wc=t.wc,id=wc.id,m=b.tabRegistry.get(id),url=wc.getURL(),title=wc.getTitle?.()||'';
  const row={id,index,url,title,pinned:true};
  if(!m||t.privateMode||m.owner!=='dura'||b.tabRegistry.protect(t)||m.busy||wc.isLoadingMainFrame?.()||t===b.current||t.win.isFocused?.())return row;
  if(m.role==='research'&&!b.tabRegistry.safe(t,b.activeGoal))return row;
  // CDP cannot reliably distinguish a user-pinned Brave tab or its audio state.
  if(t.remote||typeof wc.isCurrentlyAudible!=='function')return row;
  try{
   const dirty=await Promise.race([wait(1200).then(()=>true),wc.executeJavaScript("!!(window.onbeforeunload||document.hasFocus()||document.querySelector('iframe,[contenteditable=true],textarea,input:not([type=hidden]),form,audio:not([muted]),video:not([muted])'))")]);
   return {...row,pinned:false,audible:wc.isCurrentlyAudible(),dirty:dirty!==false,finished:m.role==='research'};
  }catch{return row}
 }
 const bridgeClient={
  async listTabs(){
   await b.remote?.sync?.();
   const open=b.tabs.filter(t=>b.available(t));original.clear();
   const tabs=await Promise.all(open.map(async(t,i)=>{const row=await inspect(t,i);original.set(row.id,row.url);return row}));
   return {tabs,activeTabId:b.current?.wc.id};
  },
  async closeTabsByIds(ids,p){
   const closedIds=[];
   for(const id of ids){
    if(p.signal?.aborted||b.lock())break;
    try{
     const t=b.tabs.find(t=>t.wc.id===id);
     if(!t||manager.isProtected(await inspect(t,0),p)||b.current===t||t.wc.getURL()!==original.get(id)||t.win.isFocused?.()||b.lock()||p.signal?.aborted)continue;
     await t.win.close();
     for(let j=0;j<12&&b.available(t);j++)await wait(25);
     if(!b.available(t))closedIds.push(id);
    }catch{}
   }
   return {closedIds};
  },
  async openTab(url){
   if(b.lock()||!safeUrl(url))return false;
   const active=b.current;
   const t=b.remote?await b.open(url,false,true,'user'):await b.openElectron(url,false,'user');
   if(active&&b.available(active)){active.win.focus();if(b.current===t){b.current=active;b.snapshot=null;b.version++}}
   return !!t;
  }
 };
 const manager=new TabManager({bridgeClient,osGate:require('./osGate'),runLog:b.runLog});
 managers.set(b,manager);return manager;
}
module.exports={TabManager,normalizeTabUrl,forBrowser};
