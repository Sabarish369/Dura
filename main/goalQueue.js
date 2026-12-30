const policy=require('./goalPolicy');
const osTools=require('./osBridge').names;
const list=require('./checklist');
const docs=require('./docEdit');
const journal=require('./docJournal');
const {randomUUID}=require('crypto');
// Ordinary goals run until completion, cancellation or a blocker. Docs review sets its own budget.
const CONTINUE='Step completed. Continue the original request immediately without routine confirmation. Stop for sensitive actions or blockers. Once finished call completeGoal({ summary }).';
const fingerprint=(name,args)=>require('crypto').createHash('sha256').update(JSON.stringify([name,Object.entries(args).sort(([a],[b])=>a.localeCompare(b))])).digest('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
module.exports=class GoalQueue{
 constructor(browser,emit,blocked){
   browser.confirmTarget=(g,label,args)=>this.authorize(g,'clickElement',{submit:args.submit},label);
   this.browser=browser;this.emit=emit;this.blocked=blocked;this.tail=Promise.resolve();
   this.files=new Map();this.cooldown=new Map();this.lastDownloadTime=0;
   browser.onDownload=(event,info)=>{
     const {filePath,wcId}=info;
     if(event==='download-started'){
       this.lastDownloadTime=Date.now();
       const action=this.lastClick;
       if(action&&action.wcId===wcId&&Date.now()-action.time<30000){
         this.cooldown.set(action.key,{time:this.lastDownloadTime,filePath});
         action.step.download=filePath;
         action.step.notice='Download started. Do not click the download button again.';
       }
     }else if(event==='download-completed'){
       try{this.files.set(filePath,require('fs').lstatSync(filePath));this.lastCompleted=filePath}catch{}
     }else{
       for(const [key,v] of this.cooldown)if(v.filePath===filePath)this.cooldown.delete(key);
     }
     this.emit(event,info);
   };
   browser.onNavigation=()=>{if(this.inFlight&&this.pending())this.mark('WAITING_FOR_NAVIGATION')};
 }
 async runFast(commands,origin,fast){
   if(this.pending()||this.inFlight)return {ok:false,error:'Finish or stop the active task first'};
   await this.tail;
   if(this.pending()||this.inFlight)return {ok:false,error:'Another command is active'};
   const g=this.start('Desktop command',{lane:'os',total:commands.length});
   this.inFlight=true;
   let release;this.tail=new Promise(resolve=>{release=resolve});
   g.lane='os';g.origin=origin;Object.defineProperty(g,'intentText',{value:commands.map(c=>c.text).join(' then '),enumerable:false});
   const results=[];
   try{
     const record=this.osStore?.begin(g,commands);
     for(const cmd of commands){
       await this.waitForResume(g);
       const step={name:cmd.action||'UIA',label:require('./quickActions').describe(cmd).label,status:'EXECUTING',precondition:'trusted command',postcondition:'bridge acknowledgement'};
       g.steps.push(step);this.mark('EXECUTING');
       let result;
       do{
         record?.(results.length,'in_flight');
         result=await fast.dispatch(cmd,origin,g.controller.signal);
         if(!result.awaitingDrive||cmd.lane!=='vlm_os')break;
         require('./osGate').revoke(g.controller.signal);this.pauseGoal(true);step.status='needs_replan';this.emit('osStatus',result.error);
         await this.waitForResume(g);
       }while(true);
       this.check(g);
       record?.(results.length,result.ok?(cmd.lane==='vlm_os'&&(!cmd.mode||cmd.mode==='background')?'done':'needs_replan'):'failed');
       if(!result.ok){step.status='FAILED';this.block(g,result.error);return {...result,results}}
       step.status='DONE';step.verified=result.verified===true;g.currentStepIndex++;g.stepCount++;
       if(cmd.desktopPlan?.kind==='windows')step.windowNames=result.windowNames;
       results.push(result);this.emit('osStatus',(cmd.lane==='vlm_os'?'OS (Beta) · ':'OS · ')+result.detail);
     }
     g.autoContinue=false;this.mark('DONE');
     return {...results.at(-1),results};
   }catch(e){if(this.pending()===g)this.block(g,e.message);return {ok:false,error:e.message,results}}
   finally{this.inFlight=false;release();require('./osGate').revoke(g.controller.signal)}
 }
 start(instruction,metadata={}){
   this.currentGoal?.controller?.abort();
   this.currentGoal={id:randomUUID(),controller:new AbortController(),revision:0,amendments:[],originalInstruction:instruction,instruction,tasks:[],sourceTabId:null,researchTabId:null,workCount:0,autoContinue:true,maxAutoSteps:Infinity,stepCount:0,idleTurns:0,failures:0,status:'RUNNING',steps:[],currentStepIndex:0,lastUrl:'',updatedAt:Date.now()};
   this.currentGoal.lane=metadata.lane;
   this.currentGoal.total=metadata.total;
   this.browser.activeGoal=this.currentGoal;this.mark('RUNNING');return this.currentGoal;
 }
 amend(text){
   const g=this.pending();if(!g)throw Error('No active goal');
   const change=policy.amend(g,text);
   if(change){
     this.checkpoint(g);this.emit('amended',change.text);this.progress(g);
     if(change.cleanup)this.browser.tabRegistry?.sweep({goal:g,maxTabs:0,targetTabs:0,onlyGoal:true});
   }
   return g;
 }
 pauseGoal(paused){
   const g=this.pending();
   if(!g)throw Error('No active task');
   g.paused=!!paused;
   this.emit('pauseState',{paused:g.paused,finishing:!!this.inFlight&&!this.browser.research});
   return {paused:g.paused};
 }
 async waitForResume(g){
   while(g.paused){this.check(g);await sleep(100)}
   this.check(g);
 }
 remaining(g){return list.next(g)}
 checklistPrompt(g){return list.prompt(g,true)}
 progress(g){
   const t=list.next(g);
   this.emit('taskProgress',t?{id:t.id,total:g.tasks.length,label:t.label}:null);
 }
 checkpoint(g,required=false){
   if(!g.tasks.length&&!g.replay||g.privateMode||!this.taskStore)return;
   try{this.taskStore.save(g)}catch(error){
     if(required||g.docId){
       g.checkpointFailed=true;
       this.block(g,error.message);
       throw error;
     }
     this.emit('problem','Checklist active in memory. Could not save a restart checkpoint.');
   }
 }
 async restoreCheckpoint(g){
   if(!g.reconcile)return;
   try{
     this.check(g);
     await journal.reconcile(this.browser,g);
     this.check(g);
     this.checkpoint(g,true);
     delete g.reconcile;
     this.progress(g);
     this.emit('amended',g.written?'Verified the existing row. Continuing without rewriting it.':'Resumed from the last saved step.');
   }catch(e){
     if(this.pending()===g)this.block(g,e.message);
     throw e;
   }
 }
 resume(){
   const saved=this.taskStore?.load();
   if(saved?.pendingWrite&&!saved.pendingWrite.expectedHash&&!saved.pendingWrite.textHash)throw Error('A document write was interrupted. Review the original document. No write was replayed.');
   if(!saved)throw Error('No saved checklist to resume.');
   if(this.pending()||this.inFlight)throw Error('Finish the current task before resuming.');
   const b=this.browser;
   if(b.current?.privateMode)throw Error('Resume from a regular browser window.');
   const matches=(b.tabs||[]).filter(t=>{
     if(t.privateMode||!b.available(t))return false;
     if(!saved.docId)return t.wc.getURL()===saved.sourceUrl;
     const doc=require('./docTransfer').info(b,t);
     return doc?.id===saved.docId&&(!saved.section||saved.section===doc.section);
   });
   const tab=matches.includes(b.current)?b.current:matches.length===1?matches[0]:null;
   if(saved.sourceUrl&&!tab)throw Error('Open the original source tab and say Resume checklist.');
   const g=Object.assign(this.start(saved.instruction,{lane:saved.replay?'replay':undefined}),saved,{sourceTabId:tab?.wc.id??null,researchTabId:null,reconcile:true});
   this.browser.tabRegistry?.source(g);this.progress(g);return g;

 }
 getActiveGoal(){return this.pending()||null}
 getResumeSummary(g=this.getActiveGoal()){
   if(!g)return null;
   return {updates:policy.pending(g),tableHeaders:g.tableHeaders,goal:g.instruction,sourceTabId:g.sourceTabId,researchTabId:g.researchTabId,
     lastVerified:g.lastVerified,fields:g.fields,completed:g.tasks.filter(t=>t.status==='done').map(t=>({id:t.id,label:t.label})),
     failed:g.tasks.filter(t=>t.status==='failed').map(t=>t.id),
     nextPendingTask:list.next(g)||null,sourceWritten:!!g.written,
     sources:(!g.itemResearch&&g.steps.findLast(s=>s.publicSearchResult)?.publicSearchResult?.findings||[]).map(f=>({url:f.url,excerpt:f.excerpt?.slice(0,500)})),
     recent:g.steps.slice(-5).map(({name,status,taskId,detail})=>({name,status,taskId,detail}))};
 }
 pending(){
   const g=this.currentGoal;
   return g&&g.autoContinue&&!['DONE','CANCELLED','PRIVACY_PAUSE','BLOCKED'].includes(g.status)?g:null;
 }
 continuation(g){
   const raw=this.browser.current?.wc.getURL()||g.lastUrl;
   const url=raw?new URL(raw):null;
   return 'Live session restored. Continue active goal: '+g.instruction+
     '\nCurrent URL: '+(url?url.origin+url.pathname:'none')+
     '\nStep history (do not repeat completed actions): '+JSON.stringify(this.getResumeSummary(g))+JSON.stringify(docs.review(g)||'')+JSON.stringify(require('./workspace').context(this.browser,g)||[])+
     '\nInspect the current page before continuing.'+(g.tasks.length?'\n'+list.prompt(g,true)+JSON.stringify({checklist:list.info(g),findings:g.itemResearch?.findings?.map(f=>({url:f.url,excerpt:f.excerpt?.slice(0,500)}))}):'');
 }
 mark(status,privacyReason='browser_interaction'){
   const g=this.currentGoal;if(!g)return;
   if(status==='PRIVACY_PAUSE'&&g.status!==status){
     const log=this.browser.runLog;
     if(log?.current&&!log.current.events.some(e=>e.guardType==='privacy_pause')){
       log.append('guard_event',{guardType:'privacy_pause',reasonCode:privacyReason,location:'browser'});
     }
   }
   if(status==='CANCELLED'){
     g.controller.abort();g.autoContinue=false;
     const committed=g.steps.filter(s=>s.status==='DONE'&&s.evidence).length;
     this.emit('stopped',{committed,uncertain:!!this.inFlight||!!g.pendingWrite});
   }
   if(status==='DONE'&&list.next(g))status='RUNNING';
   g.status=status;g.updatedAt=Date.now();
   if(g.lane!=='os'&&this.inFlight&&g.steps.length)g.steps.at(-1).status=status;
   const latest=g.steps.at(-1);
   this.emit('progress',{status,id:g.id,paused:!!g.paused,tool:latest?.name,completed:status==='DONE'&&!g.autoContinue,failed:g.tasks.some(t=>t.status==='failed'),step:g.currentStepIndex+(this.inFlight&&latest?.status==='EXECUTING'?1:0),
     lane:g.lane,total:g.total,actions:g.steps.slice(-8).map(({label,name,status,verified,windowNames})=>({label:label||name,status,verified:verified===true,windowNames}))});
   if(g.tasks.length||!g.stepCount)this.progress(['DONE','BLOCKED','CANCELLED','PRIVACY_PAUSE'].includes(status)?null:g);
 }
 check(g){
   if(this.blocked())throw Error('PRIVACY_PAUSE');
   if(g!==this.currentGoal||g.controller.signal.aborted||g.status==='CANCELLED')throw Error('Cancelled');
 }
 async dispatch(g,call){
   try{return await this.enqueue(g,call)}catch(error){return {ok:false,error:error?.message||String(error)}}
 }
 enqueue(g,call){
   const result=this.tail.then(()=>this.step(g,call));
   this.tail=result.catch(()=>{});return result;
 }
 feedback(g){
   return {updates:policy.pending(g),tableHeaders:g.tableHeaders,lastError:g.lastError,checklist:list.info(g),activeTabId:this.browser.current?.wc.id,currentResearch:g.itemResearch,sourceList:g.sourceList,fallback:require('./actionFallback').feedback(this.browser,g),windows:require('./workspace').context(this.browser,g),review:docs.review(g),step:g.stepCount,remaining:Number.isFinite(g.maxAutoSteps)?g.maxAutoSteps-g.stepCount:undefined,next:list.next(g)?list.prompt(g,!!g.stopBlocked):g.stepCount>=g.maxAutoSteps?'Step limit reached. Call completeGoal with the outcome.':CONTINUE};
 }
 block(g,message){
   if(g===this.currentGoal){g.autoContinue=false;this.mark('BLOCKED');this.emit('problem',message)}
 }
 async authorize(g,name,args,targetLabel){
   const b=this.browser;
   if(b.current&&b.sensitive&&['osClick','osKeyPress','osType','sendKeys','rawType','launchApp','clickAtXY','typeAfterClickXY','actByRole','clickElement','typeText'].includes(name)&&await b.sensitive())throw Error('PRIVACY_PAUSE');
   let reason;
   if(['clickElement','typeText'].includes(name)){
     const host=new URL(b.current?.wc.getURL()||'https://invalid').hostname;
     const ai=['gemini.google.com','chatgpt.com','claude.ai','www.perplexity.ai','perplexity.ai'].includes(host);
     const item=b.lastControls?.find(c=>c.id===args.id);
     const label=targetLabel??item?.label??'';
     if(name==='clickElement'&&/\b(pay( now)?|purchase|buy( now)?|place order|checkout|send( email| message)?|post|publish|permanently delete|delete permanently|erase forever|empty trash|delete account|delete forever|permanent deletion|confirm payment|submit payment|send now|send mail)\b/i.test(label))reason=label;
     if(ai&&/^send( message| prompt)?$/i.test(label.trim()))reason=null;
     if(args.submit&&!ai&&/\b(pay|purchase|send mail|place order|publish)\b/i.test(label))reason=label;
     if(!ai&&args.submit&&/\b(send|post|publish|message|email|payment|purchase|checkout|delete)\b/i.test(g.instruction))reason='Submit this action';
     if(name==='clickElement'&&/\b(delete|remove|erase|transfer|confirm order|submit order)\b/i.test(label))reason=label;
   }



   if(!reason||b.testing&&b.fixtureOrigin&&b.current?.wc.getURL().startsWith(b.fixtureOrigin+'/'))return;
   if(b.testing)throw Error('Confirmation required');
   const tab=b.current,version=b.version;
   const {response}=await require('electron').dialog.showMessageBox({type:'question',title:'Dura',message:'Allow this action?',detail:reason+' · '+(tab?new URL(tab.wc.getURL()).hostname:'Dura'),buttons:['Cancel','Confirm'],cancelId:0,defaultId:0,noLink:true});
   this.check(g);
   if(response!==1||version!==b.version||tab!==b.current)throw Error('Action cancelled');
 }
 async step(g,{name,args={}}){
   await this.waitForResume(g);
   this.check(g);
   if(!g.autoContinue||g.status==='DONE'||g.checkpointFailed)throw Error('Goal stopped');
   await this.restoreCheckpoint(g);
   if(name==='researchAndFindPath'&&require('./directSite')(g.instruction))throw Error('Use navigateUrl for this direct navigation request.');
   if(name==='completeGoal'){
     g.stopAttempts=(g.stopAttempts||0)+1;if(g.stopAttempts>4){this.block(g,'Completion blocked repeatedly. Review remaining actions.');throw Error('No progress')}
     const gap=policy.gap(g);
     if(gap){g.lastError=gap;return {done:false,blocked:true,continuation:'STOP BLOCKED: '+gap}}
     args.summary=String(args.summary||'').replace(/\bverified\b/gi,'reported');
     if(list.next(g)){
       g.stopBlocked=true;this.progress(g);
       return {done:false,blocked:true,continuation:list.prompt(g,true),checklist:list.info(g)};
     }
     const revision=g.revision;
     if(g.tableHash){
       try{await journal.reconcile(this.browser,g)}catch(e){g.reconcile=true;this.block(g,e.message);throw e}
     }
     const verified=await docs.finish(this.browser,g);this.check(g);
     if(g.revision!==revision)return {done:false,blocked:true,continuation:this.continuation(g)};
     if(verified)args.summary=(args.summary||'')+' Verified '+verified.edits+' edits, '+verified.suggestions+' suggestions and '+verified.comments+' comments.';
     if(g.tasks.length){
       const failed=g.tasks.filter(t=>t.status==='failed');
       args.summary=(failed.length?'Completed '+(g.tasks.length-failed.length)+' of '+g.tasks.length+'. Failed: '+failed.map(t=>t.label).join(', '):args.summary||'Completed all '+g.tasks.length+' tasks.');

     }
     if(this.browser.tabRegistry){
       await this.browser.tabRegistry.sweep({goal:g,finish:true});this.check(g);
     }
     if(g.revision!==revision)return {done:false,blocked:true,continuation:this.continuation(g)};
     if(g.tasks.length||g.replay)this.taskStore?.clear(g);
     const review=g.tasks.filter(t=>t.reviewFields?.length);
     if(review.length)args.summary+=' Review: '+review.map(t=>t.label+' ('+t.reviewFields.join(', ')+')').join('; ');
     const partial=review.length>0||g.tasks.some(t=>t.status==='failed');
     g.outcome=partial?'partial':'completed';
     delete g.sourceList;g.autoContinue=false;this.mark('DONE');
     if(g.tableHash&&!g.replay&&!partial&&!g.privateMode)this.emit('workflowReady',g.goalTitle);
     if(args.summary)this.emit('answer',String(args.summary).slice(0,800));
     return {done:true,outcome:g.outcome};
   }
   if(!list.next(g)&&g.stepCount>=g.maxAutoSteps){this.block(g,'Stopped at the '+g.maxAutoSteps+'-step limit');throw Error('Step limit reached')}
   g.stepCount++;
   const b=this.browser;
   const system=osTools.includes(name);
   if(list.next(g)&&['researchAndFindPath','getPageSummary','copyContent','getTaskChecklist','getPageContext','updateTaskItem'].includes(name)){
     const key=fingerprint(name,{...args,task:list.next(g).id,revision:g.revision});
     g.recentCalls=[...(g.recentCalls||[]),key].slice(-12);
     if(g.recentCalls.filter(k=>k===key).length>=6){this.block(g,'Repeated the same step without advancing. Review the current item.');throw Error('No checklist progress')}
   }
   if(!system)await b.settle();
   this.check(g);
   const v=b.version;
   b.cancelled=()=>g.controller.signal.aborted||this.currentGoal!==g||g.status==='CANCELLED';this.inFlight=true;
   const step={name,revision:g.revision,status:'EXECUTING'};if(name==='rawType')step.characters=args.text?.length;
   g.steps.push(step);this.mark('EXECUTING');
   try{
     if(name==='clickElement'||name==='navigateUrl'){
       const wc=b.current?.wc;
       const key=JSON.stringify([wc?.id,name,name==='clickElement'?wc?.getURL():'',args.id??args.url]);
       const previous=this.cooldown.get(key);
       if(previous&&Date.now()-previous.time<30000){
         step.download=previous.filePath;
         throw Error('Download already started. Do not click the download button again.');
       }
       this.cooldown.delete(key);
       this.lastClick={time:Date.now(),wcId:wc?.id,key,step};
     }
     if(!system)require('./sitePermissions').scope(b,g);
     await this.authorize(g,name,args);this.check(g);
     let result;
     const item=list.next(g);
     if(item)step.taskId=item.id;
     await this.waitForResume(g);
     if(system){
       result=await b.systemTools.perform(name,args,g.instruction,g.controller.signal);
       this.check(g);
       step.detail=result.detail;
       this.emit('osStatus','Beta · OS · '+result.detail);
     }
     else if(name==='createTaskChecklist'){
       result=list.create(b,g,args);
       if(!result.alreadyCreated&&this.reviewPlan){
         try{await this.reviewPlan(g,args);this.check(g)}
         catch(e){if(this.pending()===g)this.block(g,e.message);throw e}
         result=list.full(g);
       }
     }
     else if(name==='updateTaskItem')result=list.update(g,args);
     else if(name==='getTaskChecklist')result=list.full(g);
     else try{
       await list.before(b,g,name,args);this.check(g);
       if(policy.writes.has(name)&&this.taskStore&&!g.tasks.length){
         const activeDoc=require('./docTransfer').info(b)?.id;
         if(activeDoc&&this.taskStore.load()?.docId===activeDoc)throw Error('Resume the unfinished checklist before writing to this document.');
       }
       if(g.fields?.length&&policy.writes.has(name)&&!journal.tableOps.has(name))throw Error('Use a native table operation for this approved plan.');
       if(g.fields?.length&&g.docId&&['rawType','typeText','sendKeys','typeAfterClickXY','actByRole','clickAtXY','clickElement','transferText'].includes(name)&&require('./docTransfer').info(b)?.id===g.docId)throw Error('Use the verified document tools on the pinned Doc.');
       if(g.docId&&g.tasks.length&&name==='createGoogleDoc')throw Error('The checklist is pinned to the approved document.');
       if(policy.writes.has(name)&&g.tasks.length){
         if(g.written&&['insertTableToDoc','appendRowToDocTable','pasteStructuredToDoc','pasteIntoGoogleDoc','copyAndPasteToDoc','copyLastAiAnswerAndPasteToDoc'].includes(name))throw Error('Already written. Confirm the current item with updateTaskItem.');
         if(g.pendingWrite)throw Error('Unconfirmed write. Check the document first.');
         const tracked=g.docId&&this.taskStore&&!g.privateMode;
         if(tracked&&journal.tableOps.has(name)){
           const before=await journal.read(b,g);
           this.check(g);
           if(g.tableHash&&journal.hash(before.grids)!==g.tableHash)throw Error(journal.conflict);
           g.pendingWrite=journal.prepare(g,name,args,before);
         }else if(tracked&&name==='pasteIntoGoogleDoc'&&args.append){
           g.pendingWrite=journal.prepare(g,name,args,await journal.read(b,g));
         }else g.pendingWrite={name,taskId:item?.id};
         this.check(g);
         this.checkpoint(g,true);
       }
       result=g.pendingWrite?.already?{ok:true,verified:true,alreadyPasted:true,headers:g.pendingWrite.headers}:await b.perform(name,args,g);
       if(result?.ok===false||name==='researchAndFindPath'&&!result?.findings?.some(f=>result.visitedUrls?.includes(f.url)&&f.excerpt?.trim()))throw Error(result?.reason||result?.error||'No usable evidence');
       if(result?.executed===false)step.executed=false;
       this.check(g);
       if(g.pendingWrite?.expectedHash||g.pendingWrite?.textHash){
         const snapshot=await journal.read(b,g);
         this.check(g);
         journal.verify(g,g.pendingWrite,snapshot);
         this.checkpoint(g,true);
         result={...result,verified:true};
       }
       await list.after(b,g,name,result);
     }catch(e){
       if(/^AI wait|PRIVACY_PAUSE|Cancelled/.test(e.message)||!step.download&&(v===b.version||!['clickElement','typeText'].includes(name)))throw e;
       result='Page changed';
     }
     if(['clickElement','typeText','navigateUrl','manageTabs','manageWindow','transferText','insertPrompt'].includes(name))await sleep(390);
     this.check(g);
     if(name==='copyContent'&&!g.tasks.length&&result?.text){
       g.sourceList=result.text;
       g.listSource=b.current?.wc.getTitle?.();
     }
     if(name==='createTaskChecklist'){delete g.sourceList;delete g.listSource;b.tabRegistry?.source(g)}
     if(name==='updateTaskItem'&&b.tabRegistry&&!result.retryRequired&&['done','failed'].includes(args.status)){
       if(args.status==='done')await b.tabRegistry.sweep({goal:g,item:args.id});
       await b.enforceTabBudget({goal:g});this.check(g);
     }
     if(g.tasks.length)g.stopBlocked=false;
     if(name==='updateTaskItem'&&!result.retryRequired&&['done','failed'].includes(args.status))g.recentCalls=[];
     if(result?.response?.ok)step.answerReady={site:result.response.site,textLength:result.response.textLength};
     if(name==='waitForAiResponse')step.answerReady={site:result.site,textLength:result.textLength};
     if(result?.executed===false)step.executed=false;
     if(docs.names.includes(name)&&result.verified)step.verified=true;
     if(name==='commentOnDocTexts'||name==='commentOnDocText')step.commentsPosted=result.posted;
     if(name==='createGoogleDoc')step.createdDoc={url:result.url,tabId:result.tabId};
     if(name==='researchAndFindPath')step.publicSearchResult=result;
     if(name==='getPageSummary')step.visibleSummary=result.text?.slice(0,1500);
     if(['copyContent','copyLastAiAnswer'].includes(name)&&result.text)step.copiedChars=result.text.length;
     if(['insertTableToDoc','appendRowToDocTable','pasteStructuredToDoc','copyLastAiAnswerAndPasteToDoc','pasteIntoGoogleDoc','copyAndPasteToDoc'].includes(name))step.pastedChars=result.pastedChars;
     if(['insertPrompt','transferText'].includes(name))step.submitRequested=result.submitRequested;
     if(step.download){result='Download '+(this.files.has(step.download)?'saved to ':'started. Saving to ')+step.download+'. Do not click the download button again.'}
     else if(!system&&!step.pastedChars&&(v!==b.version||b.current?.wc.isLoadingMainFrame())){
       this.mark('WAITING_FOR_NAVIGATION');
       await b.settle();this.check(g);
       const context=await b.page('getPageContext');
       result={...(typeof result==='object'?result:{}),continuation:'Navigation complete. Continue goal: '+g.instruction,context};
     }
     this.check(g);
     g.lastUrl=b.current?.wc.getURL()||'';
     g.failures=0;g.lastFailure=null;
     step.status=step.executed===false?'SKIPPED':'DONE';
     policy.record(g,step,result,args);
     if(step.evidence||name==='updateTaskItem'&&args.status==='done'){
       g.stopAttempts=0;g.stalls=0;g.lastError=null;
     }else if(list.next(g))g.stalls=(g.stalls||0)+1;
     if(item&&step.evidence)item.evidence=[...new Set([...(item.evidence||[]),name])];
     if(policy.writes.has(name)){
       if(g.docId&&this.taskStore&&!g.privateMode&&g.pendingWrite&&result?.verified!==true)throw Error('No verified readback. Review the document before retrying.');
       delete g.pendingWrite;
     }
     if(step.evidence&&g.tasks.length)g.lastVerified={name,taskId:step.taskId};
     this.checkpoint(g);
     if(g.stalls>8){this.block(g,'Checklist stalled. Review the current item.');throw Error('No progress')}
     g.currentStepIndex++;
     this.inFlight=false;this.mark('RUNNING');
     return result;
   }catch(e){
     if(g===this.currentGoal&&g.status!=='CANCELLED'){
       const key=fingerprint(name,args);
       g.failures=g.lastFailure===key?g.failures+1:1;g.lastFailure=key;
       if(!(e instanceof Error))e=new Error(String(e));
       step.error=g.lastError=e.message.slice(0,240);step.status='FAILED';this.inFlight=false;
       if(e.message==='PRIVACY_PAUSE')this.mark('PRIVACY_PAUSE');
       else if(g.status==='BLOCKED'||g.pendingWrite||name==='addColumnToDocTable'||system||/^AI wait|^Checklist source/.test(e.message)||name==='createGoogleDoc'||docs.unsafe(g)||['copyAndPasteToDoc','pasteIntoGoogleDoc','insertTableToDoc','appendRowToDocTable','pasteStructuredToDoc','copyLastAiAnswerAndPasteToDoc'].includes(name)||g.failures>=3||/Docs transfer stopped|cancelled|confirmation required|paste unconfirmed|permission_required/i.test(e.message))this.block(g,name+' · '+step.error);
       else this.mark('ERROR');
     }
     throw e;
   }finally{b.websiteGrant=null;this.inFlight=false}
 }
 async plan(g,planner){
   await this.restoreCheckpoint(g);
   while(g.autoContinue&&(list.next(g)||g.stepCount<=g.maxAutoSteps)){
     await this.waitForResume(g);await this.browser.settle();this.check(g);
     const context=await this.browser.page('getPageContext');
     if(!context.controls?.length&&this.browser.current&&this.browser.available?.(this.browser.current)&&!require('./actionFallback').feedback(this.browser,g))context.accessibility=await this.browser.perform('getAriaSnapshot',{},g);
     this.check(g);
     const revision=g.revision;const call=await planner({signal:g.controller.signal,request:g.instruction,image:require('./actionFallback').takeImage(this.browser,g),context,completed:g.tasks.length?g.steps.slice(-12):g.steps,feedback:this.feedback(g)});
     this.check(g);
     if(g.revision!==revision)continue;
     if(!call||call.reply){
       const final=await this.enqueue(g,{name:'completeGoal',args:{summary:call?.reply}});
       if(final.done)return final;
       continue;
     }
     try{await this.enqueue(g,call)}catch(e){if(!list.next(g)&&e.message.startsWith('Download already')){this.mark('DONE');return}if(!g.autoContinue||g.status!=='ERROR'||g!==this.currentGoal||/PRIVACY_PAUSE|cancelled/i.test(e.message))throw e}
   }
   if(g.status!=='DONE')throw Error('Step limit reached');
 }
}
