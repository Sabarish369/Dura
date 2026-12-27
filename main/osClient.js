const {spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs'),readline=require('node:readline');
const {now,handshake}=require('./osTelemetry');
function client(kill,onTakeover=()=>{}){
 let child,waiter,offset,tail=Promise.resolve();
 function close(){
   const p=child;child=null;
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
     waiter={resolve:v=>finish(resolve,v),reject:e=>finish(reject,e)};
     signal?.addEventListener('abort',abort,{once:true});
     if(op)p.stdin.write(JSON.stringify(op)+'\n');
   });
 }
 async function call(op,signal,token){
   signal?.throwIfAborted();
   if(child?.killed)child=null;
   if(!child){
     const file=path.join(__dirname,'../os_helper/DuraUIA.exe');
     if(!fs.existsSync(file))throw Object.assign(Error('Helper missing'),{errno:'ENOENT'});
     const p=child=kill.track(spawn(file,[],{windowsHide:true,stdio:['pipe','pipe','ignore']}));
     const fail=err=>{if(p===child){child=null;waiter?.reject(Object.assign(Error('Helper stopped'),{exitCode:typeof err==='number'?err:undefined,errno:err?.code}))}};
     p.on('error',fail);p.once('exit',fail);p.stdin.on('error',fail);
     readline.createInterface({input:p.stdout}).on('line',line=>{
       if(child!==p||p.killed||!waiter)return;
       try{const data=JSON.parse(line);if(data.type==='takeover'){onTakeover();return}if(data.ok)waiter.resolve(data);else waiter.reject(Object.assign(Error(data.error),{reasonCode:Object.hasOwn(require('./diagnostics').advice,data.reasonCode)?data.reasonCode:undefined}))}catch{close()}
     });
     await receive(p,signal);
     const samples=[];
     for(let i=0;i<5;i++){
       const sent=now(),r=await receive(p,signal,{op:'clock'});
       samples.push({sent,received:now(),qpc:r.qpc,frequency:r.result.frequency});
     }
     offset=handshake(samples.sort((a,b)=>(a.received-a.sent)-(b.received-b.sent))[0]);
   }
   if(!['targets','list','tree','visible','matches','clock','point'].includes(op.op))require('./osGate').consume(token,op);
   const r=await receive(child,signal,op);return {...r.result,at:offset(r.qpc)};
 }
 return {request(op,signal,token){const result=tail.then(()=>call(op,signal,token));tail=result.catch(()=>{});return result},close,get pid(){return child?.pid}};
}
module.exports={client};