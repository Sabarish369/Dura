const {setTimeout:delay}=require('node:timers/promises');
const resolver=require('./targetResolver'),vision=require('./osVision');
const gate=require('./osGate');
function shellOnly(nodes){
 return !nodes.some(n=>{
   if(!n.enabled||!n.patterns?.length||['Window','TitleBar','ScrollBar'].includes(n.controlType))return false;
   if(/^(minimize|maximize|restore(?: down)?|close|system menu|move|size|window menu)$/i.test(n.name?.trim())||/^(?:minimize|maximize|restore|close)(?:button)?$/i.test(n.automationId))return false;
   return n.patterns.some(p=>['Invoke','Toggle','Select','Value','ExpandCollapse','set_range'].includes(p))&&(n.name||n.controlType==='Edit');
 });
}

const processKey=s=>String(s||'').toLowerCase().replace(/\.exe$/,'').replace(/[^a-z0-9]/g,'');
async function inventory(request){
 const {windows}=await request({op:'targets'});
 return windows.filter(w=>w.visible&&!w.cloaked&&w.pid!==process.pid&&w.contentPid!==process.pid);
}
async function resolve(request,signal,name,launch=false){
 resolver.beginSensing(signal);
 const windows=await inventory(request);
 const candidates=windows.filter(w=>name?processKey(w.contentProcess||w.processName)===processKey(name):w.active);
 let target=candidates.find(w=>w.active)|| (candidates.length===1?candidates[0]:null);
 if(!target&&!candidates.length&&name&&launch&&/^[a-z0-9 +_-]{2,60}$/i.test(name)){
   if(gate.classifyWindow({processName:name},[]).class==='block'||require('./osPermissions').hard(name))throw Error('Protected app');
   const methods=await resolver.discover({label:name,names:[name],processes:[name]},signal);
   const entry=methods.find(m=>m.method==='aumid');
   if(!entry)throw Object.assign(Error('No unique installed Start entry for that app.'),{reasonCode:'app_not_found'});
   signal.throwIfAborted();
   await resolver.launch(entry,()=>{});
   const end=Date.now()+15000;
   while(Date.now()<end){
     await delay(200,null,{signal});
     target=(await inventory(request)).find(w=>w.active&&(w.aumid===entry.args[0].split('\\').pop()||processKey(w.contentProcess)===processKey(name)));
     if(target)break;
   }
 }
 if(!target)throw Error(name?'No unique open window for the requested app.':'Bring the intended app to the foreground and retry.');
 return target;
}
async function context(request,window,history,text){
 const windows=await inventory(request);
 const openApps=[...new Set(windows.filter(w=>gate.classifyWindow(w,[]).class!=='block').map(w=>w.contentProcess||w.processName).filter(n=>/^[a-zA-Z0-9 ._-]{1,60}$/.test(n)))].slice(0,24);
 return JSON.stringify({request:text,target:window.contentProcess||window.processName,openApps,previousSteps:history.slice(-5).map(({action,x,y})=>({action,x,y}))});
}
async function settle({window,origin,request,signal,frame,timeout=3000}){
 const end=Date.now()+timeout;
 let prior=frame.thumb,changed=false,stable=0;
 try{
   do{
     await delay(65,null,{signal});
     const next=await vision.observe({window,origin,request,previous:prior});
     next.image=null;
     if(prior!==frame.thumb)prior.fill(0);
     prior=next.thumb;
     if(next.changed){changed=true;stable=0}else stable++;
     if(stable>=2&&(changed||Date.now()>=end-timeout+300))break;
   }while(Date.now()<end);
   return changed;
 }finally{if(prior!==frame.thumb)prior.fill(0)}
}
async function input({cmd,snapshot,signal,request,origin,text}){
 const {window}=snapshot;
 const typing=cmd.action==='type',wheel=cmd.action==='scroll';
 const arg=cmd.arg;
 if(typing){
   if(!arg||arg.length>512||!text.includes(arg)||!/(?:type|enter|write|search|find|look up|filter|message)\b/i.test(text))throw Error('Only text supplied in the request can be typed.');
 }else if(wheel){
   if(!['up','down'].includes(arg))throw Error('Invalid scroll direction');
 }else if(arg==='Enter'&&(/whatsapp|discord|telegram|slack|outlook|teams/i.test(window.contentProcess||window.processName)||!/\b(?:enter|search|find|look up|open|select)\b/i.test(text)||require('./osPermissions').needsReview(text))){
   throw Error('Confirm the requested keyboard action.');
 }else if(['Win','Alt+Tab'].includes(arg)&&!(/\b(?:start menu|windows key|win key|alt\s*\+?\s*tab|switch (?:apps|windows))\b/i.test(text))){
   throw Error('Window switching requires an explicit request.');
 }
 const keyboard=!wheel;
 const focused=keyboard?snapshot.nodes?.filter(n=>n.focused&&n.enabled):[];
 if(keyboard&&(!window.active||focused?.length!==1))throw Object.assign(Error('Focus the intended control first.'),{reasonCode:'focus_changed'});
 const field=focused?.[0];
 if(typing&&!['Edit','Document'].includes(field.controlType))throw Error('Focus an editable field first.');
 const element=field||{id:window.hwnd,name:window.processName,automationId:'',controlType:'Window',enabled:true};
 const ctx={origin,lane:'vlm_os',window,element,authorized:true,mode:'drive',goal:signal,userValue:typing?arg:undefined,focusId:field?.id};
 const a={action:wheel?'wheel':typing?'type':'press',id:element.id,arg};
 const op={op:'drive',...a,name:element.name,automationId:element.automationId,hwnd:window.hwnd,threshold:4,focusId:field?.id};
 if(!await gate.requestDrive(signal))throw Error('Stopped');
 const sent=await request(op,gate.issue(a,ctx,op));
 if(typing&&sent.verified!==true)throw Object.assign(Error('The intended field did not confirm the text. Inspect before retrying.'),{reasonCode:sent.reasonCode||'unverified_input'});
 return sent.dispatched;
}
module.exports={shellOnly,resolve,context,settle,input};
