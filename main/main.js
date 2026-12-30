process.on('unhandledRejection',error=>console.error('Dura main rejection',error?.stack||error));
const {app,BrowserWindow,globalShortcut,screen,ipcMain,session,Menu}=require('electron');
const path=require('path');
const Browser=require('./browserBridge'),Queue=require('./goalQueue'),Guard=require('./privacyGuard');
const test=process.argv.includes('--dura-check');
const bench=process.argv.includes('--dura-grounding-bench');
const doctor=process.argv.includes('--planner-doctor');
const liveCheck=doctor||process.argv.includes('--dura-live-check')||bench;
if(test)process.on('uncaughtException',e=>{require('fs').appendFileSync(process.env.DURA_REPORT,'\n'+e.stack);process.exit(2)});
if(test)app.commandLine.appendSwitch('use-fake-device-for-media-stream');
if(test)app.setPath('userData',require('fs').mkdtempSync(path.join(app.getPath('temp'),'DuraTest-')));
if(!test&&!liveCheck&&!app.requestSingleInstanceLock()){app.quit();return}
let win,guard,stop,pointer,managed,emergency;
app.on('second-instance',()=>{if(win&&!win.isDestroyed()&&guard&&!guard.locked){win.show();win.focus()}});
app.whenReady().then(async()=>{
 if(doctor){
   try{
     const prefs=JSON.parse(require('fs').readFileSync(path.join(app.getPath('userData'),'preferences.json'),'utf8'));
     const key=prefs.secret?require('electron').safeStorage.decryptString(Buffer.from(prefs.secret,'base64')):'';
     const [model]=require('./osPlanner').configured({...prefs,geminiApiKey:key});
     if(!model)throw Error();
     console.log('Planner '+model);
     const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+model.slice(7)+':generateContent',{method:'POST',redirect:'error',headers:{'x-goog-api-key':key,'Content-Type':'application/json'},signal:AbortSignal.timeout(15000),body:JSON.stringify({contents:[{parts:[{text:'Reply OK'}]}]})});
     const json=await response.json();
     const ok=response.ok&&!!json.candidates?.[0]?.content?.parts?.some(p=>p.text);
     console.log('Planner HTTP '+response.status+(ok?' responded':' unavailable'));app.exit(ok?0:1);
   }catch{console.log('Planner unavailable. Check saved key and network.');app.exit(1)}
   return;
 }
 if(bench){await require('../scripts/os_grounding_bench');app.exit(process.exitCode||0);return}
 if(liveCheck){
   const fs=require('fs');
   let result;
   try{
     const prefs=JSON.parse(fs.readFileSync(path.join(app.getPath('userData'),'preferences.json'),'utf8'));
     const key=prefs.secret?require('electron').safeStorage.decryptString(Buffer.from(prefs.secret,'base64')):'';
     result=await require('../renderer/liveClient').check(key,!!prefs.quiet);
   }catch{result={error:'No usable saved Live configuration'};}
   console.log(JSON.stringify(result));app.exit(result.code==='Ready'?0:1);return;
 }
 if(process.argv.includes('--dura-google-status')){
   const holder={testing:true};
   try{
     const result=await require('./signIn').electronLogin(holder);
     console.log(JSON.stringify({status:result.status||'Unknown'}));
   }catch{console.log(JSON.stringify({status:'Connection failed'}))}
   finally{holder.googleWindow?.destroy();app.exit(0)}
   return;
 }
 Menu.setApplicationMenu(null);
 const runs=require('./runHooks').setup((name,value)=>{if(win&&!win.isDestroyed())win.webContents.send('update',name,value)});
 const emit=(name,value)=>{try{runs.status(name,value)}catch{}if(win&&!win.isDestroyed())win.webContents.send('update',name,value)};
 const browser=managed=new Browser(emit,()=>guard?.locked);
 browser.testing=test;browser.runs=runs;browser.runLog=runs.log;
 const enabled=()=>!test&&browser.os.allowed&&!guard?.locked&&!browser.os.confirming;
 const guide=require('./osOverlay').overlay();
 emergency=require('./killSwitch').create({shortcuts:globalShortcut,key:require('../config/os_privacy.json').killHotkey,stop:()=>{runs.kill();stop?.()},clearOverlay:guide.clear,emit});
 browser.desktopActions=require('./desktopActions').create({enabled,native:require('./osNative').create(emergency),telemetry:require('./osTelemetry').logger(app.getPath('userData'),true),bridge:require('./osBridge').bridge({enabled}),blur:()=>{if(win.isFocused())win.blur()}});
 browser.osRuntime={root:app.getPath("userData"),language:app.getSystemLocale(),guide,enabled,desktopActions:browser.desktopActions,openSettings:uri=>{if(!/^ms-settings:[a-z0-9-]*$/i.test(uri))throw Error('Invalid settings URI');return require('./duraDeskClient').launch(uri)},kill:emergency,telemetry:require('./osTelemetry').logger(app.getPath('userData'),true),client:require('./osClient').client(emergency,()=>{emergency.trigger();emit('osStatus','Paused: you took over')})};
 // Model tool calls never carry trusted input provenance.
 browser.systemTools={perform:async()=>{throw Error(require('./osGate').check({},'untrusted').error)}};
 const queue=new Queue(browser,emit,()=>guard?.locked);
 if(!test)queue.osStore=require('./osStore').store(app.getPath('userData'));
 if(!test)queue.taskStore=require('./taskStore');
 win=new BrowserWindow({width:690,height:680,transparent:true,frame:false,show:false,resizable:false,alwaysOnTop:true,skipTaskbar:false,title:'Dura Desktop',webPreferences:{preload:path.join(__dirname,'../preload/preload.js'),sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
 win.setAlwaysOnTop(true,'floating');
 if(process.platform==='win32')win.setContentProtection(true);
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-navigate',event=>event.preventDefault());
 session.defaultSession.setPermissionCheckHandler((wc,p,origin,d)=>wc===win.webContents&&['media','audioCapture'].includes(p)&&d?.mediaType!=='video');
 session.defaultSession.setPermissionRequestHandler((wc,p,cb,d)=>cb(wc===win.webContents&&['media','audioCapture'].includes(p)&&!d?.mediaTypes?.includes('video')));
 const position=()=>{
   const a=screen.getPrimaryDisplay().workArea;
   const width=Math.min(690,a.width),height=Math.min(680,a.height);
   win.setBounds({x:a.x+Math.round((a.width-width)/2),y:a.y+a.height-height,width,height});
 };
 position();screen.on('display-metrics-changed',position);
 let hit,ignoring=false;
 ipcMain.on('bounds',(e,r)=>{if(!win.isDestroyed()&&e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame&&Array.isArray(r)&&r.length<=256&&r.every(b=>b&&[b.x,b.y,b.right,b.bottom].every(Number.isFinite)))hit=r});
 pointer=setInterval(()=>{
   if(!hit||win.isDestroyed()||!win.isVisible())return;
   const pt=screen.getCursorScreenPoint(),b=win.getBounds();
   const x=pt.x-b.x,y=pt.y-b.y;
   const ignore=!hit.some(r=>x>=r.x&&x<=r.right&&y>=r.y&&y<=r.bottom);
   if(ignore!==ignoring){win.setIgnoreMouseEvents(ignore,{forward:true});ignoring=ignore}
 },32);
 guard=new Guard(browser,win.getNativeWindowHandle().readBigInt64LE(),(locked,reason)=>{
   if(locked){runs.log.append('guard_event',{guardType:'privacy_pause',reasonCode:reason,location:reason.startsWith('native_')?'native':'browser'});stop?.();emit('privacy',true);if(!test)setTimeout(()=>{if(guard.locked&&!win.isDestroyed())win.hide()},1900)}
   else{emit('privacy',false);if(!test&&!win.isDestroyed())win.showInactive()}
 },emergency);
 guard.onEmergency=()=>emergency.trigger();
 browser.pause=()=>guard.set(true,'browser_sign_in');
 browser.os=new (require('./osControl'))(guard);
 browser.os.perform=async()=>{if(!browser.os.allowed)throw Error('ACCESSIBILITY_PERMISSION_REQUIRED');return browser.systemTools.perform()};
 if(!test)browser.switchApp=browser.systemTools.perform;
 stop=require('./ipcRouter')(win,browser,queue,guard,emit);
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 let last=0;
 const summon=async()=>{
   if(Date.now()-last<300)return;
   last=Date.now();
   if(!await guard.check()||guard.locked||win.isDestroyed())return;
   if(!test){
     await browser.rememberForeground?.();
     if(win.isDestroyed()||guard.locked)return;
     if(win.isMinimized())win.restore();
     win.setIgnoreMouseEvents(false);ignoring=false;win.show();win.focus();win.webContents.focus();
   }
   emit('summon');
 };
 const local=(e,k)=>{
   if(k.type==='keyDown'&&k.alt&&!k.control&&!k.meta&&k.code==='KeyD'){
     e.preventDefault();if(!k.isAutoRepeat)summon();
   }
 };
 win.webContents.on('before-input-event',local);
 function register(){
   const ok=emergency.register();
   emit('shortcuts',ok?'Alt+D in Dura · Stop '+emergency.key:'Alt+D in Dura · Global stop unavailable');
   if(!ok&&!test)setTimeout(register,10000).unref();
 }
 register();
 if(!test)globalShortcut.register('F12',()=>emergency.trigger());
 if(test)return require('./selftest')(browser,queue,guard,win);
 if(!guard.locked)win.showInactive();else emit('privacy',true);
 win.on('closed',()=>{if(!app.isQuitting)app.quit()});
}).catch(e=>{console.error(e);app.exit(1)});
app.on('before-quit',event=>{
 require('./duraDeskClient').close();
 if(managed?.remote&&!managed.closing){
   event.preventDefault();app.isQuitting=true;stop?.();guard?.close();
   managed.shutdown().finally(()=>app.quit());return;
 }
 app.isQuitting=true;stop?.();clearInterval(pointer);guard?.close();emergency?.dispose();globalShortcut.unregisterAll()});
