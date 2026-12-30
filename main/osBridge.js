const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const fs=require('node:fs/promises');
const path=require('node:path').win32;
const {shell}=require('electron');

const pages={taskbar:'taskbar',sound:'sound',display:'display',bluetooth:'bluetooth',wifi:'network-wifi',battery:'powersleep',apps:'appsfeatures',default:''};
const names=['adjustVolume','setBrightness','openWindowsSetting','launchApp','mediaControl'];
const root=process.env.SystemRoot||'C:\\Windows';
const system=path.join(root,'System32');
const powershell=path.join(system,'WindowsPowerShell','v1.0','powershell.exe');
const programs={calc:'calc.exe',notepad:'notepad.exe',explorer:'explorer.exe',cmd:'cmd.exe',paint:'mspaint.exe',snippingtool:'SnippingTool.exe'};
function pick(map,key){
 if(typeof key!=='string'||!Object.hasOwn(map,key))throw Error('Unsupported Windows option');
 return map[key];
}
const nativeRun=require('./killSwitch').run;
function bridge({enabled,platform=process.platform,run=nativeRun,desktop=shell,files=fs}){
 const ps=(script,signal)=>run(powershell,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';"+script],{windowsHide:true,signal,timeout:12000,maxBuffer:65536});
 async function keys(code,count,signal){
   if(run===nativeRun){
     const {stdout}=await run(path.join(__dirname,'DuraGuard.exe'),['--volume','key:'+code+':'+count],{windowsHide:true,timeout:8000,signal});
     if(stdout.trim()!=='OK')throw Error('Windows could not dispatch media keys');
     return;
   }
   try{await ps('$keys=New-Object -ComObject WScript.Shell;for($i=0;$i -lt '+count+';$i++){$keys.SendKeys([char]'+code+');Start-Sleep -Milliseconds 45}',signal)}
   catch{throw Error('Windows could not send the media keys. Check the current setting before retrying.')}
 }
 async function perform(action,args={},instruction='',signal){
   signal?.throwIfAborted();
   if(platform!=='win32')throw Error('Beta OS tools require Windows');
   if(!enabled())throw Error('ACCESSIBILITY_PERMISSION_REQUIRED');
   let detail;
   switch(action){
     case 'adjustVolume':{
       if((run===nativeRun&&args.direction==='mute'&&!/toggle mute/i.test(instruction))||args.direction==='unmute'||Number.isInteger(args.level)&&args.level>=0&&args.level<=100){
         const {stdout}=await run(path.join(__dirname,'DuraGuard.exe'),['--volume',String(args.level??args.direction)],{windowsHide:true,timeout:4000,signal});
         if(stdout.trim()!=='OK')throw Error('Windows could not verify the volume level');
         detail=args.direction==='mute'?'Muted':args.direction==='unmute'?'Unmuted':'Volume '+args.level+'%';break;
       }
       const {direction,steps=5}=args;
       const code=pick({up:175,down:174,mute:173},direction);
       if(!Number.isSafeInteger(steps)||steps<1||steps>100)throw Error('Choose 1 to 100 volume steps');
       await keys(code,direction==='mute'?1:steps,signal);
       detail=direction==='mute'?'Mute key sent':'Volume '+(direction==='up'?'+':'−')+steps;
       break;
     }
     case 'mediaControl':{
       await keys(pick({play_pause:179,next:176,prev:177},args.action),1,signal);
       detail=pick({play_pause:'Play / pause',next:'Next track',prev:'Previous track'},args.action);
       break;
     }
     case 'setBrightness':{
       if(Number.isInteger(args.delta)&&Math.abs(args.delta)<=20){
         const read=await ps('(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightness | Where-Object Active | Select-Object -First 1).CurrentBrightness',signal);
         if(!/^\d+$/.test(read.stdout.trim()))throw Error('Windows could not read brightness');
         args={level:Number(read.stdout)+args.delta};
       }
       if(!Number.isFinite(args.level))throw Error('Supply a numeric brightness level');
       const level=Math.max(0,Math.min(100,Math.round(args.level)));
       try{
         const {stdout}=await ps('$m=Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods | Where-Object Active | Select-Object -First 1;if(!$m){throw "No supported display"};$r=$m.WmiSetBrightness(1,[byte]'+level+');if($r.ReturnValue -ne 0){throw "Brightness failed"};Start-Sleep -Milliseconds 450;$read=Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightness | Where-Object {$_.Active -and $_.InstanceName -eq $m.InstanceName} | Select-Object -First 1;if(!$read -or $read.CurrentBrightness -ne '+level+'){throw "Readback mismatch"};Write-Output "OK"',signal);
         if(stdout.trim()!=='OK')throw Error();
       }catch{throw Error('Windows could not confirm brightness through WMI. External monitors often lack WMI brightness support.')}
       detail='Brightness '+level+'%';break;
     }
     case 'openWindowsSetting':{
       const page=args.page??'default';
       const uri='ms-settings:'+pick(pages,page);
       if(require('./duraDeskClient').active())await require('./duraDeskClient').launch(uri);
       else await desktop.openExternal(uri);
       detail='Settings'+(page==='default'?'':' · '+page);break;
     }
     case 'launchApp':{
       const target=typeof args.target==='string'?args.target.trim():'';
       const name=target.toLowerCase().replace(/\.exe$/,'');
       if(name==='settings'){await desktop.openExternal('ms-settings:');detail='Settings';break}
       let file;
       if(Object.hasOwn(programs,name))file=path.join(name==='explorer'?root:system,programs[name]);
       else{
         if(!/^[a-z]:\\[^:*?"<>|\x00-\x1f]+\.exe$/i.test(target)||path.normalize(target)!==target||!instruction.toLowerCase().includes(target.toLowerCase()))throw Error('Provide an exact local .exe path in your request, without arguments');
         file=await files.realpath(target);
         if(file.toLowerCase()!==target.toLowerCase()||!(await files.stat(file)).isFile())throw Error('Choose a regular local executable file');
       }
       if(!enabled())throw Error('ACCESSIBILITY_PERMISSION_REQUIRED');
       signal?.throwIfAborted();
       const error=require('./duraDeskClient').active()?await require('./duraDeskClient').launch(file).then(()=>null):await desktop.openPath(file);
       if(error)throw Error('Windows could not open '+path.basename(file));
       detail='Opened '+path.basename(file);break;
     }
     default:throw Error('Unknown Windows tool');
   }
   return {ok:true,action,detail};
 }
 return {perform,async volumeLevel(signal){
   const {stdout}=await run(path.join(__dirname,'DuraGuard.exe'),['--volume','read'],{windowsHide:true,timeout:2500,signal});
   return /^(?:100|[0-9]{1,2})$/.test(stdout.trim())?Number(stdout):null;
 }};
}
module.exports={bridge,names};
