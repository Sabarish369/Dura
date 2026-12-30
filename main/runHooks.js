const {RunLogManager}=require('./runLog'),{app,clipboard}=require('electron'),path=require('path');
const logCommand=text=>String(text).trim().match(/^(log in detail|(?:export|share) (?:the |run |the run )?log|what did you just do)[?.!]?$/i)?.[1];
function setup(send){
 const log=new RunLogManager({dir:path.join(app.getPath('userData'),'runlogs'),appVersion:app.getVersion(),notify:data=>send('logInfo',data)});
 const {scope,advice,code}=require('./diagnostics');
 let preview,model,ending;
 const finish=outcome=>{ending=null;log.endRun(outcome)};
 const status=(name,v)=>{
   if(name==='ready')model=v.model;
   if(!log.current)return;
   if(name==='progress'){
     if(v.status==='CANCELLED'&&!log.current.goal)return;
     if(v.status==='RUNNING')log.current.goal=v.id;
     log.append('goal_event',{status:v.status});
     const end=({HANDED_BACK:'handed_back',DONE:'completed',BLOCKED:'failed',CANCELLED:'stopped',PRIVACY_PAUSE:'stopped'})[v.status];
     if(end){if(scope.getStore()||v.status==='BLOCKED')ending=end;else finish(end)}
   }
   if(['osStatus','researchStatus','tabCleanup','problem','fatal','emergencyStop','aiWait','waitingGoal','switching','retry','pauseState'].includes(name)){
     if(v==='Paused: you took over')log.append('guard_event',{guardType:'takeover'});
     if(/repeated|no progress/i.test(String(v)))log.append('guard_event',{guardType:'stall_guard_same_action'});
     if(name==='pauseState'||/Paused:/.test(String(v)))return;
     if(log.current.events[0]?.laneOrder?.includes('browser')&&['problem','researchStatus','fatal','waitingGoal'].includes(name))return;
     if((name==='osStatus'||name==='problem')&&log.current.events[0]?.laneOrder?.includes('vlm_os'))return;
     log.append('ui_status',{status:typeof v==='string'?v:name});
   }
   if(name==='problem'&&ending&&!scope.getStore())finish(ending);
   if(name==='privacy'&&v)log.append('guard_event',{guardType:'privacy_pause'});
 };
 const begin=(text,origin,parts,settings,memory)=>{
   if(!text||logCommand(text))return;
   try{
   const caps=require('./capabilities'),runtime=caps.state(),laneOrder=parts.map(p=>p.lane);
   const models=laneOrder.includes('browser')?[settings.mode==='ollama'?'ollama:'+settings.ollamaModel:settings.mode==='rest'?'gemini:gemini-3.1-flash-lite':'gemini:'+(model||'gemini-live-1').replace(/^models\//,'')]:[];
   ending=null;
   if(parts.some(p=>p.liveDesktop))models.push('local:uia','gemini:live');
   else if(laneOrder.includes('vlm_os'))models.push('local:duradesk','local:uia',...new Set([...require('./osPlanner').configured(settings),...(runtime.vlm_fallback_enabled&&settings.geminiApiKey?[require('../config/os_harness.json').vlm_model]:[])]));
   const liveDesktop=parts.some(p=>p.liveDesktop);
   log.startRun(undefined,{laneOrder,models,flags:{memory:memory.enabled(),modes:runtime.modes,vlm_fallback_enabled:runtime.vlm_fallback_enabled,desktop_live:liveDesktop},capabilities:caps.tier()});
   log.append('user_command',{text:require('./redact').command(text),origin,lane:laneOrder.join(' → '),reason:parts.map(p=>p.skill||p.action||p.lane).join(', '),flaggedSensitive:parts.some(p=>p.memory||p.desktopPlan||p.controlRequest)});
   for(const p of parts)log.append('router',{ruleId:p.ruleId,signalIds:p.signalIds});
   log.append('goal_event',{status:'created'});
   }catch{}
 };
 async function trace(name,lane,args,fn){
   const run=log.current;if(!run)return fn();
   const t=performance.now(),data={toolName:name,lane,args,gateDecision:lane==='browser'?'not applicable':'unknown'};
   let result,error;
   try{return result=await scope.run(Object.assign(data,{log}),fn)}catch(e){error=e;throw e}
   finally{
     if(log.current===run){
       const failed=error||result?.ok===false;
       const reasonCode=result?.reasonCode||(failed?(data.reasonCode&&data.reasonCode!=='allowed'?data.reasonCode:code(result?.error||error?.message)):'allowed');
       const decision=result?.decision||(result?.pause?'pause':data.gateDecision);
       if(result?.pause&&(!data.category||data.category==='allowed'))data.category='paused';
       for(const field of ['signals','privacyRuleId','windowProcessName','location','stage','code','exitCode','errno','errorName']){
         if(result?.[field]!=null)data[field]=result[field];
       }
       if(result?.pause&&!result.stoppedSamePause)log.append('guard_event',{guardType:'pause',decision,category:result.category||data.category,reasonCode,signals:data.signals,privacyRuleId:data.privacyRuleId,location:data.location,windowProcessName:result.windowProcessName||data.windowProcessName||'unknown',stepId:result.stepId});
       if(result?.stoppedSamePause)ending='stopped_same_pause';
       log.logToolCall({...data,reasonCode,decision,durationMs:Math.round(performance.now()-t),outcome:result?.pause?'paused':failed?'error':'ok',error:lane==='browser'?reasonCode:error?.message||result?.error,postcondition:!!(result?.verified||result?.done||result?.alreadyPasted),tier:/aria|ByRole/i.test(name)?2:/visual|AtXY/i.test(name)?3:1});
       if(ending)finish(ending);
     }
   }
 }
 function observe(queue){
   const handbacks=new WeakMap(),block=queue.block.bind(queue);
   queue.block=(g,message)=>{
     if(g?.lane!=='os'||!handbacks.has(g)||g!==queue.currentGoal)return block(g,message);
     g.autoContinue=false;g.reasonCode=handbacks.get(g);queue.mark('HANDED_BACK');
     queue.emit('problem',message);
   };
   require('./browserRecovery').install(queue);
   const enqueue=queue.enqueue.bind(queue),fast=queue.runFast.bind(queue);
   queue.enqueue=(g,c)=>trace(c.name,'browser',c.args,()=>enqueue(g,c));
   queue.runFast=(commands,origin,driver)=>{
     const seen=new Map();
     return fast(commands,origin,{dispatch:(cmd,...rest)=>trace(cmd.controlRequest?'UIA_'+cmd.controlRequest.kind:cmd.desktopPlan?.kind||cmd.skill||cmd.action||'DuraDesk',cmd.lane,cmd.args||{},async()=>{
       const r=await driver.dispatch(cmd,...rest);
       if(cmd.controlRequest)return r;
       if(r.handedBack&&!r.safety&&queue.currentGoal?.controller.signal===rest[1]){handbacks.set(queue.currentGoal,r.reasonCode);return r}
       if(!r.ok&&(r.safety||/^(Paused:|Needs cursor control|Can't control admin|Desktop planner unavailable|uia_timeout|UIA timed out)/.test(r.error)||['user_denied','uia_empty','secure_desktop','wrong_target_window','vlm_disabled','elevated_window','password_element'].includes(r.reasonCode))){
         const t=scope.getStore(),reasonCode=r.reasonCode||(t?.reasonCode!=='allowed'&&t?.reasonCode)||code(r.error);
         const windowProcessName=r.windowProcessName||t?.windowProcessName||'unknown',stepId=commands.indexOf(cmd)+1;
         const key=require('crypto').createHash('sha256').update(JSON.stringify([reasonCode,windowProcessName,stepId])).digest('hex');
         const retry=seen.has(stepId),stoppedSamePause=seen.get(stepId)===key;
         seen.set(stepId,key);
         const detail=r.privacyRuleId?r.detail:advice[reasonCode];
         if(!retry)send('osPauseReason',detail);
         const error=retry?'Stopped after retry · '+reasonCode+'. '+detail:r.error;
         return {...r,error,reasonCode,windowProcessName,stepId,pause:true,stoppedSamePause,detail};
       }
       return r;
     })});
   };
 }
 async function menu(op,data){
   try{
     if(op==='logInfo')return {...log.info(),outcome:(await log.buildPreview()).outcome};
     if(op==='logDetail'){log.setDetailedForNextRun(data);return {ok:true}}
     if(op==='logPreview'){preview=await log.buildPreview(data);return preview}
     if(!preview?.ok||preview.id!==data)return {ok:false,error:'Preview the run first'};
     if(op==='logSave'){const result=await log.exportToDesktop(data,app.getPath('desktop'),preview);if(result.ok)send('osStatus','Log saved');return result}
     if(op==='logCopy'){clipboard.writeText(preview.summary);return {ok:true}}
     return {ok:false,error:'Invalid log request'};
   }catch{return {ok:false,error:'Run log unavailable'}}
 }
 return {log,trace,observe,begin,finish,status,menu,ready:id=>model=id,command(text){
   if(!logCommand(text))return false;
   if(/^log in detail/i.test(text.trim()))log.setDetailedForNextRun(true);else send('showLog',true);return true;
 },kill(){log.append('guard_event',{guardType:'kill_switch'});finish('killed')}};
}
module.exports={setup,logCommand};