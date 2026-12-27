const omitted='[omitted: input text]';
const field=/password|passcode|auth|cookie|jwt|otp|secret|api.?key|bearer|clipboard|edit.?value|key.?identity|typed|image|screenshot|frame|base64|token|keystroke|keycode|vkcode|pcm|audio/i;
const input=/password_input|type|keys?|press|set.?value|clipboard|copy|paste|insert|prompt|transfer|edit|memory|remember|fill|write|comment|^uia$|createGoogleDoc|table|sensitive/i;
const privateText=/\b(?:type|typing|enter|paste|clipboard|write|remember|keystrokes?|set[_ ]?value|password field|otp|passcode|verification code|input text|fill in)\b/i;
function redact(value,detailed=false,count=()=>{}){
 const tag=kind=>{count();return '[REDACTED:'+kind+']'};
 let s=String(value);
 if(s.length>65536)return tag('oversize');
 s=s.replace(/(?:authorization|set-cookie|cookie|x-api-key)\s*[:=][^\r\n]*/gi,()=>tag('header'))
 .replace(/(?:password|token|secret|passwd|passcode|pwd|sessionid|access[_-]?token|refresh[_-]?token|oauth(?:[_-]?token)?|api[_-]?key|client_secret)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\r\n]*)/gi,()=>tag('password'))
 .replace(/SENTINEL_SECRET_7731/g,()=>tag('sentinel'))
 .replace(/Bearer\s+[^\s]+/gi,()=>tag('bearer'))
 .replace(/(?:AIza[\w-]+|sk-[\w-]+|gh[pousr]_[\w-]+|AKIA[A-Z0-9]+|ya29\.[\w.-]+|Bearer\s+\S+)/gi,()=>tag('apikey'))
 .replace(/\b[\w-]{6,}\.[\w-]{6,}\.[\w-]{5,}/g,()=>tag('jwt'))
 .replace(/\bhttps?:\/\/[^\s<>"']+/gi,raw=>{try{const u=new URL(raw),out=u.origin+(detailed?u.pathname:'');if(out!==raw)count();return out}catch{return tag('url')}})
 .replace(/(?:(?<!\w)[A-Za-z]:[\\/]|\\\\|(?<![:/\w])\/(?:home|Users|tmp|var|mnt|opt)\/)[^\r\n"<>|]*/g,p=>{count();const parts=p.split(/[\\/]/);return '[file depth='+Math.max(0,parts.length-2)+' ext='+(p.match(/\.(\w{1,8})$/)?.[1]||'none')+']'})
 .replace(/(?<![\w.+-])[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,email=>{count();return email[0]+'***@'+email.split('@')[1]})
 .replace(/\b\d{3}[- ]\d{2}[- ]\d{4}\b/g,()=>tag('ssn'))
 .replace(/(?:\d[ -]?){13,19}/g,raw=>{const digits=raw.replace(/\D/g,'').split('').reverse();const sum=digits.reduce((n,v,i)=>{const x=Number(v)*(i%2?2:1);return n+(x>9?x-9:x)},0);return tag(sum%10?'number':'card')})
 .replace(/\+?\d[\d .()-]{7,}\d/g,m=>/^\d{4}-\d{2}-\d{2}$/.test(m)?m:tag('phone'))
 .replace(/[a-z\d+/_=-]{32,}/gi,()=>tag('blob'));
 return s;
}
// Keep navigation/creation intent, never dictated payloads, titles or search terms.
function command(raw){
 const clean=redact(raw).trim();
 if(privateText.test(clean)||/\b(?:send|message|email|reply|post|comment|dictate|prompt|compose|rename|called|named|titled|body|content|subject|saying|secret|pin|code)\b|["“”]/i.test(clean))return omitted;
 const intent=clean.match(/^(?:(?:hey )?dura[, ]+)?(?:(?:please|can you|could you)[, ]+)*(?:create|open|make|start|close|read|refresh|reload|switch to|navigate to|go to)\s+(?:(?:a|the|my|new|blank)\s+)*(?:google (?:doc(?:ument)?s?|sheets?|drive)|doc(?:ument)?s?|gmail|this page|tab|browser|https?:\/\/[a-z0-9.:-]+)/i);
 return intent?intent[0]+(clean.slice(intent[0].length).replace(/[.!? ]/g,'')?' [omitted]':''):omitted;
}
module.exports={command,redact,omitted,input,field,privateText};