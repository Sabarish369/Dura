const errors=require('../config/browser_errors.json');
const {AsyncLocalStorage}=require('node:async_hooks');
const {scope}=require('./diagnostics');
const executing=new AsyncLocalStorage();
const states=new WeakMap();
const pending=new WeakMap();
function takeResponse(g){
 const response=pending.get(g);
 pending.delete(g);return response;
}
const safeTool=name=>/^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(name)?name:'browserTool';
function classify(tool,e){
 const message=String(e?.error||e?.message||e||'');
 const match=[e?.reasonCode,e?.code,message].find(k=>typeof k==='string'&&Object.hasOwn(errors,k));
 if(match)return {...errors[match]};
 if(/privacy_pause|^protected field$|human verification|captcha(?: required)?|(?:login|sign[ -]?in|password|2fa|verification code|one.time code|payment) (?:required|field|needed)|permission_required|confirmation required/i.test(message))return {...errors.PRIVACY_PAUSE};
 if(e?.name==='AbortError'||/cancelled|aborted/i.test(message))return {...errors.Cancelled};
 if(/timed? ?out|waiting_for_navigation|ERR_TIMED_OUT/i.test(message)||e?.name==='TimeoutError')return {...errors.NAVIGATION_TIMEOUT};
 if(/no visible |element not found|no matching (?:control|element)|node is detached/i.test(message))return {...errors.ELEMENT_NOT_FOUND};
 if(/execution context was destroyed|frame was detached|cannot find context/i.test(message))return {...errors.STALE_ELEMENT_REINDEX_REQUIRED};
 const type=/^[A-Za-z]{0,30}Error$/.test(e?.name)?e.name:'Error';
 return {class:'unknown',reasonCode:'unclassified:'+safeTool(tool)+':'+type,retryable:false,recovery:'replan'};
}
function state(g){
 if(!states.has(g))states.set(g,{remaining:6});
 return states.get(g);
}
function errorResult(name,err,attempts=1,stage='dispatch'){
 const c=classify(name,err);
 let hint=c.class==='safety'?'Stop for the user. Do not retry.':c.class==='aborted'?'Stop this request.':
   'Inspect the current page and choose a different approach. Do not repeat the failed action unchanged.';
 if(name==='createGoogleDoc'&&!['safety','aborted'].includes(c.class))
   hint+=' Check for an already-created Doc first. Only if none exists, open docs.google.com/document/create directly, wait for the editor, then continue.';
 return {...c,ok:false,error:c.reasonCode,stage,attempts,hint};
}
function handBack(q,g,reason){
 if(g!==q.currentGoal||g.controller.signal.aborted||!g.autoContinue)return;
 g.autoContinue=false;g.reasonCode=reason;
 scope.getStore()?.log?.append('goal_event',{status:'HANDED_BACK',reason});
 q.mark('HANDED_BACK');q.emit('problem','Handed back: '+reason);
}
function docId(b){
 const url=b.current?.wc?.getURL?.()||'';
 return url.match(/^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([\w-]+)/)?.[1];
}
function install(q){
 const plan=q.plan.bind(q);
 q.plan=async(g,planner)=>{
   try{
     for(;;){
       try{return await plan(g,planner)}
       catch(e){
         if(q.currentGoal!==g||g.controller.signal.aborted||!g.autoContinue)throw e;
         const failure=errorResult('getPageContext',e,1,'planner_context');
         if(failure.class==='safety'){g.autoContinue=false;q.mark('PRIVACY_PAUSE','browser_recovery');throw Error('PRIVACY_PAUSE')}
         const s=state(g);
         if(!failure.retryable||!s.last)throw e;
         if(s.remaining<=0||s.preflightAttempted){handBack(q,g,failure.reasonCode+' after context refresh');return failure}
         s.preflightAttempted=true;s.remaining--;
         // A failed preflight must not prevent REST from receiving the last tool error.
         const next=await planner({signal:g.controller.signal,request:g.instruction,completed:g.steps,
           context:{controls:[],url:'',title:''},feedback:{...q.feedback(g),contextError:failure}});
         if(!next?.name||next.reply){handBack(q,g,failure.reasonCode);return failure}
         await q.enqueue(g,next);
       }
     }
   }finally{pending.delete(g)}
 };
 const step=q.step.bind(q),block=q.block.bind(q),feedback=q.feedback.bind(q);
 const b=q.browser;
 q.feedback=g=>({...feedback(g),lastToolResult:states.get(g)?.last});
 q.block=(g,message)=>{
   if(g?.lane==='os')return block(g,message);
   if(executing.getStore()===g)return; // classify only after the entire step unwinds
   if(classify('browser',message).class==='safety')return block(g,message);
   handBack(q,g,state(g).last?.reasonCode||'browser_no_progress');
 };
 q.step=(g,call)=>executing.run(g,async()=>{
   const s=state(g),name=safeTool(call.name),startRevision=g.revision;
   const initialTab=b.current,initialDoc=docId(b);
   const prior=b.lastControls?.find(n=>n.id===call.args?.id);
   const log=scope.getStore()?.log,run=log?.current;
   const event=data=>{if(run&&log.current===run)log.append('browser_error',{toolName:name,...data})};
   let result,attempts=0,recovery,context,stage='dispatch',waitMs=0;
   const check=()=>{g.controller.signal.throwIfAborted();q.check(g);if(g.revision!==startRevision)throw Error('Plan changed')};
   const spend=()=>{
     if(g.budget?.spend)return g.budget.spend('browser_recovery')!==false;
     if(s.remaining<=0)return false;
     s.remaining--;return true;
   };
   const docs=/GoogleDoc|DocTable|DocSnippet|DocSelection|DocText|ToDoc|IntoDoc|DocMode|DocSuggestion/i.test(name);
   if(docs){s.docs=true;s.readBack=false;s.doc=initialDoc}
   try{
     while(true){
       try{
         check();
         if(name==='completeGoal'&&s.last?.ok===false&&s.last.toolName!=='completeGoal'){
           result=errorResult(name,Error('Unresolved step'),0,'completion');
           result.hint='Resolve the last failed step before completing this goal.';
           if(!spend())handBack(q,g,s.last.reasonCode);
           return result;
         }
         if(name==='completeGoal'&&s.docs&&!s.readBack&&!g.tableHash)call={...call,args:{...call.args,summary:'Google Docs changes are unverified. Read the document to confirm.'}};
         attempts++;
         result=await step(g,call);
         if(result?.ok===false)throw result;
         if(result==='Page changed')throw Error('Page changed');
         if(docs)s.doc=docId(b);
         if(s.docs&&s.doc&&s.doc===docId(b)&&name==='copyContent'&&result?.text?.trim())s.readBack=true;
         if(name==='completeGoal'&&result?.done&&s.docs&&!s.readBack&&!g.tableHash){g.outcome='unverified';result={...result,verified:false,outcome:'unverified'}}
         if(recovery)event({...recovery,attempt:attempts,outcome:'recovered',waitMs});
         return result;
       }catch(e){
         result=errorResult(name,e,attempts,stage);
         if(g.controller.signal.aborted||g!==q.currentGoal)result=errorResult(name,Error('Cancelled'),attempts,stage);
         const {class:kind,reasonCode,recovery:action}=result;
         const info={class:kind,reasonCode,recovery:action,attempt:attempts};
         if(kind==='aborted'||kind==='safety'){
           event({...info,outcome:kind,waitMs});
           if(g===q.currentGoal&&g.autoContinue){
             if(kind==='safety'){g.autoContinue=false;if(g.status!=='PRIVACY_PAUSE')q.mark('PRIVACY_PAUSE','browser_recovery')}
             else q.mark('CANCELLED');
           }
           return result;
         }
         if(g.pendingWrite||g.reconcile||g.checkpointFailed){
           if(q.currentGoal===g&&g.autoContinue)block(g,e.message||'Review the interrupted write before continuing.');
           return result;
         }
         if(!g.autoContinue||g!==q.currentGoal)return result;
         if(!spend()||/No progress|Step limit reached|No checklist progress/.test(e.message||'')){
           event({...info,outcome:'handed_back',waitMs});result.handedBack=true;
           handBack(q,g,reasonCode+' after '+(recovery?.recovery||action));return result;
         }
         if(!result.retryable||attempts!==1||stage!=='dispatch'||g.revision!==startRevision){
           event({...info,outcome:'model_replan',waitMs});break;
         }
         recovery=info;stage=action;
         const t=performance.now();
         try{
           check();await b.settle();check();
           if(action==='reindex'||call.args?.id!=null){context=await b.page('getPageContext');check()}
         }catch(refreshError){
           waitMs=Math.round(performance.now()-t);
           event({...info,outcome:'refresh_failed',waitMs});
           result=errorResult(name,refreshError,attempts,stage);
           if(result.class==='safety'&&g===q.currentGoal){g.autoContinue=false;q.mark('PRIVACY_PAUSE','browser_recovery')}
           break;
         }
         waitMs=Math.round(performance.now()-t);
         // Never replay a write whose first dispatch may already have committed.
         let retry=!g.pendingWrite&&!g.steps.at(-1)?.download&&(!docs||name==='createGoogleDoc')&&
           !/^(rawType|transferText|insertPrompt|manageTabs|manageWindow|clickAtXY|typeAfterClickXY|completeGoal|updateTaskItem|createTaskChecklist)$/.test(name);
         if(name==='createGoogleDoc'&&(initialTab!==b.current||docId(b)!==initialDoc||/\/document\/create/.test(b.current?.wc?.getURL?.()||'')))retry=false;
         if(call.args?.id!=null){
           const matches=context?.controls?.filter(n=>prior?.label&&n.label===prior.label&&n.tag===prior.tag&&n.role===prior.role)||[];
           if(initialTab!==b.current||matches.length!==1||action!=='reindex')retry=false;
           else call={...call,args:{...call.args,id:matches[0].id}};
         }
         if(retry&&!spend()){result.handedBack=true;event({...info,outcome:'handed_back',waitMs});handBack(q,g,reasonCode+' after '+action);return result}
         event({...info,outcome:retry?'retry':'model_replan',waitMs});
         if(!retry){result.hint='Inspect the current target for a partial change first. '+result.hint;break}
         stage='retry';
       }
     }
     if(context&&result.class!=='safety'&&g===q.currentGoal&&!g.controller.signal.aborted)result.context=context;
     if(g===q.currentGoal&&g.autoContinue){g.lastError=result.reasonCode;q.mark('ERROR')}
     return result;
   }finally{
     // REST consumes this once on the following planner turn. Keep it out of persisted goals.
     if(g.autoContinue&&g===q.currentGoal&&!g.controller.signal.aborted)
       pending.set(g,{name,id:call.id,response:result?.ok===false?result:{ok:true,result}});
     if(result?.ok===false){
       const {context:discard,...safe}=result;
       if(g===q.currentGoal&&g.autoContinue)g.lastError=result.reasonCode;
       if(name!=='completeGoal'||!s.last)s.last={toolName:name,...safe};
     }else {s.last=undefined;s.preflightAttempted=false}
   }
 });
}
module.exports={takeResponse,install,classify,errorResult};
