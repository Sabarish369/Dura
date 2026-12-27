
const assert=require('node:assert/strict');
module.exports=async function test(b,q,url,report){
 const g=q.start('Research every college and append each result back to this Doc');
 const step=(name,args={})=>q.enqueue(g,{name,args});
 await step('navigateUrl',{url:url+'/docs/document/d/abc/edit'});
 const source=b.current;
 let text='';
 b.fixtureClipboard={deliver:tab=>tab.wc.debugger.sendCommand('Input.insertText',{text}),readText:()=>text,writeText:v=>text=v};
 const items=['Georgia Tech','UC Davis','Boston College'];
 const create={goalTitle:'Colleges',items,sourceTabId:String(source.wc.id)};
 assert.equal((await step('createTaskChecklist',create)).nextPendingTask.id,1);
 assert((await step('completeGoal')).blocked);
 let research;
 for(const [i,label] of items.entries()){
   const id=i+1;
   await step('updateTaskItem',{id,status:'in_progress'});
   const hit=await step('researchAndFindPath',{query:label,maxSites:1});
   assert(hit.ok);assert.equal(b.current,source);
   if(i)assert.equal(hit.activeTabId,research);
   research=hit.activeTabId;
   assert.equal(g.researchTabId,research);
   assert.notEqual(g.researchTabId,g.sourceTabId);
   if(i===0)await assert.rejects(step('updateTaskItem',{id,status:'done'}),/Write this item/);
   await step('pasteIntoGoogleDoc',{text:label+' sample. ',append:true});
   assert(q.feedback(g).checklist.sourceWritten);
   await step('updateTaskItem',{id,status:'done',result:label+' sample'});
   if(i===0){
     assert((await step('completeGoal')).continuation.includes('UC Davis'));
     assert((await step('createTaskChecklist',create)).alreadyCreated);
     const store=require('./taskStore');
     assert(process.argv.includes('--dura-check'));
     store.save(g);
     assert.equal(store.load().tasks[0].result,label+' sample');
     assert.equal(store.load().tasks[1].status,'pending');
     store.clear(g);
     assert.equal(store.load(),undefined);
     report.push('Encrypted Electron checkpoint saved, read back and cleared in isolated profile');
     assert(q.continuation(g).includes('UC Davis'));
   }
 }
 const list=await step('getTaskChecklist');
 assert.equal(list.nextPendingTask,null);
 assert(list.tasks.every(t=>t.status==='done'&&t.result.includes(t.label)));
 const output=await source.wc.executeJavaScript('document.querySelector("iframe").contentDocument.body.innerText');
 for(const label of items)assert.equal(output.split(label).length,2);
 await step('completeGoal');assert.equal(g.status,'DONE');assert(!b.tabs.some(t=>t.wc.id===research));assert(b.available(source));
 const tableGoal=q.start('Insert a native table in this Doc');
 const run=(name,args)=>q.enqueue(tableGoal,{name,args});
 let html='';
 b.fixtureClipboard.write=async ([item])=>{
   text=await (await item.getType('text/plain')).text();
   html=await (await item.getType('text/html')).text();
 };
 const data={headers:['School','City'],rows:[['A & B','<Town>']]};
 assert((await run('insertTableToDoc',data)).ok);
 assert.equal(text,'School\tCity\nA & B\t<Town>');
 assert(html.includes('&amp;')&&html.includes('&lt;Town&gt;')&&html.includes('padding: 6px 10px')&&html.includes('font-weight: bold'));
 assert((await run('insertTableToDoc',data)).alreadyPasted);
 assert.throws(()=>require('./docTable').build({...data,rows:[['missing']]}),/one string/);
 await run('pasteIntoGoogleDoc',{text:'Course | Place\n--- | ---\nPhysics | North',append:true});
 assert(html.includes('<table>')&&!text.includes('|')&&text.includes('Physics\tNorth'));
 await run('completeGoal',{});
 report.push('HTML and TSV table payloads, escaping, duplicate suppression, malformed row rejection and Markdown conversion passed');
 report.push('Three-item college fixture: reused research window, returned to pinned Doc each time, wrote each item once, blocked early completion and missing write, preserved results');
};
