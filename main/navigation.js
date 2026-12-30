const gate=require('./osGate');
const openApp=require('./targetResolver').resolve;
const paths={display:['night light','brightness','display','resolution'],sound:['sound','audio','output','volume'],taskbar:['task view','taskbar'],bluetooth:['bluetooth'],notifications:['notifications'],colors:['dark mode','light mode'],powersleep:['battery','power'], 'network-wifi':['wi-fi','wifi']};
function hints(found,topic){
 const excerpts=(found?.findings||[]).filter(f=>found.visitedUrls?.includes(f.url)).map(f=>String(f.excerpt)).join(' ');
 const pages=Object.keys(paths).filter(page=>paths[page].includes(topic)&&new RegExp('ms-settings:'+page+'(?![\\w-])|\\b'+page+'\\b','i').test(excerpts));
 return {origin:'untrusted',pages};
}
async function search_howto(browser,goal,topic){
 if(!Object.values(paths).flat().includes(topic)||!goal?.controller)return {origin:'untrusted',pages:[]};
 goal.controller.signal.throwIfAborted();
 const found=await browser.perform('researchAndFindPath',{query:'how to '+topic+' windows 11 settings ms-settings',maxSites:1,splitScreen:true},goal);
 return hints(found,topic);
}
async function scroll({snapshot,request,origin,direction='down'}){
 const n=snapshot.nodes.filter(n=>n.enabled&&n.patterns.includes('Scroll')).sort((a,b)=>b.rect[2]*b.rect[3]-a.rect[2]*a.rect[3])[0];
 if(!n)return false;
 const ctx={origin,window:snapshot.window,element:n,authorized:true,lane:'vlm_os'};
 const a={action:'Scroll',value:direction,id:n.id};
 const op={op:'act',pattern:'Scroll',hwnd:snapshot.window.hwnd,id:n.id,value:direction};
 return (await request(op,gate.issue(a,ctx,op))).dispatched;
}
async function visualAction({cmd,snapshot,origin,signal,request,intent,text}){
 const {window,nodes}=snapshot;
 if(cmd.action==='scroll')return scroll({snapshot,request,origin,direction:cmd.arg});
 if(cmd.action==='type'){
   const edits=nodes.filter(n=>n.enabled&&['Edit','Document'].includes(n.controlType)&&n.patterns.includes('Value'));
   if(!intent.value||edits.length!==1||cmd.arg!==intent.value)throw Error('Specify exact text and one empty editor');
   const n=edits[0],a={action:'SetValue',id:n.id,value:intent.value};
   const ctx={origin,lane:'vlm_os',window:window,element:n,authorized:true,userValue:intent.value};
   const op={op:'act',id:n.id,hwnd:window.hwnd,value:intent.value,pattern:'SetValue'};
   await request(op,gate.issue(a,ctx,op));return (await request({op:'matches',hwnd:window.hwnd,id:n.id,value:intent.value})).matches;
 }
 if(!['press','focus'].includes(cmd.action))throw Error('No actionable navigation hint');
 if(cmd.action==='press'){
   if(!text.toLowerCase().includes(cmd.arg.toLowerCase())&&!['PageDown','PageUp'].includes(cmd.arg))throw Error('Unrequested key');
   return require('./universalLoop').input({cmd,snapshot,origin,signal,request,text});
 }
 const n={id:window.hwnd,name:window.processName,automationId:'',controlType:'Window',enabled:true};
 const ctx={origin,lane:'vlm_os',mode:'drive',goal:signal,window:window,element:n,authorized:true};
 if(!await gate.requestDrive(signal))throw Error('Stopped');
 const a={action:cmd.action,id:n.id,arg:cmd.arg};
 const op={op:'drive',...a,hwnd:window.hwnd,name:n.name,automationId:'',threshold:4};
 return (await request(op,gate.issue(a,ctx,op))).dispatched;
}
async function click({n,window,signal,origin,request}){
 const ctx={origin,window:window,element:n,authorized:true,lane:'vlm_os',mode:'drive',goal:signal};
 const action={action:'click',id:n.id};
 if(!await gate.requestDrive(signal))throw Error('Stopped');
 const decision=gate.check(action,ctx);if(!decision.ok)throw Error(decision.error);
 const pos=await request({op:'visible',hwnd:window.hwnd,id:n.id});
 if(!pos.visible||!pos.bounds||JSON.stringify(pos.rect)!==JSON.stringify(n.rect))throw Error('Target covered or moved');
 const [x,y,width,height]=pos.rect;
 const point=require('./osVision').normalizedToPhysical(500,500,{x,y,width,height,space:'physical'});
 const op={op:'drive',action:'click',id:n.id,name:n.name,automationId:n.automationId,hwnd:window.hwnd,rect:pos.bounds,...point,threshold:require('../config/os_harness.json').takeover_mouse_threshold_px};
 return request(op,gate.issue(action,ctx,op));
}
module.exports={visualAction,scroll,openApp,hints,search_howto,click};