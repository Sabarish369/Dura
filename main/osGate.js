const permission=require('./osPermissions');
const {routeWithApproval,trusted}=require('./router');
const cfg=require('../config/os_privacy.json');
const batches=new WeakSet(),snaps=new WeakSet(),tickets=new WeakMap(),approved=new WeakSet();
const titleList=cfg.titleRegex||cfg.blockedTitleKeywords||[];
const procList=cfg.processBlocklist||cfg.blockedProcesses||[];
const patterns=titleList.map(p=>new RegExp(p,'i'));
const admin="Can't control admin windows. Your turn.";
const processes=w=>[w?.processName,w?.contentProcess].filter(Boolean).map(p=>String(p).split(/[\\/]/).pop().replace(/\.exe$/i,'').toLowerCase());
const listed=w=>processes(w).some(p=>procList.some(x=>x.toLowerCase().replace(/\.exe$/i,'')===p)||/^(cmd|powershell|pwsh|windowsterminal|credentialuibroker|codex|dura)$/.test(p));
const privileged=w=>!!(w?.secureDesktop||w?.isSecureDesktop||w?.elevated||w?.isElevated||w?.uac||w?.isUAC||w?.uipi||processes(w).includes('consent'));
const pwd=w=>w?.isPassword||w?.IsPassword||w?.hasPassword||w?.hasPasswordElement||w?.containsPassword;
const hidden=w=>listed(w)||patterns.some(re=>re.test(String(w?.title||'')));
function isWindowCaptureAllowed(w){
 if(!w||!w.processName||typeof w.title!=='string'||privileged(w)||hidden(w))return false;
 const flag=w.displayAffinity??w.captureFlag??w.affinity;
 if(w.excludeFromCapture||w.wdaExcludeFromCapture||w[cfg.excludeCaptureFlag]||![0,'WDA_NONE'].includes(flag))return false;
 // No capture on an incomplete password scan.
 if(cfg.blockPasswordElements&&(pwd(w)||w.passwordScanComplete!==true))return false;
 const scan=e=>!e||pwd(e)||e.children?.some(scan);
 return !(w.elements||[]).some(scan)&&!w.passwordElements?.length;
}
function classifyWindow(win,nodes=win.nodes||win.elements||[]){
 const signals=[];
 const name=String(win.contentProcess||win.processName||'').replace(/\.exe$/i,'');
 if(win.pid===process.pid||/^Dura( Desktop)?$/i.test(name))signals.push('own_window');
 if(listed(win))signals.push('process_blocklist');
 if(/Incognito|InPrivate|Private[ -]Browsing/i.test(win.title||''))signals.push('incognito_window');
 else if(patterns.some(r=>r.test(win.title||'')))signals.push('title_pattern');
 if(win.excludeFromCapture||win.wdaExcludeFromCapture||win[cfg.excludeCaptureFlag]||[1,17].includes(win.displayAffinity))signals.push('wda_exclude_from_capture');
 if(pwd(win)||nodes.some(pwd))signals.push('uia_password_element');
 if(privileged(win))signals.push('elevated_window');
 if(win.ocrCue)signals.push('ocr_cue');
 if(win.blocked&&!signals.length)signals.push(win.privacyRuleId||'unclassified_sensitive');
 if(signals.length)return {class:'block',signals,privacyRuleId:signals[0]};
 if(!Object.values(require('../config/apps.json')).some(app=>require('./targetResolver').match(win,app)))signals.push('unknown_app');
 if(nodes.length<=require('../config/os_harness.json').sparse_threshold)signals.push(nodes.length?'sparse_uia_tree':'empty_uia_tree');
 else if(!nodes.some(n=>n.enabled&&n.patterns?.length))signals.push('no_actionable_controls');
 return {class:signals.length?'unknown':'safe',signals};
}
function check(a={},context={}){
 const result=evaluate(a,context),d=require('./diagnostics');
 const decision=result.decision||(result.ok?'allow':'block');
 const w=context.window||context.winInfo||context;
 const reasonCode=result.reasonCode||(result.ok?'allowed':hidden(w)||w.blocked&&!privileged(w)?'privacy_window_blocked':
   (context.element?.isPassword||pwd(w)||pwd(a))?'password_element':
   context.otp||context.payment||w.otp||w.payment||w.isOTP||w.isPayment?'otp_or_payment':
   !trusted(typeof context==='string'?context:context.origin)?'gate_classifier_missing':d.code(result.error,context));
 const category=result.ok?'allowed':decision==='fixable'?'fixable':decision==='confirm'?'confirmation':decision==='privacy_pause'?'privacy':'blocked';
 const privateDecision=!result.ok&&['privacy_pause','block','confirm'].includes(decision)&&
   (context.window||context.winInfo||reasonCode==='password_element');
 const rule=listed(w)?'process_blocklist':procList.some(p=>p.toLowerCase()===String(w.processName||'').replace(/\.exe$/i,'').toLowerCase())?'process_blocklist':
   /InPrivate|Incognito|Private[ -]Browsing/i.test(w.title||'')?'incognito_window':
   patterns.some(re=>re.test(w.title||''))?'title_pattern':w.privacyRuleId;
 const details=privateDecision&&decision!=='confirm'?d.privacy({...w,privacyRuleId:rule},reasonCode,context.location||'target'):{};
 const trace=d.scope.getStore();
 if(trace&&privateDecision)Object.assign(trace,details);
 if(trace){
   trace.gateDecision=decision;trace.category=category;trace.reasonCode=reasonCode;
   if(context.window)trace.windowProcessName=d.processName(context.window.contentProcess||context.window.processName);
   trace.flaggedSensitive||=!result.ok;trace.isPassword||=!!context.element?.isPassword;
 }
 return {...result,...details,decision,category,reasonCode};
}
function evaluate(a={},context={}){
 const c=typeof context==='string'?{origin:context}:context;
 const win=c.window||c.winInfo||c;
 const deny=(decision,error)=>({ok:false,decision,error});
 if(privileged(c)||privileged(win)||privileged(a))return deny('block',admin);
 if(!trusted(c.origin)||a.origin&&a.origin!==c.origin)return deny('block','Desktop control requires a direct user command');
 const parts=typeof a.text==='string'?routeWithApproval(a.text,{origin:c.origin}):[];
 const parsed=parts.length===1?parts[0]:null;
 const kind=String(a.action||a.type||'').replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase();
 const ask=()=>deny('confirm','Confirm the exact target before continuing');
 if(hidden(win)||win.blocked||pwd(win)||pwd(c)||pwd(a)||c.otp||c.payment||win.otp||win.payment||win.isOTP||win.isPayment)return deny('privacy_pause','Paused: your turn');
 if(c.adminPrompt||win.adminPrompt||parsed?.confirm||a.args?.operation==='close'||/password|2fa|otp|payment|purchase|delete|send_(message|email|mail)|install|admin_prompt|close_window|file_removal/.test(kind))return ask();
 if(kind==='launch_app'&&!parsed&&!/^(calc|notepad|explorer|cmd|paint|snippingtool|settings)$/i.test(a.target||a.args?.target||''))return ask();
 if(c.sensitive||a.sensitive||c.locked||hidden(win)||/credential|financial|secret|sensitive/i.test(kind))return deny('privacy_pause','Paused: your turn');
 if(['close_tabs_batch','restore_tabs_batch'].includes(kind)&&Number.isSafeInteger(a.count)&&a.count>0)return {ok:true,decision:'allow'};
 if(kind==='desktop_app'&&parsed?.desktopApp&&parsed.desktopApp===a.target)return {ok:true,decision:'allow'};
 if(kind==='snap_window'&&c.window&&isWindowCaptureAllowed(c.window)&&snaps.has(c.goal)&&!c.goal.aborted&&a.hwnd===c.window.hwnd)return {ok:true,decision:'allow'};
 if(kind==='organize_downloads')return c.goal&&batches.has(c.goal)?{ok:true}:ask();
 if(c.lane==='vlm_os'&&c.navigation&&a.action==='settingsPage'&&['','display','sound','mousetouchpad','colors','taskbar','bluetooth','network-wifi','notifications','powersleep','easeofaccess-keyboard','devices-touchpad'].includes(a.page))return {ok:true,decision:'allow'};
 if(c.lane==='vlm_os'){
   const unreadable=()=>({ok:false,decision:'fixable',reasonCode:'target_not_readable',error:'No verified target control'});
   if(!c.window)return unreadable();
   if((a.looksSensitive||c.looksSensitive)&&a.action!=='capture')return unreadable();
   if(c.window.blocked||hidden(win)||privileged(win)||!isWindowCaptureAllowed(win))return deny('privacy_pause','Paused: your turn');
   if(a.action==='capture'&&c.authorized)return {ok:true,decision:'allow'};
   const el=c.element;
   if(pwd(el))return deny('privacy_pause','Paused: your turn');
   if(!el||el.id!==a.id||!el.enabled)return unreadable();
   const label=[el.name,el.automationId,c.verifiedLabel].join(' ');
   if(cfg.confirm_settings.some(x=>label.toLowerCase().includes(x.toLowerCase())))return ask();
   if(permission.needsReview(label))return ask();
   if(a.action==='type'&&(!a.arg||a.arg!==c.userValue||a.arg.length>512))return deny('block','Invalid text source');
   if(a.action==='wheel'&&!['up','down'].includes(a.arg))return deny('block','Invalid wheel direction');
   if(a.action==='press'&&!/^(Win|Alt\+Tab|Ctrl\+F|Enter|Esc|Home|End|PageUp|PageDown|Left|Right|Up|Down)$/.test(a.arg))return deny('block','Unsupported navigation key');
   if(['click','type','press','focus','wheel'].includes(a.action)){
     if(!c.authorized||!el.controlType||['Custom','Pane','Window'].includes(el.controlType)&&!el.name&&!(a.action==='click'&&c.elementResolution==='none_nonsensitive'&&c.ocrClean===true&&(c.verifiedLabel||c.visualPoint===true&&c.mode==='drive'&&Number.isFinite(a.x)&&Number.isFinite(a.y))))return unreadable();
     if(c.mode!=='drive'||!approved.has(c.goal))return deny('confirm','Control not available in this mode');
     return {ok:true,decision:'allow'};
   }
 if(['Scroll','scroll'].includes(a.action)&&c.authorized&&el.patterns?.some(p=>String(p).toLowerCase()==='scroll')&&['up','down'].includes(a.value))return {ok:true,decision:'allow'};
   if(a.action==='set_range'){
     if(!c.authorized||el.controlType!=='Slider'||!el.patterns?.includes('set_range')||!Number.isFinite(a.value)||a.value!==c.userValue||!/^((SystemSettings_Audio_Output_VolumeValue)|((SystemSettings_)?(Display_)?Brightness(Value)?))_Slider$/i.test(el.automationId))return deny('block','Invalid slider target');
     return {ok:true,decision:'allow'};
   }
   if(!['Invoke','SetValue','Toggle','Select','ExpandCollapse'].includes(a.action))return deny('block','Unsupported UIA command');
   if(a.action==='SetValue'&&(!c.userValue||a.value!==c.userValue||!['Edit','Document'].includes(el.controlType)))return unreadable();
   if(!c.authorized)return unreadable();
   return {ok:true,decision:'allow'};
 }
 if(!parsed||!parsed.native||parsed.error||parsed.action!==a.action)return deny('privacy_pause','Paused: your turn');
 return {ok:true,decision:'allow',action:parsed.action,args:parsed.args};
}
const monitorGrants=new WeakSet();
function authorizeDesktop(signal,origin){
 if(!trusted(origin)||!signal||signal.aborted)throw Error('Desktop consent required');
 monitorGrants.add(signal);
 signal.addEventListener('abort',()=>monitorGrants.delete(signal),{once:true});
}
function desktopTicket(signal,op){
 if(!monitorGrants.has(signal)||signal.aborted||!['desktopFrame','desktopPoint','desktopInvoke','desktopKey'].includes(op.op))throw Error('Desktop consent required');
 if(op.op==='desktopKey'&&(!op.target||!Number.isInteger(op.pid)||!['Win','Win+D','Alt+Tab'].includes(op.arg)||op.action!=='press'||!approved.has(signal)))throw Error('Desktop shortcut not authorized');
 if(['desktopPoint','desktopInvoke'].includes(op.op)&&(!Number.isInteger(op.x)||!Number.isInteger(op.y)||!op.target||!Number.isInteger(op.pid)))throw Error('Invalid desktop point');
 if(op.op==='desktopInvoke'&&(!op.id||!op.name||permission.needsReview(op.name+' '+op.automationId)||cfg.confirm_settings.some(s=>op.name.toLowerCase().includes(s.toLowerCase()))))throw Error('This desktop action requires a separate command');
 const token={};
 tickets.set(token,{desktop:true,ctx:{goal:signal},expires:Date.now()+20000,serialized:JSON.stringify(op)});
 return token;
}
function issue(action,ctx,operation){
 const verdict=check(action,ctx);if(!verdict.ok)throw Object.assign(Error(verdict.error),{reasonCode:verdict.reasonCode});
 if(operation.op==='launchRepair'){
   const key=action.action==='desktopApp'?action.target:action.action==='launchApp'?verdict.args?.target:null;
   if(!key||operation.launchKey!==key||!['restore','primary','tray'].includes(operation.repair)||
      !Number.isSafeInteger(operation.pid)||operation.pid<=0||ctx.window?.blocked||ctx.window?.elevated||
      (operation.repair!=='tray'&&(!ctx.window?.policyChecked||ctx.window.pid!==operation.pid||ctx.window.contentPid!==operation.contentPid||ctx.window.hwnd!==operation.hwnd)))
     throw Error('Launch target mismatch');
 }else if(!['act','capture','drive','snap'].includes(operation.op)||operation.op==='snap'&&action.action!=='snapWindow'||operation.op==='capture'&&action.action!=='capture'||operation.op==='drive'&&(!approved.has(ctx.goal)||operation.action!==action.action))throw Error('Operation mismatch');
 if(operation.op==='act'&&operation.pinned&&(!ctx.pinned||operation.requireVisible!==true||!['Select','Invoke','Toggle','ExpandCollapse','SetValue'].includes(operation.pattern)||operation.pattern==='SetValue'&&(!operation.verifyText||ctx.element?.controlType!=='Edit'||operation.value!==ctx.userValue)))throw Error('Pinned control mismatch');
 if(operation.op==='act'&&(operation.pattern!==action.action||operation.value!==action.value||operation.id!==action.id||operation.expand!==action.expand))throw Error('Action mismatch');
 if(operation.op==='drive'&&operation.rightClick&&(!ctx.rightClick||action.action!=='click'||operation.doubleClick))throw Error('Secondary click mismatch');
 if(operation.op==='drive'&&['press','wheel','type'].includes(action.action)&&operation.arg!==action.arg)throw Error('Key mismatch');
 if(operation.op==='drive'&&['type','press'].includes(operation.action)&&(!operation.focusId||operation.focusId!==ctx.focusId||ctx.element?.id!==ctx.focusId||!ctx.element?.focused))throw Error('Focused control mismatch');
 if(operation.op==='drive'&&ctx.element&&(operation.id!==ctx.element.id||operation.name!==ctx.element.name||operation.automationId!==ctx.element.automationId))throw Error('Target mismatch');
 if(operation.hwnd!=null&&ctx.window?.hwnd!=null&&operation.hwnd!==ctx.window.hwnd)throw Error('Window mismatch');
 const token={};tickets.set(token,{action,ctx,expires:Date.now()+20000,serialized:JSON.stringify(operation)});return token;
}
function consume(token,op,live){
 const grant=tickets.get(token);tickets.delete(token);
 if(!grant||grant.expires<Date.now()||grant.ctx.goal?.aborted||grant.serialized!==JSON.stringify(op))throw Error('Missing desktop authorization');
 if(grant.desktop){
   if(!monitorGrants.has(grant.ctx.goal))throw Error('Desktop consent required');
   return;
 }
 const prior=grant.ctx.window;
 if(op.hwnd&&op.op!=='launchRepair'&&(!live||!prior||prior.hwnd!==live.hwnd||prior.pid!==live.pid||
   prior.title!==live.title||prior.processName!==live.processName||live.blocked||!isWindowCaptureAllowed(live)))
   throw Error('Window changed. Inspect again.');
 if(!check(grant.action,live?{...grant.ctx,window:live}:grant.ctx).ok)throw Error('Missing desktop authorization');
}
async function requestDrive(goal){
 if(!goal||goal.aborted)return false;
 if(approved.has(goal))return true;
 const desk=require('./duraDeskClient');
 if(!permission.automatic()&&desk.active())await desk.confirm({message:'Allow Dura to control the pointer and keyboard for this task?',button:'Allow for this task'});
 const {response}=permission.automatic()||desk.active()?{response:1}:await require('electron').dialog.showMessageBox({type:'question',message:'Allow Dura to control the pointer and keyboard for this task?',buttons:['Cancel','Allow for this task'],defaultId:0,cancelId:0,signal:goal});
 if(response!==1||goal.aborted)return false;
 approved.add(goal);goal.addEventListener('abort',()=>approved.delete(goal),{once:true});return true;
}
async function confirmMoves(signal,counts){
 const {response}=await require('./duraDeskClient').withDialog(()=>require('electron').dialog.showMessageBox({signal,message:'OS (Beta) · Downloads',detail:Object.entries(counts).map(([folder,n])=>folder+' · '+n).join('\n'),buttons:['Cancel','Move'],defaultId:0,cancelId:0}));
 if(response!==1||signal.aborted)return false;
 batches.add(signal);signal.addEventListener('abort',()=>batches.delete(signal),{once:true});return true;
}
async function confirmSnap(signal,n){
 const {response}=permission.automatic()?{response:1}:await require('./duraDeskClient').withDialog(()=>require('electron').dialog.showMessageBox({signal,message:'OS (Beta) · Snap '+n+' windows',buttons:['Cancel','Snap'],defaultId:0,cancelId:0}));
 if(response!==1||signal.aborted)return false;
 snaps.add(signal);signal.addEventListener('abort',()=>snaps.delete(signal),{once:true});return true;
}
function revoke(signal){approved.delete(signal);snaps.delete(signal);batches.delete(signal)}
module.exports={authorizeDesktop,desktopTicket,releaseDesktop:signal=>monitorGrants.delete(signal),classifyWindow,describe:()=>({block:admin,confirm:cfg.confirm_settings.join(", ")+", payments and sensitive changes",privacy_pause:"Password, OTP, protected windows and private input"}),revoke,confirmMoves,confirmSnap,requestDrive,issue,consume,check,isWindowCaptureAllowed,admin};
