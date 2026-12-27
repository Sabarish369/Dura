const docs=require('./docTransfer');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const same=(a,b)=>b!=null&&String(a)===String(b);
class TabRegistry extends Map{
 constructor(browser){super();this.b=browser;this.tail=Promise.resolve()}
 track(tab,owner='user'){
   const m={owner,role:owner==='user'?'manual':'working',pinnedProtected:owner==='user',lastUsedAt:Date.now()};
   this.set(tab.wc.id,m);
   return m;
 }
 touch(tab){
   const m=this.get(tab.wc.id);
   if(!m)return;
   m.lastUsedAt=Date.now();
   this.protect(tab);
 }
 protect(tab){
   const m=this.get(tab.wc.id);
   if(!m||!this.b.available(tab))return true;
   if(docs.info(this.b,tab)||same(tab.wc.id,this.b.activeGoal?.sourceTabId)){
     m.pinnedProtected=true;m.role='source';
   }
   if(m.role==='research'&&!m.busy&&m.url&&m.url!==tab.wc.getURL()){
     // The temporary window has been navigated independently.
     Object.assign(m,{owner:'user',role:'manual',pinnedProtected:true});
   }
   return m.pinnedProtected;
 }
 source(g){
   const tab=this.b.tabs.find(t=>same(t.wc.id,g.sourceTabId));
   if(tab)this.protect(tab);
 }
 research(tab,g,shared){
   const m=this.get(tab.wc.id);
   if(!m||m.owner!=='dura'||this.protect(tab))return;
   Object.assign(m,{role:'research',goalId:g.id,taskId:g.tasks?.find(t=>['pending','in_progress'].includes(t.status))?.id,
     busy:shared,url:tab.wc.getURL(),lastUsedAt:Date.now()});
   if(shared)g.researchTabId=tab.wc.id;
 }
 release(tab){
   const m=this.get(tab.wc.id);
   if(m){m.url=tab.wc.getURL();m.busy=false;this.touch(tab)}
 }
 reusable(tab,g){
   if(!tab||!this.b.available(tab)||this.protect(tab))return false;
   const m=this.get(tab.wc.id);
   return m.owner==='dura'&&m.role==='research'&&m.goalId===g.id&&!m.busy&&same(tab.wc.id,g.researchTabId);
 }
 safe(tab,g,finish=false){
   const b=this.b,m=this.get(tab.wc.id);
   if(!m||tab===b.current||same(tab.wc.id,g?.sourceTabId)||!b.available(tab)||this.protect(tab))return false;
   if(m.owner!=='dura'||m.role!=='research'||m.busy||tab.wc.isLoadingMainFrame?.())return false;
   if(!tab.remote&&tab.win.isFocused?.())return false;
   if(!finish&&m.goalId===g?.id){
     if(same(tab.wc.id,g?.researchTabId))return false;
     if(g?.tasks?.some(t=>t.id===m.taskId&&['in_progress','pending'].includes(t.status)))return false;
   }
   return true;
 }
 sweep({maxTabs=10,targetTabs=6,goal=this.b.activeGoal,finish=false,onlyGoal=false,item}={}){
   const run=async()=>{
     const b=this.b;
     const open=()=>b.tabs.filter(t=>b.available(t));
     for(const id of this.keys())if(!b.tabs.some(t=>t.wc.id===id))this.delete(id);
     const pressure=!finish&&item===undefined;
     if(pressure&&open().length<maxTabs)return 0;
     if(pressure&&this.get(b.current?.wc.id)?.role==='research')this.touch(b.current);
     const candidates=open().filter(t=>{
       const m=this.get(t.wc.id);
       if(!this.safe(t,goal,finish))return false;
       if(pressure)return !onlyGoal||m.goalId===goal?.id;return m.goalId===goal.id&&(finish||m.taskId===item);
     }).sort((a,c)=>this.get(a.wc.id).lastUsedAt-this.get(c.wc.id).lastUsedAt);
     let closed=0;
     for(const tab of candidates){
       if(pressure&&open().length<=targetTabs)break;
       if(b.lock()||goal?.status==='CANCELLED'||b.activeGoal&&b.activeGoal!==goal)break;
       try{
         if(tab.remote){
           await b.remote.sync();
           const focused=await tab.wc.debugger.sendCommand('Runtime.evaluate',{expression:'document.hasFocus()'});
           if(focused.result?.value!==false)continue;
         }
         if(b.lock()||goal?.status==='CANCELLED'||(b.activeGoal&&b.activeGoal!==goal)||!this.safe(tab,goal,finish))continue;
         await tab.win.close();
         for(let i=0;i<15&&b.available(tab);i++)await delay(30);
         if(!b.available(tab)){this.delete(tab.wc.id);closed++}
       }catch{/* Keep uncertain windows open. */}
     }
     if(closed)b.emit('tabCleanup','Cleaned up '+closed+' finished tab'+(closed===1?'':'s'));
     return closed;
   };
   this.tail=this.tail.then(run,run).catch(()=>0);
   return this.tail;
 }
}
module.exports=TabRegistry;
