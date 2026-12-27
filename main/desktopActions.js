// Pure grammar. No network, provider or renderer dependencies.
const apps=new Map(Object.entries({calculator:'calc',calc:'calc',notepad:'notepad','file explorer':'explorer',explorer:'explorer',cmd:'cmd','command prompt':'cmd',paint:'paint','snipping tool':'snippingtool',snippingtool:'snippingtool',settings:'settings','windows settings':'settings'}));
function polite(raw){
 return raw.toLowerCase().trim().replace(/\s+/g,' ').replace(/[.!?]+$/,'')
 .replace(/^(?:(?:(?:hey )?dura|(?:can|could|would|will) you|please|go ahead and)[, ]+)+/,'')
 .replace(/(?:,? (?:for me|please))+$/,'').replace(/\b(?:volum|volme|volumn)\b/g,'volume').replace(/\bbrigh?tnes\b/g,'brightness');
}
function parse(raw){
 raw=polite(raw);
 const abs=raw.match(/^set (?:the |system )?volume (?:to )?(\d{1,3})(?:%| percent)?$/);
 if(abs)return +abs[1]<=100?{action:'adjustVolume',args:{level:+abs[1]}}:{error:'Choose volume from 0 to 100'};
 if(/^unmute(?: (?:the )?(?:volume|audio|sound))?$/.test(raw))return {action:'adjustVolume',args:{direction:'unmute'}};
 const amount=/ a lot$/.test(raw)?10:/ a little$/.test(raw)?2:5;
 const short=raw.replace(/ a (?:lot|little)$/,'').replace(/\b(?:the|my|system|screen|display) /g,'');
 const rel=short.match(/^(?:(?:turn )?(volume|brightness) (up|down)|(turn up|turn down|raise|increase|reduce|lower|decrease) (volume|brightness)|(?:make )?(?:it |volume )?(quieter|softer|louder|brighter|dimmer))$/);
 if(rel){
   const sign=/up|raise|increase|louder|brighter/.test(short)?1:-1;
   return /bright|dimmer/.test(short)?{action:'setBrightness',args:{delta:sign*amount*2}}:{action:'adjustVolume',args:{direction:sign>0?'up':'down',steps:amount}};
 }
 raw=raw.replace(/^skip(?: to)? (?:the )?next /,'next ').replace(/^skip (track|song)$/,'next $1').replace(/^resume music$/,'play music');

 const s=raw.toLowerCase().replace(/\s+/g,' ').trim().replace(/^(?:hey dura,? |dura,? )?(?:can you |could you )?(?:please )?/,'').replace(/[.!?]+$/,'').replace(/ please$/,'');
 const make=(action,args)=>({action,args});
 const extreme=s.match(/^(?:(?:turn |set )?(?:(?:the |my |system )?volume )?(?:all the way )(up|down)|(max(?:imum)?|min(?:imum)?) volume|(?:set |turn )?(?:the )?volume (?:to )?(max(?:imum)?|min(?:imum)?|100%?|0%?))$/);
 if(extreme)return make('adjustVolume',{level:/^(up|max|100)/.test(extreme[1]||extreme[2]||extreme[3])?100:0});
 let m=s.match(/^(?:(?:turn )?(?:the |my |system )?volume (up|down)|(raise|lower|increase|decrease|turn up|turn down) (?:the |my |system )?volume)(?: (?:by )?(\d{1,3})(?: steps?)?)?$/);
 if(m){
   const steps=Number(m[3]??5);
   if(steps<1||steps>100)return {error:'Choose 1 to 100 volume steps'};
   return make('adjustVolume',{direction:/up|raise|increase/.test(m[1]||m[2])?'up':'down',steps});
 }
 if(/^(?:mute|toggle mute)(?: (?:the |my |system )?(?:volume|audio|sound))?$/.test(s))return make('adjustVolume',{direction:'mute'});
 m=s.match(/^(?:set |change )?(?:the |my )?(?:screen |display )?brightness (?:to |at )?(-?\d+)(?:%| percent)?$/);
 if(m)return +m[1]>=0&&+m[1]<=100?make('setBrightness',{level:+m[1]}):{error:'Choose brightness from 0 to 100'};
 m=s.match(/^(?:media )?(play|pause|play\/pause|play pause|next|prev|previous)(?: (?:the )?(?:track|song|music|media))?$/);
 if(m)return make('mediaControl',{action:m[1].startsWith('prev')?'prev':m[1]==='next'?'next':'play_pause'});
 m=s.match(/^(?:open |show |go to )?(?:windows settings (?:for )?)?(sound|display|taskbar|bluetooth|wi-?fi|battery|apps)(?: settings)?$/);
 if(m&&m[1]!==s)return make('openWindowsSetting',{page:m[1].replace('-','')});
 m=s.match(/^(?:open|launch|start|run) (?:the )?(.+?)(?: on my (?:computer|pc))?$/);
 if(m){
   const target=m[1].replace(/\.exe$/,'');
   if(apps.has(target))return make('launchApp',{target:apps.get(target)});
   if(/^[a-z]:\\[^"*?<>|\r\n]+\.exe$/.test(m[1]))return {action:'launchApp',confirm:true};
 }
 m=s.match(/^(?:(?:switch|change) (?:the )?windows?|alt[+ -]tab|(minimize|maximize|close) (?:the |this |current |active )*window|minimize|maximize)$/);
 if(m){
   const operation=m[1]||(/^(minimize|maximize)$/.test(s)?s:'switch');
   return {action:'windowControl',args:{operation},confirm:operation==='close'};
 }
 return null;
}
function create({bridge,enabled,blur,run,native,telemetry,platform=process.platform}){
 async function dispatch(action,origin,signal){
   const span=telemetry?.begin(action.action,signal);
   const result=await perform(action,origin,signal,span);
   try{span?.finish(signal?.aborted?'cancelled':result.ok?'ok':result.decision?'blocked':'error')}catch{return {...result,ok:false,error:'Telemetry unavailable. Check the last action before retrying.'}}
   return result;
 }
 async function perform(action,origin,signal,span){
   try{
     const gate=require('./osGate');
     const first=gate.check(action,{origin});
     if(!first.ok&&first.decision!=='confirm')return first;
     if(!enabled())throw Error('Enable desktop control in Settings');
     signal?.throwIfAborted();
     if(action.action==='windowControl'&&native){blur?.();await new Promise(r=>setTimeout(r,120))}
     const needsWindow=action.action==='windowControl'||action.confirm;
     const info=needsWindow?await native?.inspect(signal):undefined;
     if(needsWindow&&(!info?.window||info.window.pid===process.pid))return {ok:false,error:'Choose a different target window.',reasonCode:'wrong_target_window'};
     const decision=gate.check(action,{origin,window:info?.window});
     if(!enabled())throw Error('Paused: your turn');
     signal?.throwIfAborted();
     if(!decision.ok){
       if(decision.decision!=='confirm'||!native)return decision;
       const cmd=require('./router').routeWithApproval(action.text,{origin})[0];
       if(!cmd.confirm)return decision;
       span?.dispatch();
       return await native.confirm(cmd,info,signal,bridge,enabled);
     }
     span?.dispatch();
     if(decision.action!=='windowControl'){
       const res=await bridge.perform(decision.action,decision.args,action.text,signal);
       if(!res.ok)return res;
       if(decision.action!=='adjustVolume'||!decision.args.steps)return action.viaSettings?{...res,detail:res.detail+' · used system controls instead of Settings'}:res;
       const {direction,steps}=decision.args;
       const prefix=(action.viaSettings?'Used system volume keys instead of Settings. ':'')+'Sent '+steps+' volume-'+direction+' keys';
       if(!bridge.volumeLevel)return res;
       const level=await bridge.volumeLevel(signal).catch(()=>null);
       return {...res,detail:prefix+(level==null?' · could not read back the level':' · volume '+level+'%'),level};
     }
     if(platform!=='win32')throw Error('Window control requires Windows');
     const {operation}=decision.args;
     const path=require('node:path');
     const exec=run||require('node:util').promisify(require('node:child_process').execFile);
     const file=path.join(process.env.SystemRoot||'C:/Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
     const {stdout}=await exec(file,['-NoProfile','-NonInteractive','-File',path.join(__dirname,'windowFast.ps1'),operation,String(process.pid),String(info?.window.hwnd||0)],{windowsHide:true,timeout:8000,signal}).catch(()=>{throw Error('Windows could not confirm the window change. Focus a regular desktop app and retry.')});
     if(stdout.trim()!=='OK')throw Error('Window change unconfirmed');
     return {ok:true,action:'windowControl',detail:{switch:'Switched window',minimize:'Minimized',maximize:'Maximized'}[operation]};
   }catch(e){return {ok:false,error:signal?.aborted?'Cancelled':e.message}}
 }
 async function snap(client,origin,signal){
   const gate=require('./osGate'),{screen}=require('electron');
   const candidates=(await client.request({op:'list'},signal)).windows.filter(w=>!w.blocked&&w.title&&/^(Notepad|CalculatorApp|Calculator|SystemSettings|ApplicationFrameHost|explorer)$/i.test(w.processName)&&!['Program Manager','Start'].includes(w.title)).slice(0,2);
   if(candidates.length!==2||!await gate.confirmSnap(signal,2))return 0;
   const box=screen.dipToScreenRect(null,screen.getPrimaryDisplay().workArea);
   let count=0;
   for(const [index,w] of candidates.entries()){
     signal.throwIfAborted();if(!enabled())break;
     const span=telemetry?.begin('snapWindow',signal);
     try{
       const {window}=await client.request({op:'tree',hwnd:w.hwnd},signal);
       if(window.title!==w.title||window.pid!==w.pid)throw Error('Window changed');
       span?.observed();
       const width=Math.floor(box.width/2);
       const op={op:'snap',hwnd:w.hwnd,title:w.title,pid:w.pid,x:box.x+index*width,y:box.y,width,height:box.height};
       const token=gate.issue({action:'snapWindow',hwnd:w.hwnd},{origin,goal:signal,window:{...window,hasPassword:false}},op);
       span?.dispatch();const result=await client.request(op,signal,token);
       if(result.dispatched){count++;span?.response();span?.finish('ok')}
     }catch{span?.finish('error');signal.throwIfAborted()}
   }
   return count;
 }
 return {dispatch,snap};
}
const commands=Object.fromEntries([...new Set(Array.from(parse.toString().matchAll(/(?:make\(|action:)'(\w+)'/g),m=>m[1]))].map(name=>[name,{description:name.replace(/[A-Z]/g,c=>' '+c.toLowerCase())}]));
module.exports={polite,parse,create,commands,apps:[...apps.keys()]};
