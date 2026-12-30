const {spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs'),readline=require('node:readline');
const {now,handshake}=require('./osTelemetry');
function client(kill,onTakeover=()=>{},helper=path.join(__dirname,'../os_helper/DuraUIA.exe')){
 let child,waiter,offset,reader,sequence=0,tail=Promise.resolve();
 function close(){
   const p=child;child=null;reader?.close();reader=null;
   if(p&&!p.killed)p.kill('SIGKILL');
   waiter?.reject(Error('Windows helper stopped'));
 }
 function receive(p,signal,op){
   return new Promise((resolve,reject)=>{
     const abort=()=>close();
     const timer=setTimeout(()=>{if(op?.op==='tree')finish(resolve,{result:{nodes:[],truncated:true,line:'(truncated)',reasonCode:'uia_timeout'},qpc:0});
       else finish(reject,Error('UIA timed out. Check the target before retrying.'));
       close()},op?.op==='tree'?Math.min(1500,op.timeoutMs||1500):12000);
     const finish=(done,v)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);waiter=null;done(v)};
     const requestId=op?++sequence:0;
     waiter={requestId,resolve:v=>finish(resolve,v),reject:e=>finish(reject,e)};
     signal?.addEventListener('abort',abort,{once:true});
     if(signal?.aborted)return abort();
     try{if(op)p.stdin.write(JSON.stringify({...op,requestId})+'\n')}catch(e){finish(reject,e);close()}
   });
 }
 async function call(op,signal,token){
   signal?.throwIfAborted();
   if(child?.killed)child=null;
   if(!child){
     const file=helper;
     if(!fs.existsSync(file))throw Object.assign(Error('Helper missing'),{errno:'ENOENT'});
     const p=child=kill.track(spawn(file,[],{windowsHide:true,stdio:['pipe','pipe','ignore']}));
     const fail=err=>{if(p===child){child=null;reader?.close();reader=null;waiter?.reject(Object.assign(Error('Helper stopped'),{exitCode:typeof err==='number'?err:undefined,errno:err?.code}))}};
     p.on('error',fail);p.once('exit',fail);p.stdin.on('error',fail);
     p.stdout.on('error',fail);
     reader=readline.createInterface({input:p.stdout});
     reader.once('close',fail);
     reader.on('line',line=>{
       if(child!==p||p.killed)return;
       try{const data=JSON.parse(line);if(data.type==='takeover'){onTakeover();return}if(!waiter||data.id!==waiter.requestId)return;if(data.ok)waiter.resolve(data);else waiter.reject(Object.assign(Error(data.error),{reasonCode:Object.hasOwn(require('./diagnostics').advice,data.reasonCode)?data.reasonCode:undefined}))}catch{close()}
     });
     await receive(p,signal);
     const samples=[];
     for(let i=0;i<5;i++){
       const sent=now(),r=await receive(p,signal,{op:'clock'});
       samples.push({sent,received:now(),qpc:r.qpc,frequency:r.result.frequency});
     }
     offset=handshake(samples.sort((a,b)=>(a.received-a.sent)-(b.received-b.sent))[0]);
   }
   signal?.throwIfAborted();
   if(!['targets','list','tree','visible','visibleBatch','matches','clock','point'].includes(op.op)){
     let live;
     if(op.hwnd&&op.op!=='launchRepair'){
       const reply=await receive(child,signal,{op:'validate',hwnd:op.hwnd});
       live={...reply.result.window,contentProcess:reply.result.contentProcess};
     }
     signal?.throwIfAborted();
     require('./osGate').consume(token,op,live);
   }
   const r=await receive(child,signal,op);return {...r.result,at:offset(r.qpc)};
 }
 function fork(){
   const streaming=path.join(__dirname,'../os_helper-live/DuraUIA.exe');
   return client(kill,onTakeover,fs.existsSync(streaming)?streaming:helper);
 }
 return {fork,request(op,signal,token){const result=tail.then(()=>call(op,signal,token));tail=result.catch(()=>{});return result},close,get pid(){return child?.pid}};
}
module.exports={client};