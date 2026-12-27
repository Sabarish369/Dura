module.exports=async function(b,q,w,url,report){
 const assert=require('node:assert/strict'),fs=require('fs'),wc=w.webContents;
 const js=code=>wc.executeJavaScript(code),wait=ms=>new Promise(r=>setTimeout(r,ms));
 const shot=async(name,h)=>{await wait(540);const [width,height]=w.getContentSize();fs.writeFileSync(process.env.DURA_REPORT+name+'.png',(await wc.capturePage({x:Math.round((width-620)/2),y:height-h,width:620,height:h})).toPNG())};
 await js("localStorage.duraChime='false';$('orb').classList.remove('live');$('gear').click()");
 await shot('prefs',610);assert(await js("getComputedStyle($('settings')).backgroundColor.includes('17, 17, 17')"));
 for(const id of ['audio','advanced','general']){
   await js("document.querySelector('[data-panel="+id+"]').click()");
   assert(await js("!document.getElementById('"+id+"').hidden"));
 }
 await js("$('dismiss').click();prefs.mode='ollama';start()");
 await wait(550);
 b.fixtureOrigin=url;await b.open(url+'/next');
 await b.current.wc.executeJavaScript("document.body.insertAdjacentHTML('beforeend','<p>One and Two sample text</p>');true");const g=q.start('Read five items');
 const step=(name,args)=>q.enqueue(g,{name,args});
 await step('createTaskChecklist',{items:['Georgia Tech','UC Davis','Boston College','Carnegie Mellon','Penn State']});
 await step('getPageSummary');await step('updateTaskItem',{id:1,status:'done',result:'Research complete'});
 await step('updateTaskItem',{id:2,status:'in_progress'});
 await step('getPageSummary');w.webContents.send('update','researchStatus','Reading site 1/2');
 w.webContents.send('update','researchSite',{host:'ucdavis.edu'});
 await js("$('activityToggle').click()");
 await shot('list',410);
 assert.equal(await js("$('items').children.length"),5);
 await js("$('pause').click()");await wait(150);assert(g.paused);
 const pending=step('updateTaskItem',{id:2,status:'done'});
 await wait(250);assert.equal(g.tasks[1].status,'in_progress');
 await js("$('pause').click()");await pending;
 await js("$('activityToggle').click()");
 for(let id=3;id<=5;id++){await step('getPageSummary');await step('updateTaskItem',{id,status:'done'});}
 await step('completeGoal',{summary:'All five colleges reviewed'});
 await shot('done',150);
 assert(await js("$('pill').dataset.motion==='complete'"));
 await wait(4500);assert(await js("$('pill').classList.contains('open')"));
 await js("$('request').dispatchEvent(new Event('input',{bubbles:true}))");
 await wait(9200);assert(await js("$('pill').classList.contains('open')"));
 await wait(1250);assert(await js("!$('pill').classList.contains('open')"));
 report.push('Completion remained expanded for ten seconds after last input, including activity after 4.5 seconds.');
 const stopped=q.start('Cancel a paused task');
 q.pauseGoal(true);
 const queued=q.enqueue(stopped,{name:'getPageContext'}).then(()=>false,()=>true);
 await wait(180);await js("$('end').click()");assert(await queued);await wait(200);
 assert.equal(stopped.status,'CANCELLED');assert(await js("!$('pill').dataset.motion"));
 wc.debugger.attach('1.3');
 try{
   await wc.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
   assert(await js("getComputedStyle($('pill')).transitionDuration==='0s'&&getComputedStyle($('motionGlyph').querySelector('circle')).animationName==='none'"));
 }finally{wc.debugger.detach()}
 report.push('Paused cancellation and reduced-motion emulation passed.');
 report.push('Motion UI: settings navigation, five-item checklist, pause held the next write, resume, completion and automatic return to logo passed.');
};