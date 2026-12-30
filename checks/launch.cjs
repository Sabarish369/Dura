const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {resolve}=require('../main/targetResolver'),{routeWithApproval}=require('../main/router');
const origin='user_typed',command=routeWithApproval('open WhatsApp',{origin})[0];
const win={hwnd:'7',pid:20,contentPid:20,processName:'WhatsApp.Root',active:true,policyChecked:true};
const events=[],temp=fs.mkdtempSync(path.join(require('os').tmpdir(),'dura-check-'));
const Module=require('module'),load=Module._load;
Module._load=function(id,...rest){if(id==='electron')return {app:{getPath:()=>temp,getVersion:()=>require('../package.json').version}};return load.call(this,id,...rest)};
const runs=require('../main/runHooks').setup(()=>{});
const queue=new (require('../main/goalQueue'))({},(event,data)=>runs.status(event,data),()=>false);
runs.observe(queue);
let rows=[],calls=0,starts=0;
const client={request:async op=>{if(op.op==='clock'){starts++;return {}}assert(starts);return {windows:rows}},close(){}};
const base={launchConfig:{pollMs:5,idleMs:10,waitMs:45,watchdogMs:50,totalMs:350},backoffScale:0,report:e=>events.push(e),discover:async()=>[{method:'aumid'}],launch:async(m,report)=>{calls++;rows=[win];report({stage:'launch',code:'launcher_exit',exitCode:1})}};
const go=(opts={},c=client,s=new AbortController().signal)=>resolve(command,origin,s,c,{...base,...opts});
async function tests(){
 assert((await go()).verified);assert.equal(calls,1);console.log('PASS 1 exit 1 with matching window');
 assert.equal((await go()).hwnd,'7');assert.equal(calls,1);console.log('PASS 2 existing window reused');
 rows=[{...win,processName:'ApplicationFrameHost',contentProcess:'WhatsApp.Root'}];assert((await go()).ok);
 rows=[{...win,processName:'ApplicationFrameHost',aumid:'5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App'}];assert((await go()).ok);
 console.log('PASS 3 hosted child and package identity');
 rows=[];const miss={launch:async()=>{}};
 const r=await go(miss);assert.equal(r.reasonCode,'launch_window_timeout');assert(r.handedBack&&r.error.includes('wait_window'));assert(events.some(event=>event.code==='launch_window_timeout'));
 console.log('PASS 4 one late enumeration then handback');
 let attempts=0;
 const bad={request:async()=>{attempts++;throw Object.assign(Error('C:\\private\\SENTINEL.exe'),{code:'ENOENT'})},close(){}};
 const failure=await go({},bad);assert.equal(attempts,4);assert.equal(failure.reasonCode,'helper_start_failed');
 console.log('PASS 5 clock before resolution and helper start retry cap');
 const id=runs.log.startRun();runs.log.append('target_stage',failure);runs.log.append('ui_status',{status:failure.error});runs.log.logToolCall({...failure,outcome:'error',toolName:'UIA'});runs.log.endRun('failed');
 const {jsonl}=await runs.log.buildPreview(id);assert(!/SENTINEL|\[file depth/.test(jsonl));assert(jsonl.includes('helper_start_failed')&&jsonl.includes('"stage":"helper_start"'));
 console.log('PASS 6 stage and code survive, path sentinel omitted');
 const drive=()=>queue.runFast([command],origin,{dispatch:(cmd,o,s)=>go(miss,client,s)});
 assert((await drive()).handedBack);assert.equal(queue.currentGoal.status,'HANDED_BACK');assert(!queue.currentGoal.paused);
 rows=[{...win,blocked:true}];assert((await go()).safety);
 await queue.runFast([command],origin,{dispatch:async()=>({ok:false,error:'Protected window',reasonCode:'privacy_window_blocked'})});assert.equal(queue.currentGoal.status,'BLOCKED');
 console.log('PASS 7 plumbing handed back, safety still blocked');
 rows=[];const methods=[];
 const final=await go({...miss,discover:async()=>['aumid','aumid','start','path'].map(method=>({method})),launch:async m=>methods.push(m.method)});
 assert.equal(new Set(methods).size,methods.length);assert(methods.includes('aumid')&&methods.includes('start'));assert(final.handedBack);
 console.log('PASS 8 distinct launch methods and shared budget');
 const denied=await go({launch:async()=>{throw Object.assign(Error(),{code:'EACCES'})}});assert.equal(denied.code,'launch_denied');
 const recovered=await go({...miss,discover:async()=>[{method:'aumid'},{method:'start'}],launch:async m=>{if(m.method==='start')rows=[win]}});
 assert(recovered.verified);console.log('PASS denial classified and alternate launch recovered');
 let planned=false;
 const fake={request:async op=>{
   if(op.op==='clock')return {};
   if(op.op==='targets')return {windows:[win,{...win,processName:'msedgewebview2',aumid:'5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App',hwnd:'9'}]};
   assert.equal(op.op,'tree');assert.equal(op.hwnd,win.hwnd);
   return {window:win,nodes:[{name:'Settings',enabled:true,patterns:['Invoke'],controlType:'Button'}]};
 }};
 const harness=require('../main/osHarness').create({enabled:()=>true,guide:{clear(){}},client:fake,emit:()=>{},browser:{deskFolders:{documents:temp,downloads:temp}},kill:{stream:()=>()=>{}},settings:()=>({}),plan:async()=>{planned=true;return {action:'unsupported'}}});
 const [follow]=routeWithApproval('open WhatsApp and send a message to myself (desktop app)',{origin});
 const desk=require('../main/duraDeskClient');
 const previous=desk.withTask,managed=desk.managed;
 desk.managed=()=>true;
 desk.withTask=async(signal,run)=>run(signal);
 try{
   const step=await harness.dispatch(follow,origin,new AbortController().signal);
   assert.equal(step.ok,false);
   assert.match(step.error,/what should the message to myself say/i);
   assert.equal(planned,false);
   console.log('PASS incomplete message asks for details without sending');
 }finally{desk.withTask=previous;desk.managed=managed;}
 if(process.argv.includes('--real')){
   const live=require('../main/osClient').client({track:p=>p});
   try{
     const driver=require('../main/osHarness').create({enabled:()=>true,guide:{clear(){}},client:live,emit:(event,data)=>runs.status(event,data),browser:{}});
     require('../main/capabilities').configure(()=>({desktop:true,running:!!live.pid}));
     runs.begin('open WhatsApp',origin,[command],{},{enabled:()=>false});
     const result=await queue.runFast([command],origin,driver);
     if(!result.verified)throw Error(result.reasonCode||result.error);
     if(runs.log.current)runs.finish('completed');
     const preview=await runs.log.buildPreview();
     assert(preview.jsonl.includes('"helper":"running"'));
     const root=path.resolve('../../outputs');const saved=await runs.log.exportToDesktop(preview.id,root,preview);
     assert(saved.ok);console.log('PASS 9 WhatsApp verified, export',path.basename(saved.folder));
     const absent=await resolve({...command,desktopApp:'nonexistent-test-app'},origin,new AbortController().signal,live);
     assert.equal(absent.reasonCode,'app_not_found');console.log('PASS 9 missing app classified');
   }finally{live.close()}
 }
}
tests().catch(e=>{console.error(e);process.exitCode=1});
