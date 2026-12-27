const tier=require('./actionFallback');
const docTransfer=require('./docTransfer');
const adapters=require('./siteAdapters');
const {BrowserWindow,session}=require('electron');
const fs=require('fs'),path=require('path');
const Brave=require('./brave'),{auth}=require('./signIn');
const dom=fs.readFileSync(path.join(__dirname,'dom.js'),'utf8');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function safe(raw){
  const u=new URL(raw);
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw Error('HTTP(S) addresses only');
  return u.href;
}
const fields=require('./privateFields');
const privacyScript=exposure=>'(()=>{'+fields.source+';return hasSensitiveField(document,'+!!exposure+')})()';
async function visibleFrame(dbg,frameId){
 const {backendNodeId}=await dbg.sendCommand('DOM.getFrameOwner',{frameId});
 const {object}=await dbg.sendCommand('DOM.resolveNode',{backendNodeId});
 const objectId=object.objectId;
 try{
   const {result}=await dbg.sendCommand('Runtime.callFunctionOn',{objectId,functionDeclaration:'function(){return ('+fields.displayed+')(this)}',returnByValue:true});
   return result.value!==false;
 }finally{await dbg.sendCommand('Runtime.releaseObject',{objectId}).catch(()=>{})}
}
module.exports=class BrowserBridge{
 constructor(emit,lock){
   this.emit=emit;this.lock=lock;this.tabs=[];this.tabRegistry=new (require("./tabRegistry"))(this);this.version=0;this.current=null;
 }
 async ensureBackend(){
   if(this.backend)return;
   if(!this.preferBrave){this.backend='Electron';this.emit('backend','Electron · persistent profile');return}
   if(!this.starting)this.starting=(async()=>{
     const remote=new Brave(this);
     try{
       await remote.start();
       this.remote=remote;this.backend='Brave';this.emit('backend','Brave · dedicated profile');
     }catch(e){
       await remote.close().catch(()=>{});
       this.tabs=this.tabs.filter(t=>!t.remote);
       if(this.current?.remote)this.current=null;
       this.backend='Electron';this.emit('backend','Electron fallback · '+e.message);
     }
   })();
   await this.starting;
 }
 async failover(reason){
   if(this.closing||!this.remote)return;
   const remote=this.remote;
   const previous=this.current;
   const url=previous?.wc.getURL()||this.lastPage;
   const goal=this.activeGoal;
   this.remote=null;this.backend='Electron';this.version++;this.snapshot=null;
   this.tabs=this.tabs.filter(t=>!t.remote);this.current=this.tabs.at(-1);
   this.emit('backend','Electron fallback · '+reason);
   remote.close().catch(()=>{});
   if(url&&/^https?:/.test(url)&&!auth(url)&&!this.lock()&&!previous?.privateMode){
     this.recovering=this.enforceTabBudget().then(()=>{if(!this.closing&&!this.lock()&&this.activeGoal===goal&&goal?.status!=='CANCELLED')return this.openElectron(url,false,'user')}).catch(()=>this.emit('problem','Reopen the page in Electron')).finally(()=>{this.recovering=null});
     await this.recovering;
   }
 }
 async shutdown(){
   this.closing=true;
   await this.remote?.close();
 }
 enforceTabBudget(options){return this.tabRegistry.sweep(options)}
 async open(url,privateMode=false,newWindow=false,owner='dura'){
   safe(url);await this.ensureBackend();await this.enforceTabBudget();
   if(this.remote){
     try{return await this.remote.open(url,newWindow,privateMode,owner)}
     catch(e){
       if(this.remote?.ws?.readyState===1)throw e;
       await this.failover('Brave unavailable');
       if(this.recovering)await this.recovering;
       if(this.current?.wc.getURL()===url)return this.current;
     }
   }
   return this.openElectron(url,privateMode,owner);
 }
 async openElectron(url,privateMode=false,owner="dura"){
   safe(url);
   const partition=privateMode?'private-'+Date.now():'persist:dura-browser';
   const ses=session.fromPartition(partition);
   require('./downloads')(ses,this);
   require('./sitePermissions').install(ses,this);
   const win=new BrowserWindow({width:1100,height:780,autoHideMenuBar:true,show:false,webPreferences:{partition,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false}});
   const wc=win.webContents;
   const tab={win,wc,privateMode,rev:0};
   this.tabs.push(tab);this.tabRegistry.track(tab,owner);
   const activate=()=>{this.tabRegistry.touch(tab);if(this.current!==tab){this.current=tab;this.version++;this.snapshot=null}};
   activate();win.on('focus',activate);
   win.on('close',()=>{if(!wc.isDestroyed()&&wc.debugger.isAttached())wc.debugger.detach()});
   win.on('closed',()=>{this.tabRegistry.delete(wc.id);this.tabs=this.tabs.filter(t=>t!==tab);if(this.current===tab){this.current=this.tabs.at(-1);this.version++;this.snapshot=null}});
   wc.setWindowOpenHandler(({url})=>{if(/^https?:\/\//i.test(url))this.open(url,privateMode,false,"user").catch(()=>{});return {action:'deny'}});
   for(const event of ['will-navigate','will-redirect','will-frame-navigate'])wc.on(event,(e,target)=>{try{safe(e.url||target?.url||target)}catch{e.preventDefault()}});
   wc.on('did-start-navigation',(e,url,inPage,main)=>{
     if(main===false||e.isMainFrame===false)return;
     if(!(e.isSameDocument??e.isInPlace??inPage))tab.documentEpoch=(tab.documentEpoch||0)+1;
     tab.rev++;if(this.current===tab){this.version++;this.snapshot=null;this.onNavigation?.()}
   });
   wc.on('did-navigate',()=>{
     this.tabRegistry.touch(tab);const raw=wc.getURL();
     if(!auth(raw)&&/^https?:/.test(raw)){tab.originBeforeAuth=raw;tab.handoff=false}
   });
   wc.on('page-title-updated',e=>{e.preventDefault();win.setTitle(new URL(wc.getURL()).host+'   •   Dura')});
   if(this.shortcut)wc.on('before-input-event',this.shortcut);
   wc.on('before-input-event',(e,k)=>{
     if(k.type!=='keyDown')return;
     if(k.control&&k.key.toLowerCase()==='r'){e.preventDefault();wc.reload()}
     if(k.alt&&k.key==='ArrowLeft'&&wc.navigationHistory.canGoBack())wc.navigationHistory.goBack();
   });
   wc.debugger.attach('1.3');
   if(!this.testing)win.show();
   await wc.loadURL(url);
   return tab;
 }
 async sensitive(worlds,exposure=false){
   const original=this.current;
   try{return await this.inspectPrivacy(worlds,exposure)}
   catch(error){
     if(!/page changed during privacy check|privacy check unavailable|execution context was destroyed|cannot find (?:context|frame)|no frame|frame (?:was |is )?detached|frame with given id|context with specified id/i.test(error.message))throw error;
     worlds?.clear();
     await sleep(120);
     if(original!==this.current)throw Error('Page changed during privacy check');
     return this.inspectPrivacy(worlds,exposure);
   }
 }
 async inspectPrivacy(worlds,exposure=false){
   if(this.googleWindow&&!this.googleWindow.isDestroyed())return true;
   await this.remote?.sync();
   const tab=this.current;
   if(!this.available(tab))return false;
   const rev=tab.rev,raw=tab.wc.getURL();
   const dbg=tab.wc.debugger;
   const {frameTree}=await dbg.sendCommand('Page.getFrameTree');
   async function inspect(node,top){
     const frameId=node.frame.id;
     const identity=frameId+':'+node.frame.loaderId;
     let contextId=worlds?.get(identity);
     if(!contextId){
       const isolated=await dbg.sendCommand('Page.createIsolatedWorld',{frameId,worldName:'dura-privacy'});
       contextId=isolated.executionContextId;worlds?.set(identity,contextId);
     }
     const evaluate=async expression=>{
       const {result,exceptionDetails}=await dbg.sendCommand('Runtime.evaluate',{expression,contextId,returnByValue:true});
       if(exceptionDetails)throw Error('Privacy check unavailable');
       return result.value;
     };
     if(await evaluate(privacyScript(exposure)))return true;

     for(const child of node.childFrames||[]){
       if(await inspect(child,false)&&await visibleFrame(dbg,child.frame.id))return true;
     }
     return false;
   }
   const privatePage=await inspect(frameTree,true);
   if(tab!==this.current||tab.rev!==rev||raw!==tab.wc.getURL())throw Error('Page changed during privacy check');

   return privatePage;
 }
 async settle(){
   if(this.recovering)await this.recovering;
   const until=Date.now()+18000;
   while(Date.now()<until){
     if(!this.available(this.current))return;
     const v=this.version,wc=this.current?.wc;
     if(!wc)return;
     if(!wc.isLoadingMainFrame()){
       await sleep(220);
       if(v===this.version&&!wc.isDestroyed()&&!wc.isLoadingMainFrame())return;
     }else await sleep(90);
   }
   throw Error('Navigation timed out');
 }
 async page(name,args={}){
   const tab=this.current;
   if(!this.available(tab))return {title:'No open page',url:'',controls:[]};
   if(tab?.remote&&!/^https?:/.test(tab.wc.getURL()))throw Error('Open a web page first');
   
   const v=this.version,dbg=tab.wc.debugger;
   const cmd=(method,params)=>dbg.sendCommand(method,params);
   const {frameTree}=await cmd('Page.getFrameTree');
   const {executionContextId:contextId}=await cmd('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'dura-tools'});
   const key=tab.wc.id+':'+v+':'+contextId;
   if(['clickElement','typeText'].includes(name)&&this.snapshot!==key)throw Error('STALE_ELEMENT_REINDEX_REQUIRED');
   if(this.lock()||await this.sensitive())throw Error('PRIVACY_PAUSE');
   if(v!==this.version)throw Error('STALE_ELEMENT_REINDEX_REQUIRED');
   const expression=`(async()=>{
    if(!globalThis.duraRun){
      let stats;
      function updateTelemetry({traversalMs,payloadBytes,bandwidthSavedPct}){stats={traversalMs,payloadBytes,bandwidthSavedPct}}
      ${fields.source}
      const docUI=(${require('./docUI')});const docTools=(${require('./documentTools')})();
      const adapter=(${adapters.createAdapter})(${JSON.stringify(adapters.config(this))});
      const pointerCue=(${require('./pointerCue')});
      ${dom}
      globalThis.duraRun=async(n,a)=>({reply:await executeTool(n,a),stats});
    }
    return globalThis.duraRun(${JSON.stringify(name)},${JSON.stringify(args)});
   })()`;
   const res=await cmd('Runtime.evaluate',{expression,contextId,awaitPromise:true,returnByValue:true});
   if(res.exceptionDetails||!res.result.value)throw Error('Page changed');
   const {reply,stats}=res.result.value;
   if(stats)this.emit('metrics',stats);
   if(!reply.ok)throw Error(reply.error);
   if(name==='getPageContext'){reply.result.activeTabId=tab.wc.id;this.snapshot=key;this.lastControls=reply.result.controls}
   if(name==='clickElement'&&reply.result?.doubleClick){await adapters.doubleClick(this,reply.result.doubleClick);return 'Opened'}
   if(name==='typeText'&&reply.result?.rich)return adapters.insert(this,args,args.id);
   return reply.result;
 }
 async rawType({text,delayMs=25}){
   const tab=this.current,v=this.version;
   if(!this.available(tab)||typeof text!=='string'||!text.length||text.length>5000||/[\x00-\x08\x0b-\x1f]/.test(text))throw Error('Invalid typing request');
   const dbg=tab.wc.debugger;
   let typed=0;const worlds=new Map();
   for(const ch of text){
     if(this.lock()||await this.sensitive(worlds))throw Error('PRIVACY_PAUSE');
     if(this.cancelled?.())throw Error('Cancelled');
     if(v!==this.version||this.current!==tab||tab.wc.isLoadingMainFrame())throw Error('STALE_ELEMENT_REINDEX_REQUIRED');
     const p=require('./keyboardEvent')(ch),key=p.key;
     await dbg.sendCommand('Input.dispatchKeyEvent',{...p,type:'keyDown',text:key==='Enter'?'\r':ch});
     await dbg.sendCommand('Input.dispatchKeyEvent',{...p,type:'keyUp'});
     typed++;
     await sleep(Math.min(500,Math.max(5,Number(delayMs)||25)));
   }
   return {typed};
 }
 available(tab){
   return !!tab?.win&&!!tab?.wc&&!tab.closed&&!tab.win.isDestroyed?.()&&!tab.wc.isDestroyed?.();
 }
 async perform(name,a={},goal){
   if(this.available(this.current))this.tabRegistry.touch(this.current);
   const ai=require('./aiWait');
   if(name==='waitForAiResponse')return adapters.waitForAiResponse(this,a);
   const run=()=>this.performStep(name,a,goal);
   if(ai.detect(this)){
     const item=name==='clickElement'?this.lastControls?.find(t=>t.id===a?.id):null;
     const submit=name==='typeText'&&a?.submit===true&&a.text!==''||name==='rawType'&&/[\r\n]/.test(a.text)||item&&(item.aiSend||/^send(?: (?:message|prompt))?$/i.test(item.label));
     if(submit)return ai.submit(this,run);
   }
   return run();
 }
 async performStep(name,a={},goal){
   if(tier.names.includes(name)){
     if(!this.snapshot&&!['clickAtXY','typeAfterClickXY'].includes(name))await this.page('getPageContext');
     return tier.execute(this,name,a,goal);
   }
   if(name==='getPageContext'&&this.available(this.current)){
     const result=await this.page(name,a);
     if(!result.controls.length){
       const aria=await tier.execute(this,'getAriaSnapshot',{},goal);
       result.accessibility=aria;
       if(!aria.yaml.trim())result.next='No accessible controls. Call inspectScreenVisual for an action target.';
     }
     return result;
   }
   if(name==='clickElement'||name==='typeText'){
     const prior=this.lastControls?.find(c=>c.id===a.id);
     const snapshot=this.snapshot;
     try{return await this.page(name,a)}catch(e){
       if(!goal||!this.current||!/^STALE_ELEMENT_REINDEX_REQUIRED$|^Not editable$/.test(e.message))throw e;
       const aria=await tier.execute(this,'getAriaSnapshot',{},goal);
       const role=a.role||prior?.role||({a:'link',button:'button',input:'textbox',textarea:'textbox'})[prior?.tag];
       const label=a.name||prior?.label;
       if(snapshot&&snapshot===this.snapshot&&role&&label&&(name==='typeText'||role!=='textbox')){
         return tier.execute(this,'actByRole',{role,name:label,unique:true,action:name==='clickElement'?'click':'fill',text:a.text,submit:a.submit},goal);
       }
       if(!snapshot||!prior&&!label)throw e;
       return {...aria,executed:false,reason:'Re-select by accessible name'};
     }
   }
   if(name==='addColumnToDocTable')return require('./docColumn').add(this,a,goal);
   if(name==='createGoogleDoc')return require('./createDoc')(this,a,goal);
   const work=require('./workspace').task(goal);
   if(this.current&&this.current===work.research&&work.doc&&[...require('./docEdit').names,'renameGoogleDoc','formatDocSelection'].includes(name))await docTransfer.activate(this,work.doc);
   if(require('./docEdit').names.includes(name))return require('./docEdit').execute(this,name,a,goal);
   a=a||{};
   this.tabs=this.tabs.filter(t=>this.available(t));
   if(!this.available(this.current)&&this.current){this.current=null;this.version++;this.snapshot=null}
   const tab=this.current;
   if(name==='manageWindow'&&['focus','minimize'].includes(a.action)&&!tab)
     throw Error('No active browser window. Open a page first.');
   if(name==='manageTabs'&&a.action!=='new'&&!tab&&!a.query)
     throw Error('No active browser tab. Open a page first.');
   if(['openFile','wingetInstall','sendKeys'].includes(name))return this.windows.perform(name,a);
   if(name==='_adapter')throw Error('Internal operation');
   if(name==='researchAndFindPath')return require('./research')(this,a,goal);
   if(['insertTableToDoc','appendRowToDocTable','pasteStructuredToDoc','renameGoogleDoc','formatDocSelection','copyLastAiAnswer','copyLastAiAnswerAndPasteToDoc','clearDraft','insertPrompt','transferText','copyContent','pasteIntoGoogleDoc','copyAndPasteToDoc'].includes(name)){
     try{return await adapters.execute(this,name,a,goal)}
     catch(e){
       if(!goal||!this.available(this.current)||!/^(No visible (findInput|findSend|selectItem|titleInput)|No matching assistant answer|Multiple matches)/i.test(e.message))throw e;
       const aria=await tier.execute(this,'getAriaSnapshot',{},goal);
       return {...aria,executed:false,reason:e.message,next:'Find the target by role. Do not repeat text already entered.'};
     }
   }
   if(name==='rawType')return this.rawType(a);
   if(['osGetActiveApp','osClick','osType','osKeyPress'].includes(name))return this.os.perform(name,a);
   const navigation=name==='navigateUrl'||name==='manageTabs'&&a.action==='new';
   if(navigation&&a.url&&goal){
     const destination=docTransfer.navigation(this,goal,a.url);
     if(destination){
       await docTransfer.activate(this,destination);
       return 'Google Doc already open. Continue here without reopening.';
     }
   }
   if(name==='navigateUrl'){
     const url=safe(a.url);
     if(await require('./workspace').route(this,url,goal)){docTransfer.remember(this,goal,url);return 'Window ready. Continue from existing page state.'}
     if(tab){
       try{await tab.wc.loadURL(url)}
       catch(e){
         if(!tab.remote||this.remote?.ws?.readyState===1)throw e;
         await this.failover('Brave unavailable');await this.recovering;
         if(this.current)await this.current.wc.loadURL(url);else await this.open(url);
       }
     }else await this.open(url);
   }else if(name==='manageTabs'){
     if(a.action==='new'){const next=await this.open(a.url||'https://www.google.com/',!!tab?.privateMode);if(goal&&a.role==='research')this.tabRegistry.research(next,goal,false);if(goal&&tab&&new URL(tab.wc.getURL()).origin!==new URL(next.wc.getURL()).origin)require('./workspace').pair(this,tab,next,goal)}
     else{
       const matches=a.query?this.tabs.filter(t=>(t.wc.getTitle()+' '+t.wc.getURL()).toLowerCase().includes(a.query.toLowerCase())):[tab];
       if(matches.length!==1||!matches[0])throw Error('Specify one window');
       const t=matches[0];
       if(a.action==='switch'){await t.win.show();if(!t.remote)t.win.focus()}
       else if(a.action==='reload')await t.wc.reload();
       else if(a.action==='close'){
         const meta=this.tabRegistry.get(t.wc.id);
         if(!meta||meta.owner!=='dura'||this.tabRegistry.protect(t)||meta?.owner==='user'||goal?.sourceTabId===t.wc.id)throw Error('Protected tab. Leave the source or manual window open.');
         if(meta?.role==='research'&&!this.tabRegistry.safe(t,goal))throw Error('Research tab still active or needed. Cleanup runs after the item is saved.');
         await t.win.close();
       }
       else if(['mute','unmute'].includes(a.action))await t.wc.setAudioMuted(a.action==='mute');
       else throw Error('Invalid tab action');
     }
   }else if(name==='manageWindow'){
     if(['new','incognito'].includes(a.action))await this.open('https://www.google.com/',a.action==='incognito',true);
     else if(a.action==='focus')await tab.win.show();
     else if(a.action==='minimize')await tab.win.minimize();
     else throw Error('Unknown window action');
   }else if(name==='switchApp'){if(!this.os.allowed||!this.switchApp)throw Error('ACCESSIBILITY_PERMISSION_REQUIRED');return this.switchApp(a.query)}
   else{
     if(!tab&&!['getPageContext','getPageSummary'].includes(name))throw Error('Open a page first');
     return this.page(name,a);
   }
   if(navigation&&a.url&&goal){await this.settle();docTransfer.remember(this,goal,a.url)}
   return 'Done';
 }
};
