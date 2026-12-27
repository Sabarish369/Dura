function action(text=''){
 const s=text.toLowerCase().replace(/[’]/g,"'").trim();
 if(/^(?:how (?:do|can|would|should) (?:i|we)|explain|what (?:is|does)|why|tell me how|can you explain)\b/.test(s))return false;
 if(/\b(?:don't|do not|never|stop|cancel|avoid|without)\s+(?:\w+\s+)?(?:copy|paste|open|send|submit|edit|click|delete|type|change|run|mute|raise|lower|adjust|launch|play|pause)\b/.test(s))return false;
 return /\b(?:make (?:me )?(?:a )?(?:new )?(?:google )?doc(?:ument)?|start (?:a )?(?:new )?(?:google )?doc(?:ument)?|copy|paste|transfer|edit|fix|proofread|rewrite|replace|correct|highlight|comment on|search|look up|research|fact.check|open|launch|navigate|go to|visit|switch|click|type|enter|fill|scroll|play|pause|volume|brightness|next track|previous track|skip track|mute|unmute|download|upload|save|install|close|reload|refresh|create|rename|clear|delete|append|insert|format|send|submit|press|select|move|split|resize|summarize|check|find|show me|take me to|put|change|update|write)\b/i.test(s);
}
function refusal(value=''){
 const s=value.toLowerCase().replace(/[’]/g,"'").replace(/\s+/g,' ');
 if(/\b(?:password|credentials?|sign.?in|log.?in|captcha|permission denied|access denied|authentication|verification code|bank|payment|security|privacy|policy|safety|consent|disabled|not enabled|not authorized|must authorize|need permission|need your permission|which document|which tab|which file|which account|not found|could not find|can't find|cannot find|unable to find|timed out|quota)\b/.test(s))return false;
 if(/(?:can.t access|cannot access|don.t have (?:permission to access|access to)) (?:your )?google docs|unable to create a google doc|open google docs manually/.test(s))return true;
 return /\b(?:i(?:'m| am)? (?:can(?:not|'t)|do not have|don't have|am unable|unable|lack)|as (?:a|an) (?:text|voice|ai)|unable to|cannot (?:access|perform|interact|control|do|use)|can't do that|manually|no access to)\b/.test(s);
}
module.exports={action,refusal};
