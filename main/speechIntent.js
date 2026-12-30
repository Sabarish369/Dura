// Local, turn-scoped filter for continuous listening. It grants no action permissions.
const command=/^(?:open|launch|start|run|show|list|find|search|look up|research|compare|visit|go to|navigate|click|double click|press|select|highlight|point to|scroll|type|write|enter|paste|copy|edit|create|draft|prepare|compose|send|message|reply|read|check|summarize|summarise|translate|explain|calculate|compute|convert|set|change|turn|toggle|mute|unmute|raise|reduce|increase|decrease|lower|play|pause|skip|switch|close|save|remember|forget|learn|teach|review|resume|continue|undo|stop|cancel|abort|interrupt|add|include|remove|move|hide|clear|focus|inspect|guide|dry run|background|drive|number|whatsapp|desk|snap|export|test|verify|wait|fix|format|comment|insert|append|update|take|make|help|tell me|what|where|how|which|when|why|who|is|are|do|does|can|could|would|will|should|give me|next|previous|back|forward|yes|no|allow|deny|approve|decline|go ahead)\b/i;
const device=/\b(?:browser|website|tab|window|screen|desktop|calculator|notepad|whatsapp|discord|spotify|google|youtube|docs|gmail|file|folder|pdf|app|document|spreadsheet|settings|brightness|volume|taskbar|control|button|checkbox|search field|clipboard|mouse|keyboard|message|email|table|workflow|checklist|link|page|video|music|download|computer|pc|laptop|wifi|bluetooth|night light|web|github|reddit|chatgpt|gemini|explorer|windows|website|numbers?|commands?)\b/i;
const otherPerson=/^(?:(?:hey|hi|hello|thanks|thank you)\s+)?(?:[a-z]{2,24})[,!:]\s+(?:can|could|would|will|please|open|click|tell|send|go|come|look|listen|wait)\b/i;
function classify(raw,{active=false,clarification=false,numbered=false}={}){
  const text=String(raw||'').trim();
  if(!text)return 'ignore';
  if(/^(?:hey\s+)?dura\b/i.test(text))return 'accept';
  if(/^(?:please\s+)?(?:stop|abort|cancel|interrupt)(?: (?:the |this |current )*task)?[.!?]*$/i.test(text))return 'accept';
  if(otherPerson.test(text)&&!/^please[,!:]/i.test(text))return 'ignore';
  if(/^(?:i|we|he|she|they|my|our|you)\s+(?:was|were|am|are|said|says|thought|think|heard|told|want(?:ed)?|asked|will|should|need(?:ed)?|can|could|would|have|had|just|wouldn't|don't)\b/i.test(text))return 'ignore';
  if(/^(?:hey|hi|hello|thanks|thank you|good morning|good afternoon|good evening|how are you|what can you do)[.!? ]*$/i.test(text))return 'accept';
  const request=text.replace(/^(?:(?:please|can you|could you|will you|would you|can we|could we|let's)[, ]+)+/i,'');
  if(clarification&&text.length<=1500)return 'accept';
  if(numbered&&/^(?:click|select|choose|press) (?:number )?[\w -]+[.!?]?$/i.test(request))return 'accept';
  if(active&&/^(?:yes|no|go ahead|do it|proceed|allow|deny|approve|decline|resume|continue|scroll|go back|click|add|include|change|also|wait|stop|cancel|actually|instead|next|skip|type|press|please|use|keep|only|make sure)\b/i.test(request))return 'accept';
  if(/^(?:yes|no|go ahead|do it|proceed|allow|deny|approve|decline)[.!? ]*$/i.test(request))return 'ignore';
  if(/^(?:show|hide|clear|display) (?:the )?(?:controls?|buttons?|numbers?|windows?|workflows?|tabs?|log|history|settings)\b/i.test(request))return 'accept';
  if(/^(?:use|access|enable|start) (?:my |the |whole |entire |full )?(?:desktop|computer|pc|screen)\b/i.test(request))return 'accept';
  if(/^(?:watch|control|share|stop watching|stop sharing|end live control)\b/i.test(request))return 'accept';
  if(/^(?:screen (?:record(?:ing)?|sharing|capture)|(?:record|capture|see|look at|view) (?:my |the |this )?(?:whole |entire )?(?:screen|monitor|desktop))\b/i.test(request))return 'accept';
  if(!command.test(request)&&!/^\d+(?:\.\d+)?\s*(?:[+\-*/×÷]|percent of)/i.test(request))return 'ignore';
  if(/^(?:open|close|move|bring|take|put|give|send|call|tell|get|pass|turn|set|play|look|make|go|help|show)\b/i.test(request)&&!device.test(request)&&!/\b(?:https?:\/\/|www\.|[a-z0-9-]+\.[a-z]{2,}|[a-z]+\.exe)\b/i.test(request)){
    if(/^(?:open|close|launch|start|run) (?:the )?[\w+-]{2,30}(?: app)?[.!?]?$/i.test(request)&&!/\b(?:door|window|gate|fridge|box|curtains|eyes|bottle|car|it|that|this|room|kitchen)\b/i.test(request))return 'accept';
    if(/^(?:go to|look up|tell me|play|send|show|make|set|turn|open|close|click|help)\b/i.test(request)&&!/^(?:go to (?:my |the )?[a-z]+|look up .+|tell me (?:about|what|how|where)|play (?:music|the next song)|set (?:a |the )?timer)\b/i.test(request))return 'clarify';
  }
  return 'accept';
}
module.exports={classify};
