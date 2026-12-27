// Only the main-process Settings handler supplies policy. Tool arguments never do.
let current=()=>null;
function normalize(value){
 return value==='trusted'||value==='full_drive'?value:'ask';
}
function mode(){
 const prefs=current();
 return prefs?.desktop===true?normalize(prefs.osPermissionMode):'ask';
}
function automatic(){return mode()!=='ask'}
function full(){return mode()==='full_drive'}
function hard(label){
 return /password|passcode|one[ -]?time|\botp\b|2fa|mfa code|payment|purchase|checkout|buy now|place order|card number|transfer funds|format[ _-]?(?:disk|drive|volume)|shutdown|shut down|restart|registry|firewall|defender|security|credentials|allow access|run as|admin|install|execute|powershell|terminal|command prompt|factory reset|delete account|permanent(?:ly)? delet|erase forever|empty trash/i.test(label);
}
function needsReview(label){
 if(hard(label))return true;
 if(full())return false;
 if(automatic())return /delete|erase|uninstall|reset|publish|sign out|remove (?:file|account|device)/i.test(label);
 return /delete|remove|send|reset|sign out|close|erase|share|publish|account|download/i.test(label);
}
module.exports={normalize,mode,automatic,full,hard,needsReview,configure:read=>{current=read}};
