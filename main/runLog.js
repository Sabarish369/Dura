const fs=require('fs/promises'),path=require('path'),os=require('os'),{randomUUID}=require('crypto');
const {redact,omitted,input,field,privateText}=require('./redact');
const LIMIT=2*1024*1024,WEEK=7*86400000;
const line=e=>JSON.stringify(e)+'\n',size=e=>Buffer.byteLength(line(e));
const allowed={
 browser_error:'toolName class reasonCode recovery attempt outcome waitMs',
 window_senses:'classification signals sensesUsed warmup_ms outcome windowProcessName count',
 target_stage:'state elapsedMs step outcome launcherPid exitCodeSeen werPresent signalIds lockPrevented methodsTried windowCount processCount signals privacyRuleId windowProcessName location stage code exitCode errno helper_start_ms method time_to_window_ms signalId attempts processName className errorName retryable safety',
 run_start:'appVersion os platform laneOrder models flags capabilities detailed date',
 router:'ruleId signalIds',uia_timing:'resolve_window build_cache serialize',
 user_command:'origin text lane reason',model_turn:'turnIndex kind model planner tokens latencyMs text',
 tool_call:'signals stage code exitCode errno errorName privacyRuleId windowProcessName location toolName lane tier args durationMs outcome error gateDecision decision reasonCode category postcondition',
 guard_event:'signals privacyRuleId location guardType streak reminders lane reasonCode decision category stepId windowProcessName',goal_event:'status reason count durationMs event beforeCount afterCount closedCount skippedCount failedCount',ui_status:'status',
 truncated:'',run_end:'outcome durationMs turns tools narrations'
};
function pack(r){
 const events=r.events.slice();let bytes=r.bytes;
 if(bytes>LIMIT-1024){
   for(let i=0;i<events.length&&bytes>LIMIT-1024;i++){
     const e=events[i];if(e.type==='model_turn'&&e.text){events[i]={...e,text:''};bytes+=size(events[i])-size(e)}
   }
   let start=1;while(bytes>LIMIT-1024&&start<events.length-1)bytes-=size(events[start++]);
   events.splice(1,start-1);
 }
 return events.map(line).join('');
}
function summary(events,id,count){
 const start=events[0],end=events.at(-1),status=end.type==='run_end'?end.outcome:'in progress';
 const stall=events.find(e=>e.guardType==='stalled');
 const issue=events.find(e=>e.outcome==='error'||['pause','nudge','privacy_pause','takeover','stalled','stall_guard_same_action'].includes(e.guardType));
 const pauses=events.filter(e=>e.guardType==='pause'),last=pauses.at(-1)?.reasonCode;
 const repeated=pauses.filter(e=>e.reasonCode===last).length;
 const context=e=>[e?.reasonCode,e?.privacyRuleId,e?.signals?.join(','),e?.windowProcessName,e?.location,e?.stage,e?.errorName].filter(Boolean).join(' · ');
 const paused=pauses.at(-1);
 const recovery=events.findLast(e=>e.type==='browser_error'&&e.outcome==='recovered');
 const handback=events.findLast(e=>e.status==='HANDED_BACK'&&e.reason);
 const privacy=events.find(e=>e.guardType==='privacy_pause'&&e.reasonCode);
 const reason=privacy&&status!=='completed'?'Privacy pause · '+context(privacy):handback?'Handed back: '+handback.reason:recovery&&status==='completed'?(recovery.recovery==='reindex'?'Recovered after re-index':'Recovered after navigation settled'):paused?.privacyRuleId?context(paused)+'. '+require('./diagnostics').privacy({privacyRuleId:paused.privacyRuleId,processName:paused.windowProcessName},last).detail:
   issue?.stage?context(issue)+(require('./diagnostics').advice[issue.reasonCode]?' · '+require('./diagnostics').advice[issue.reasonCode]:''):last?(repeated>1?'Paused '+repeated+' times for the same reason: ':'Paused: ')+last+'. '+require('./diagnostics').advice[last]:stall?'Model narrated without taking action '+stall.streak+' turns in a row. Goal stopped at turn '+end.turns+'.':issue?'First interruption: '+(issue.guardType||issue.error||issue.toolName):'No repeated narration or tool error detected.';
 const md=s=>String(s??'').replace(/[<>]/g,x=>x==='<'?'&lt;':'&gt;').replace(/[|\`]/g,'\\$&').replace(/[\r\n]+/g,' ');
 const lines=['# Verdict','',status+' · '+md(reason),'',issue?'First progress interruption at '+issue.t+' ms.':'No recorded progress interruption.','Redactions and omissions: '+count+'. Review before sharing.','','## Timeline','','Time (ms) | Actor | Event | Outcome','---:|---|---|---'];
 for(const e of events){
 const actor=({user_command:'user',model_turn:'model',tool_call:'tool',guard_event:'guard',ui_status:'ui'})[e.type]||'agent';
 const what=e.type==='browser_error'?[e.toolName,e.class,e.recovery,'attempt '+e.attempt,e.outcome,e.waitMs+' ms'].join(' · '):e.status==='WAITING_FOR_NAVIGATION'?e.status+' × '+e.count+' · '+e.durationMs+' ms':e.type==='window_senses'?[e.classification,e.signals?.join(','),e.sensesUsed?.join(','),e.count,e.warmup_ms].join(' · '):e.type==='target_stage'?[e.stage,e.state,e.code,e.step,e.outcome,e.method,e.signalId,e.signalIds?.join(','),e.errorName].filter(Boolean).join(' · '):e.event==='tabs_cleanup'?'Tabs '+e.beforeCount+' → '+e.afterCount+' · closed '+e.closedCount:e.type==='router'?e.ruleId:e.kind?e.turnIndex+' · '+e.model+' · '+e.kind+' '+(e.text||''):e.toolName?e.toolName+' · '+e.durationMs+' ms':e.guardType?e.guardType+' '+(e.streak||''):e.text||e.status||e.type;
 lines.push([e.t,actor,md(what).slice(0,400),md(e.reasonCode&&e.reasonCode!=='allowed'?context(e):e.error||e.outcome||e.gateDecision||'')].join(' | '));
 }
 return lines.join('\n')+'\n\n## Environment\n\n'+"```json\n"+JSON.stringify(start,null,2)+"\n```"+'\n\n## What Was NOT Recorded\n\nNot recorded: screenshots, clipboard data, typed inputs, password fields, UIA edit values, key identities or authentication credentials. Pattern filters can miss unusual secrets. Read both files before sharing.\n';
}
class RunLogManager{
 constructor({dir,appVersion='dev',notify=()=>{}}){
 this.dir=dir;this.version=appVersion;this.notify=notify;this.runs=new Map();this.order=[];this.tail=this.load().catch(()=>{this.diskError=true});
 }
 async load(){
 await fs.mkdir(this.dir,{recursive:true});
 const files=await fs.readdir(this.dir);
 for(const file of files.filter(x=>/^[\w-]+\.jsonl$/.test(x))){
 const full=path.join(this.dir,file),stat=await fs.lstat(full);
 if(!stat.isFile())continue;
 if(stat.mtimeMs<Date.now()-WEEK||stat.size>LIMIT){await fs.unlink(full);continue}
 this.order.push({id:file.slice(0,-6),date:stat.mtimeMs});
 }
 await this.prune();
 }
 async prune(){
 this.order.sort((a,b)=>b.date-a.date);
 for(const item of this.order.filter((x,i)=>i>=20||x.date<Date.now()-WEEK)){
 await fs.unlink(path.join(this.dir,item.id+'.jsonl')).catch(()=>{});
 this.order=this.order.filter(x=>x!==item);
 }
 }
 setDetailedForNextRun(enabled){this.next=enabled===true;this.info()}
 info(){const data={next:!!this.next,recording:!!this.current?.detailed};try{this.notify(data)}catch{}return data}
 startRun(id=randomUUID(),meta={}){
 if(this.current)this.endRun('stopped');
 if(!/^[\w-]{1,70}$/.test(id))id=randomUUID();
 const r=this.current={id,date:Date.now(),start:performance.now(),seq:0,bytes:0,events:[],count:0,turns:0,tools:0,narrations:0,detailed:!!this.next};
 this.next=false;this.runs.set(id,r);
 while(this.runs.size>20)this.runs.delete(this.runs.keys().next().value);
 this.append('run_start',{...meta,date:new Date().toISOString(),appVersion:this.version,os:os.release(),platform:process.platform,detailed:r.detailed});this.info();return id;
 }
 helperState(run,running){
   if(!run||run!==this.current)return;
   const e=run.events[0],before=size(e);
   e.capabilities=String(e.capabilities||'').replace(/"helper" *: *"(stopped|running)"/,'"helper":"'+(running?'running':'stopped')+'"');
   e.helper=running?'running':'stopped';run.bytes+=size(e)-before;
 }
 append(type,data={}){
 const r=this.current;if(!r||!Object.hasOwn(allowed,type))return;
 try{
 const e={type,t:Math.round(performance.now()-r.start),seq:++r.seq};
 if(r.navigation){
   const n=r.navigation,old=size(n);
   n.durationMs=e.t-n.t;
   const repeat=type==='goal_event'&&data.status==='WAITING_FOR_NAVIGATION';
   if(repeat)n.count++;
   r.bytes+=size(n)-old;
   if(repeat)return;
   if(type==='goal_event'||type==='run_end'||type==='tool_call')delete r.navigation;
 }
 if(type==='goal_event'&&data.status==='WAITING_FOR_NAVIGATION'){
   e.count=1;e.durationMs=0;r.navigation=e;
 }
 const count=()=>r.count++;
 const clean=v=>redact(v,r.detailed,count);
 const omit=()=>{count();return omitted};
 if(type==='user_command'&&(data.flaggedSensitive||privateText.test(data.text)))r.private=true;
 if(type==='model_turn'){r.turns++;if(r.events[0]?.laneOrder?.includes('browser'))data={...data,text:undefined}}
 if(type==='guard_event'&&data.guardType==='narration_detected')r.narrations++;
 for(const k of allowed[type].split(' ')){
 const v=data[k];if(k==='error'&&type==='tool_call'&&data.reasonCode&&Object.hasOwn(require('./diagnostics').advice,data.reasonCode)){e.error=data.reasonCode;continue}if(v==null||k==='args')continue;
 if(typeof v==='number'||typeof v==='boolean'){e[k]=v;continue}
 if(k==='error'&&Object.hasOwn(require('./diagnostics').advice,v)){e.error=v;continue}
 if(k==='text'&&(r.private||data.isPassword||data.flaggedSensitive||privateText.test(v))||k==='error'&&(r.private||data.flaggedSensitive||data.isPassword||input.test(data.toolName))||type==='ui_status'&&/remembered|clipboard|password/i.test(v)){e[k]=omit();continue}
 if(k==='os'&&/^\d+\.\d+\.\d+$/.test(v)){e[k]=v;continue}
 if(['laneOrder','models','signalIds','signals','sensesUsed'].includes(k)&&Array.isArray(v)){e[k]=v.map(clean);continue}
 if(k==='flags'&&typeof v==='object'){e[k]={memory:!!v.memory,vlm_fallback_enabled:!!v.vlm_fallback_enabled,modes:(v.modes||[]).map(clean)};continue}
 if(k==='ruleId'&&/^[a-zA-Z0-9_.-]{1,80}$/.test(v)){e[k]=v;continue}
 if(k==='reasonCode'&&/^unclassified:[A-Za-z0-9_]+:[A-Za-z]+$/.test(v)){e[k]=v;continue}
 if(type==='target_stage'||['privacyRuleId','location','windowProcessName','stage','code','errno','errorName','reasonCode'].includes(k)){if(/^[a-zA-Z0-9_. -]{1,100}$/.test(v))e[k]=v;continue}
 const text=clean(typeof v==='string'?v:JSON.stringify(v));
 if(type==='ui_status'&&text.includes('[file depth=')){e[k]=[data.stage||'dispatch',data.code||data.reasonCode||'other',data.errorName||'Error','details redacted'].join(' · ');continue}
 e[k]=text.slice(0,k==='text'?(r.detailed||type==='user_command'?65536:160):k==='error'?160:1600);
 }
 if(type==='model_turn')e.turnIndex=r.turns;
 if(type==='tool_call'){
 r.tools++;e.args=Object.create(null);
 const hard=input.test(data.toolName)||data.isPassword||data.flaggedSensitive||['privacy_pause','block'].includes(data.gateDecision);
 if(hard)r.private=true;
 for(const [key,value] of Object.entries(data.args||{}).slice(0,60)){
 const raw=typeof value==='string'?value:JSON.stringify(value)??'';
 const arg=e.args[clean(key).slice(0,80)]={length:raw.length};
 if(hard||field.test(key)||/^(?:text|value|keys|content|markdownOrHtml|args|data)$/i.test(key)||typeof value==='object')Object.assign(arg,{value:omit(),omitted:true,reason:"never_recorded_input"});
 else if(r.detailed&&data.lane!=='browser')arg.value=clean(raw).slice(0,4096);
 }
 }
 if(r.count)e.redactions=r.count;
 r.events.push(e);r.bytes+=size(e);
 if(r.bytes>LIMIT-1024){
 if(!r.truncated){r.truncated=true;const note={t:e.t,seq:++r.seq,type:'guard_event',guardType:'truncated'};r.events.push(note);r.bytes+=size(note)}
 while(r.bytes>LIMIT-1024){
 let old;while((r.cursor??0)<r.events.length){const i=r.cursor??0;r.cursor=i+1;const entry=r.events[i];if(entry.type==='model_turn'&&entry.text){old=entry;break}}
 if(old){r.bytes-=size(old);old.text='';r.bytes+=size(old)}
 else{const i=r.events.findIndex((x,j)=>j>0&&x.guardType!=='truncated'&&x.type!=='run_end');if(i<0)break;r.bytes-=size(r.events[i]);r.events.splice(i,1);r.cursor=0}
 }
 }
 if(!this.timer)this.timer=setImmediate(()=>this.flush());
 }catch{}
 }
 turn(text,called,model){
 const primary=this.current?.events[0]?.models?.[0];
 const id=model==='rest'&&primary?.startsWith('ollama:')?primary:model==='rest'?'gemini:gemini-3.1-flash-lite':model||this.current?.events[0]?.models?.[0]||'unavailable';
 this.append('model_turn',{text,kind:called?text?'mixed':'tool_call':'text_only',model:id,latencyMs:this.current?Math.round(performance.now()-(this.current.last||this.current.start)):0});if(this.current)this.current.last=performance.now()}
 logToolCall(data){this.append('tool_call',data)}
 endRun(outcome){
 const r=this.current;if(!r)return;
 this.append('run_end',{outcome,durationMs:Math.round(performance.now()-r.start),turns:r.turns,tools:r.tools,narrations:r.narrations});
 this.flush();this.current=null;this.info();
 }
 flush(){
 clearImmediate(this.timer);this.timer=null;
 const r=this.current;if(!r||r.queued)return this.tail;
 r.queued=true;
 this.tail=this.tail.then(async()=>{
 r.queued=false;
 if(!this.runs.has(r.id))return;
 const file=path.join(this.dir,r.id+'.jsonl');
 await fs.writeFile(file+'.tmp',pack(r),{mode:0o600});await fs.rename(file+'.tmp',file);
 this.order=[{id:r.id,date:r.date},...this.order.filter(x=>x.id!==r.id)];await this.prune();
 }).catch(()=>{this.diskError=true;r.queued=false});
 return this.tail;
 }
 async list(){
 await this.tail;
 return [...new Set([...this.runs.keys()].reverse().concat(this.order.map(x=>x.id)))].slice(0,20);
 }
 async buildPreview(id){
 const ids=await this.list();id=id||ids[0];
 if(!ids.includes(id))return {ok:false,error:'No recorded run'};
 const r=this.runs.get(id),jsonl=r?pack(r):await fs.readFile(path.join(this.dir,id+'.jsonl'),'utf8');
 const events=jsonl.trim().split('\n').map(s=>JSON.parse(s)),count=events.at(-1).redactions||0;
 return {ok:true,id,ids,jsonl,count,summary:summary(events,id,count),outcome:events.at(-1).outcome||'in progress',date:events[0].date.slice(0,10)};
 }
 async exportToDesktop(id,dir,preview){
 try{
 const p=preview||await this.buildPreview(id);if(!p.ok)return p;
 await this.tail;
 if(this.diskError)return {ok:false,error:'Local log storage failed. Check available space and folder permissions.'};
 const name='dura-run-'+p.date+'-'+p.id,folder=path.join(dir,name);
 await fs.mkdir(folder);
 await fs.writeFile(path.join(folder,name+'.md'),p.summary,{flag:'wx'});
 await fs.writeFile(path.join(folder,name+'.jsonl'),p.jsonl,{flag:'wx'});
 return {ok:true,folder};
 }catch(e){return {ok:false,error:e.code==='EEXIST'?'This run has already been exported':'Unable to save run log'}}
 }
}
module.exports={RunLogManager};