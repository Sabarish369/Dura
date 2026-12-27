const DEFAULT='Ctrl+Alt+Shift+D';
const {spawn,execFile}=require('node:child_process');
let current;
function create({shortcuts,key=DEFAULT,stop,emit,release=()=>{},clearOverlay=()=>{}}){
 const children=new Set(),streams=new Set(),jobs=new Map();
 let registered=false;
 function assign(child,group){
   if(process.platform!=='win32'||!child.pid)return;
   let job=jobs.get(group);
   if(!job){
     job=spawn(require('node:path').join(__dirname,'DuraGuard.exe'),['--job'],{windowsHide:true,stdio:['pipe','pipe','ignore']});
     jobs.set(group,job);
     const remove=()=>{if(jobs.get(group)===job)jobs.delete(group)};
     job.once('exit',remove);job.on('error',remove);job.stdin.on('error',remove);
     job.stdout.on('data',()=>console.warn('Process isolation unavailable'));
   }
   if(job.stdin.writable)job.stdin.write(child.pid+'\n');
 }
 function track(child,{persistent=false}={}){
   assign(child,persistent?'guard':'task');
   if(!persistent)children.add(child);
   const remove=()=>children.delete(child);
   child.once('exit',remove);child.once('error',remove);return child;
 }
 function closeGroup(group){const job=jobs.get(group);jobs.delete(group);if(job&&!job.killed)job.kill()}
 function stream(controller){streams.add(controller);return ()=>streams.delete(controller)}
 function trigger(){
   let failed=false;
   const run=fn=>{try{fn()}catch{failed=true}};
   for(const c of streams)run(()=>c.abort());
   streams.clear();
   run(stop);run(()=>closeGroup('task'));
   for(const child of children)run(()=>{if(child.exitCode===null&&!child.killed&&!child.kill('SIGKILL'))failed=true});
   for(const task of [release,clearOverlay])run(task);
   emit('emergencyStop','Stopped');
   if(failed)emit('problem','Check the last desktop action. Stop could not be verified.');
 }
 if(/^Alt\+D$/i.test(key))key=DEFAULT;
 function register(){
   if(registered)return true;
   try{registered=shortcuts.register(key,trigger)}catch{registered=false}
   return registered;
 }
 current={key,track,stream,trigger,register,dispose(){
   if(registered)shortcuts.unregister(key);
   for(const group of jobs.keys())closeGroup(group);
   if(current===this)current=null;
 }};
 return current;
}
function track(child){return current?.track(child)||child}
function run(file,args,opts){
 return new Promise((resolve,reject)=>track(execFile(file,args,opts,(error,stdout,stderr)=>error?reject(error):resolve({stdout,stderr}))));
}
module.exports={create,DEFAULT,track,run};
