// Parse only direct requests. A screen label may help locate a control,
// but never supplies the command, typed text, or permission to act.
const {polite}=require('./desktopActions');
const {needsReview}=require('./osPermissions');
const keys=['Ctrl+F','Escape','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown','Home','End'];
const blocked=/\b(?:send|submit|publish|delete|remove|install|buy|pay|password|otp|login|sign in|approve|allow|save|download|transfer|share|confirm|close|quit|exit|shutdown|restart)\b/i;
const browser=/^(?:browser|website|web|chrome|google chrome|firefox|edge|brave|gmail|google docs|google sheets|chatgpt|gemini|youtube|this page)$/i;
function command(raw){
  if(typeof raw!=='string'||blocked.test(raw)||needsReview(raw))return;
  const text=raw.trim().replace(/^(?:(?:hey )?dura|please|could you|can you|would you|will you)[, ]+/i,'');
  const input=text.match(/^(?:type|enter|write) (.+)$/i);
  if(input){
    const value=input[1].match(/^["“](.+)["”](?: (?:in|into|on) (?:the )?(.+))?$/i);
    if(!value&&/\b(?:in|into|on) (?:the )?[\w .+-]+$/i.test(input[1]))return;
    return {name:'type_text',args:{text:value?.[1]||input[1]}};
  }
  const clean=polite(text).replace(/^(click|tap|press) on /,'$1 ').replace(/ (?:in|inside|on) (?:the )?[\w .+-]+$/,'');
  const search=text.match(/^(?:search(?: here)?(?: for)?|find|look for|filter(?: by)?) (?:["“]([^"”\r\n]+)["”]|(.+?))(?: (?:in|inside|on) (?:the )?[\w .+-]+)?[.!?]?$/i);
  if(search)return {name:'type_text',args:{text:search[1]||search[2]},search:true};
  const scroll=clean.match(/^(?:scroll|move) (?:the (?:page|window) )?(up|down)(?: (?:a little|a bit|one page|please))?$/);
  if(scroll)return {name:'scroll',args:{direction:scroll[1]}};
  const key=clean.match(/^press (?:the )?(.+?)(?: key)?$/);
  if(key&&/^(?:enter|return|tab|space|alt[ +]tab|windows|win|win[ +]d)$/i.test(key[1]))return;
  if(key){
    const normalized=key[1].replace(/(?:control|ctrl) (?:plus )?f$/,'ctrl+f').replace(/^esc$/,'escape').replaceAll(' ','');
    const name=keys.find(k=>k.toLowerCase()===normalized);
    if(name)return {name:'press_hotkey',args:{keys:name}};
  }
  const click=clean.match(/^(?:(double|right)[ -])?(?:click|tap|press|select|choose|toggle|expand|collapse|activate) (?:on )?(?:the )?(.+?)(?: button| checkbox| tab| switch| menu item)?$/);
  if(!click||/\b(?:and then|then|and click|and type|and press|and send)\b/.test(click[2]))return;
  return {name:'move_and_click',args:{button:click[1]==='right'?'right':'left',doubleClick:click[1]==='double',label:click[2].replace(/^(?:button|checkbox|tab|switch) /,'')}};
}
function automatic(parts,settings){
  if(parts.length!==1||!settings.desktop||settings.mode!=='live'||!settings.geminiApiKey||settings.cloudScreenshotsEnabled===false)return;
  const p=parts[0];
  if(p.kind!=='goal'||p.lane!=='vlm_os'||p.mode!=='drive'||p.error||p.confirm||p.native||p.tabs||p.desktopPlan||p.desktopApp||p.openInstalled||p.skill)return;
  if(p.controlRequest&&!['click','type','pick'].includes(p.controlRequest.kind))return;
  const sequence=p.ruleId==='desktop.sequence'&&p.text.match(/^(?:open|launch|start) (.+?) (?:and then|then|and) (.+)$/i);
  const text=sequence?sequence[2]:p.text;
  const action=command(text);
  const foreground=['desktop.foreground','desktop.app'].includes(p.ruleId)&&/^(?:focus|switch apps|switch windows|navigate|go to|open this|use this|show me|move|scroll|press|search|find|look for|filter|tap|choose|toggle|expand|collapse|select|click|double[ -]click|type)\b/i.test(polite(text));
  if((!action&&!foreground)||blocked.test(text)||needsReview(text)||/\b(?:dry run|guide|background|show numbers)\b/i.test(p.text))return;
  const target=p.controlRequest?.target||p.targetApp;
  if(browser.test(target)||/\b(?:browser|website|this page|chrome|firefox|brave|gmail|google docs|google sheets|webpage|online|on the web)\b/i.test(p.text))return;
  return {target,control:true,initial:text,...(sequence?{launch:sequence[1]}:{})};
}
const aliases={plus:'add',minus:'subtract',times:'multiply',equals:'equal',zero:'0',one:'1',two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9'};
function match(label,node){
  const normalize=s=>String(s||'').toLowerCase().trim().replace(/ (?:button|checkbox|switch|tab)$/,'');
  const wanted=normalize(label),actual=normalize(node.name);
  return !!wanted&&(wanted===actual||aliases[wanted]===actual||aliases[actual]===wanted||
    (node.automationId==='num'+wanted+'Button'&&/^\d$/.test(wanted)));
}
module.exports={command,automatic,keys,blocked,match,browser};
