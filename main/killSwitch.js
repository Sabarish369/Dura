const DEFAULT='Ctrl+Alt+Shift+D';
function create({shortcuts,key=DEFAULT,stop,emit,release=()=>{},clearOverlay=()=>{}}){
 const children=new Set(),streams=new Set();
 let registered=false;
 function track(child){children.add(child);child.once('exit',()=>children.delete(child));child.once('error',()=>children.delete(child));return child}
 function stream(controller){streams.add(controller);return ()=>streams.delete(controller)}
 function trigger(){
   let failed=false;
   const run=fn=>{try{fn()}catch{failed=true}};
   for(const child of children)run(()=>{if(child.kill('SIGKILL')===false&&child.exitCode==null)failed=true});
   for(const c of streams)run(()=>c.abort());
   streams.clear();
   for(const task of [stop,release,clearOverlay])run(task);
   emit('emergencyStop','Stopped');
   if(failed)emit('problem','Check the last desktop action. Stop could not be verified.');
 }
 if(/^Alt\+D$/i.test(key))key=DEFAULT;
 function register(){
   if(registered)return true;
   try{registered=shortcuts.register(key,trigger)}catch{registered=false}
   return registered;
 }
 return {key,track,stream,trigger,register,dispose(){if(registered)shortcuts.unregister(key);registered=false}};
}
module.exports={create,DEFAULT};