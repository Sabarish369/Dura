const message="I got stuck and couldn't take an action. Check the run log.";
class LoopGuard{
 constructor(config=require('../config/loop_guard.json'),record=()=>{}){
 this.config=config;this.patterns=config.patterns.map(x=>new RegExp(x,'iu'));this.record=record;this.states=new Map();
 }
 state(id){if(!this.states.has(id)){if(this.states.size>=32)this.states.delete(this.states.keys().next().value);this.states.set(id,{n:0,reminders:0,forced:0})}return this.states.get(id)}
 kill(){this.states.clear()}
 recordToolCall(id){const s=this.state(id);s.n=s.forced=s.reminders=0;this.record({guardType:'reset',streak:0})}
 evaluateTurn(id,{text='',hasToolCall,goalIncomplete,lane,capabilitiesHint='',refusal,forced}){
 const s=this.state(id);
 const decide=(action,guardType=action)=>{
 this.record({guardType,streak:s.n,reminders:s.reminders,lane});
 return {action,narrationStreak:s.n,message,nudge:(this.config.nudgeText||'Call the appropriate tool now.')+' '+capabilitiesHint};
 };
 if(hasToolCall){this.recordToolCall(id);return {action:'allow'}}
 if(!forced&&(!text.trim()||!goalIncomplete&&!this.patterns.some(p=>p.test(text))))return decide('allow');
 s.n++;if(forced)s.forced++;
 this.record({guardType:'narration_detected',streak:s.n,lane});
 if(s.n>=(this.config.stopThreshold||4)||s.forced>=(this.config.maxForcedTurns||2)||s.reminders>=(this.config.maxCombinedRemindersPerGoal||3))return decide('stop','stalled');
 if(refusal){s.reminders++;return decide('refusal','refusal_intercepted')}
 if(s.n<(this.config.nudgeThreshold||2))return decide('allow');
 if(s.n<(this.config.forceToolThreshold||3)){s.reminders++;return decide('nudge')}
 return decide('force_tool_mode','forced_tool_mode');
 }
}
module.exports={LoopGuard,message};