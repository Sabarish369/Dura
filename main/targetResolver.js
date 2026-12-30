const {execFile,spawn}=require('node:child_process');
const path=require('node:path'),fs=require('node:fs');
const {setTimeout:delay}=require('node:timers/promises');
const apps=require('../config/apps.json'),gate=require('./osGate');
const {scope}=require('./diagnostics');
const norm=x=>String(x||'').toLowerCase().replace(/\.exe$/,'');
const budgets=new WeakMap();
const safety=new Set(['privacy_window_blocked','privacy_unclassified_sensitive','password_element','otp_or_payment','elevated_window','secure_desktop','user_denied']);
function classify(stage,e={},fallback='other'){
 const errno=String(e.errno||e.code||'');
 const code=e.reasonCode||(/^(EACCES|EPERM)$/.test(errno)||/access (?:is )?denied/i.test(e.message)?'launch_denied':
   /^(ENOENT|ENOTDIR)$/.test(errno)||/package (?:missing|not found)/i.test(e.message)?'app_not_found':fallback);
 return {stage,code,reasonCode:code,safety:safety.has(code),retryable:['helper_start_failed','launch_window_timeout','window_not_matched','uia_timeout','uia_empty','wrong_target_window'].includes(code),
   errorName:/^[A-Za-z]{0,40}Error$/.test(e.name)?e.name:'Error',
   exitCode:Number.isInteger(e.exitCode)?e.exitCode:Number.isInteger(e.code)?e.code:undefined,
   errno:/^(?:E[A-Z0-9_]{1,24}|-?\d+)$/.test(errno)?errno:undefined};
}
function match(w,cfg,broad=false){
 if(w.pid===process.pid||['dura','dura desktop'].includes(norm(w.processName))||norm(w.contentProcess)==='dura')return;
 if(cfg.excludeProcesses?.includes(norm(w.contentProcess||w.processName)))return;
 if(w.visible===false||w.cloaked)return;
 const cls=cfg.classes?.includes(w.className);
 if(cfg.classRequired&&!cls)return;
 if(cfg.processes.some(p=>norm(p)===norm(w.contentProcess||w.processName)))return 'process';
 if(cfg.family&&norm(w.aumid).split('!')[0]===norm(cfg.family))return 'aumid';
 if(cls)return 'class';
 if(cfg.aumids?.some(id=>norm(id)===norm(w.aumid)))return 'aumid';
}
async function selected(client,w,signal){
 if(w.blocked||w.elevated)return w;
 if(!w.contentPid)throw Object.assign(Error('Missing target identity'),{reasonCode:'wrong_target_window'});
 const r=await client.request({op:'targets',hwnd:w.hwnd,pid:w.pid,contentPid:w.contentPid},signal);
 const live=r.windows.find(x=>x.policyChecked&&x.hwnd===w.hwnd&&x.pid===w.pid&&x.contentPid===w.contentPid&&
   x.processName===w.processName&&x.contentProcess===w.contentProcess&&x.className===w.className);
 if(!live)throw Object.assign(Error('Target changed'),{reasonCode:'wrong_target_window'});
 return live;
}
async function discover(cfg,signal){
 const methods=[];
 if(cfg.label==='Settings')methods.push({method:'uri',uri:'ms-settings:'});
 const classic={notepad:'notepad.exe',paint:'mspaint.exe',cmd:'cmd.exe','snipping tool':'SnippingTool.exe'};
 if(Object.hasOwn(classic,cfg.label.toLowerCase())){
   const file=path.join(process.env.SystemRoot,'System32',classic[cfg.label.toLowerCase()]);
   if(fs.existsSync(file))methods.push({method:'path',file,args:[]});
 }
 if(cfg.label==='Explorer')methods.push({method:'path',file:path.join(process.env.SystemRoot,'explorer.exe'),args:[]});
 const system=process.env.SystemRoot;
 const exe=path.join(system,'System32/WindowsPowerShell/v1.0/powershell.exe');
 const names=cfg.names.map(norm);
 let stdout;
 try{({stdout}=await require('./killSwitch').run(exe,['-NoProfile','-NonInteractive','-Command',
   '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps -ErrorAction Stop | Select-Object Name,AppID | ConvertTo-Json -Compress'],{windowsHide:true,timeout:8000,signal}));}catch(e){signal.throwIfAborted();if(methods.length)return methods;throw e}
 const rows=[JSON.parse(stdout||'[]')].flat().filter(r=>names.includes(norm(r.Name))&&/^[\w.!-]+$/.test(r.AppID)&&(!cfg.family||norm(r.AppID).split('!')[0]===norm(cfg.family)));
 if(rows.length===1)methods.push({method:'aumid',file:path.join(system,'explorer.exe'),args:['shell:AppsFolder\\'+rows[0].AppID]});
 // Search installed Start entries by exact name instead of typing into an arbitrary foreground app.
 if(cfg.family){
   if(rows.length===1&&cfg.uri)methods.push({method:'uri',uri:cfg.uri});
   return methods;
 }
 const root=path.join(process.env.ProgramData,'Microsoft','Windows','Start Menu','Programs');
 const files=await fs.promises.readdir(root,{recursive:true}).catch(()=>[]);
 const links=files.filter(f=>/\.lnk$/i.test(f)&&names.includes(norm(path.basename(f,'.lnk'))));
 if(links.length===1&&!cfg.family){
   const link=path.join(root,links[0]);
   const {stdout:target}=await require('./killSwitch').run(exe,['-NoProfile','-NonInteractive','-Command',
     '(New-Object -ComObject WScript.Shell).CreateShortcut($env:DURA_LINK).TargetPath'],{env:{...process.env,DURA_LINK:link},windowsHide:true,timeout:4000,signal}).catch(e=>{signal.throwIfAborted();if(!methods.length)throw e;return {stdout:''}});
   const file=target.trim();
   if(/^[A-Z]:\\.+\.exe$/i.test(file)&&cfg.processes.some(p=>norm(p)===norm(path.basename(file)))&&fs.existsSync(file))
     {
       methods.push({method:'start',file:link});
       if(!methods.some(m=>m.method==='path'))methods.push({method:'path',file,args:[]});
     }
 }
 return methods;
}
function launch(m,report){
 const desk=require('./duraDeskClient');
 if(desk.active()&&['start','path','uri','aumid'].includes(m.method)){
   const target=m.uri||m.args?.[0]||m.file;
   return desk.launch(target);
 }
 if(m.method==='uri')return require('electron').shell.openExternal(m.uri);
 if(m.method==='start')return require('electron').shell.openPath(m.file).then(err=>{if(err)throw Error(err)});
 return new Promise((resolve,reject)=>{
   const p=spawn(m.file,m.args,{stdio:'ignore',detached:true,windowsHide:false});
   p.once('error',reject);
   p.once('spawn',()=>{p.unref();resolve({pid:p.pid})});
   p.once('exit',exitCode=>report({stage:'launch',code:'launcher_exit',method:m.method,exitCode}));
 });
}
async function resolve(cmd,origin,signal,client,opts={}){
 const key=cmd.desktopApp||cmd.args?.target;
 const requestedAt=performance.now();
 const cfg=Object.hasOwn(apps,key)?apps[key]:null;
 const label=cfg?.label||'the app';
 const log=scope.getStore()?.log,run=log?.current;
 const budget=budgets.get(signal)||{left:16,attempts:0};
 budgets.set(signal,budget);
 const report=data=>{if(run&&log.current===run)log.append('target_stage',{...data,attempts:budget.attempts});opts.report?.({...data,attempts:budget.attempts})};
 const spend=()=>{if(!budget.left)return false;budget.left--;budget.attempts++;return true};
 const fail=(stage,code,e={})=>{
   const meta=classify(stage,{...e,name:e.name,reasonCode:code});
   if(['app_crashed','window_hidden_unrecoverable'].includes(code))meta.retryable=true;
   const msg=({launch_window_timeout:"I launched "+label+" but couldn't find its window.",app_not_found:"I couldn't find "+label+".",launch_denied:"Windows denied the launch.",helper_start_failed:"Windows helper couldn't start.",window_not_matched:"Couldn't identify one window for "+label+"."})[code]||'Window check failed ('+meta.errorName+').';
   if(meta.safety)Object.assign(meta,require('./diagnostics').privacy(e.window,code));
   const error=meta.safety?'Paused: your turn':msg+' ['+stage+' · '+code+']';
   report(meta);return {...meta,error,ok:false,handedBack:!meta.safety};
 };
 const check=()=>{signal.throwIfAborted();if(opts.enabled&&!opts.enabled())throw Object.assign(Error(),{reasonCode:'privacy_window_blocked'})};
 let stage='helper_start';
 try{
   check();
   if(!require('./router').trusted(origin)||cmd.origin!==origin)return fail(stage,'privacy_window_blocked');
   const start=Date.now();
   for(let n=0;;n++){
     try{
       const watch=new AbortController();
       const timer=setTimeout(()=>watch.abort(),Math.max(1,20000-(Date.now()-start)));
       try{await client.request({op:'clock'},AbortSignal.any([watch.signal,signal].filter(Boolean)));break}
       finally{clearTimeout(timer)}
     }
     catch(e){
       check();client.close();
       report({...classify(stage,e),code:'helper_start_failed',helper_start_ms:Date.now()-start});
       if(n>=3||Date.now()-start>=20000||!spend()){log?.helperState?.(run,false);return fail(stage,'helper_start_failed',e)}
       await delay([500,1500,3000][n]*(opts.backoffScale??1),null,{signal});
     }
   }
   log?.helperState?.(run,true);
   report({stage,code:'ready',helper_start_ms:Date.now()-start});
   stage='resolve_app';
   if(!cfg)return fail(stage,'app_not_found');
   const permitted=()=>gate.check(cmd.desktopApp?{action:'desktopApp',target:key,text:cmd.text}:cmd,{origin});
   if(!permitted().ok)return fail(stage,'privacy_window_blocked');
   const action=cmd.desktopApp?{action:'desktopApp',target:key,text:cmd.text}:cmd;
   return await require('./launch').launch({
     cfg,key,action,origin,client,signal,opts:{...opts,requestedAt},report,spend,check,fail,match,
     bind:opts.bind,discover:opts.discover||discover,launch:opts.launch||launch
   });
 }catch(e){
   signal.throwIfAborted();
   return fail(stage,classify(stage,e,stage==='helper_start'?'helper_start_failed':'launch_denied').code,e);
 }
}
function beginSensing(signal){
 if(!budgets.has(signal))budgets.set(signal,{left:16,attempts:0});
}
const observations=new WeakMap();
function spendSense(signal){
 const b=budgets.get(signal);
 const count=observations.get(signal)||0;
 if(!b||count>=64)return false;
 observations.set(signal,count+1);return true;
}
module.exports={launch,beginSensing,spendSense,selected,resolve,match,classify,discover};
