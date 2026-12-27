const {app}=require('electron');
const fs=require('fs'),path=require('path'),net=require('net');
const {spawn}=require('child_process');
const {randomUUID}=require('crypto');
const {auth}=require('./signIn');
const {destination}=require('./downloads');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const httpURL=url=>/^https?:\/\//i.test(url);
function findBrave(){
 return [process.env.ProgramFiles,process.env.LOCALAPPDATA,process.env['ProgramFiles(x86)']].filter(Boolean)
 .map(base=>path.join(base,'BraveSoftware','Brave-Browser','Application','brave.exe')).find(p=>fs.existsSync(p));
}
function freePort(port){
 return new Promise(resolve=>{
   const probe=net.createServer();
   probe.once('error',()=>resolve(false));
   probe.listen(port,'127.0.0.1',()=>probe.close(()=>resolve(true)));
 });
}
class Brave{
 constructor(host){
   this.host=host;this.port=host.testing&&host.testPort||9222;this.jobs=new Map();this.sessions=new Map();this.downloads=new Map();this.pending=new Map();this.id=0;
 }
 async start(){
   const exe=findBrave();
   if(!exe)throw Error('Brave not installed');
   if(!await freePort(this.port))throw Error('Port '+this.port+' is busy');
   const dir=path.join(app.getPath('userData'),'dura-browser-profile');
   const marker='data:text/html,Dura-'+randomUUID();
   const args=['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+this.port,'--user-data-dir='+dir,'--no-first-run','--no-default-browser-check','--disable-background-mode','--disable-session-crashed-bubble'];
   if(this.host.testing)args.push(this.host.windowTest?'--start-minimized':'--headless=new','--disable-gpu');
   const child=this.child=require('./killSwitch').track(spawn(exe,[...args,marker],{stdio:['ignore','ignore','pipe'],windowsHide:!!this.host.testing}));
   let failed=false,reported='';
   child.stderr.setEncoding('utf8');
   child.stderr.on('data',chunk=>{reported=(reported+chunk).slice(-8000)});
   child.once('error',()=>{failed=true});
   const endpoint='http://127.0.0.1:'+this.port;
   const read=async route=>(await fetch(endpoint+route,{redirect:'error',signal:AbortSignal.timeout(700)})).json();
   let url;
   for(let i=0;i<70&&!failed;i++){
     await wait(120);
     try{
       const list=await read('/json/list');
       if(!list.some(t=>t.type==='page'))continue;
       url=(await read('/json/version')).webSocketDebuggerUrl;
       if((reported.includes(url)||list.some(t=>t.url===marker))&&url.startsWith('ws://127.0.0.1:'+this.port+'/')&&/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\w-]+$/.test(url))break;
       url=null;
     }catch{}
   }
   if(!url){if(child.exitCode===null)child.kill();throw Error('Brave debugging endpoint unavailable')}
   try{
   const ws=this.ws=new WebSocket(url);
   await new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>reject(Error('Brave connection timed out')),4000);
     ws.onopen=()=>{clearTimeout(timer);resolve()};
     ws.onerror=()=>{clearTimeout(timer);reject(Error('Brave connection failed'))};
   });
   ws.onmessage=e=>{try{this.receive(JSON.parse(e.data))}catch{ws.close()}};
   ws.onclose=()=>this.disconnected();
   this.dir=this.host.testing?path.join(app.getPath('userData'),'downloads'):app.getPath('downloads');
   fs.mkdirSync(this.dir,{recursive:true});
   await this.command('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:this.dir,eventsEnabled:true});
   await this.command('Target.setDiscoverTargets',{discover:true});
   const {targetInfos}=await this.command('Target.getTargets');
   const first=targetInfos.find(t=>t.url===marker)||targetInfos.find(t=>t.type==='page');
   if(!first)throw Error('Missing Dura tab');
   this.first=await this.attach(first,'dura');
   this.active=true;
   return this;
   }catch(e){await this.close();throw e}
 }
 command(method,params={},sessionId){
   if(this.ws?.readyState!==1)return Promise.reject(Error('Brave disconnected'));
   return new Promise((resolve,reject)=>{
     const id=++this.id;
     const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('Brave timeout: '+method))},15000);
     this.pending.set(id,{resolve,reject,timer});
     this.ws.send(JSON.stringify({id,method,params,sessionId}));
   });
 }
 receive(m){
   if(m.id){
     const p=this.pending.get(m.id);if(!p)return;
     this.pending.delete(m.id);clearTimeout(p.timer);
     return m.error?p.reject(Error(m.error.message)):p.resolve(m.result);
   }
   const a=m.params||{},method=m.method,tab=this.sessions.get(m.sessionId),host=this.host;
   if(method==='Target.targetCreated'||method==='Target.targetInfoChanged'){
     const t=a.targetInfo;
     if(t.type!=='page')return;
     const existing=host.tabs.find(x=>x.wc.id===t.targetId);
     if(existing){existing.title=t.title;existing.url=t.url}
     else if(t.openerId&&host.tabs.some(x=>x.wc.id===t.openerId)||this.active&&httpURL(t.url)){
       // A restored background tab reporting a title change must not take focus.
       const opener=t.openerId,prior=host.current;
       this.attach(t).then(attached=>{
         if(this.active&&!attached.closed&&host.current===prior&&opener&&opener===prior?.wc.id)this.activate(attached);
       }).catch(()=>{});
     }
   }
   if(method==='Target.targetDestroyed'){
     const closed=host.tabs.find(t=>t.wc.id===a.targetId);
     if(closed)this.remove(closed);
   }
   if(method==='Target.targetCrashed'||method==='Inspector.targetCrashed'){
     if(this.active&&(tab===host.current||a.targetId===host.current?.wc.id))host.failover('Brave tab crashed');
     else {const crashed=tab||host.tabs.find(t=>t.wc.id===a.targetId);if(crashed)this.remove(crashed)}
   }
   if(method==='Browser.downloadWillBegin'){
     const source=host.tabs.find(t=>t.frame===a.frameId)||host.current;
     const info={wcId:source?.wc.id,filePath:destination(this.dir,a.suggestedFilename)};
     info.filename=path.basename(info.filePath);
     this.downloads.set(a.guid,info);host.onDownload('download-started',info);
   }
   if(method==='Browser.downloadProgress'&&a.state!=='inProgress'){
     const info=this.downloads.get(a.guid);if(!info)return;
     this.downloads.delete(a.guid);
     if(a.filePath&&path.dirname(a.filePath)===this.dir){info.filePath=a.filePath;info.filename=path.basename(a.filePath)}
     host.onDownload(a.state==='completed'?'download-completed':'download-failed',info);
   }
   if(!tab)return;
   if(method==='Page.frameStartedLoading'&&a.frameId===tab.frame)tab.loading=true;
   if(method==='Page.frameStoppedLoading'&&a.frameId===tab.frame)tab.loading=false;
   if(method==='Page.domContentEventFired')tab.loading=false;
   if(method==='Page.frameNavigated'&&!a.frame.parentId||method==='Page.navigatedWithinDocument'&&a.frameId===tab.frame){
     if(method==='Page.frameNavigated')tab.documentEpoch=(tab.documentEpoch||0)+1;
     tab.frame=a.frame?.id||tab.frame;tab.url=a.frame?.url||a.url;host.tabRegistry.touch(tab);
     if(tab===host.current){
       host.version++;host.snapshot=null;host.onNavigation?.();
       host.lastPage=tab.privateMode||auth(tab.url)?null:tab.url;

     }
   }
 }
 activate(tab){
   if(tab.closed)return;this.host.tabRegistry.touch(tab);if(this.host.current===tab)return;
   this.host.current=tab;this.host.lastPage=tab.privateMode||auth(tab.url)||!httpURL(tab.url)?null:tab.url;this.host.version++;this.host.snapshot=null;

 }
 remove(tab){
   this.host.tabRegistry.delete(tab.wc.id);tab.closed=true;this.sessions.delete(tab.sessionId);this.jobs.delete(tab.wc.id);
   const b=this.host;b.tabs=b.tabs.filter(t=>t!==tab);
   if(b.current===tab){
     b.lastPage=tab.privateMode||auth(tab.url)||!httpURL(tab.url)?null:tab.url;
     b.current=null;b.version++;b.snapshot=null;
     // Browser shutdown can destroy multiple targets before the socket closes.
     if(b.tabs.length)setTimeout(()=>{
       if(b.remote===this&&this.ws?.readyState===1&&!b.current&&b.tabs.length)this.activate(b.tabs.at(-1));
     },180);
   }
 }
 attach(t,owner='user'){
   if(!this.jobs.has(t.targetId))this.jobs.set(t.targetId,this.makeTab(t,owner));
   return this.jobs.get(t.targetId);
 }
 async makeTab(t,owner){
   const targetId=t.targetId;
   const {sessionId}=await this.command('Target.attachToTarget',{targetId,flatten:true});
   const send=(method,params)=>this.command(method,params,sessionId);
   const tab={sessionId,url:t.url,title:t.title,remote:true,frame:targetId,closed:false,loading:false};
   const focus=async()=>{await send('Page.bringToFront');this.activate(tab)};
   tab.wc={
     id:targetId,debugger:{sendCommand:send},getURL:()=>tab.url,getTitle:()=>tab.title||'',
     isDestroyed:()=>tab.closed,isLoadingMainFrame:()=>tab.loading,
     loadURL:async url=>{
       if(!httpURL(url))throw Error('HTTP(S) addresses only');

       tab.loading=true;
       try{
         const result=await send('Page.navigate',{url});
         if(result.errorText&&!result.isDownload)throw Error('Navigation failed: '+result.errorText);
         if(result.isDownload||!result.loaderId)tab.loading=false;
       }catch(e){tab.loading=false;throw e}
     },
     reload:async()=>{tab.loading=true;await send('Page.reload')},
     setAudioMuted:async muted=>{
       await send('Runtime.evaluate',{expression:'document.querySelectorAll("audio,video").forEach(m=>m.muted='+Boolean(muted)+')'});
     }
   };
   tab.win={show:focus,focus,close:()=>this.command('Target.closeTarget',{targetId}),minimize:async()=>{
     const {windowId}=await this.command('Browser.getWindowForTarget',{targetId});
     await this.command('Browser.setWindowBounds',{windowId,bounds:{windowState:'minimized'}});
   }};
   this.sessions.set(sessionId,tab);
   await send('Page.enable');
   this.host.tabs.push(tab);this.host.tabRegistry.track(tab,owner);
   return tab;
 }
 async open(url,newWindow=false,privateMode=false,owner="dura"){
   let tab=this.first;
   this.first=null;
   if(!tab||tab.closed||newWindow||privateMode){
     const options=privateMode?await this.command('Target.createBrowserContext',{disposeOnDetach:true}):{};
     const {targetId}=await this.command('Target.createTarget',{url:'about:blank',newWindow,...options});
     tab=await this.attach({targetId,url:'about:blank'},owner);
   }
   this.host.tabRegistry.track(tab,owner);tab.privateMode=privateMode;await tab.win.focus();await tab.wc.loadURL(url);return tab;
 }
 async sync(){
   if(this.syncing||!this.active||this.sessions.size<2)return;
   this.syncing=true;
   try{
     const tabs=[...this.sessions.values()].filter(t=>!t.closed);
     const levels=await Promise.all(tabs.map(async t=>{
       try{return (await t.wc.debugger.sendCommand('Runtime.evaluate',{expression:'document.hasFocus()?2:document.visibilityState==="visible"?1:0'})).result.value}catch{return 0}
     }));
     // Native windows can both report focus. Prefer the active target on a tie.
     const current=tabs.indexOf(this.host.current);
     if(current>=0&&levels[current]===Math.max(...levels))return;
     const next=tabs[levels.indexOf(2)]||tabs[levels.indexOf(1)];
     if(next&&(levels.includes(2)||!this.host.current||!levels[tabs.indexOf(this.host.current)]))this.activate(next);
   }finally{this.syncing=false}
 }
 disconnected(){
   for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(Error('Brave disconnected'))}
   this.pending.clear();
   if(this.active&&!this.stopping)this.host.failover('Brave disconnected');
 }
 async close(){
   this.stopping=true;this.active=false;
   if(this.ws?.readyState===1)await Promise.race([this.command('Browser.close').catch(()=>{}),wait(1200)]);
   this.ws?.close();
   if(this.child?.exitCode===null)await Promise.race([new Promise(r=>this.child.once('exit',r)),wait(2000)]);
   if(this.child?.exitCode===null&&!this.child.killed)this.child.kill();
 }
}
module.exports=Brave;
