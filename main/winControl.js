const {dialog}=require('electron');
const {execFile}=require('child_process');
const fs=require('fs'),path=require('path');
const packages=new Set(['Brave.Brave']);
const keyNames={Enter:'{ENTER}',Escape:'{ESC}',Tab:'{TAB}',ArrowUp:'{UP}',ArrowDown:'{DOWN}',ArrowLeft:'{LEFT}',ArrowRight:'{RIGHT}',Space:' '};
function run(file,args,env={},signal){
 return new Promise((resolve,reject)=>require('./killSwitch').track(execFile(file,args,{windowsHide:true,signal,timeout:60000,env:{...process.env,...env}},err=>err?reject(Error('Windows action failed · '+(err.code||'unavailable'))):resolve('Done'))));
}
function powershell(script,env,signal){
 const exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 return run(exe,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; "+script],env,signal);
}
module.exports=class WinControl{
 constructor(windowSource,queue,guard,os){
   this.window=typeof windowSource==='function'?windowSource:()=>windowSource;
   Object.assign(this,{queue,guard,os});
 }
 async perform(name,args={}){
   const win=this.window();
   if(!win||win.isDestroyed())throw Error('Dura window is closed');
   args=args||{};
   if(process.platform!=='win32')throw Error('Windows only');
   if(this.prompting||this.guard.locked)throw Error('Action paused');
   if(name==='sendKeys'){
     if(!this.os.allowed||!this.os.status().access)throw Error('ACCESSIBILITY_PERMISSION_REQUIRED');
     if(!Object.hasOwn(keyNames,args.keys))throw Error('Use one named navigation key');
     if(win.isFocused()||this.guard.native)throw Error('Focus the intended dialog');
     return powershell("(New-Object -ComObject WScript.Shell).SendKeys($env:DURA_KEY)",{DURA_KEY:keyNames[args.keys]},this.queue.pending()?.controller.signal);
   }
   const install=name==='wingetInstall';
   if(!install&&name!=='openFile')throw Error('Unknown action');
   const target=install?args.packageId:args.filePath||this.queue.lastCompleted;
   if(install&&!packages.has(target))throw Error('Package not approved');
   const verify=()=>{
     if(install)return;
     const record=this.queue.files.get(target);
     if(!record||!/\.(exe|msi|pdf|txt|png|jpe?g|zip)$/i.test(target))throw Error('Choose a completed Dura download');
     const stat=fs.lstatSync(target);
     if(!stat.isFile()||stat.size!==record.size||stat.mtimeMs!==record.mtimeMs||stat.ino!==record.ino)throw Error('Download changed');
   };
   verify();
   this.prompting=true;this.os.confirming=true;
   const token=this.queue.currentGoal;
   try{
     const autoOpen=require('./osPermissions').full()&&!install&&/\.(pdf|txt|png|jpe?g|zip)$/i.test(target);
     const {response}=autoOpen?{response:1}:await dialog.showMessageBox(win,{
       type:'warning',title:'Dura Desktop',message:install?'Install this package with WinGet?':'Open this downloaded file?',
       detail:target+'\n\n'+(install?'This starts silent installation and accepts package and source agreements.':'Only open files from a source you trust. Installers can change your computer.'),
       buttons:['Cancel',install?'Install':'Open'],defaultId:0,cancelId:0,noLink:true
     });
     if(win.isDestroyed()||response!==1||this.guard.locked||this.queue.currentGoal!==token||token?.status==='CANCELLED')throw Error('Cancelled by user. Do not retry.');
     verify();
     if(install)return await run(path.join(process.env.LOCALAPPDATA,'Microsoft','WindowsApps','winget.exe'),['install','--exact','--id',target,'--source','winget','--silent','--accept-package-agreements','--accept-source-agreements'],{},token?.controller.signal);
     return await powershell('Start-Process -FilePath $env:DURA_DOWNLOAD',{DURA_DOWNLOAD:target},token?.controller.signal);
   }finally{this.prompting=false;this.os.confirming=false}
 }
};
