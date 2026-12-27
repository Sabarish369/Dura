const fs=require('node:fs'),path=require('node:path'),{performance}=require('node:perf_hooks'),{randomUUID}=require('node:crypto');
const now=()=>performance.now();
function handshake({qpc,frequency,sent,received=now()}){
 if(![qpc,frequency,sent,received].every(Number.isFinite)||frequency<=0||received<sent)throw Error('Invalid clock sample');
 const offset=(sent+received)/2-qpc*1000/frequency;
 return ticks=>offset+ticks*1000/frequency;
}
function logger(root,six=false){
 const file=path.join(root,'logs','os_telemetry.jsonl');
 const runs=new WeakMap();
 const kinds=new Set(['set_range','snapWindow','click','Invoke','SetValue','Toggle','Select','ExpandCollapse','inspect','adjustVolume','setBrightness','mediaControl','windowControl','launchApp','openWindowsSetting']);
 function begin(type,signal,mode){
   if(signal&&!runs.has(signal))runs.set(signal,randomUUID());
   const runId=signal?runs.get(signal):randomUUID();
   const start=now();let phases,response,egress,at,finished=false,seen,planned,transport=0;
   const native=['dry_run','guide','background','drive'].includes(mode);
   return {timings(t){phases=Object.fromEntries(['resolve_window','build_cache','serialize'].map(k=>[k,Number.isFinite(t[k])?t[k]:0]))},egress(){egress=now()},response(){response=now()},observed(){seen=now()},planned(){planned=now()},transport(ms){transport+=Math.max(0,ms)},type(value){type=value},dispatch(t){at=t??now()},finish(outcome){
     if(finished)return;finished=true;
     const end=now(),status=['ok','cancelled','blocked','error'].includes(outcome)?outcome:'error';
     const row={runId,actionId:randomUUID(),actionType:kinds.has(type)?type:'unknown',lane:'vlm_os',mode:native?mode:'drive',outcome:status,error:status==='ok'?null:status,
       observation:Math.max(0,(seen??at??end)-start-transport),transport,inference:seen?(planned??end)-seen:0,dispatch:at===undefined?0:end-at,app_response:null,feedback:null};
     const ordered=(t,prev)=>t==null?null:Math.max(prev,Math.min(t,end));
     const observation=seen??start,transportAt=ordered(egress,observation),inference=egress?ordered(planned,transportAt):null;
     const dispatch=ordered(at,inference??observation),app_response=ordered(response,dispatch??observation);
     const data={wall_time:new Date().toISOString(),goalId:runId,stepId:row.actionId,actionType:row.actionType,lane:row.lane,mode:row.mode,outcome:status,
       clocks:{observation,transport:transportAt,inference,dispatch,app_response,feedback:end},flags:{...(!egress&&{model_skipped:true}),...(at&&!response&&{app_response_timeout:true})}};
     if(phases)data.timings=phases;
     const line=JSON.stringify(six?data:row)+'\n';
     fs.mkdirSync(path.dirname(file),{recursive:true});
     if(fs.existsSync(file)&&fs.statSync(file).size+Buffer.byteLength(line)>5*1024*1024)fs.renameSync(file,file+'.1');
     fs.appendFileSync(file,line);
   }};
 }
 return {begin,file};
}
module.exports={logger,handshake,now};