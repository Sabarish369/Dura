module.exports={description:"Research two to five subjects and build a sourced Google Doc table.",id:'compare_and_doc',triggers:[/^compare\b.*\b(?:in|into|to|and create) (?:a |a new )?(?:google )?doc(?:ument)?[.!]?$/i],params:{items:'string[]',criteria:'string[]?'},risk:'low',supportsDryRun:true,
 parse(text){
 const [names,criteria='']=text.replace(/^compare /i,'').replace(/ (?:in|into|to|and create) (?:a |a new )?(?:google )?doc(?:ument)?[.!]?$/i,'').split(/\s+(?:by|based on)\s+/i);
 const items=names.split(/\s*(?:,|\band\b|\bvs\.? |\bversus\b)\s*/i).filter(Boolean);
 if(items.length>=2&&items.length<=5)return {items,criteria:criteria.split(',').filter(Boolean)};
 },
 plan(p){return p.items.map(item=>({action:'research',item,query:[item,...p.criteria].join(' ')}))},
 async run(p,{browser,dry}){
 const steps=this.plan(p);if(dry)return {ok:true,detail:'Compare · '+steps.length+' items'};
 const before=new Set(browser.ids()),opened=new Set(),rows=[];
 const doc=await browser.call('createGoogleDoc',{title:'Comparison'});
 if(!doc?.tabId)throw Error('Document not verified');
 browser.pin(doc.tabId);
 for(const s of steps){
   const info=await browser.call('researchAndFindPath',{query:s.query,maxSites:2,splitScreen:true});
   const f=info?.findings?.find(f=>f.excerpt&&info.visitedUrls.includes(f.url));
   if(!info?.ok||!f)throw Error('Missing source');
   if(!before.has(info.activeTabId)&&info.activeTabId!==doc.tabId)opened.add(info.activeTabId);
   rows.push([s.item,f.excerpt.slice(0,400),f.url]);
   await browser.activate(doc.tabId);
 }
 await browser.call('insertTableToDoc',{headers:['Subject','Source excerpt','Source'],rows});
 for(const [anchorText,,url] of rows)await browser.call('commentOnDocText',{anchorText,comment:url});
 const check=await browser.call('copyContent',{mode:'doc'});
 if(!rows.every(row=>row.every(cell=>check.text?.includes(cell))))throw Error('Document verification failed');
 for(const id of opened)await browser.close(id);
 return {ok:true,detail:'Verified comparison · '+rows.length};
 }};