const fs=require('fs'),path=require('path'),{createHash}=require('crypto');
const settings=/^(?:turn (?:on|off)|enable|disable) (?:the )?(night light|task view)(?: in taskbar settings)?[.!]?$/i;
function describe(cmd,index){
 const text=cmd.text||'',target=cmd.params?.desired?cmd.params.label.toLowerCase():text.match(settings)?.[1]?.toLowerCase();
 const safeTarget=['task view','night light'].includes(target)?target:null;
 const typing=/\b(type|write|enter|paste)\b/i.test(text);
 const calc=cmd.args?.target==='calc';
 const action=typing?{type:'type',length:text.length,hash:createHash('sha256').update(text).digest('hex')}:{type:safeTarget?'Toggle':calc?'launchApp':'other',target:safeTarget};
 const postcondition=safeTarget?{kind:'toggle_state',target,state:/\b(on|enable)\b/i.test(text)?'On':'Off'}:calc?{kind:'window_exists',target:'Calculator'}:null;
 return {id:index+1,action,precondition:safeTarget?{kind:'element_enabled',target}:null,postcondition,status:'pending',idempotent:!!safeTarget};
}
function store(root){
 const file=path.join(root,'os_goals.json');
 const save=data=>{fs.writeFileSync(file+'.tmp',JSON.stringify(data));fs.renameSync(file+'.tmp',file)};
 function begin(goal,commands){
   const data={lane:'os',goalId:goal.id,mode:commands[0].mode||'background',playbookId:commands[0].skill,steps:commands.map(describe)};
   save(data);return (i,status)=>{data.steps[i].status=status;save(data)};
 }
 async function resume(observe,retry){
   if(!fs.existsSync(file))throw Error('No saved desktop goal');
   const data=JSON.parse(fs.readFileSync(file,'utf8'));
   for(const s of data.steps){
     if(s.status==='skipped_satisfied')s.status='done';
     const state=await observe(s);
     if(state.satisfied)s.status=s.status==='in_flight'?'done':'skipped_satisfied';
     else if(s.action.type==='type'||data.mode!=='background')s.status='needs_replan';
     else if(!s.idempotent)s.status='needs_confirm';
     else if(state.ready===false||s.retried)s.status='needs_replan';
     else{
       s.status='in_flight';s.retried=true;save(data);
       await retry(s);s.status=(await observe(s)).satisfied?'done':'failed';
     }
     save(data);
     if(!['done','skipped_satisfied'].includes(s.status))break;
   }
   return data;
 }
 return {file,begin,resume};
}
module.exports={store};