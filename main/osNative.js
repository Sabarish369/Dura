const {spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs/promises');
const gate=require('./osGate');
const file=path.join(__dirname,'DuraGuard.exe');
function create(kill){
 function call(op,input,signal){
   signal?.throwIfAborted();
   return new Promise((resolve,reject)=>{
     const child=kill.track(spawn(file,[op],{windowsHide:true,signal,timeout:op==='--confirm'?12500:3500}));
     let data='';
     child.stdin.on('error',()=>{});
     child.stdout.on('data',chunk=>data+=chunk);
     child.once('error',()=>reject(Error('Windows guard unavailable')));
     child.once('close',code=>code===0&&data.trim()!=='FAILED'?resolve(data.trim()):reject(Error('Windows could not verify the target')));
     child.stdin.end((input||'')+'\n');
   });
 }
 async function inspect(signal){
   const raw=await call('--inspect','',signal);
   let window;try{window=JSON.parse(raw)}catch{throw Error('Windows guard unavailable')}
   if(window?.elevated!==false)throw Error(window?.elevated?gate.admin:'Paused: your turn');
   return {window,raw};
 }
 async function confirm(cmd,info,signal,bridge,enabled){
   const window=info.window;
   const decision=gate.check(cmd,{window,origin:cmd.origin});
   if(decision.decision!=='confirm')throw Error(decision.error||'Invalid request');
   const close=cmd.action==='windowControl'&&cmd.args?.operation==='close';
   let target,stat;
   if(close){
     if(!window.title||window.pid===process.pid||!window.hwnd)throw Error('Focus the window you want to close');
     target='Close '+window.processName+' (PID '+window.pid+') — '+window.title;
   }else{
     if(cmd.action!=='launchApp'||!cmd.confirm)throw Error('Paused: your turn');
     target=cmd.text.match(/[a-z]:\\[^:*?"<>|\r\n]+\.exe(?=[.!?]?$)/i)?.[0];
     if(!target||path.normalize(target)!==target||(await fs.realpath(target)).toLowerCase()!==target.toLowerCase())throw Error('Choose a regular local executable');
     stat=await fs.stat(target);if(!stat.isFile())throw Error('Choose a regular local executable');
   }
   if(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(target))throw Error('Cannot display target safely');
   if(await require('./duraDeskClient').withDialog(()=>call('--confirm',close?target:'Launch '+target,signal))!=='CONFIRMED')throw Error('Confirmation cancelled or expired');
   signal.throwIfAborted();
   if(!enabled())throw Error('Paused: your turn');
   if(close){
     if(await call('--close',info.raw,signal)!=='OK')throw Error('Window changed. Close cancelled.');
     const desk=require('./duraDeskClient');
     if(desk.managed())await require('./desktopWorkflow').readBack(async()=>{
       const list=await desk.execute({action:'list_windows'});
       return !list.some(w=>w.hwnd===window.hwnd&&w.pid===window.pid);
     },signal);
     return {ok:true,action:'windowControl',detail:'Window closed'};
   }
   const now=await fs.stat(target);
   if(now.ino!==stat.ino||now.mtimeMs!==stat.mtimeMs||now.size!==stat.size)throw Error('Executable changed. Launch cancelled.');
   const again=await inspect(signal);
   if(again.window.elevated)throw Error(gate.admin);
   return bridge.perform('launchApp',{target},target,signal);
 }
 return {inspect,confirm};
}
module.exports={create};