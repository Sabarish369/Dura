const assert=require('node:assert/strict');
module.exports=async function(b,q,win,report){
 const run=s=>win.webContents.executeJavaScript(s);
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const until=async(fn,ms=4000)=>{const end=Date.now()+ms;while(!await fn()){if(Date.now()>end)throw Error('Timeout '+fn);await wait(50)}};
 const original=global.WebSocket,fetch=global.fetch,sockets=[];
 try{
 global.fetch=async()=>{throw Error('Test fallback offline')};
 global.WebSocket=class{
   constructor(){this.readyState=1;this.frames=[];sockets.push(this);setTimeout(()=>this.onopen(),10)}
   send(raw){const p=JSON.parse(raw);this.frames.push(p);if(p.setup)this.receive({setupComplete:{}})}
   receive(data){this.onmessage({data:JSON.stringify(data)})}
   close(){this.readyState=3}
 };
 await run("desktop.call('save',{mode:'live',key:'isolated-test'})");
 await run("desktop.call('settings').then(s=>{prefs=s;return start()})");
 await until(()=>run("streaming"));
 await run("desktop.call('text','Read both listed items')");
 const g=q.pending();
 await q.enqueue(g,{name:'createTaskChecklist',args:{goalTitle:'Session',items:['One','Two']}});
 await b.current.wc.executeJavaScript("document.body.insertAdjacentHTML('beforeend','<p>One and Two sample text</p>');true");await q.enqueue(g,{name:'getPageSummary'});await q.enqueue(g,{name:'updateTaskItem',args:{id:1,status:'done'}});
 g.researchTabId='research-test';
 const reload=new Promise(resolve=>win.webContents.once('did-finish-load',resolve));win.webContents.reload();await reload;
 await until(()=>run("streaming&&activeGoal&&$('pill').classList.contains('open')&&$('taskLine').textContent.includes('2/2')"));
 assert.equal(sockets.length,1);assert.equal(q.pending(),g);
 await run("window.dispatchEvent(new Event('blur'));document.dispatchEvent(new Event('visibilitychange'));collapseToCircle({reason:'goal_completed'});collapseToCircle({reason:'blur'})");
 assert(await run("$('pill').classList.contains('open')"));
 sockets[0].receive({serverContent:{inputTranscription:{text:'Add USB-C ports and close finished tabs.'},turnComplete:true}});await until(()=>g.revision===1);assert.equal(q.pending(),g);assert.equal(g.tasks[0].status,'done');assert.equal(g.amendments[0].field,'USB-C ports');report.push('Live amendment preserved checklist across reload');
 sockets[0].onclose({code:1006,reason:'fixture disconnect'});
 await until(()=>run("retrying&&$('pill').classList.contains('open')"));
 await until(()=>sockets[1]?.frames.some(p=>p.realtimeInput?.text?.includes('Live session restored')));
 const text=sockets[1].frames.find(p=>p.realtimeInput?.text).realtimeInput.text;
 for(const key of ['research-test','sourceTabId','nextPendingTask','One','Two'])assert(text.includes(key));
 assert.equal(q.pending(),g);
 sockets[1].receive({toolCall:{functionCalls:[{id:'invalid',name:'updateTaskItem',args:{id:99,status:'done'}}]}});
 await until(()=>sockets[1].frames.some(p=>p.toolResponse?.functionResponses[0].response.ok===false));
 assert.equal(q.pending(),g);
 report.push('Renderer reload kept the socket, checklist and expanded pill. Blur, visibility, early completion, 1006 reconnect, resume summary and tool failure response passed.');
 sockets[1].onclose({code:1006,reason:'stop test'});
 win.webContents.send('update','summon');
 await until(()=>g.status==='CANCELLED');await wait(700);
 assert.equal(sockets.length,2);assert(await run("!$('pill').classList.contains('open')"));
 await run("start()");await until(()=>run("streaming"));
 await run("micMuted=true;syncMic();desktop.call('text','Process test action')");
 const second=q.pending();assert(second);
 await until(()=>sockets.at(-1).frames.some(p=>p.realtimeInput?.text?.includes('Live session restored')),23000);
 assert.equal(q.pending(),second);
 assert(await run("$('pill').classList.contains('open')"));
 report.push('Stop cancelled reconnect. A non-checklist goal survived the 20 second inactivity timer.');
 for(let i=2;i<6;i++){
   await until(()=>sockets[i]?.frames[0]);
   sockets[i].onclose({code:1006,reason:'simulated outage'});
 }
 await until(()=>run("fatalAt>0"));
 await wait(3700);assert(await run("$('pill').classList.contains('open')&&!!$('message').textContent"));
 await until(()=>run("!$('pill').classList.contains('open')"));
 report.push('Three retries, unavailable fallback, visible four-second error and guarded fatal collapse passed.');
 }finally{await run("desktop.call('stop')");global.WebSocket=original;global.fetch=fetch}
};