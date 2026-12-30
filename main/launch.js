const {setTimeout:sleep}=require('node:timers/promises');
const defaults=require('../config/os_harness.json').launch;
const gate=require('./osGate');
const locks=new WeakMap(),active=new Map();
const priority=['aumid','start','path','uri'];
const now=()=>performance.now();
const seconds=ms=>Math.floor(ms/1000);
function failure(code){return Object.assign(Error(code),{reasonCode:code})}

async function run({cfg,key,action,origin,client,signal,opts,report,spend,discover,launch,match,bind,check,fail,history}){
 const settings={...defaults,...opts.launchConfig};
 const start=opts.requestedAt??now(),label=cfg.label;
 const tried=history.methods,steps=history.steps,signs=new Set(),seen=new Map();
 let total=start+settings.totalMs,ceiling,progress=start,launcherPid=0,started=false,hidden=false,crashed=false;
 let state,terminal,methods=[],extended=!!history.extended,prompted=!!history.prompted,previousWindows=new Set();
 const controller=new AbortController();
 const local=AbortSignal.any([signal,controller.signal]);
 const elapsed=()=>Math.round(now()-start);
 const log=data=>report({stage:'launch',elapsedMs:elapsed(),state,...data});
 function transition(next){
   if(state===next)return;
   state=next;progress=now();log({code:'transition',methodsTried:tried.size});
 }
 function endGoal(result){
   if(terminal)return terminal;
   terminal=result;
   transition(result.ok?'FOUND':result.safety?'PAUSED':'HANDED_BACK');
   return result;
 }
 function life(id){
   // A steady presence holds the launch lock but isn't fresh progress.
   if(signs.has(id)&&['launcher_alive','process_alive','hidden_window'].includes(id))return;
   progress=now();
   if(!signs.has(id)){signs.add(id);log({code:'sign_of_life',signalId:id})}
 }
 function alive(){
   check();local.throwIfAborted();
   if(now()>=total)throw failure('launch_window_timeout');
 }
 async function bounded(fn,ms=settings.watchdogMs){
   alive();
   const timeout=new AbortController();
   const s=AbortSignal.any([local,timeout.signal]);
   const timer=setTimeout(()=>timeout.abort(failure('launch_window_timeout')),Math.max(1,Math.min(ms,total-now())));
   let abort;
   try{
     return await Promise.race([new Promise((_,reject)=>{
       abort=()=>reject(s.reason);s.addEventListener('abort',abort,{once:true});
     }),fn(s)]);
   }finally{clearTimeout(timer);s.removeEventListener('abort',abort);timeout.abort()}
 }
 const tick=()=>opts.status?.('Opening '+label+'… '+seconds(elapsed())+'s');
 let timer;
 function clear(){clearInterval(timer);controller.abort()}
 signal.addEventListener('abort',clear,{once:true});
 const matches=w=>match({...w,visible:true,cloaked:false},cfg,true);
 async function sample(){
   const data=await bounded(s=>client.request({op:'targets',launchKey:key,launcherPid},s));
   alive();
   const windows=data.windows.filter(matches);
   const processes=data.processes||[];
   if(processes.length){
     started=true;life('process_alive');
     for(const p of processes){
       const old=seen.get(p.pid);
       if(!old)life('new_process');
       else if(p.cpu>old.cpu||p.memory>old.memory)life('resource_growth');
       seen.set(p.pid,p);
     }
   }
   const launcherAlive=launcherPid>0&&!!data.launcherAlive;
   if(launcherAlive)life('launcher_alive');
   for(const w of windows){
     if(!previousWindows.has(w.hwnd))life('new_window');
     if(w.cloaked||w.visible===false||w.minimized){hidden=true;life('hidden_window')}
   }
   previousWindows=new Set(windows.map(w=>w.hwnd));
   if(processes.length||windows.length)crashed=false;
   const pids=new Set(processes.map(p=>p.pid));
   for(const pid of seen.keys())if(!pids.has(pid)){
     const exit=data.exits?.find(x=>x.pid===pid);
     seen.delete(pid);
     if(!processes.length&&!windows.length){
       crashed=true;log({code:'app_crashed',exitCode:exit?.exitCode,exitCodeSeen:!!exit,werPresent:!!data.wer});
     }
   }
   const busy=!!(windows.length||processes.length||launcherAlive);
   if(busy&&!signs.has('launch_lock')){
     signs.add('launch_lock');log({code:'launch_lock',lockPrevented:true});
   }
   return {windows,processes,busy,launcherAlive};
 }
 async function inspect(w){
   const r=await bounded(s=>client.request({op:'targets',launchKey:key,hwnd:w.hwnd,pid:w.pid,contentPid:w.contentPid},s));
   const live=r.windows.find(x=>x.policyChecked&&x.hwnd===w.hwnd&&x.pid===w.pid&&x.contentPid===w.contentPid&&matches(x));
   if(!live)return;
   if(live.blocked||live.elevated)throw Object.assign(failure(live.elevated?'elevated_window':'privacy_window_blocked'),{window:live});
   return live;
 }
 function step(id){
   if(steps.has(id)||!spend())return false;
   steps.add(id);log({code:'troubleshoot',step:id,outcome:'started'});return true;
 }
 async function repair(kind,w,pid){
   alive();
   const op={op:'launchRepair',launchKey:key,repair:kind,pid,hwnd:w?.hwnd,contentPid:w?.contentPid};
   try{
     const ticket=gate.issue(action,{origin,window:w},op);
     const r=await bounded(s=>client.request(op,s,ticket));
     log({code:'repair',step:kind,outcome:r.requested?'requested':'unavailable'});
   }catch(e){
     if(e.reasonCode||local.aborted)throw e;
     log({code:'repair',step:kind,outcome:'unavailable'});
   }
 }
 async function found(snapshot){
   const candidates=snapshot.windows.filter(w=>w.visible!==false&&!w.cloaked&&!w.minimized);
   const w=candidates.find(x=>x.active)||(candidates.length===1?candidates[0]:null);
   if(!w)return;
   let live;
   try{live=await inspect(w)}catch(e){if(e.reasonCode==='wrong_target_window')return;throw e}if(!live||live.cloaked||live.minimized||live.visible===false)return;
   if(live.otherMonitor&&!opts.observeOnly&&step('other_monitor_or_desktop')){
     transition('TROUBLESHOOTING');await repair('primary',live,live.pid);
     return found(await sample());
   }
   alive();
   log({stage:'verify',code:'matched',signalId:matches(live),processName:live.contentProcess||live.processName,className:live.className,time_to_window_ms:elapsed()});
   bind?.(live);
   return endGoal({ok:true,verified:true,detail:label+' window found',hwnd:live.hwnd});
 }
 function nextMethod(){return methods.find(m=>!tried.has(m.method))}
 async function attempt(m){
   const current=await sample();
   const hit=await found(current);if(hit)return hit;
   if(current.busy||!m||tried.has(m.method))return;
   alive();
   if(!gate.check(action,{origin}).ok)throw failure('privacy_window_blocked');
   tried.add(m.method);crashed=false;
   log({code:'requested',method:m.method});
   try{
     const r=await bounded(()=>launch(m,data=>{if(!terminal&&!local.aborted)log(data)}));
     launcherPid=r?.pid||0;
     log({code:'launcher_started',method:m.method,launcherPid});
   }catch(e){
     if(local.aborted||e.reasonCode)throw e;
     if(['EPERM','EACCES'].includes(e.code))throw failure('launch_denied');
     if(e.code==='ENOENT'&&!nextMethod())throw failure('app_not_found');
     log({code:'launcher_returned',method:m.method,exitCode:Number.isInteger(e.code)?e.code:e.exitCode});
   }
 }
 async function troubleshoot(snapshot){
   transition('TROUBLESHOOTING');
   if(snapshot.processes.length&&step('proc_alive_no_window'))log({code:'troubleshoot',step:'proc_alive_no_window',outcome:'wait_extended'});
   const h=snapshot.windows.find(w=>w.minimized||w.visible===false||w.cloaked);
   if(h&&step('hidden_window')){
     const live=await inspect(h);
     if(live)await repair('restore',live,live.pid);
   }
   if((!snapshot.windows.length||h?.cloaked)&&snapshot.processes.length&&step('tray')){
     const other=await sample();
     const hit=await found(other);if(hit)return hit;
     if(other.processes.length&&other.windows.every(w=>w.cloaked||w.visible===false))
       await repair('tray',null,other.processes[0].pid);
   }
   if(step('broaden_match'))log({code:'troubleshoot',step:'broaden_match',outcome:'all_config_signals'});
   if(crashed&&step('crashed'))log({code:'app_crashed',step:'crashed',outcome:'process_exited'});
   const latest=await sample();
   if(step('interstitial'))log({code:'troubleshoot',step:'interstitial',windowCount:latest.windows.length,outcome:latest.windows.length?'candidate':'absent'});
   return found(latest);
 }
 function facts(){
   return label+': '+(started?'a process started':'no matching process was observed')+
     ', but no usable window appeared in '+seconds(elapsed())+'s. '+tried.size+' launch method(s), '+steps.size+' recovery checks. '+
     (hidden?'Show the app on this desktop.':'Open the app manually and retry.');
 }
 async function choice(snapshot){
   if(prompted||opts.observeOnly||now()+500>=total)return 'timeout';
   prompted=true;history.prompted=true;
   const alt=!snapshot.busy&&!!nextMethod();
   if(require('./osPermissions').automatic())return alt?'Try another way':extended?'timeout':'Keep waiting';
   const buttons=['Keep waiting',...(alt?['Try another way']:[]),'Stop'];
   const options={message:facts(),buttons,defaultId:buttons.length-1,cancelId:buttons.length-1,noLink:true};
   try{
     const r=await bounded(s=>require('./duraDeskClient').withDialog(()=>require('electron').dialog.showMessageBox({...options,signal:s})));
     return buttons[r.response];
   }catch(e){if(signal.aborted)throw e;return 'timeout'}
 }
 function exhausted(code){
   const r=fail('wait_window',code|| (hidden?'window_hidden_unrecoverable':crashed?'app_crashed':'launch_window_timeout'));
   r.error=facts()+' [wait_window · '+r.reasonCode+']';return endGoal(r);
 }
 try{
   transition('REQUESTED');
   if(!opts.observeOnly){tick();timer=setInterval(tick,1000)}
   let snap=await sample();
   log({code:'baseline',windowCount:snap.windows.length,processCount:snap.processes.length});
   let hit=await found(snap);if(hit)return hit;
   if(opts.observeOnly)return endGoal(fail('resolve_app','window_not_matched'));
   if(!snap.busy){
     methods=await bounded(s=>discover(cfg,s));
     methods.sort((a,b)=>priority.indexOf(a.method)-priority.indexOf(b.method));
     snap=await sample();
     if(!methods.length&&!snap.busy)return endGoal(fail('resolve_app','app_not_found'));
     if(!tried.size){hit=await attempt(nextMethod());if(hit)return hit}
   }
   ceiling=Math.min(total,now()+settings.waitMs);
   transition('WAITING');
   for(;;){
     const poll=now();
     snap=await sample();hit=await found(snap);if(hit)return hit;
     const deadline=now()>=ceiling;
     const stalled=now()-progress>=Math.min(settings.idleMs,settings.watchdogMs);
     const recoverHidden=snap.windows.some(w=>w.minimized||w.visible===false||w.cloaked)&&!steps.has('hidden_window');
     const trayOnly=snap.processes.length&&!snap.windows.length&&elapsed()>=settings.idleMs&&!steps.has('tray');
     if(deadline||stalled||recoverHidden||trayOnly||crashed){
       hit=await troubleshoot(snap);if(hit)return hit;
       snap=await sample();hit=await found(snap);if(hit)return hit;
       if(!snap.busy&&!methods.length)methods=await bounded(s=>discover(cfg,s));
       if(!deadline&&!snap.busy&&nextMethod()&&tried.size<2&&step('alt_method')){
         transition('ALT_METHOD');hit=await attempt(nextMethod());if(hit)return hit;
       }else if(deadline||!snap.busy){
         const answer=await choice(snap);
         if(answer==='Keep waiting'&&!extended){
           extended=true;history.extended=true;total+=60000;ceiling=now()+60000;crashed=false;
         }else if(answer==='Try another way'&&nextMethod()&&step('user_alt_method')){
           transition('ALT_METHOD');hit=await attempt(nextMethod());if(hit)return hit;
           ceiling=Math.min(total,now()+settings.waitMs);
         }else{
           if(answer==='Stop'){
             log({code:'user_stop'});
             return endGoal({ok:false,stopped:true,handedBack:true,stage:'wait_window',reasonCode:'user_stop',error:'Stopped'});
           }
           return exhausted();
         }
       }
       transition('WAITING');
     }
     await sleep(Math.max(1,settings.pollMs-(now()-poll)),null,{signal:local});
   }
 }catch(e){
   if(signal.aborted)throw signal.reason;
   if(e.reasonCode==='launch_window_timeout')return exhausted();
   const code=e.reasonCode||(['EACCES','EPERM'].includes(e.code)?'launch_denied':e.code==='ENOENT'?'app_not_found':'helper_start_failed');
   return endGoal(fail(state==='REQUESTED'?'resolve_app':'wait_window',code,e));
 }finally{clear();signal.removeEventListener('abort',clear)}
}
async function launch(options){
 const {signal,cfg}=options,key=cfg.family||cfg.processes.join('|').toLowerCase();
 let goals=locks.get(signal);
 if(!goals)locks.set(signal,goals=new Map());
 if(!goals.has(key))goals.set(key,{methods:new Set(),steps:new Set()});
 const history=goals.get(key);
 while(active.has(key)){
   options.report({stage:'launch',code:'launch_lock',lockPrevented:true});
   const until=now()+defaults.watchdogMs;
   while(active.has(key)&&now()<until)await sleep(defaults.pollMs,null,{signal});
   if(active.has(key))return options.fail('launch','launch_window_timeout');
   signal.throwIfAborted();
 }
 const task=run({...options,history});active.set(key,task);
 try{return await task}finally{if(active.get(key)===task)active.delete(key)}
}
module.exports={launch};
