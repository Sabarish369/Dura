// A transfer belongs to a goal, not a socket or an individual tool request.
const {createHash}=require('crypto');
const transfers=new WeakMap();
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const normalize=name=>name.trim().replace(/\s+/g,' ').toLowerCase();
function parse(b,raw){
 try{
   const url=new URL(raw);
   const fixture=b.testing&&url.origin===b.fixtureOrigin&&url.pathname.startsWith('/docs/');
   if(!fixture&&url.origin!=='https://docs.google.com')return null;
   const path=fixture?url.pathname.slice(5):url.pathname;
   const match=path.match(/^\/document\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/|$)/);
   if(match)return {id:match[1],section:url.searchParams.get('tab')};
   if(/^\/document\/(?:u\/\d+\/)?create\/?$/.test(path))return {create:true};
   if(/^\/(?:document\/?(?:u\/\d+\/?)?)?$/.test(path))return {picker:true};
 }catch{}
 return null;
}
const info=(b,tab=b.current)=>b.available(tab)?parse(b,tab.wc.getURL()):null;
function state(goal){
 if(!goal)return {targets:new Map(),done:new Map()};
 if(!transfers.has(goal))transfers.set(goal,{targets:new Map(),done:new Map()});
 return transfers.get(goal);
}
function check(b){
 if(b.lock())throw Error('PRIVACY_PAUSE');
 if(b.cancelled?.())throw Error('Cancelled');
}
function pin(b,tab){
 const doc=info(b,tab);
 if(!doc?.id)throw Error('Docs transfer stopped. No document editor open.');
 return {tab,id:doc.id,section:doc.section};
}
function verify(b,target){
 check(b);
 const current=info(b);
 if(b.current!==target.tab||current?.id!==target.id||target.section&&current.section&&target.section!==current.section)
   throw Error('Docs transfer stopped. The active tab or document changed.');
 if(!target.section)target.section=current.section;
}
async function activate(b,target){
 check(b);
 if(info(b,target.tab)?.id!==target.id||!!target.tab.privateMode!==!!b.current?.privateMode)
   throw Error('Docs transfer stopped. The original document is no longer open.');
 if(b.current!==target.tab){
   if(!b.testing||target.tab.remote){await target.tab.win.show();if(!target.tab.remote)target.tab.win.focus()}
   else target.tab.win.emit('focus');
   await b.settle();
 }
 verify(b,target);
}
function navigation(b,goal,url){
 const requested=parse(b,url);
 if(!requested)return;
 const s=state(goal);
 if(requested.create)return s.targets.get('new');
 const pinned=require('./workspace').task(goal).doc||s.last;
 if(pinned&&requested.id===pinned.id&&(!requested.section||requested.section===pinned.section))return pinned;
 if(requested.id&&info(b)?.id===requested.id&&(!requested.section||requested.section===info(b).section))return pin(b,b.current);
 if(requested.picker&&s.last&&s.last.tab===b.current&&info(b)?.id===s.last.id)return s.last;
}
function remember(b,goal,url){
 if(!goal||!parse(b,url)?.create||!info(b)?.id)return;
 state(goal).targets.set('new',pin(b,b.current));
}
async function resolve(b,goal,args,select){
 const s=state(goal),name=normalize(args.docQuery||'');
 const key=args.createNew?'new':name?'title:'+name:null;
 let target=key&&s.targets.get(key);
 if(!target&&name){
   const matches=b.tabs.filter(t=>info(b,t)?.id&&!!t.privateMode===!!b.current?.privateMode&&normalize(t.wc.getTitle().replace(/\s*[-–—]\s*Google Docs\s*$/i,''))===name);
   if(matches.length>1&&!matches.includes(b.current))throw Error('Docs transfer stopped. Multiple matching documents are open.');
   if(matches.length)target=pin(b,matches.includes(b.current)?b.current:matches[0]);
 }
 if(!key&&!info(b)?.id){
   target=require('./workspace').task(goal).doc||s.last;
   if(!target){
     const open=b.tabs.filter(t=>info(b,t)?.id&&!!t.privateMode===!!b.current?.privateMode);
     if(open.length!==1)throw Error('Choose an open document by title or request a new document.');
     target=pin(b,open[0]);
   }
 }
 if(target)await activate(b,target);
 else if(key){
   if(s.opening===key)throw Error('Docs transfer stopped. The destination was already opened. Check the existing tab.');
   s.opening=key;
   const base=b.testing&&b.fixtureOrigin?b.fixtureOrigin+'/docs':'https://docs.google.com';
   check(b);
   if(args.createNew||!info(b)?.picker){
     const tab=await b.open(base+(args.createNew?'/document/create':'/document/'),!!b.current?.privateMode);
     await b.settle();check(b);
     if(b.current!==tab)throw Error('Docs transfer stopped. Destination lost focus.');
   }
   if(name)await select(args.docQuery.trim());
   else for(let n=0;n<40&&info(b)?.create;n++){check(b);await pause(200)}
   target=pin(b,b.current);s.opening=null;
 }else target=pin(b,b.current);
 if(key)s.targets.set(key,target);
 s.last=target;
 verify(b,target);
 return target;
}
async function deliver(b,goal,target,text,operation){
 const s=state(goal);
 const key=createHash('sha256').update(JSON.stringify([target.id,target.section||'',text.replaceAll('\r\n','\n')])).digest('hex');
 if(s.done.has(key))return {...s.done.get(key),alreadyPasted:true};
 for(let attempt=0;attempt<3;attempt++){
   let sent=false;
   try{
     verify(b,target);
     await b.settle();verify(b,target);
     const result=await operation(()=>{verify(b,target);sent=true});
     s.done.set(key,result);return result;
   }catch(error){
     if(error.message==='PRIVACY_PAUSE'||b.lock())throw Error('PRIVACY_PAUSE');
     if(sent)throw Error('Paste unconfirmed. Check this document before retrying. Dura will not reopen or paste again.');
     if(!/Google Docs window is not focused|Focus the document editor|Navigation timed out|Page changed|STALE_ELEMENT|context|editor did not get focus|lost focus before paste|missed Ctrl|No visible extractContent|frame was detached|frame with given id/i.test(error.message))throw error;
     if(attempt===2)throw Error('Docs transfer stopped. Editor did not stabilize. The same document is still open.');
     await pause(250*(attempt+1));
   }
 }
}
module.exports={resolve,deliver,info,verify,navigation,activate,remember};
