const table=require('./docTable');
const transfer=require('./docTransfer');
const {setTimeout:wait}=require('timers/promises');

function plan(grids,key,label,value){
  const headers=['Item',label];
  const row=[key,value];
  if(!grids.length)return {name:'insertTableToDoc',args:{headers,rows:[row]}};
  const grid=grids.at(-1);
  if(!table.equal(grid[0],headers)||grid.some(r=>r.length!==2))throw Error('The last table must have exactly the columns Item and '+label+'.');
  const matches=grid.slice(1).filter(r=>r[0].toLowerCase()===key.toLowerCase());
  if(matches.length>1)throw Error('Multiple rows match this item. Check the document.');
  if(!matches.length||table.equal(matches[0],row))return {name:'appendRowToDocTable',args:{cells:row}};
  const old=matches[0][1];
  if(!old)throw Error('The matching cell is empty. Review the existing row first.');
  const expected=grid.map(r=>r===matches[0]?row:r);
  return {name:'replaceFigure',old,value,expected:[...grids.slice(0,-1),expected]};
}
async function replace(b,g,change){
  const info=transfer.info(b);
  const target={tab:b.current,...info};
  const editor=require('./docEdit').editor(b,target);
  const {getClip,session}=require('./siteAdapters');
  const clip=getClip(b),s=session(b),signal=g.controller.signal;
  const check=async()=>{
    signal.throwIfAborted();
    transfer.verify(b,target);
    if(info.id!==g.docId||info.section!==g.section||await b.sensitive())throw Error('PRIVACY_PAUSE');
    await s.check();
  };
  await check();
  await editor.find(change.old,1);
  await check();
  await clip.writeText('');
  await s.key('c');
  await wait(220,null,{signal});
  if((await clip.readText()).trim()!==change.old||!await s.inspect('canvasActive'))throw Error('The selected value changed. No replacement attempted.');
  await check();
  await s.command('insertText',{text:change.value});
  await wait(600,null,{signal});
  await check();
}
module.exports={plan,replace};
