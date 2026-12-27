// Work only on the final rectangular table. Require exact ordered row keys.
const {tables,equal}=require('./docTable');
const transfer=require('./docTransfer');
const {session,getClip}=require('./siteAdapters');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function plan(grid,{header,rowKeys,values}){
 const valid=s=>typeof s==='string'&&!!s.trim()&&!/[\r\n\t]/.test(s);
 if(!grid?.length||grid.length<2||grid.some(r=>r.length!==grid[0].length))throw Error('A rectangular native table with data rows is required');
 if(!valid(header)||!Array.isArray(values)||!values.every(valid)||values.length!==grid.length-1||!equal(rowKeys,grid.slice(1).map(r=>r[0])))throw Error('Match every existing first-column label in order and supply a nonempty value per row.');
 if(new Set(rowKeys.map(x=>x.trim().toLowerCase())).size!==rowKeys.length||!rowKeys.every(valid))throw Error('Use unique row labels');
 const cells=[header,...values].map(s=>s.trim().replace(/\s+/g,' '));
 const prior=grid[0].findIndex(s=>s.toLowerCase()===cells[0].toLowerCase());
 if(prior!==-1){
   if(grid.every((r,i)=>r[prior]===cells[i]))return {already:true,expected:grid};
   throw Error('Column exists with different values. No changes made.');
 }
 return {cells,expected:grid.map((r,i)=>[...r,cells[i]])};
}
async function add(b,args,g){
 const info=transfer.info(b);
 if(!info?.id)throw Error('Open the original Google document first');
 const target={tab:b.current,...info},clip=getClip(b),s=session(b),ed=require('./docEdit').editor(b,target);
 const text=await ed.read(),all=await tables(clip),grid=all.at(-1);
 const {already,cells,expected}=plan(grid,args);
 const receipt={ok:true,verified:true,headers:expected[0],rowCount:expected.length-1};
 if(already)return {...receipt,alreadyApplied:true};
 async function check(){
   transfer.verify(b,target);await s.check();g.controller?.signal.throwIfAborted();
   if(await b.sensitive())throw Error('PRIVACY_PAUSE');
 }
 async function key(name,code,modifiers=0){
   await check();
   for(const type of ['rawKeyDown','keyUp'])await s.command('dispatchKeyEvent',{type,key:name,code:name==='/'?'Slash':name,windowsVirtualKeyCode:code,modifiers});
   await wait(190);
 }
 const anchor=grid[0].at(-1);
 if(!anchor||text.toLowerCase().split(anchor.toLowerCase()).length!==2)throw Error('Use a unique last column heading before adding a column');
 await ed.find(anchor,1);
 await clip.writeText('');await s.key('c');await wait(220);
 if((await clip.readText()).trim()!==anchor)throw Error('Header selection changed');
 await key('/',191,1);
 await wait(260);
 const page=async expression=>{
   await check();
   const {result}=await target.tab.wc.debugger.sendCommand('Runtime.evaluate',{expression,returnByValue:true});
   return result.value;
 };
 if(!await page("document.activeElement?.tagName==='INPUT'&&/menu|search|tool/i.test(document.activeElement.outerHTML.slice(0,700))"))throw Error('Google Docs menu search unavailable. No insertion attempted.');
 await s.command('insertText',{text:'Insert column right'});await wait(550);
 if(!await page("[...document.querySelectorAll('[role=menuitem],[role=option],.goog-menuitem')].some(e=>e.getClientRects().length&&/insert column (?:to the )?right/i.test(e.innerText))")){
   await key('Escape',27);throw Error('Insert column right is unavailable. No insertion attempted.');
 }
 await key('Enter',13);await wait(600);
 await check();await ed.read();
 const blank=grid.map(r=>[...r,'']);
 if(!equal(await tables(clip),[...all.slice(0,-1),blank]))throw Error('Could not confirm a blank column on the right. Check the table before proceeding.');
 await ed.find(anchor,1);
 await check();await clip.writeText('');await s.key('c');await wait(220);
 if((await clip.readText()).trim()!==anchor)throw Error('Column selection changed');
 for(const [i,cell] of cells.entries()){
   for(let n=0;n<(i?expected[0].length:1);n++)await key('Tab',9);
   await check();
   if(!await s.inspect('canvasActive'))throw Error('Table focus changed. Check the partial column.');
   await s.command('insertText',{text:cell});await wait(160);
 }
 await wait(700);await ed.read();
 if(!equal(await tables(clip),[...all.slice(0,-1),expected]))throw Error('Column readback mismatch. Inspect the table. No automatic retry.');
 return receipt;
}
module.exports={plan,add};