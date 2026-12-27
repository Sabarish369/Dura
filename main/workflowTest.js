const assert=require('assert');
module.exports=async(b,queue,url,report)=>{
 const g=queue.start('Look up the instructions and paste into Docs');
 const step=(name,args)=>queue.enqueue(g,{name,args});
 const read=async expression=>(await b.current.wc.debugger.sendCommand('Runtime.evaluate',{expression,returnByValue:true})).result.value;
 await step('navigateUrl',{url:url+'/source'});
 const source=b.current;
 const task=step('researchAndFindPath',{query:'Docs table instructions'});
 const steering=setInterval(()=>{if(b.research&&b.current?.wc.getURL().includes('/search?q=')){clearInterval(steering);b.research.feed('click that second link')}},60);
 const info=await task.finally(()=>clearInterval(steering));
 assert(info.ok,info.reason);assert.deepEqual(info.visitedUrls,[url+'/evidence2',url+'/evidence1']);
 assert.equal(info.findings.length,2);
 assert.equal(info.activeTabId,b.current.wc.id);
 assert(await read('window.scrollY>0'));
 assert.notEqual(b.current,source);
 await require('./workspace').activate(b,source);
 assert.equal(b.current,source);assert.equal(queue.currentGoal.id,g.id);
 assert(queue.continuation(g).includes('Choose Insert'));
 await assert.rejects(b.perform('researchAndFindPath',{query:'password=secret'}),/public/);
 let value='';
 b.fixtureClipboard={deliver:tab=>tab.wc.debugger.sendCommand('Input.insertText',{text:b.fixtureClipboard.readText()}),writeText:t=>value=t,readText:()=>value};
 const copy=await step('copyContent',{selector:'article'});
 assert.equal(copy.text,'Transfer sample');assert.equal(value,copy.text);
 const created=await step('copyAndPasteToDoc',{sourceSelector:'article',createNew:true,append:true});
 assert.equal(created.pastedChars,15);assert.equal(await read('keys'),'Endv');
 assert.equal(await read('document.querySelector("iframe").contentDocument.body.innerText'),'Transfer sample');
 const deliver=b.fixtureClipboard.deliver;
 delete b.fixtureClipboard.deliver;
 await assert.rejects(b.perform('pasteIntoGoogleDoc',{text:'Dropped'}),/Paste unconfirmed/);
 assert.equal(await read('document.querySelector("iframe").contentDocument.body.innerText'),'Transfer sample');
 b.fixtureClipboard.deliver=deliver;
 report.push(b.backend+' editor frame received exact sample, ignored paste rejected without duplicate input');
 assert(!JSON.stringify(g.steps).includes('Transfer sample'));
 const destination=b.current,count=b.tabs.length,realPage=b.page.bind(b);
 let attempts=0;
 b.page=async(n,a)=>{
   if(n==='_adapter'&&a.action==='watchPaste'&&!attempts++){
     await read('history.replaceState(null,"","#autosave")');
     throw Error('Page changed during transfer');
   }
   return realPage(n,a);
 };
 try{await step('pasteIntoGoogleDoc',{text:'Added',createNew:true})}finally{b.page=realPage}
 assert.equal(attempts,2);
 const repeated=await step('pasteIntoGoogleDoc',{text:'Added',createNew:true});
 assert(repeated.alreadyPasted);
 await step('manageTabs',{action:'new',url:url+'/docs/document/create'});
 assert.equal(b.tabs.length,count);assert.equal(b.current,destination);
 report.push(b.backend+' simulated autosave restored same tab, repeated create and duplicate append suppressed');
 assert.equal(value,'Added');assert.equal(await read('keys'),'Endvvv');
 if(!b.current.remote){
   const result=await step('pasteIntoGoogleDoc',{docQuery:'Project notes',append:true});
   assert.equal(result.pastedChars,5);assert.equal(await read('keys'),'Endv');
   const namedTab=b.current,total=b.tabs.length;
   assert((await step('pasteIntoGoogleDoc',{docQuery:'Project notes',text:'Added',append:true})).alreadyPasted);
   assert.equal(b.current,namedTab);assert.equal(b.tabs.length,total);
   let i=0;b.fixtureClipboard.readText=()=>i++?'Copied doc':'Previous';
   const doc=await step('copyContent',{mode:'doc'});
   assert.equal(doc.text,'Copied doc');assert.equal(await read('keys'),'Endvac');
   await step('navigateUrl',{url:url+'/source'});
   await read('document.onkeydown=e=>{if(e.key==="c")e.preventDefault()};getSelection().selectAllChildren(document.querySelector("article"));true');
   i=0;b.fixtureClipboard.readText=()=>i++?'Transfer sample':'Previous';
   assert.equal((await step('copyContent',{mode:'selection'})).text,'Transfer sample');
   i=0;assert.equal((await step('copyContent',{mode:'page'})).text,'Transfer sample');
   report.push('Docs title picker and clipboard paste, selection/page/document copies passed');
 }
 if(!b.current.remote)await require('./checklistTest')(b,queue,url,report);
 if(!b.current.remote)await require('./documentTest')(b,queue,url,report);
 report.push(b.backend+' foreground search, second-link steering, ad exclusion, two page reads, scrolling, task continuity, selector copy, new Docs canvas, append and paste keyboard dispatch passed (fixtures)');
};
