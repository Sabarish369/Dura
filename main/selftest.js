const {app}=require('electron'),http=require('http'),assert=require('assert'),fs=require('fs');
module.exports=async function(browser,queue,guard,win){
 const server=http.createServer((req,res)=>{
   if(req.url==='/file'){
     res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="dura-test.txt"'});
     return res.end('test data');
   }
   if(req.url==='/download')return res.end('<a href="/file" download>Install</a>');
   res.setHeader('Content-Type','text/html');
   const fixture=require('./adapterTest').fixture(req.url);if(fixture)return res.end(fixture);
   if(req.url==='/oauth2/start')return res.end('<input autocomplete=username>');
   if(req.url==='/oauth2/passive')return res.end('<iframe src="/oauth2/start"></iframe><iframe style="display:none" src="/login"></iframe><input type=password style="opacity:0"><input name=hotpath><button>Continue</button>');
   if(req.url==='/frame')return res.end('<iframe src="/login"></iframe>');
   res.end(req.url==='/login'?'<input type=password>':req.url==='/next'?'<input placeholder="Sample">':'<a href="/next">Continue</a>');
 });
 const report=[];
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 try{
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   const url='http://127.0.0.1:'+server.address().port;
   if(process.argv.includes('--tab-manager-only')){
     browser.testing=true;
     const manual=await browser.openElectron(url,false,'user');
     const duplicate=await browser.openElectron(url+'/?utm_source=fixture');
     const draft=await browser.openElectron(url+'/next');
     const research=await browser.openElectron(url+'/research');
     browser.tabRegistry.research(research,{id:'finished'},false);
     const active=await browser.openElectron(url+'/next');
     const tm=require('./tabManager').forBrowser(browser);
     const policy={origin:'user_typed',signal:new AbortController().signal};
     const result=await tm.closeTabsFlawlessly(policy);
     report.push(JSON.stringify(result));
     assert.equal(result.closedCount,2);
     assert(!browser.available(duplicate)&&!browser.available(research));
     for(const t of [manual,draft,active])assert(browser.available(t));
     assert.equal((await tm.undoLastClose(5,policy)).restoredCount,2);
     assert.equal(browser.tabs.length,5);
     report.push('PASS real Electron IDs, user, draft, active protection and undo','PASS');return;
   }
   if(process.argv.includes('--phase3-only')){
     const {BrowserWindow}=require('electron'),{guide,kill,client}=browser.osRuntime;
     const original=BrowserWindow.getAllWindows();
     try{
       await client.request({op:'clock'});const before=client.pid;
       for(const shape of ['point','circle','arrow','highlight']){
         await guide.show({rect:[100,110,140,36],shape,label:'Guide'});
         const overlay=BrowserWindow.getAllWindows().find(w=>!original.includes(w));
         assert(overlay&&overlay.isVisible()&&!overlay.isFocusable()&&overlay.isAlwaysOnTop());
         assert.equal(await overlay.webContents.executeJavaScript('document.querySelectorAll("div").length'),2);
         const center=await overlay.webContents.executeJavaScript('(()=>{const r=document.querySelector("#ring").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');
         const bounds=overlay.getContentBounds(),expected=require('electron').screen.screenToDipPoint({x:170,y:128});
         assert(Math.abs(bounds.x+center[0]-expected.x)<=2&&Math.abs(bounds.y+center[1]-expected.y)<=2,'Overlay center does not match UIA coordinates');
       }
       report.push('Verified overlay centers within two logical pixels.');
       report.push('Electron guide rendered all four shapes without activating a target window.');
       const started=performance.now();kill.trigger();
       assert.equal(BrowserWindow.getAllWindows().length,original.length);
       await client.request({op:'clock'});assert.notEqual(before,client.pid);
       report.push('Emergency stop removed overlay and the next request started a fresh helper.','PASS');
     }finally{guide.clear();client.close()}
     return;
   }
   if(process.argv.includes('--brand-only')){
     const wc=win.webContents,js=code=>wc.executeJavaScript(code);
     win.showInactive();await wait(600);await js("prefs.mode='ollama';close()");
     const move=(x,y)=>wc.sendInputEvent({type:'mouseMove',x,y});
     move(0,0);await wait(500);
     const bounds=()=>js("document.getElementById('pill').getBoundingClientRect().toJSON()");
     const r=await bounds();assert.equal(r.width,48);
     const x=Math.round(r.x+24),y=Math.round(r.y+24);
     assert(await js("!!document.querySelector('#orb .brandMark circle')"));
     const capture=async name=>fs.writeFileSync(process.env.DURA_REPORT+name+'.png',(await wc.capturePage({x:x-70,y:y-32,width:140,height:64})).toPNG());
     await capture('idle');
     move(x,y);await wait(500);await capture('hover');
     assert.equal((await bounds()).width,106);
     assert(await js("getComputedStyle(document.querySelector('#orb .wordmark')).opacity==='1'"));
     move(0,0);await wait(500);assert.equal((await bounds()).width,48);
     move(x,y);await wait(500);
     for(const type of ['mouseDown','mouseUp'])wc.sendInputEvent({type,x:x+25,y,button:'left',clickCount:1});
     await wait(500);assert(await js("document.getElementById('pill').classList.contains('open')"));
     await js("document.getElementById('orb').classList.add('live')");
     assert(await js("!document.querySelector('#orb .brandMark').getClientRects().length&&!!document.querySelector('#wave').getClientRects().length"));
     await require('./motionTest')(browser,queue,win,url,report);
     report.push('Electron idle logo, 48 to 106 px hover, pointer exit, wordmark click and voice animation handoff passed.','PASS');return;
   }
   if(process.argv.includes('--restore-only')||process.argv.includes('--hybrid-only')){await require('./hybridTest')(url,report);report.push('PASS');return}
   if(process.argv.includes('--session-only')){
     const tested=await win.webContents.executeJavaScript(`(()=>{
       ${require('./privateFields').source}
       const host=document.createElement('div');host.style.cssText='position:fixed;left:5px;top:5px;width:200px;height:100px';document.body.append(host);
       const root=host.attachShadow({mode:'open'});
       try{return ['<input name="mfa">','<input autocomplete="cc-number">','<input placeholder="Verification code">','<button>Confirm payment</button>','<input type="password" hidden>','<input name="search">'].map(html=>{root.innerHTML=html;return hasSensitiveField(host.parentElement)})}finally{host.remove()}
     })()`);
     assert.deepEqual(tested,[true,true,true,true,false,false]);report.push('MFA, card, OTP and payment protection in shadow DOM, hidden password and ordinary search passed');
     browser.fixtureOrigin=url;await wait(600);await browser.open(url+'/next');
     await require('./sessionTest')(browser,queue,win,report);
     await require('./recoveryTest')(browser,queue,win,report);
     report.push('PASS');return;
   }
   if(process.argv.includes('--tabs-only')){
     await wait(700);
     await require('./tabTest')(browser,queue,url,report);
     const Browser=require('./browserBridge'),Queue=require('./goalQueue');
     const brave=new Browser(()=>{},()=>false);
     brave.testing=true;brave.preferBrave=true;
     const probe=require('net').createServer();
     await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
     brave.testPort=probe.address().port;await new Promise(resolve=>probe.close(resolve));
     try{
       await require('./tabTest')(brave,new Queue(brave,()=>{},()=>false),url,report);
       assert(brave.remote);
     }finally{await brave.shutdown()}
     report.push('PASS');return;
   }
   if(process.argv.includes('--os-only')){
     await wait(750);
     const {bridge}=require('./osBridge');
     const run=require('node:util').promisify(require('child_process').execFile);
     browser.systemTools=bridge({enabled:()=>true,run:async(file,args,opts)=>{
       assert(args.at(-1).includes('$keys.SendKeys([char]175)'));
       args[args.length-1]=args.at(-1).replace('$keys.SendKeys([char]175)','Write-Output "step"');
       const {stdout}=await run(file,args,opts);
       assert.equal(stdout.trim().split(/\s+/).length,5);
     }});
     const goal=queue.start('Raise system volume by five steps');
     const result=await queue.enqueue(goal,{name:'adjustVolume',args:{direction:'up'}});
     assert.equal(result.detail,'Volume +5');
     await queue.enqueue(goal,{name:'completeGoal',args:{summary:'Finished'}});
     const line=()=>win.webContents.executeJavaScript('document.getElementById("osLine").innerText');
     await wait(180);assert.equal(await line(),'Beta · OS · Volume +5');
     await wait(3600);assert.equal(await line(),'');
     report.push('Electron queue, real PowerShell and WScript initialization, five simulated volume steps, confirmation visible after completion and cleared after 3.5 seconds. No device changes.','PASS');return;
   }
   if(process.argv.includes('--checklist-only')){
     browser.fixtureOrigin=url;await wait(750);
     await require('./checklistTest')(browser,queue,url,report);report.push('PASS');return;
   }
   if(process.argv.includes('--tiers-only')){
     await require('./tierTest')(browser,queue,url,report);report.push('PASS');return;
   }
   if(process.argv.includes('--workflow-only')){
     await wait(650);browser.fixtureOrigin=url;
     await require('./workflowTest')(browser,queue,url,report);
     delete browser.fixtureOrigin;
     report.push('PASS');return;
   }
   const run=js=>win.webContents.executeJavaScript(js);
   await wait(250);
   assert(await run("typeof window.desktop==='object'&&!!document.querySelector('#wave canvas')&&!document.querySelector('#settings').hidden"));
   assert(await run("typeof window.dura.win.openFile==='function'&&typeof desktop.win.sendKeys==='function'"));
   for(const action of ['focus','minimize']){
     await assert.rejects(browser.perform('manageWindow',{action}),/No active browser window/);
   }
   const fakeWin=new (require('./winControl'))(()=>({isDestroyed:()=>true}),queue,guard,browser.os);
   await assert.rejects(fakeWin.perform('openFile'),/window is closed/);
   const rejection=await run("window.dura.win.wingetInstall('invalid')");
   assert(rejection.error.includes('not approved'));
   report.push('overlay, preload, settings, Windows IPC rejection and missing/destroyed window guards passed');
   await browser.ensureBackend();
   assert.equal(browser.backend,'Electron');assert(!browser.remote);
   assert(await run(`$('browser').value==='electron'&&wave.curves.length===1&&document.querySelectorAll('#pill canvas').length===1&&!document.querySelector('#go,#meter,#fft')&&!!document.querySelector('#telemetry svg')&&Array.from(document.querySelectorAll('body *')).every(el=>!getComputedStyle(el).backgroundImage.includes('gradient'))`));
   win.showInactive();await wait(200);
   await run(`$('dismiss').click();expand();$('telemetry').click();$('orb').classList.add('live');wave.start();frame(.08)`);
   await wait(680);
   assert(await run(`!$('strip').hidden&&$('telemetry').getAttribute('aria-pressed')==='true'&&$('pill').scrollWidth<=$('pill').clientWidth&&$('request').clientWidth>70`));
   await run(`$('telemetry').click();close()`);
   assert(await run(`$('strip').hidden`));
   win.hide();
   report.push('Electron default, single waveform, icon toggle, pill layout, no gradients or jump button passed');
   if(process.argv.includes('--check-public-login')){
     try{
       const login=await require('./signIn').googleLogin(browser,win);
       assert(guard.locked&&await browser.sensitive());
       assert(!browser.googleWindow.webContents.debugger.isAttached());
       report.push('Isolated Electron Google check: '+login.status+'; privacy active, automation detached.');
     }finally{browser.googleWindow?.destroy();await wait(650)}
     assert(!guard.locked);
   }
   const g=queue.start('Open next page, reload, fill Sample');
   await queue.enqueue(g,{name:'navigateUrl',args:{url}});
   const first=await queue.enqueue(g,{name:'getPageContext'});
   const next=await queue.enqueue(g,{name:'clickElement',args:{id:first.controls[0].id}});
   assert(next.continuation.includes(g.instruction));
   assert.equal(next.context.controls[0].label,'Sample');
   const reload=await queue.enqueue(g,{name:'manageTabs',args:{action:'reload'}});
   assert.equal(reload.context.title,'');
   const id=reload.context.controls[0].id;
   await queue.enqueue(g,{name:'typeText',args:{id,text:'Success'}});
   assert.equal(await browser.current.wc.executeJavaScript("document.querySelector('input').value"),'Success');
   assert.equal(g.currentStepIndex,5);assert.equal(queue.currentGoal.id,g.id);
   report.push('five steps persisted through link navigation and explicit reload');
   const stale=await queue.enqueue(g,{name:'clickElement',args:{id}});
   assert(stale.executed===false&&stale.tier===2&&stale.yaml.includes('textbox'));
   await assert.rejects(browser.perform('navigateUrl',{url:'file:///bad'}),/HTTP/);
   report.push('stale textbox click withheld, accessibility context returned, invalid URL rejected');
   const shortcuts=require('electron').globalShortcut;
   assert(!shortcuts.isRegistered('Alt+D')&&!shortcuts.isRegistered('Alt+Shift+D'));
   const registered=shortcuts.isRegistered(require('../config/os_privacy.json').killHotkey);
   if(!process.argv.includes('--allow-busy-shortcuts'))assert(registered,'Shortcut unavailable');
   const page=browser.current.wc;
   for(const shift of [false,true]){
     await run("prefs.mode='ollama'; close()");
     win.webContents.sendInputEvent({type:'keyDown',keyCode:'D',modifiers:shift?['alt','shift']:['alt']});
     await wait(500);
     assert(await run("document.activeElement===$('request')&&DuraFSM.state==='LISTENING'"),'shortcut focus');
   }
   report.push((registered?'Windows registered the emergency shortcut. ':'Global emergency shortcut unavailable. ')+'No global Alt+D. Dura window shortcut focused the pill.');
   const active=queue.start('Continue through passive account frames');
   await page.loadURL(url+'/oauth2/passive');await wait(750);
   assert(!guard.locked&&!await browser.sensitive());
   assert(await run("DuraFSM.state==='LISTENING'"));
   assert.equal(queue.currentGoal?.id,active.id);
   await browser.page("getPageContext");
   await page.loadURL(url+'/frame');await wait(550);assert(guard.locked);
   await page.loadURL(url);await wait(550);assert(!guard.locked);
   report.push('Passive OAuth page, embedded username, invisible password and hidden frame preserved listening and active goal. Visible password frame locked.');
   await browser.current.wc.loadURL(url+'/login');await wait(600);
   assert(guard.locked);assert(await run('window.locked&&DuraFSM.state==="PRIVACY_PAUSE"&&!wakeSession'));
   await browser.current.wc.loadURL(url);await wait(650);
   assert(!guard.locked);assert(await run('DuraFSM.state==="IDLE"'));
   report.push('password lock and automatic restore passed');
   assert(guard.child?.pid&&!guard.native);
   report.push('native privacy helper launched');
   const audio=await run(`(async()=>{
     const audio=new DuraAudio(()=>{},()=>{});
     try{
       let count=0;
       await audio.start(data=>{if(atob(data).length===3200)count++});
       const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
       await wait(450);
       const before=count;
       audio.noInterrupt=true;
       audio.playPcm24k(btoa(String.fromCharCode(0).repeat(48000)));
       await wait(250);
       const muted=count===before;
       audio.stopPlayback();
       await wait(300);
       return [before>0,muted,count>before,audio.sources.size];
     }finally{audio.close()}
   })()`);
   assert.deepStrictEqual(audio,[true,true,true,0]);
   report.push('16 kHz PCM, no-interrupt gate, playback cancellation and mic resume passed');
   await require('./demo')(queue);
   assert.equal(queue.currentGoal.currentStepIndex,5);
   assert.equal(queue.currentGoal.status,'DONE');
   report.push('offline demo passed');
   let wc=browser.current.wc;
   await wc.executeJavaScript("document.activeElement.blur();window.k=[];window.addEventListener('keydown',e=>k.push([e.key,e.isTrusted]))");
   await browser.rawType({text:'a B7!',delayMs:25});
   const keys=await wc.executeJavaScript('k');
   assert.equal(keys.map(x=>x[0]).join(''),'a B7!');
   assert(keys.every(k=>k[1]));
   assert(wc.getUserAgent().includes('Chrome'));
   await assert.rejects(browser.os.perform('osGetActiveApp',{}),/ACCESSIBILITY_PERMISSION_REQUIRED/);
   report.push('trusted keyboard events, UA and permission gate passed');
   await require('./adapterTest').test(browser,queue,url,report);
   await require('./tierTest')(browser,queue,url,report);
   if(process.argv.includes('--check-public-search')){
     const tab=browser.current;
     const result=await browser.perform('researchAndFindPath',{query:'how to insert a table in Google Docs'});
     assert.notEqual(tab,browser.current);
     report.push(result.ok?'Visible search read '+result.findings.length+' sources':'Google needs attention');
   }
   wc=browser.current.wc;
   const dg=queue.start('Download one test file');
   await queue.enqueue(dg,{name:'navigateUrl',args:{url:url+'/download'}});
   const path=require('path'),dir=path.join(app.getPath('userData'),'downloads');
   fs.mkdirSync(dir,{recursive:true});
   fs.writeFileSync(path.join(dir,'dura-test.txt'),'keep');
   const ctx=await queue.enqueue(dg,{name:'getPageContext'});
   const click={name:'clickElement',args:{id:ctx.controls[0].id}};
   const message=await queue.enqueue(dg,click);
   for(let i=0;i<30&&!queue.lastCompleted;i++)await wait(100);
   assert(queue.lastCompleted&&message.includes('Do not click'),String(message));
   assert.equal(fs.readFileSync(queue.lastCompleted,'utf8'),'test data');
   assert.equal(fs.readFileSync(path.join(dir,'dura-test.txt'),'utf8'),'keep');
   await assert.rejects(queue.enqueue(dg,click),/Download already/);
   assert.equal(fs.readdirSync(dir).length,2);
   await assert.rejects(browser.windows.perform('openFile',{filePath:'arbitrary.exe'}),/completed/);
   await assert.rejects(browser.windows.perform('wingetInstall',{packageId:'invalid'}),/approved/);
   const dialog=require('electron').dialog,original=dialog.showMessageBox;
   try{
     dialog.showMessageBox=async()=>({response:0});
     await assert.rejects(browser.windows.perform('openFile',{}),/Cancelled/);
     await assert.rejects(browser.windows.perform('wingetInstall',{packageId:'Brave.Brave'}),/Cancelled/);
   }finally{dialog.showMessageBox=original}
   report.push('real local download, collision-safe save, duplicate suppression, installer rejection and cancellation passed');
   await wc.loadURL(url+'/next');
   const wav=await run(`new Promise(async(resolve,reject)=>{
     const r=new RestRecorder();
     try{await r.start(data=>resolve(data&&atob(data).slice(0,4)),()=>{});setTimeout(()=>r.finish(),550)}catch(e){reject(e)}
   })`);
   assert.equal(wav,'RIFF');
   report.push('REST microphone turn encoded to WAV');
   await require('./recoveryTest')(browser,queue,win,report);
   await wc.executeJavaScript("document.body.innerHTML='<input autocomplete=one-time-code>'");
   await wait(500);assert(guard.locked);
   await assert.rejects(browser.rawType({text:'x'}),/PRIVACY_PAUSE/);
   report.push('OTP stopped keyboard input');

   await require('./hybridTest')(url,report);
   report.push('PASS');
 }catch(e){report.push(e.stack)}
 finally{
   fs.writeFileSync(process.env.DURA_REPORT||'report.txt',report.join('\n'));
   server.close();guard.close();
   for(const tab of [...browser.tabs]){
     if(!tab.wc.isDestroyed()&&tab.wc.debugger.isAttached())tab.wc.debugger.detach();
     tab.win.destroy();
   }
   win.destroy();
   app.exit(report.at(-1)==='PASS'?0:1);
 }
};
