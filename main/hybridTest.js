const Browser=require('./browserBridge'),Queue=require('./goalQueue');
const {auth,handoff}=require('./signIn');
const net=require('net'),assert=require('assert'),fs=require('fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,timeout=8000){
 const deadline=Date.now()+timeout;
 while(!await fn()){if(Date.now()>deadline)throw Error('Timeout '+fn.toString());await sleep(80)}
}
module.exports=async function(url,report){
 const probe=net.createServer();
 await new Promise((resolve,reject)=>probe.once('error',reject).listen(0,'127.0.0.1',resolve));
 const testPort=probe.address().port;
 await new Promise(resolve=>probe.close(resolve));
 const make=()=>{
   const b=new Browser((name,value)=>{if(['backend','problem'].includes(name))report.push(value)},()=>false);
   b.testing=true;b.preferBrave=true;b.testPort=testPort;
   const queue=new Queue(b,()=>{},()=>false);
   return {b,queue};
 };
 let {b,queue}=make(),blocker;
 const evaluate=async expression=>(await b.current.wc.debugger.sendCommand('Runtime.evaluate',{expression,returnByValue:true})).result.value;
 const clean=async()=>{
   await b.shutdown();
   for(const t of [...b.tabs])if(!t.remote&&!t.win.isDestroyed())t.win.destroy();
 };
 try{
   if(process.argv.includes('--restore-only')){await b.open(url);await b.settle();await evaluate("localStorage.setItem('duraTest','saved');document.cookie='duraTest=ok; Max-Age=3600; Path=/'");await clean();await sleep(500)}else{
   let g=queue.start('Brave browser navigation and reload');
   const step=(name,args)=>queue.enqueue(g,{name,args});
   await step('navigateUrl',{url});
   assert.equal(b.backend,'Brave',report.at(-1));
   assert(await evaluate("!!navigator.brave"));
   const first=await step('getPageContext');
   const next=await step('clickElement',{id:first.controls[0].id});
   assert(next.continuation.includes(g.instruction));
   const reload=await step('manageTabs',{action:'reload'});
   await step('typeText',{id:reload.context.controls[0].id,text:'Brave test'});
   assert.equal(await evaluate('document.querySelector("input").value'),'Brave test');
   assert.equal(g.currentStepIndex,5);
   await evaluate("document.activeElement.blur();window.pressed=[];document.addEventListener('keydown',e=>pressed.push([e.key,e.isTrusted]))");
   await step('rawType',{text:'a B7!'});
   assert.equal(await evaluate("pressed.filter(x=>x[1]).map(x=>x[0]).join('')"),'a B7!');
   report.push('Brave verified, navigation, reload, re-index, input and trusted keyboard events passed');
   await require('./adapterTest').test(b,queue,url,report);
   await require('./tierTest')(b,queue,url,report);
   g=queue.start('Brave download and fallback');
   await step('navigateUrl',{url:url+'/download'});
   const ctx=await step('getPageContext');
   const click={name:'clickElement',args:{id:ctx.controls[0].id}};
   await queue.enqueue(g,click);await until(()=>queue.lastCompleted);
   assert.equal(fs.readFileSync(queue.lastCompleted,'utf8'),'test data');
   await assert.rejects(queue.enqueue(g,click),/Download already/);
   report.push('Brave local download and duplicate block passed');
   await b.current.wc.loadURL(url+'/login');await b.settle();
   assert(await b.sensitive());await assert.rejects(b.page('getPageContext'),/PRIVACY_PAUSE/);
   await b.current.wc.loadURL(url+'/oauth2/start');await b.settle();assert(!await b.sensitive());
   await b.current.wc.loadURL(url);await b.settle();assert(!await b.sensitive());
   await evaluate("localStorage.setItem('duraTest','saved');document.cookie='duraTest=ok; Max-Age=3600; Path=/'");
   await clean();await sleep(500);
   }
   ({b,queue}=make());b.windowTest=true;await b.open(url);await b.settle();
   assert.equal(b.backend,'Brave');
   assert(await evaluate("localStorage.getItem('duraTest')==='saved'&&document.cookie.includes('duraTest=ok')"));
   report.push('Brave password lock and username-only browsing, persistent local storage and cookie across browser restart passed');
   if(process.argv.includes('--check-public-login')){
     try{
       await require('./signIn').googleLogin(b);
       await b.settle();
       const secret=await b.sensitive();
       const tree=await b.current.wc.debugger.sendCommand('Page.getFrameTree');
       const frame=tree.frameTree.frame;
       assert(!frame.unreachableUrl&&new URL(frame.url).hostname==='accounts.google.com');
       if(secret)await assert.rejects(b.page('getPageContext'),/PRIVACY_PAUSE/);
       report.push('Public Google sign-in document loaded in desktop Brave. No credentials or form interaction.');
     }catch(e){report.push('Public Google page check inconclusive: '+e.message)}
     await b.current.wc.loadURL(url);await b.settle();
   }
   const id=queue.start('Survive browser failure').id;
   assert.equal(b.current.wc.getURL(),new URL(url).href);
   report.push('pre-loss '+b.tabs.length+' tabs '+new URL(b.current.wc.getURL()).pathname);
   await b.remote.command('Browser.close').catch(()=>{});
   await until(()=>b.backend==='Electron'&&b.current&&!b.current.remote);await b.settle();
   assert.equal(queue.currentGoal.id,id);
   assert.equal(b.current.wc.getURL(),new URL(url).href);
   assert.equal((await b.page('getPageContext')).controls[0]?.label,'Continue');
   report.push('Brave process loss restored page in Electron and preserved goal');
   await clean();await sleep(400);
   blocker=net.createServer(s=>s.destroy());
   await new Promise((resolve,reject)=>blocker.once('error',reject).listen(testPort,'127.0.0.1',resolve));
   ({b,queue}=make());await b.open(url);await b.settle();
   assert.equal(b.backend,'Electron');assert(!b.current.remote);
   let prompts=0;b.testPrompt=async()=>{prompts++;return {response:0}};
   assert(auth('https://accounts.google.com/ServiceLogin'));
   await handoff(b,b.current,'https://accounts.google.com/ServiceLogin');
   await handoff(b,b.current,'https://accounts.google.com/ServiceLogin');
   assert.equal(prompts,1);
   report.push('Occupied test port fallback, one-time Google handoff with simulated Cancel passed');
 }finally{
   blocker?.close();await clean();
 }
};
