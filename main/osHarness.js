const gate=require('./osGate'),planner=require('./osPlanner'),{trusted}=require('./router');
const {now}=require('./osTelemetry');

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const permission=require('./osPermissions');
const pollDelay=start=>Date.now()-start<300?40:Math.min(160,60+Math.floor((Date.now()-start-300)/5));
const universal=require('./universalLoop'),{shellOnly}=universal;
const cursor='Control not available in this mode';
function intent(text){
 const named=text.match(/^click .+ in (chrome|spotify|whatsapp|vs code|visual studio code)[.!?]?$/i);
 if(named)return {app:({'vs code':'code','visual studio code':'code'})[named[1].toLowerCase()]||named[1].toLowerCase()};
 const value=text.match(/(?:type|write|enter|set text to)\s+(.+?)\s+(?:in|into|on)\s+(?:the )?notepad[.!]?$/i)?.[1]?.replace(/^["“]|["”]$/g,'');
 if(/notepad/i.test(text))return {app:'notepad',value};
 if(/calculator/i.test(text))return {app:'calculator',expr:text.match(/\b(\d{1,7})\s*(?:\*|x|×|times|multiplied by)\s*(\d{1,7})\b/i)};
 if(/explorer/i.test(text))return {app:'explorer',folder:text.match(/open (?:the )?(?:folder )?(.+?) (?:in|with) (?:file )?explorer/i)?.[1]?.replace(/^"|"$/g,'')};
 const slider=text.match(/^(?:set|change|move) (?:the )?(volume|brightness) slider(?: in (?:sound|display|windows) settings)? to (-?\d+(?:\.\d+)?)(?:%| percent)?[.!?]?$/i);
 if(slider)return {app:'settings',page:/volume/i.test(slider[1])?'sound':'display',range:true,value:Number(slider[2])};
 const pages=[[/night light|resolution|display|brightness/i,'display'],[/headphones|speakers?|sound|volume|microphone|audio/i,'sound'],[/mouse|pointer/i,'mousetouchpad'],[/dark|light mode|theme/i,'colors'],[/taskbar|task view/i,'taskbar'],[/bluetooth/i,'bluetooth'],[/wi-?fi/i,'network-wifi'],[/notifications|do not disturb/i,'notifications'],[/battery|power/i,'powersleep'],[/keyboard/i,'easeofaccess-keyboard'],[/touchpad/i,'devices-touchpad']];
 const target=/\btask view\b/i.test(text)?'Task view':/\bnight light\b/i.test(text)?'Night light':'';
 const page=pages.find(([r])=>r.test(text))?.[1];
 return page||/windows settings|system settings/i.test(text)?{app:'settings',target,page:page||''}:{app:'system'};
}
const norm=s=>String(s).toLowerCase().replace(/[^a-z0-9]/g,'');
function matches(i,n){
 return norm(n.name)===norm(i.target)||(['Task view','Night light'].includes(i.target)&&(i.target==='Task view'?/TaskView_ToggleSwitch$/i:/^(?:SystemSettings_)?(?:Display_)?(?:NightLight|BlueLight)(?:_ToggleSwitch)?$/i).test(n.automationId));
}
function rangeTarget(i,n){
 return n.enabled&&n.controlType==='Slider'&&n.patterns.includes('set_range')&&
 (i.page==='sound'?/^SystemSettings_Audio_Output_VolumeValue_Slider$/i:/^(?:SystemSettings_)?(?:Display_)?Brightness(?:Value)?_Slider$/i).test(n.automationId);
}
function allowed(intent,request,node,a){
 if(intent.range)return a.action==='set_range'&&rangeTarget(intent,node);
 if(intent.app==='calculator')return a.action==='Invoke'&&/^(num\d|clear|equal|multiply)Button$/.test(node.automationId);
 if(intent.app==='notepad')return a.action==='SetValue'&&!!intent.value&&node.controlType==='Document';
 if(intent.app==='explorer')return a.action==='Invoke'&&node.controlType==='ListItem'&&node.name===intent.folder;
 if(intent.target)return a.action==='Toggle'&&matches(intent,node);
 const name=norm(node.name);
 if(!name||name.length<2)return false;
 const direct=norm(request).includes(name);
 if(intent.app==='settings'){
   if(!['Toggle','Select','ExpandCollapse','Invoke'].includes(a.action))return false;
   if(direct)return true;
   const scopes={display:/nightlight|brightness|resolution/,sound:/headphones|outputdevice|choosewheretoplaysound|speakers|microphone/,colors:/chooseyourmode|dark|light|appmode|windowsmode/,mousetouchpad:/enhancepointerprecision|mouseacceleration|additionalmousesettings/,taskbar:/taskview/,notifications:/donotdisturb/};
   return !!scopes[intent.page]?.test(name)&&!(/dark/.test(name)&&/light mode/i.test(request)||/light/.test(name)&&/dark/i.test(request));
 }
 return direct&&/^(Button|CheckBox|RadioButton|ComboBox|MenuItem|TabItem)$/.test(node.controlType);
}
function localPlan(i,text,nodes,history){
 if(i.range){
   const targets=nodes.filter(n=>rangeTarget(i,n));
   if(targets.length!==1)throw Error('No matching output slider. Show the requested Settings page.');
   return {action:'set_range',id:targets[0].id,ref:targets[0].id,value:i.value};
 }
 const find=(test,action)=>{const n=nodes.find(test);return n?{action,id:n.id}:null};
 if(i.app==='notepad'&&i.value)return find(n=>n.controlType==='Document','SetValue')||{action:'unsupported'};
 if(i.app==='explorer'&&i.folder)return find(n=>n.controlType==='ListItem'&&n.name===i.folder,'Invoke')||{action:'unsupported'};
 if(i.expr){
   const keys=['clear',...Array.from(i.expr[1],x=>'num'+x),'multiply',...Array.from(i.expr[2],x=>'num'+x),'equal'];
   return find(n=>n.automationId===keys[history.length]+'Button','Invoke')||{action:'unsupported'};
 }
 if(i.app==='settings'){
   const n=nodes.find(x=>x.enabled&&x.patterns.includes('Toggle')&&(i.target?matches(i,x):x.name&&norm(text).includes(norm(x.name))&&x.name.length>3));
   if(n){
     const desired=i.desired??(/\b(off|disable)\b/i.test(text)?'Off':/\b(on|enable)\b/i.test(text)?'On':'');
     if(desired&&n.state===desired&&i.preview!==true)return {action:'done',satisfied:true};
     if(desired||/\btoggle\b/i.test(text))return {action:'Toggle',id:n.id,expect:desired};
   }
 }
}
function changedControl(before,after,target){
 const old=target&&before.find(n=>n.id===target.id);
 const next=old&&after.find(n=>n.id===old.id&&n.controlType===old.controlType);
 if(next&&(next.state!==old.state||next.enabled!==old.enabled||next.focused&&!old.focused))return true;
 return after.some(n=>['Window','Menu','Dialog'].includes(n.controlType)&&!before.some(x=>x.id===n.id));
}
function movedView(before,after){
 return after.some(n=>{
   const old=before.find(x=>x.id===n.id);
   return old&&(n.focused&&!old.focused||n.rect?.length===4&&old.rect?.length===4&&Math.abs(n.rect[1]-old.rect[1])>3);
 });
}
function create({memory,root,language,browser,client,guide,kill,enabled,telemetry,settings,emit,desktopActions,openSettings,plan=planner.plan}){
 async function dispatch(cmd,origin,signal=new AbortController().signal){
   const mode=cmd.mode||'drive',text=cmd.text,i=intent(text),history=[];
   const status=v=>emit('osStatus','OS (Beta) · '+v);
   const check=()=>{signal.throwIfAborted();if(!enabled())throw Error('Enable desktop control in Settings or finish the private step')};
   let scrolled=false,visual=false,visualSteps=0,bound,span,failures=0,last='',ready=false;
   const request=async (op,token)=>{check();const t=now(),res=await client.request(op,signal,token);check();if(!ready)span?.transport(Math.max(0,now()-Math.max(t,res.at||now())));return res};
   const senses=require('./windowSenses').create(signal,origin,request);
   const unreadable=()=>require('./windowSenses').stop();
   const labelHint=text.match(/^click (?:the )?([a-z0-9 -]+?) (?:button )?in /i)?.[1];
   async function observe(){
     if(!bound)throw Object.assign(Error('No target'),{reasonCode:'wrong_target_window'});
     bound=await require('./targetResolver').selected(client,bound,signal);
     if(bound.blocked||bound.elevated)throw Object.assign(Error('Paused: your turn'),{reasonCode:bound.elevated?'elevated_window':'privacy_window_blocked'});
     const snapshot=await senses.read(bound);
     snapshot.window.contentProcess=bound.contentProcess;
     if(snapshot.timings)span?.timings?.(snapshot.timings);
     if(snapshot.classification==='unknown'&&!shellOnly(snapshot.nodes))await senses.scan(snapshot,labelHint||i.target);
     return snapshot;
   }
   function result(detail){return {ok:true,action:'UIA',detail,mode}}
   try{
     if(!trusted(origin)||cmd.origin!==origin||cmd.lane!=='vlm_os'||!require('./router').modes.includes(mode))throw Error('Untrusted desktop request');
     check();guide.clear();
     if(browser?.activeGoal)browser.activeGoal.awaitingDrive=false;
     if(cmd.snap){
       const count=await desktopActions.snap(client,origin,signal);
       return count?result('Snapped '+count+' windows'):{ok:false,error:'No eligible window pair'};
     }
     if(cmd.tabs)return await require('./tabCommands').run(browser,text,origin,signal);
     const directApp=cmd.desktopApp||cmd.native&&cmd.action==='launchApp'&&!cmd.confirm&&cmd.args?.target;
     if(cmd.native&&!directApp)return await desktopActions.dispatch(cmd,origin,signal);
     if(cmd.skill){
       const skills=require('./skills'),match=skills.match(text,origin);
       if(!match?.params||match.skill!==cmd.skill)throw Error('Invalid playbook');
       const skill=skills.registry.find(x=>x.id===cmd.skill);
       const step=match.params;
       if(cmd.skill!=='windows_setting_toggle'){
         const app=require('electron').app,goal=browser.activeGoal;
         const ctx={dry:mode==='dry_run',downloads:app.getPath('downloads'),browser:skills.context(browser,goal)};
         ctx.tabs=()=>require('./tabCommands').run(browser,'clean up tabs',origin,signal);
         ctx.snap=()=>desktopActions.snap(client,origin,signal);
         ctx.cleanup=plan=>require('./skills/cleanup')(plan,{...ctx,signal,origin,check,root:app.getPath('userData')});
         const result=await skill.run(step,ctx);
         if(!permission.automatic()&&ctx.dry&&result.counts&&Object.keys(result.counts).length){
           check();
           await require('electron').dialog.showMessageBox({message:'OS (Beta) · '+result.detail,detail:Object.entries(result.counts).map(([month,count])=>month+' · '+count).join('\n'),buttons:['OK']});
         }
         return result;
       }
       Object.assign(i,{app:'settings',target:step.label,page:({wifi:'network-wifi',battery:'powersleep',apps:'appsfeatures'})[step.page]||step.page,desired:step.desired});
     }
     i.preview=['guide','dry_run'].includes(mode);
     if((i.expr||i.target)&&/\b(?:do not|don't|never|explain|why|how to)\b/i.test(text))throw Error('No change made. Use Guide or Dry run to preview.');
     const apps=require('../config/apps.json');
     const named=require('./appNames').match(text.replace(/["“][^"”]*["”]/g,' '),Object.keys(apps));
     const explicitApp=text.match(/\b(?:in|inside|using|within|on) (?:the )?([\w -]+?)(?: desktop app| app)?[.!?]*$/i)?.[1]?.trim().toLowerCase();
     const target=cmd.activeWindow?null:cmd.universal&&cmd.targetApp?cmd.targetApp:directApp||(explicitApp&&Object.hasOwn(apps,explicitApp)?explicitApp:null)||cmd.targetApp||named||(i.app!=='system'?i.app:null);
     const contextual=cmd.activeWindow||target&&!Object.hasOwn(apps,target);
     if(!target&&!contextual){
       const code=target?'app_not_found':'window_not_matched';
       const error=(target?"I couldn't find the requested app.":'Name the app or Windows setting to control.')+' [resolve_app · '+code+']';
       return {ok:false,stage:'resolve_app',code,reasonCode:code,error,handedBack:true};
     }
     if(!['settings','windows settings'].includes(target)&&i.app!==target){
       Object.assign(i,{app:target,page:undefined,target:undefined,range:false,expr:undefined,value:undefined,folder:undefined});
     }
     if(target==='windows settings')i.app='settings';

     const resolver=require('./targetResolver');
     const start=contextual?null:directApp?cmd:require('./router').routeWithApproval('open '+target,{origin})[0];
     if(start&&!start.desktopApp&&!start.native)return {ok:false,stage:'resolve_app',code:'app_not_found',reasonCode:'app_not_found',error:"I couldn't find "+apps[target].label+". [resolve_app · app_not_found]",handedBack:true};
     async function bindTarget(){
       if(contextual){
         bound=await universal.resolve(request,signal,target,mode==='drive'&&(cmd.openInstalled||/^(?:open|start|launch) /i.test(text)));
         bound=await resolver.selected(client,bound,signal);
         if(bound.blocked||bound.elevated)throw Object.assign(Error('Paused: your turn'),{reasonCode:bound.elevated?'elevated_window':'privacy_window_blocked'});
         if(cmd.openInstalled&&!bound.active){
           const snapshot=await observe();
           await require('./navigation').visualAction({cmd:{action:'focus'},snapshot,origin,signal,request,intent:i,text});
         }
         return result('Window selected');
       }
       const opened=await resolver.resolve(start,origin,signal,client,{
         enabled,status,observeOnly:i.preview,continueTask:!directApp,bind:w=>{bound=w}
       });
       if(!opened.ok)status(opened.detail||opened.error);
       return opened;
     }
     const opened=await bindTarget();
     if(!opened.ok||directApp||cmd.openInstalled)return opened;
     check();
     // One local search batch, bound to a single labelled, empty UIA search field.
     const query=text.match(/^(?:open|launch|start) (?:whatsapp|discord|spotify) (?:and then|then|and) (?:search|find) (?:for )?["“]?([^"”\r\n]{1,256}?)["”]?[.!?]?$/i)||text.match(/^search (?:for )?["“]?([^"”\r\n]{1,256}?)["”]? (?:in|inside|on) (?:the )?(?:whatsapp|discord|spotify)(?: desktop app| app)?[.!?]?$/i);
     if(query&&mode==='drive'&&['whatsapp','discord','spotify'].includes(target)){
       const {window,nodes}=await observe();
       const fields=nodes.filter(n=>n.enabled&&n.controlType==='Edit'&&/^Search(?: or start new chat)?$/i.test(n.name)&&n.patterns.includes('Value'));
       if(fields.length===1){
         const element=fields[0],value=query[1].trim();
         const action={action:'SetValue',id:element.id,value};
         const ctx={origin,lane:'vlm_os',window,element,userValue:value,authorized:true};
         const op={op:'act',hwnd:window.hwnd,id:element.id,pattern:'SetValue',value,searchField:true};
         const sent=await request(op,gate.issue(action,ctx,op));
         if(!sent.verified)throw Error('Search input unverified');
         return result('Search field filled');
       }
     }
     if(i.expr&&!i.preview){
       const {nodes}=await observe();
       const display=nodes.find(n=>n.automationId==='CalculatorResults')?.name||'';
       if(display.replace(/[^0-9]/g,'')!=='0'||nodes.some(n=>/expression/i.test(n.automationId)&&/[0-9]/.test(n.name)))
         return {ok:false,handedBack:true,reasonCode:'wrong_target_window',error:'Clear Calculator before computing a new expression.'};
     }
     if(i.app==='settings'&&i.page!=null&&!i.preview&&openSettings){
       const nav=gate.check({action:'settingsPage',page:i.page},{origin,lane:'vlm_os',navigation:true});
       if(!nav.ok)throw Error(nav.error);
       const t=telemetry?.begin('openWindowsSetting',signal,mode);
       try{check();t?.dispatch();await openSettings('ms-settings:'+i.page);await wait(120);check();t?.finish('ok')}catch(e){t?.finish('error');throw e}
     }
     steps: while(true){
       check();ready=false;
       span=telemetry?.begin('inspect',signal,mode);
       status('Inspecting controls');
       let snapshot;
       if(i.target||i.range){
         const hint='Open '+i.page+' settings · show '+i.target;
         const until=Date.now()+(i.preview?0:4500);
         do{
           try{snapshot=await observe()}catch(e){if(!e.message.startsWith('Open the target'))throw e}
           if(snapshot?.nodes.some(n=>i.range?rangeTarget(i,n):matches(i,n)&&n.patterns.includes('Toggle')&&n.enabled))break;
           if(snapshot&&!i.preview&&mode==='drive'&&!scrolled){
             scrolled=true;
             if(await require('./navigation').scroll({snapshot,request,origin})){await wait(80);continue}
           }
           if(Date.now()>=until){
             if(snapshot&&mode==='drive'&&!i.range&&!i.preview){visual=true;break}
             if(i.range)throw Error('No matching output slider. Show the requested Settings page.');
             if(snapshot?.nodes.some(n=>matches(i,n)&&!n.enabled))throw Error(i.target+' is disabled by Windows');
             if(snapshot?.nodes.some(n=>matches(i,n)))throw Error(cursor);
             throw Error(hint);
           }
           await wait(80);
         }while(true);
       }else snapshot=await observe();
       const {window,nodes}=snapshot;
       if(cmd.skill==='windows_setting_toggle'&&(!memory||memory.enabled())){
         const cached=require('./skills/settingsCache').lookup(i,nodes,root,language);
         if(cached)nodes.sort((a,b)=>Number(b.automationId===cached)-Number(a.automationId===cached));
       }
       ready=true;span?.observed();
       const direct=labelHint?[null,labelHint]:null;
       if(direct){
         const matches=nodes.filter(n=>n.enabled&&norm(n.name)===norm(direct[1])&&n.rect?.length===4);
         if(matches.length!==1){
           if(!matches.length&&!snapshot.scan?.point&&!scrolled&&mode==='drive'){
             scrolled=true;if(await require('./navigation').scroll({snapshot,request,origin})){await wait(60);continue}
           }
           if(matches.length||mode!=='drive')throw Error('Show one matching control');
           visual=true;
         }
         if(!visual){
         const el=matches[0],ctx={origin,window:window,element:el,authorized:true,lane:'vlm_os',mode:'drive',goal:signal};
         const action={action:'click',id:el.id};
         if(i.preview){
           const verdict=gate.check(action,ctx);if(!verdict.ok&&verdict.error!==cursor)throw Error(verdict.error);
           const pos=await request({op:'visible',hwnd:window.hwnd,id:el.id});if(!pos.visible)throw Error('Show the target window');
           await guide.show({shape:'highlight',label:'OS (Beta)',rect:pos.rect},signal);
           span?.finish('ok');return result('Preview');
         }
         if(mode==='drive'){
           const verdict=gate.check(action,ctx);if(!verdict.ok&&verdict.error!==cursor)throw Error(verdict.error);

           span?.type('click');
           const sent=await require('./navigation').click({n:el,window,origin,signal,request});span?.dispatch(sent.at);
           const clickStart=Date.now(),until=clickStart+require('../config/os_harness.json').app_response_timeout_ms;
           while(Date.now()<until){
             await wait(pollDelay(clickStart));const after=await observe();
             if(changedControl(nodes,after.nodes,el)){
               span?.response();status('Visible change');span?.finish('ok');return result('Visible change');
             }
           }
           throw Error('Click unverified. Check the target.');
         }
         }
       }
       const started=performance.now();
       let a=localPlan(i,text,nodes,history);
       require('./diagnostics').record({planner:'local',model:'local:uia',kind:a?'tool_call':'no_match',latencyMs:Math.round(performance.now()-started)});
       if(!a&&!i.value&&!i.folder&&!i.expr&&!i.target&&(cmd.universal||contextual||shellOnly(nodes)))visual=true;
       if(!visual&&(!a||a.action==='unsupported')&&!i.value&&!i.folder&&!i.expr){
         if(i.target)throw Error('Specify on, off or toggle for '+i.target);
         if(i.app==='notepad'||i.app==='explorer')throw Error('Specify the exact text or folder in your request');
         const ctrl=new AbortController(),release=kill.stream(ctrl);
         try{
           if(plan!==planner.plan||planner.configured(settings()).length){
           status('Planning');
           span?.egress();a=await plan({settings:settings(),request:text,nodes,history,signal:AbortSignal.any([signal,ctrl.signal])});
           }
         }catch(e){
           check();if(e.message!=='No valid desktop action returned'&&!['target_not_readable','no_match'].includes(e.reasonCode))throw e;
           a=null;
         }finally{ctrl.abort();release()}
       }

       const candidate=nodes.find(n=>n.id===a?.id);
       if(!visual&&a&&a.action!=='done'&&candidate?.enabled){
         const probe=gate.check({...a,value:i.value},{origin,lane:'vlm_os',window,element:candidate,userValue:i.value,authorized:allowed(i,text,candidate,a)});
         if(probe.decision==='fixable')visual=true;
         else if(probe.ok&&!candidate.patterns.includes(a.action==='SetValue'?'Value':a.action)&&a.action!=='Invoke')visual=true;
       }
       if(visual||!a||['unsupported','no_match','target_not_readable'].includes(a.action)||a.action==='done'&&!a.satisfied&&!history.length||a.action!=='done'&&!candidate?.enabled){
         if(i.value||i.folder||i.range)unreadable();
         if(++visualSteps>20)throw Error('Desktop task paused after 20 visual steps.');
         status('Reading visible controls');
         const label=labelHint||i.target;
         let scan;
         try{scan=await senses.scan(snapshot,label)}
         catch(e){
           if(e.reasonCode!=='target_not_readable'||!shellOnly(nodes)||visualSteps>3)throw e;
           status('Waiting for visible content');span?.finish('ok');
           await require('node:timers/promises').setTimeout(600,null,{signal});visual=true;continue steps;
         }
         const local=!!(scan.point&&label);
         if(!local)await senses.cloud(snapshot,settings());
         const vision=require('./osVision');
         const frame=await vision.observe({window,origin,request});
         async function frameChanged(after){
           const next=await vision.observe({window:after.window,origin,request,previous:frame.thumb});
           try{return next.changed&&['x','y','width','height'].every(k=>next.rect[k]===frame.rect[k])}
           finally{next.thumb.fill(0);next.image=null}
         }span?.observed();
         const ctrl=new AbortController(),release=kill.stream(ctrl);
         try{
           if(local&&['x','y','width','height'].some(k=>scan.rect[k]!==frame.rect[k]))throw Error('Target moved during OCR');
           if(!local)span?.egress();
           const stream=local?['click 0 0']:vision.generate({key:settings().geminiApiKey,image:frame.image,request:await universal.context(request,window,history,text),signal:AbortSignal.any([signal,ctrl.signal])});
           for await(const line of stream){
             const cmd=vision.parse(line);if(!cmd)continue;span?.planned();span?.type(cmd.action);
             if(cmd.action!=='click'){
               ctrl.abort();frame.image=null;
               if(cmd.action==='ask_user')throw Error('The next target is unclear. Point out the control to continue.');
               if(cmd.action==='wait'){
                 status('Waiting for the app');
                 await require('node:timers/promises').setTimeout(cmd.ms,null,{signal});
                 history.push({action:'wait'});visual=true;span?.finish('ok');continue steps;
               }
               if(cmd.action==='done'&&history.some(h=>h.action!=='wait')){span?.finish('ok');return result('Visible change · completion reported by vision')}
               if(mode!=='drive'||i.preview||cmd.action==='fail'||cmd.action==='done')throw Error('No verified action available');
               if(permission.hard(text))throw Error('Paused: your turn');
               if(cmd.action==='type'&&history.some(h=>h.action==='type'&&h.inputOffset===text.indexOf(cmd.arg)))throw Error('Repeated typing prevented');
               const dispatched=['type','press','scroll'].includes(cmd.action)?
                 await universal.input({cmd,snapshot,origin,signal,request,text}):
                 await require('./navigation').visualAction({cmd,snapshot,origin,signal,request,intent:i,text});
               if(!dispatched)throw Error('Unverified navigation step');
               if(cmd.action==='press'&&['Alt+Tab','Win'].includes(cmd.arg)){
                 await wait(250);bound=await universal.resolve(request,signal);
                 await observe();span?.finish('ok');history.push({action:'switch'});visual=true;continue steps;
               }
               const reacted=await universal.settle({window,origin,request,signal,frame});
               const after=await observe();
               if(cmd.action==='focus'&&!after.window.active)throw Error('Window focus unverified');
               if(!reacted&&!movedView(nodes,after.nodes)&&cmd.action!=='focus'&&cmd.action!=='type')status('Rechecking the app');
               span?.response();span?.finish('ok');
               if(['scroll','press','focus','type'].includes(cmd.action)){
                 visual=true;scrolled=true;history.push({action:cmd.action,inputOffset:cmd.action==='type'?text.indexOf(cmd.arg):undefined});
                 continue steps;
               }
               return result('Verified '+cmd.action);
             }
             ctrl.abort();frame.image=null;
             const point=local?scan.point:vision.normalizedToPhysical(cmd.x,cmd.y,frame.rect,frame.dpi??frame.rect.dpi??(frame.rect.space==='dip'?require('electron').screen.getDisplayMatching(frame.rect).scaleFactor:1));
             const el=await request({op:'point',hwnd:window.hwnd,rect:frame.rect,...point});
             const fallback=!el.name&&['Custom','Pane','Window'].includes(el.controlType);
             const resolution={elementResolution:fallback?'none_nonsensitive':'resolved',ocrClean:scan.clean,verifiedLabel:local?label:undefined,visualPoint:!local&&frame.changed===true};
             if(!fallback&&(direct&&norm(el.name)!==norm(direct[1])||i.target&&!matches(i,el)))unreadable();
             if(permission.needsReview(text)||/\b(pay|transfer|approve|submit|format)\b/i.test(text))throw Object.assign(Error('Paused: your turn'),{reasonCode:'action_confirmation'});
             if(history.some(h=>h.action==='click'&&h.x===point.x&&h.y===point.y))throw Error('Repeated visual click prevented');
             const decision=gate.check({...cmd,id:el.id},{...resolution,origin,window:window,element:el,authorized:true,lane:'vlm_os',mode});
             if(decision.decision==='confirm'&&decision.error===cursor&&i.preview){
               await guide.show({shape:'point',rect:[point.x-1,point.y-1,2,2],label:'OS (Beta)'},signal);
               span?.finish('ok');return result('Preview');
             }
             if(decision.decision==='fixable')unreadable();
             if(decision.decision==='confirm'&&decision.error!==cursor)throw Object.assign(Error('Paused: your turn'),{reasonCode:'action_confirmation'});
             if(mode!=='drive'||decision.error!==cursor||cmd.action!=='click')throw Error(decision.error||cursor);
  
             if(!await gate.requestDrive(signal))throw Error('Cursor control declined');
             check();
             const cfg=require('../config/os_harness.json');
             const context={...resolution,origin,window:window,element:el,authorized:true,lane:'vlm_os',mode:'drive',goal:signal};
             const op={op:'drive',action:'click',doubleClick:!!cmd.doubleClick,elementResolution:resolution.elementResolution,id:el.id,name:el.name,automationId:el.automationId,hwnd:window.hwnd,rect:frame.rect,...point,threshold:cfg.takeover_mouse_threshold_px};
             ctrl.abort();span?.dispatch();
             const sent=await request(op,gate.issue({...cmd,id:el.id},context,op));
             span?.dispatch(sent.at);if(!sent.dispatched)throw Error('Windows refused click');
             const settledChange=await universal.settle({window,origin,request,signal,frame});
             const visualStart=Date.now(),end=visualStart+require('../config/os_harness.json').app_response_timeout_ms;
             let after;
             let verified=false,nextFrameCheck=visualStart+100;
             do{
               await wait(pollDelay(visualStart));after=await observe();
               verified=settledChange||changedControl(nodes,after.nodes,el);
               if(!verified&&(Date.now()>=nextFrameCheck||Date.now()+100>=end)){
                 verified=await frameChanged(after);nextFrameCheck=Date.now()+250;
               }
             }while(!verified&&Date.now()<end);
             if(!verified)throw Error('Click unverified. Check the target.');
             span?.response();status('Visible change');span?.finish('ok');
             if(local||direct||i.target)return result('Visible change');
             history.push({action:'click',x:point.x,y:point.y});
             visual=true;
             continue steps;
           }
           unreadable();
         }finally{frame.image=null;frame.thumb.fill(0);ctrl.abort();release()}
       }
       check();span?.planned();span?.type(a.action);
       if(a.action==='done'){
         if(!a.satisfied&&!history.length)throw Error('No verified desktop change');
         span?.finish('ok');return result(a.satisfied?'Already set':'Verified control changes');
       }
       if(a.action==='unsupported')throw Error(cursor);
       const n=nodes.find(n=>n.id===a.id);if(!n)throw Error('No matching UIA control');
       const action={...a,value:i.value};
       const context={origin,lane:'vlm_os',window:window,element:n,userValue:i.value,authorized:allowed(i,text,n,a)};const verdict=gate.check(action,context);
       const label=i.target||a.action;
       const state=a.action==='Toggle'&&['On','Off'].includes(n.state)?' · '+n.state+' → '+(a.expect||(n.state==='On'?'Off':'On')):'';
       if(i.preview&&verdict.ok){
         const until=Date.now()+(mode==='guide'?12000:0);
         let pos;
         do{
           pos=await request({op:'visible',hwnd:bound.hwnd,id:n.id});
           if(pos.visible)break;
           status('Bring the target app forward · '+label);
           if(Date.now()>=until)break;
           await wait(450);
         }while(true);
         if(pos.visible)await guide.show({shape:'highlight',rect:pos.rect,label:(mode==='guide'?'Guide':'Preview')+' · '+label+state},signal);
         else if(mode==='guide')throw Error('Show '+label+' in the target app and retry');
         else return {...result('Preview · '+label+state+' · hidden'),decision:verdict.decision};
       }
       if(mode==='dry_run'){
         const summary='Preview · '+label+state+' · '+verdict.decision;
         console.info('OS (Beta) · '+a.action+' · '+verdict.decision);status(summary);span?.finish(verdict.ok?'ok':'blocked');
         return {...result(summary),decision:verdict.decision};
       }
       if(!verdict.ok){
         span?.finish('blocked');
         if(verdict.decision==='fixable')unreadable();
         throw Object.assign(Error(verdict.decision==='confirm'?'Paused: your turn':verdict.error),{reasonCode:verdict.decision==='confirm'?'action_confirmation':verdict.reasonCode});
       }
       if(mode==='guide'){
         
         span?.finish('ok');return result('Guide · '+label+state);
       }
       if(!n.patterns.includes(a.action==='SetValue'?'Value':a.action)&&!(mode==='drive'&&a.action==='Invoke'))throw Error('No supported control pattern');
       const key=JSON.stringify([a.action,n.id,a.expand]);
       if(history.slice(-2).every(x=>x.key===key)&&history.length>=2)throw Error('Repeated control. Check the last action.');
       status(a.action);check();span?.dispatch();
       const operation={op:'act',hwnd:bound.hwnd,id:n.id,pattern:a.action,value:i.value,expand:a.expand};const drive=mode==='drive'&&a.action==='Invoke'&&!n.patterns.includes('Invoke')&&!i.folder;
       const sent=drive?await require('./navigation').click({n,window,signal,origin,request}):await request(operation,gate.issue(action,context,operation));
       span?.dispatch(sent.at);if(!sent.dispatched)throw Error('Windows did not acknowledge the action');
       if(a.action==='set_range'){
         if(!sent.verified||!Number.isFinite(sent.value))throw Error('Slider value unverified');
         span?.response();span?.finish('ok');
         return {...result((i.page==='sound'?'Volume':'Brightness')+' · '+sent.value),value:sent.value,verified:true};
       }
       let changed=false,done=false;
       const verifyStart=Date.now(),deadline=verifyStart+require('../config/os_harness.json').app_response_timeout_ms;
       for(let tries=0;!changed&&Date.now()<deadline;tries++){
         await wait(Math.min(pollDelay(verifyStart),deadline-Date.now()));check();
         const after=await observe(),next=after.nodes.find(x=>x.id===n.id);
         if(a.action==='SetValue'){
           changed=next&&(await request({op:'matches',hwnd:bound.hwnd,id:n.id,value:i.value})).matches;done=true;
         }else if(i.expr){
           const display=after.nodes.find(x=>x.automationId==='CalculatorResults')?.name||'';
           const digit=display.replace(/[^\d]/g,'');
           const step=history.length;
           if(n.automationId==='clearButton')changed=digit==='0';
           else if(n.automationId==='equalButton'){changed=digit===String(+i.expr[1]*+i.expr[2]);done=true}
           else if(n.automationId==='multiplyButton')changed=after.nodes.some(x=>/expression/i.test(x.automationId)&&/×|multiply|times|\*/i.test(x.name)&&x.name!==nodes.find(y=>y.id===x.id)?.name);
           else changed=digit===String(Number(step<=i.expr[1].length?i.expr[1].slice(0,step):i.expr[2].slice(0,step-i.expr[1].length-1)));
         }else if(i.folder){changed=after.window.title.replace(/ - File Explorer$/i,'').toLowerCase()===i.folder.toLowerCase();done=true}
         else if(a.action==='Toggle'){changed=!!next&&next.state!==n.state&&['On','Off'].includes(next.state)&&(!a.expect||next.state.toLowerCase()===a.expect.toLowerCase());done=changed}
         else if(a.action==='Select'){changed=next?.state==='Selected';done=changed}
         else if(a.action==='ExpandCollapse')changed=next?.state===(a.expand?'Expanded':'Collapsed');
         else changed=!!a.expect&&after.nodes.some(x=>norm(x.name)===norm(a.expect)&&!nodes.some(o=>o.id===x.id&&o.name===x.name));
       }
       if(!changed){
         span?.finish('error');failures=key===last?failures+1:1;last=key;
         if(failures>=3)throw Error('No UIA progress after three attempts');
         if(!['ExpandCollapse','Select'].includes(a.action))throw Error('Unverified change. Inspect the app before retrying.');
         continue;
       }
       span?.response();status('Verified '+a.action);span?.finish('ok');failures=0;history.push({action:a.action,key});
       if(done){
         if(i.expr)return result('Calculator · '+(+i.expr[1]*+i.expr[2]));
         if(i.target){
           const detail=label+' · '+(a.expect||(n.state==='On'?'Off':'On'));
           try{
             const pos=await request({op:'visible',hwnd:bound.hwnd,id:n.id});
             if(pos.visible)await guide.show({shape:'highlight',rect:pos.rect,label:detail},signal);
           }catch{check()}
           return result(detail);
         }
         return result('Verified '+a.action);
       }
     }
   }catch(e){
     span?.finish(signal.aborted?'cancelled':'error');
     const awaitingDrive=!signal.aborted&&mode==='drive'&&/Windows refused foreground access|Target covered or moved/.test(e.message);
     if(awaitingDrive&&browser?.activeGoal)browser.activeGoal.awaitingDrive=true;
     const error=signal.aborted?'Stopped':awaitingDrive?'Paused: your turn':e.message;
     const d=require('./diagnostics'),trace=d.scope.getStore();
     const reasonCode=awaitingDrive?'wrong_target_window':e.reasonCode||(trace?.reasonCode&&trace.reasonCode!=='allowed'?trace.reasonCode:d.code(error));
     if(!signal.aborted&&!awaitingDrive&&['target_not_readable','gate_classifier_error'].includes(reasonCode)){
       const key=cmd.desktopApp||cmd.targetApp||i.app;
       const label=require('../config/apps.json')[key]?.label||'the app';
       const message=reasonCode==='gate_classifier_error'?d.advice[reasonCode]:"I opened "+label+" but couldn't read its controls. Try another way or tell me what to do.";
       status(message);return {ok:false,stage:'uia_snapshot',reasonCode,code:reasonCode,error:message,signals:e.signals||[reasonCode],handedBack:true};
     }
     if(!signal.aborted&&bound&&['ocr_cue','privacy_window_blocked','privacy_unclassified_sensitive','password_element','otp_or_payment','elevated_window','secure_desktop'].includes(reasonCode)){
       const details=d.privacy({...bound,privacyRuleId:e.privacyRuleId||bound.privacyRuleId||trace?.privacyRuleId},reasonCode);
       status(details.detail);
       return {...details,signals:e.signals||details.signals,ok:false,safety:true,error:'Paused: your turn',stage:'uia_snapshot',code:reasonCode};
     }
     if(!signal.aborted&&!awaitingDrive&&!/^Paused:/.test(error)&&['uia_empty','uia_timeout','wrong_target_window','helper_error','other'].includes(reasonCode)){
       const stage=ready?'dispatch':'uia_snapshot';
       const info=require('./targetResolver').classify(stage,e,reasonCode);
       const message=d.advice[reasonCode]+' ['+stage+' · '+reasonCode+' · '+info.errorName+']';
       trace?.log?.append('target_stage',info);status(message);
       return {...info,ok:false,error:message,handedBack:true};
     }
     if(!signal.aborted)status(error);return {ok:false,error,reasonCode,windowProcessName:trace?.windowProcessName||d.processName(bound?.processName),detail:d.advice[reasonCode]};
   }
 }
 async function resume(store,origin,signal){
   if(!trusted(origin)||!enabled()||!store)throw Error('No saved desktop goal');
   const data=await store.resume(async step=>{
     const p=step.postcondition;
     const target=p?.kind==='window_exists'?'calculator':'settings';
     const cmd=require('./router').routeWithApproval('open '+target,{origin})[0];
     let w;
     const found=await require('./targetResolver').resolve(cmd,origin,signal,client,{observeOnly:true,enabled,bind:win=>{w=win}});
     if(p?.kind==='window_exists')return {satisfied:found.ok};
     if(!found.ok||p?.kind!=='toggle_state'||!['night light','task view'].includes(p.target)||!['On','Off'].includes(p.state))return {ready:false};
     const n=(await client.request({op:'tree',hwnd:w.hwnd},signal)).nodes.find(x=>norm(x.name)===norm(p.target)&&x.patterns.includes('Toggle'));
     return {ready:!!n?.enabled,satisfied:n?.state===p.state};
   },async s=>{
     const p=s.postcondition;
     const answer=permission.automatic()?{response:1}:await require('electron').dialog.showMessageBox({message:'OS (Beta) · '+p.target+' '+p.state,buttons:['Cancel','Resume'],defaultId:0,cancelId:0});
     if(answer.response!==1)throw Error('Paused: your turn');
     await dispatch({text:'turn '+p.state+' '+p.target,lane:'vlm_os',origin},origin,signal);
   });
   const ok=data.steps.every(s=>['done','skipped_satisfied'].includes(s.status));
   return ok?{ok,detail:'Verified'}:{ok,error:'Paused: your turn'};
 }
 return {resume,dispatch,desktopActions};
}
module.exports={create,intent,allowed};