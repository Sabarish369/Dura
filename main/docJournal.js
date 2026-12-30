// Only the affected table, its digest and the pinned document identity survive a restart.
const {createHash}=require('crypto');
const table=require('./docTable');
const {plan}=require('./docColumn');
const transfer=require('./docTransfer');
const list=require('./checklist');
const policy=require('./goalPolicy');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const key=value=>value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const tableOps=new Set(['appendRowToDocTable','insertTableToDoc','addColumnToDocTable']);
const conflict='The saved document and the current table differ. Review the original Doc before continuing. Nothing was replayed.';

async function read(b,g){
  await list.restore(b,g);
  const target={tab:b.current,id:g.docId,section:g.section};
  const verify=()=>{
    transfer.verify(b,target);
    if(transfer.info(b)?.section!==g.section||b.current.wc.id!==g.sourceTabId||g.controller.signal.aborted)throw Error(conflict);
  };
  verify();
  const text=await require('./docEdit').editor(b,target).read(true);
  const grids=await table.tables(require('./siteAdapters').getClip(b));
  verify();
  return {text,grids};
}
function validateGrid(grid){
  const headers=grid[0];
  const keys=grid.slice(1).map(row=>key(row[0]));
  if(headers.some(h=>!h)||new Set(headers.map(key)).size!==headers.length||
     keys.some(k=>!k)||new Set(keys).size!==keys.length||
     grid.some(row=>row.length!==headers.length))throw Error('Use distinct column names and a unique first cell for each row.');
}
function prepare(g,name,args,{grids,text}){
  const item=list.next(g);
  const entry={name,taskId:item?.id,docId:g.docId,section:g.section,revision:g.revision};
  if(!tableOps.has(name)){
    if(name==='pasteIntoGoogleDoc'&&args.append&&typeof args.text==='string'&&args.text.trim()){
      entry.textHash=hash((text.trimEnd()+' '+args.text).replace(/\s+/g,' ').trim());
    }
    return entry;
  }
  const last=grids.at(-1);
  let expected,already=false,affected;
  if(name==='insertTableToDoc'){
    expected=table.build(args).grid;
    affected=expected.slice(1);
    const matches=grids.filter(grid=>table.equal(grid[0].map(key),expected[0].map(key)));
    if(matches.length){
      if(matches.length!==1||!table.equal(last,expected))throw Error('This table already exists. Use appendRowToDocTable with a new row key.');
      already=true;
    }
  }else{
    if(!last)throw Error('Read the original native table before adding data.');
    validateGrid(last);
    if(name==='addColumnToDocTable'){
      const column=plan(last,args);
      expected=column.expected;
      already=!!column.already;
    }else{
      const row=table.build({headers:last[0],rows:[args.cells]}).grid[1];
      const existing=last.slice(1).find(r=>key(r[0])===key(row[0]));
      if(existing&&!table.equal(existing,row))throw Error('That row already exists with different values. Review it before changing the document.');
      affected=[row];
      already=!!existing;
      expected=already?last:[...last,row];
    }
  }
  validateGrid(expected);
  if(name!=='addColumnToDocTable'){
    if(policy.pending(g).some(a=>a.field&&!expected[0].some(h=>key(h)===key(a.field))))throw Error('Backfill the requested column in every existing row before continuing.');
    const fields=g.fields?.slice()||[];
    if(name==='insertTableToDoc'&&fields.length){
      for(const change of policy.pending(g)){
        if(change.field&&!fields.some(h=>key(h)===key(change.field)))fields.push(change.field);
      }
    }
    if(fields.length&&!table.equal(fields.map(key),expected[0].map(key)))throw Error('Use the approved columns in order.');
    if(item){
      const rows=name==='insertTableToDoc'?expected.slice(1):[args.cells];
      if(rows.length!==1||key(rows[0][0])!==key(item.label))throw Error('Write exactly one row using the current checklist label as its first cell.');
    }
  }
  const after=name==='insertTableToDoc'&&!already?[...grids,expected]:[...grids.slice(0,-1),expected];
  const review=[];
  const unknown=value=>/^(?:needs review|unknown|unverified|not found|unclear|not available|n\/?a|[-—])?$/i.test(value.trim());
  for(const row of affected||expected.slice(1)){
    const task=g.tasks.find(t=>key(t.label)===key(row[0]));
    if(!task)continue;
    const fields=expected[0].filter((header,i)=>i>0&&unknown(row[i]));
    if(fields.length)review.push({id:task.id,fields});
  }
  return {...entry,already,expectedHash:hash(after),headers:expected[0],review};
}
function verify(g,entry,snapshot){
  if(entry.docId!==g.docId||entry.section!==g.section)throw Error(conflict);
  if(entry.expectedHash){
    if(hash(snapshot.grids)!==entry.expectedHash)throw Error(conflict);
  }else if(!entry.textHash||hash(snapshot.text.replace(/\s+/g,' ').trim())!==entry.textHash)throw Error(conflict);
  const item=list.next(g);
  if(entry.taskId!==item?.id)throw Error(conflict);
  if(entry.headers){
    g.tableHeaders=entry.headers;
    g.fields=entry.headers;
    g.tableHash=entry.expectedHash;
    for(const change of policy.pending(g)){
      if(change.field&&entry.headers.some(h=>key(h)===key(change.field)))change.applied=true;
    }
  }
  for(const flag of entry.review||[]){
    const task=g.tasks.find(t=>t.id===flag.id);
    if(task)task.reviewFields=[...new Set([...(task.reviewFields||[]),...flag.fields])];
  }
  if(item&&entry.name!=='addColumnToDocTable'){
    item.evidence=[...new Set([...(item.evidence||[]),entry.name])];
    item.verified=true;
    g.written=true;
  }
  g.lastVerified={name:entry.name,taskId:entry.taskId};
  delete g.pendingWrite;
}
async function reconcile(b,g){
    if(!g.pendingWrite&&!g.tableHash)return;
  const snapshot=await read(b,g);
  if(g.pendingWrite)verify(g,g.pendingWrite,snapshot);
  else if(hash(snapshot.grids)!==g.tableHash)throw Error(conflict);
}
module.exports={read,prepare,verify,reconcile,hash,tableOps,conflict};
