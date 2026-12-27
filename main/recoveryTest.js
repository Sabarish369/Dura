// Run only in the isolated --dura-check profile. No provider requests.
const assert=require('assert');
module.exports=async function(browser,queue,win,report){
 const originalSocket=global.WebSocket,originalFetch=global.fetch;
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 async function until(test,ms=3000){
   const end=Date.now()+ms;
   while(!await test()){if(Date.now()>end)throw Error('Timed out: '+test.toString());await wait(40)}
 }
 const ipc=(op,data)=>win.webContents.executeJavaScript('desktop.call('+JSON.stringify(op)+','+JSON.stringify(data)+')');
 const sockets=[];
 const connect=require('../renderer/liveClient');
 const models=['models/gemini-live-1','models/gemini-4-live','models/gemini-3.8-live'];
 let now=0;
 const order=connect.priority(()=>now);
 order.remember(1);now=719999;assert.equal(order.start(),1);
 now++;assert.equal(order.start(),0);
 for(const [code,reason,kind] of [[1007,'quota','setup'],[1008,'503','setup'],[429,'','quota'],[1006,'RESOURCE_EXHAUSTED','quota'],[1006,'HTTP 503','capacity'],[1011,'','capacity'],[1013,'','capacity'],[403,'quota','access']])assert.equal(connect.classify(code,reason),kind);
 const delays=[],jobs=[];
 let final;
 const test=connect('test',false,()=>{},code=>final=code,()=>{},(key,q,receive,fail)=>{
   jobs.push(()=>fail(1006));return {close(){}};
 },(cb,ms)=>{delays.push(ms);jobs.push(cb)});
 while(jobs.length)jobs.shift()();
 assert.deepEqual(delays,[500,1500,3000]);assert.equal(final,1006);test.close();
 report.push('12 minute model reset, error precedence and network backoff schedule passed');
 let calls=0;
 class Socket{
   constructor(){
     this.at=Date.now();this.frames=[];this.readyState=1;sockets.push(this);
     setTimeout(()=>{
       this.onopen();
       if(sockets.length>4)this.onclose({code:sockets.length===5?1007:1008,reason:'Invalid setup'});
       else if(sockets.length<=2)this.receive({setupComplete:{}});
       else this.onclose({code:sockets.length===3?1011:1013});
     },15);
   }
   send(packet){this.frames.push(JSON.parse(packet))}
   close(){this.readyState=3}
   receive(obj){this.onmessage({data:JSON.stringify(obj)})}
 }
 try{
   global.WebSocket=Socket;
   global.fetch=async(url,opts)=>{
     assert(url.includes('generateContent'));
     assert(opts.body.includes('finish typing'));
     const force=JSON.parse(opts.body).toolConfig;
     const result=++calls===1?{action:'rawType',text:'B'}:{action:'done'};
     if(force)return {ok:true,json:async()=>({candidates:[{content:{parts:[{functionCall:calls===1?{name:'rawType',args:{text:'B'}}:{name:'completeGoal',args:{summary:'Done'}}}]}}]})};
     return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]})};
   };
   await ipc('save',{mode:'live',key:'isolated-test'});
   const page=browser.current.wc;
   await page.executeJavaScript("document.activeElement.blur();window.keys=[];window.addEventListener('keydown',e=>keys.push(e.key))");
   await ipc('start',false);
   await until(()=>sockets[0]?.frames.length);
   await wait(100);
   const {DURA_TOOLS,plannerSchema}=require('../renderer/toolSchemas');
   const names=DURA_TOOLS.find(t=>t.functionDeclarations).functionDeclarations.map(f=>f.name);
   assert(!DURA_TOOLS.some(t=>t.googleSearch));assert(names.includes('createGoogleDoc')&&names.includes('researchAndFindPath'));
   assert.deepEqual(plannerSchema.properties.action.enum.slice(0,-2),names);
   assert(names.includes('commentOnDocTexts'));
   assert.equal(plannerSchema.properties.comments.items.properties.occurrence.type,'integer');
   assert.deepEqual(plannerSchema.properties.comments.items.required,['anchorText','comment']);
   report.push('Batch Docs comments declared with typed anchor and occurrence fields in Live and fallback schemas');
   sockets[0].receive({toolCall:{functionCalls:[{id:'ctx',name:'getPageContext',args:{}},{id:'summary',name:'getPageSummary',args:{}}]}});
   await until(()=>sockets[0].frames.some(x=>x.toolResponse));
   const responses=sockets[0].frames.find(x=>x.toolResponse).toolResponse.functionResponses;
   assert.deepEqual(responses.map(r=>[r.id,r.name,r.response.ok]),[['ctx','getPageContext',true],['summary','getPageSummary',true]]);
   assert(responses[1].response.context&&responses[1].response.progress.step===2&&responses[1].response.progress.remaining===undefined);
   sockets[0].receive({serverContent:{turnComplete:true}});
   await until(()=>sockets[0].frames.some(x=>x.realtimeInput?.text?.includes('Step completed')));
   sockets[0].receive({toolCall:{functionCalls:[{id:'complete',name:'completeGoal',args:{summary:'Finished'}}]}});
   await until(()=>queue.currentGoal.status==='DONE');
   report.push('Live turn boundary continued with fresh context until explicit completion');
   await browser.current.wc.executeJavaScript("document.body.insertAdjacentHTML('beforeend','<p>One and Two sample text</p>');true");await ipc('text','Read two items');
   const invoke=async(id,name,args={})=>{
     sockets[0].receive({toolCall:{functionCalls:[{id,name,args}]}});
     const response=()=>sockets[0].frames.find(f=>f.toolResponse?.functionResponses.some(r=>r.id===id));
     await until(response,5500);return response().toolResponse.functionResponses[0].response;
   };
   await invoke('plan','createTaskChecklist',{goalTitle:'Two items',items:['One','Two']});
   await invoke('read-first','getPageSummary');await invoke('first','updateTaskItem',{id:1,status:'done',result:'First result'});
   assert((await invoke('early','completeGoal',{summary:'Too early'})).result.blocked);
   assert((await win.webContents.executeJavaScript("document.getElementById('taskLine').textContent")).includes('Task 2/2'));
   for(let i=0;i<3;i++){
     const begin=sockets[0].frames.length;
     sockets[0].receive({serverContent:{outputTranscription:{text:'Finished'},turnComplete:true}});
     await until(()=>sockets[0].frames.slice(begin).some(f=>f.realtimeInput?.text?.includes('STOP BLOCKED')&&f.realtimeInput.text.includes('Task #2')));
     assert(queue.pending());
   }
   await invoke('read-second','getPageSummary');await invoke('second','updateTaskItem',{id:2,status:'done'});
   await invoke('finished-list','completeGoal',{summary:'Both done'});
   assert.equal(queue.currentGoal.status,'DONE');
   report.push('Mock Live rejected early completion, displayed Task 2/2 and continued after three plain-text endings');
   assert(names.includes('waitForAiResponse'));
   await require('./aiWaitTest')(browser,queue,win,sockets[0],ipc,until,report);
   await ipc('text','finish typing');
   const id=queue.currentGoal.id;
   sockets[0].receive({toolCall:{functionCalls:[{id:'k1',name:'rawType',args:{text:'A',delayMs:125}}]}});
   await until(()=>queue.inFlight);
   sockets[0].receive({error:{code:503}});
   sockets[0].onclose({code:1006});
   await until(()=>sockets[1]?.frames[1]);
   assert.deepEqual(sockets.map(s=>s.frames[0].setup.model),models.slice(0,2));
   assert((await win.webContents.executeJavaScript("document.getElementById('modelTrace').textContent")).includes('gemini-live-1 → gemini-4-live'));
   assert((await win.webContents.executeJavaScript("document.getElementById('message').textContent")).includes('Switched to gemini-4-live'));
   const continuation=sockets[1].frames[1].realtimeInput.text;
   assert(continuation.includes('Live session restored. Continue active goal: finish typing'));
   assert(continuation.includes('/next')&&continuation.includes('rawType')&&continuation.includes('DONE'));
   sockets[1].onclose({code:1006});
   await until(()=>queue.currentGoal.status==='DONE',11000);
   assert.equal(sockets.length,4);
   for(const socket of sockets)assert.deepEqual(socket.frames[0].setup.tools,DURA_TOOLS);
   report.push('Identical declarations and no hidden grounding on all Live setups, fallback action parity, ordered response IDs and names passed');
   assert.deepEqual(sockets.map(s=>s.frames[0].setup.model),[models[0],models[1],models[1],models[2]]);
   assert(sockets[2].at-sockets[1].at>=450);
   assert.equal(queue.currentGoal.id,id);
   assert.equal(calls,2);
   assert.equal(await page.executeJavaScript("keys.join('')"),'AB');
   report.push('503 mid-action, continuation URL and history, 1006 retry, 1011/1013 rotation and telemetry, REST takeover without duplicate typing passed');
   for(const code of [1007,1008]){
     await ipc('start',false);
     await wait(200);
     const detail=await win.webContents.executeJavaScript("document.getElementById('connection').textContent");
     assert(detail.includes(String(code))&&detail.includes('Invalid setup'),detail);
     await wait(1050);
     assert.equal(sockets.length,code===1007?5:6);
   }
   let transcribed=false;
   global.fetch=async(_,options)=>{
     const body=JSON.parse(options.body);
     const part=body.contents[0].parts[1];
     if(part){assert.equal(part.inlineData.mimeType,'audio/wav');transcribed=true}
     return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:part?'Describe the page':JSON.stringify({action:'done',reply:'Test reply'})}]}}]})};
   };
   await ipc('turn','UklGRg==');
   await wait(100);
   assert(transcribed);
   assert.equal(queue.currentGoal.instruction,'Describe the page');
   assert.equal(sockets.length,6);
   assert.equal(await win.webContents.executeJavaScript("document.getElementById('message').textContent"),'Test reply');
   report.push('REST turn transcription and displayed response without a socket passed');
   report.push('1007/1008 reasons shown without rotation or automatic retries passed');
   await ipc('stop');
   await ipc('resetLive');
   const packets=[];
   let quota=true;
   global.WebSocket=class{
     constructor(){this.readyState=1;setTimeout(()=>{if(this.readyState===1)this.onopen()},15)}
     send(raw){
       const p=JSON.parse(raw);packets.push(p);
       if(!p.setup)return;
       if(quota)this.onclose({code:1011,reason:'You exceeded your current quota. isolated-test',wasClean:true});
       else this.onmessage({data:JSON.stringify({setupComplete:{}})});
     }
     close(){this.readyState=3}
   };
   await ipc('start',false);
   await wait(1300);
   assert.deepEqual(packets.map(p=>p.setup.model),models);
   const render=code=>win.webContents.executeJavaScript(code);
   const diagnostic=await render("document.getElementById('connection').textContent");
   assert(diagnostic.includes('1011')&&!diagnostic.includes('isolated-test'));
   assert.equal((await ipc('settings')).mode,'live');
   assert(await render("!document.getElementById('retryLive').hidden"));
   quota=false;
   await render("desktop.call('settings').then(s=>{prefs=s;document.getElementById('retryLive').click()})");
   await until(()=>render("streaming&&document.getElementById('status').textContent==='Listening'"));
   assert.deepEqual(packets.filter(x=>x.setup).map(p=>p.setup.model),[...models,models[0]]);
   await render("document.getElementById('gear').click()");
   await wait(150);
   await render("document.getElementById('resetLive').click()");
   await until(()=>render("document.getElementById('health').textContent.includes('Next session')"));
   await ipc('start',false);
   await until(()=>packets.filter(p=>p.setup).length===5);
   assert.equal(packets.filter(p=>p.setup).at(-1).setup.model,models[0]);
   await ipc('stop');
   const checked=await ipc('checkLive',{quiet:true});
   assert.equal(checked.code,'Ready');
   const setups=packets.filter(x=>x.setup).map(x=>x.setup);
   assert.equal(setups.length,6);
   assert(setups[5].tools&&setups[5].realtimeInputConfig.activityHandling==='NO_INTERRUPTION');
   await ipc('save',{mode:'live',key:'isolated-test',endpoint:'http://localhost:11434',model:'fixture'});
   quota=true;
   await ipc('start',false);
   await until(()=>packets.filter(p=>p.setup).length===9);
   await wait(100);
   const urls=[];
   global.fetch=async(url,options)=>{
     urls.push(url);
     if(url.includes('generateContent'))return {ok:false,status:429};
     if(url.endsWith('/api/tags'))return {ok:true,json:async()=>({models:[{name:'fixture:latest'}]})};
     assert.equal(url,'http://localhost:11434/api/chat');
     assert(!JSON.stringify(options).includes('isolated-test'));
     return {ok:true,json:async()=>({message:{content:JSON.stringify({action:'done',reply:'Local reply'})}})};
   };
   await ipc('text','test local continuation');
   assert.equal(urls.length,3);assert.equal(queue.currentGoal.status,'DONE');
   await until(()=>render("document.getElementById('modelTrace').textContent.endsWith('REST → Ollama')"));
   assert.equal((await ipc('settings')).mode,'live');
   report.push('REST 429 routed to an installed local Ollama fixture without forwarding the API key or changing preferences');
   report.push('1011 quota rotated all models, manual priority reset, secrets redacted, preference preserved, Retry Live reconnects, single full setup check passed');

await ipc('stop');
   let fake,forced=0;
   const sent=[];
   global.WebSocket=class{
     constructor(){fake=this;this.readyState=1;setTimeout(()=>this.onopen(),10)}
     send(data){const p=JSON.parse(data);sent.push(p);if(p.setup)this.receive({setupComplete:{}})}
     receive(packet){this.onmessage({data:JSON.stringify(packet)})}
     close(){this.readyState=3}
   };
   global.fetch=async(url,options)=>{
     const body=JSON.parse(options.body);
     assert.equal(body.toolConfig.functionCallingConfig.mode,'ANY');
     assert(body.tools[0].functionDeclarations.some(f=>f.name==='copyLastAiAnswerAndPasteToDoc'));
     assert(!body.generationConfig?.responseJsonSchema);
     forced++;
     return {ok:true,json:async()=>({candidates:[{content:{parts:[{functionCall:{name:'getPageContext',args:{}}}]}}]})};
   };
   await ipc('start',false);
   await until(()=>sent[0]?.setup?.outputAudioTranscription);
   await wait(100);
   const frame=serverContent=>fake.receive({serverContent});
   const refuse=()=>{frame({outputTranscription:{text:'I don’t have '}});frame({outputTranscription:{text:'access to your screen. Do that manually.'},turnComplete:true})};
   frame({inputTranscription:{text:'Copy that Gemini answer and fix the second paragraph in my Doc'}});
   refuse();
   await until(()=>sent.some(p=>p.realtimeInput?.text?.includes('REST planner just executed')));
   assert.equal(forced,1);
   assert.equal(queue.currentGoal.steps[0].name,'getPageContext');
   assert.equal(queue.currentGoal.steps[0].status,'DONE');
   assert(await render("document.getElementById('modelTrace').textContent.includes('Tool retry 1/2')"));
   refuse();await until(()=>queue.currentGoal.steps.length===2&&queue.currentGoal.steps[1].status==='DONE');
   refuse();await until(()=>queue.currentGoal.status==='BLOCKED');
   assert.equal(forced,2);
   await ipc('text','Open the selected document');
   frame({outputTranscription:{text:'I cannot access it. Permission denied.'},turnComplete:true});
   await wait(150);assert.equal(forced,2);
   await ipc('text','Open my document');
   refuse();await until(()=>forced===3&&queue.currentGoal.steps[0]?.status==='DONE');
   fake.receive({toolCall:{functionCalls:[{name:'completeGoal',id:'ok',args:{summary:'Finished'}}]}});
   frame({outputTranscription:{text:"I can't do that"},turnComplete:true});
   await until(()=>sent.some(p=>p.toolResponse?.functionResponses?.some(f=>f.id==='ok'&&f.response?.result?.blocked)));assert(queue.pending());
   assert.equal(forced,3);
   report.push('Live split refusal transcript, forced ANY planner, real context execution, result handoff, trace, two-retry cap, new request reset and permission/tool-turn exclusions passed (mock providers)');
 }finally{
   await ipc('stop');global.WebSocket=originalSocket;global.fetch=originalFetch;
 }
};
