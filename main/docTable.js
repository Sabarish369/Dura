const transfer=require('./docTransfer');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const normalize=s=>s.replace(/[\u200b\ufeff]/g,'').replace(/\s+/g,' ').trim();
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function row(cells,width){
 if(!Array.isArray(cells)||!cells.length||cells.length!==width||cells.some(c=>typeof c!=='string'))throw Error('Provide one string per table column');
 const clean=cells.map(normalize);
 if(!clean.some(Boolean))throw Error('Supply a nonempty row');
 return clean;
}
function build({headers,rows}){
 if(!Array.isArray(rows))throw Error('Supply rows as a list of lists');
 const head=row(headers,headers?.length);
 const grid=[head,...rows.map(r=>row(r,head.length))];
 const text=grid.map(r=>r.join('\t')).join('\n');
 if(text.length>200000)throw Error('Document content too large');
 const style='border: 1px solid #d0d7de; border-collapse: collapse; padding: 6px 10px;';
 const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const tr=(r,t)=>'<tr>'+r.map(c=>'<'+t+' style="'+style+(t==='th'?' font-weight: bold;':'')+'">'+escape(c)+'</'+t+'>').join('')+'</tr>';
 const html='<table style="border-collapse: collapse;"><thead>'+tr(head,'th')+'</thead><tbody>'+grid.slice(1).map(r=>tr(r,'td')).join('')+'</tbody></table>';
 return {text,html,grid};
}
async function tables(clip){
 const items=await clip.read();
 for(const item of items){
   if(!item.types.includes('text/html'))continue;
   const data=await item.getType('text/html');
   const html=typeof data.text==='function'?await data.text():data.toString();
   const grids=await require('./documentTools').format(html,true);
   return grids.map(grid=>grid.map(r=>r.map(normalize)));
 }
 return [];
}
async function append(b,g,{cells}){
 const {session,getClip}=require('./siteAdapters');
 const info=transfer.info(b);
 if(!info?.id)throw Error('Open the source Google Doc first');
 const target={...info,tab:b.current},clip=getClip(b);
 const ed=require('./docEdit').editor(b,target);
 const before=await ed.read(),all=await tables(clip);
 const grid=all.at(-1);
 if(!grid?.length||grid.some(r=>r.length!==grid[0].length))throw Error('No rectangular native table found at the end of the table list');
 const values=row(cells,grid[0].length);
 const matching=grid.slice(1).filter(r=>r[0].toLowerCase()===values[0].toLowerCase());
 if(matching.length){
   if(matching.length===1&&equal(matching[0],values))return {ok:true,alreadyPasted:true,verified:true};
   throw Error('That row key already exists. Check the existing values before continuing.');
 }
 const id=g?.tasks?.find(t=>['pending','in_progress'].includes(t.status))?.id;
 const receipt=JSON.stringify([info.id,info.section,id,values]);
 if(g?.lastTableRow===receipt&&equal(grid.at(-1),values))return {ok:true,alreadyPasted:true,verified:true};
 if(id&&g.written)throw Error('This checklist item was already written. Confirm it with updateTaskItem.');
 const last=grid.at(-1);
 const col=last.findIndex(v=>v&&before.toLowerCase().split(v.toLowerCase()).length===2);
 if(col<0)throw Error('Last row needs a unique searchable cell to append safely');
 const s=session(b);
 await ed.find(last[col],1);
 async function check(){
   transfer.verify(b,target);await s.check();
   if(b.lock()||await b.sensitive())throw Error('PRIVACY_PAUSE');
   if(!await s.inspect('canvasActive'))throw Error('Docs lost table focus');
 }
 await check();
 await clip.writeText('');await s.key('c');await sleep(180);
 if(normalize(await clip.readText())!==last[col])throw Error('Last row selection changed');
 async function tab(){
   await check();
   for(const type of ['rawKeyDown','keyUp'])await s.command('dispatchKeyEvent',{type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:0});
   await sleep(160);
 }
 for(let i=col;i<last.length;i++)await tab();
 for(const [i,text] of values.entries()){
   if(i)await tab();
   await check();
   if(text)await s.command('insertText',{text});
   await sleep(150);
 }
 await sleep(550);
 await ed.read();
 const expected=[...all.slice(0,-1),[...grid,values]];
 if(!equal(await tables(clip),expected))throw Error('Paste unconfirmed. Check the last table row before continuing.');
 if(g)g.lastTableRow=receipt;
 return {ok:true,verified:true,rowNumber:grid.length+1,pastedChars:values.join('\t').length};
}
module.exports={build,tables,append,equal};
