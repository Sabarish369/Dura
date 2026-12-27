const {LoopGuard,message}=require('./loopGuard');
const {action}=require('../renderer/actionIntent');
function monitor(queue,emit,caps,log){
 const guard=new LoopGuard(undefined,e=>log?.append('guard_event',e));
 function stall(g){
   if(queue.pending()!==g)return;
   log?.append('goal_event',{status:'stalled_narration',reason:message});log?.append('ui_status',{status:'Paused: your turn'});log?.endRun('stalled');
   queue.block(g,message);g.status='stalled_narration';g.controller.abort();
   emit('osStatus','Paused: your turn');
 }
 function turn(g,text,call,forced=false,refusal=false,model){
   const area=/\bdoc(?:ument)?s?\b/i.test(g.instruction)?'docs':'browser';
   log?.turn(text,!!call,model);
   const d=guard.evaluateTurn(g.id,{lane:'browser',text,hasToolCall:!!call,forced,refusal,
     goalIncomplete:!!queue.remaining(g)||action(g.instruction)||!!g.stepCount||refusal,
     capabilitiesHint:guard.state(g.id).n===1?caps.list(area):''});
   if(d.action==='stop')stall(g);
   return d;
 }
 async function plan(g,input,choose){
   let forced=!!input.forceTools;
   for(;;){
     const result=await choose(input);
     if(queue.pending()!==g||g.controller.signal.aborted)throw Error('Cancelled');
     const text=result?.reply||'',call=result?.name;
     const d=turn(g,text,call,forced,false,'rest');
     if(d.action==='stop')throw Error(message);
     if(call||!guard.state(g.id).n)return result;
     forced=d.action==='force_tool_mode';
     input={...input,image:undefined,feedback:{...input.feedback,userMemory:undefined},forceTools:forced,correction:d.action==='nudge'?d.nudge:''};
   }
 }
 return {turn,plan,kill(){guard.kill()},guard};
}
module.exports={monitor};