const {parse,polite}=require('./desktopActions');
const trusted=origin=>origin==='user_voice'||origin==='user_typed';
function normalize(text){
 const clean=text.trim().replace(/^[•*-]\s+/,'').replace(/^["“](.*)["”]$/,'$1').replace(/\\\*/g,'*');
 const desktop=clean.replace(/^(?:(?:hey )?dura|please|could you|can you|would you|will you)[, :]+/i,'').replace(/^please\s+/i,'')
   .replace(/^(guide|dry[ _-]?run|background)(?: mode)?[,:. -]+(?:please )?/i,'$1: ')
   .replace(/\btask[ -]?bar\b/gi,'taskbar').replace(/\btaskview\b/gi,'task view')
   .replace(/\bnightlight\b/gi,'night light').replace(/\bopen (?:up )?(?:the |windows )?calculator(?: app)?\b/i,'open calculator');

 if(/calculator/i.test(desktop)&&/\b(times|multiplied by|multiply|x)\b|[×*]/i.test(desktop))return desktop.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi,x=>String('zero one two three four five six seven eight nine ten eleven twelve'.split(' ').indexOf(x.toLowerCase()))).replace(/multiply (\d+) by (\d+)/i,'$1 * $2');
 return /calculator|taskbar|night light|^guide:|^dry[ _-]?run:|^background:/i.test(desktop)?desktop:text.trim();
}

const installed=require('./appNames');
const web=/https?:\/\/|www\.|\b[\w-]+\.(?:com|org|net|edu|gov|io|ai|app|co|dev|uk|me|in|xyz|us|de|au|ca)\b|\b(?:web(?:site|page)?s?|internet|online|urls?|tabs?|browser|gmail|google (?:docs?|sheets?|drive|slides|forms?)|youtube|chatgpt|gemini)\b/i;
const lookup=/\b(?:search(?:ing)?|research(?:ing)?|look ?up|google|find online|fact.check)\b/i;
const system=/\b(?:desktop|native app|on my (?:computer|pc)|windows?|files?|folders?|downloads|start menu|taskbar|night light|volume|brightness|control panel|bluetooth|wi-?fi|wallpaper|airplane mode|dark mode|light mode|touchpad|display settings|printer|battery|power settings)\b/i;
const browserWork=/\b(?:docs?|sheets?|forms?|chrome|firefox|brave|edge|document|(?:the |a )?table here|scroll|go back|refresh page|this page|browser history)\b/i;

function surface(text,ctx){
 const {origin}=ctx,base={origin,text},os={...base,lane:'vlm_os',mode:'drive'};
 const controlRequest=require('./desktopControls').parse(text,ctx);
 if(controlRequest)return {...os,controlRequest,activeWindow:!controlRequest.target,ruleId:'desktop.control.'+controlRequest.kind};
 const plan=require('./desktopRequest').parse(text);
 if(plan)return {...os,desktopPlan:plan,ruleId:'desktop.'+plan.kind};
 const direct=require('./directSite')(text);
 if(direct)return {...base,lane:'browser',ruleId:'browser.navigate',direct};
 const tabs=require('./tabCommands').parse(text);
 if(tabs)return {...os,mode:tabs.preview?'dry_run':'drive',tabs,ruleId:tabs.undo?'restore_tabs':'close_tabs_batch'};
 if(/^snap (?:my |the )?windows(?: side by side)?[.!?]?$/i.test(text))return {...os,snap:true,ruleId:'windows.snap'};
 const hit=/^(?:open|launch|start) .+? (?:and then|then|and) (?:search|find|click|type|scroll|press)\b/i.test(text)?null:parse(text);
 if(hit)return {...os,native:true,...hit,ruleId:'desktop.command',signalIds:[hit.action||'invalid']};
 const prefix=text.match(/^(dry[ _-]?run|guide(?: me)?|background|drive)(?: mode)?[ :,.-]+(.+)/i);
 const body=prefix?.[2]||text;
 const app=installed.match(body,ctx.appIndex);
 const explicit=web.test(body);
 const compound=body.match(/^(?:open|launch|start) (.+?) (?:and then|and|then) (?:search|find|click|type|scroll|press)\b/i);
 if(!explicit&&compound&&!prefix&&/^[a-z0-9 +_-]{2,60}$/i.test(compound[1])){
   const targetApp=installed.match(compound[1],ctx.appIndex)||compound[1].toLowerCase();
   return {...os,targetApp,universal:true,ruleId:'desktop.sequence'};
 }
 if(!explicit&&!app&&!prefix&&ctx.desktop!==false&&/^(?:(?:please|can you|could you) )?(?:click|double[ -]click|press|type|scroll|select|focus|switch apps|switch windows|search (?:here|for)|find|look for|filter)\b/i.test(body)&&!/(?:online|web search|research|this page|in (?:my )?browser|website|google|on the web|look up how)/i.test(body)&&!ctx.browserFocused)
   return {...os,universal:true,activeWindow:true,ruleId:'desktop.foreground'};
 const search=lookup.test(body);
 if(!explicit&&app&&search&&!prefix&&!/^research\b/i.test(body)&&/\b(?:in|inside|using|on|within)\b/i.test(body)&&!/(?:how to|reviews?|features?|pricing|news)\b/i.test(body))return {...os,targetApp:app,universal:true,ruleId:'desktop.search'};
 const native=system.test(body);
 const topic=search&&!native&&(/\b(?:what|why|when|how|whether|news|reviews?|features?|pricing)\b/i.test(body)||
   !/\b(?:in|inside|using|on|within|via|through|open|launch|my|messages|contacts|chats|playlist)\b/i.test(body));
 const launch=polite(body).match(/^(?:open|launch|start|run) (?:the )?(.+?)(?: desktop app| app)?$/)?.[1];
 if(!prefix&&!explicit&&!app&&launch&&launch!=='desktop'&&!native&&!browserWork.test(body)&&
    !/^(?:my |the )?(?:notes|mail|messages|calendar|music|photos|it|this|that|something|a new tab)$/.test(launch)&&/^[a-z0-9 +_-]{2,60}$/i.test(launch))
   return {...os,targetApp:launch,openInstalled:true,universal:true,ruleId:'desktop.installed'};
 if(!explicit&&!app&&launch&&launch!=='desktop'&&/\bdesktop app[.!?]*$/i.test(body)&&!installed.launchable(launch))return {...base,lane:'clarify',reasonCode:'app_not_found',ruleId:'desktop.not_found',error:'No supported desktop app matched. Check the installed name.'};
 if(!explicit&&(native||app&&!topic||launch&&['chrome','google chrome'].includes(launch))){
   const mode=!prefix?'drive':/^dry/i.test(prefix[1])?'dry_run':/^guide/i.test(prefix[1])?'guide':prefix[1].toLowerCase();
   const command={...os,text:body,mode,targetApp:app,ruleId:app?'desktop.app':'desktop.system'};
   if(mode==='drive'&&launch&&app&&!installed.launchable(launch)&&launch===app)return {...command,openInstalled:true,universal:true};
   if(mode==='drive'&&launch&&installed.launchable(launch))return {...command,desktopApp:launch};
   return {...command,implicit:true};
 }
 if(explicit||search||browserWork.test(body)||/\b(?:this site|website|page|webpage|link|email|inbox|browser|reload|bookmark|webpage|web search)\b/i.test(body))return {...base,lane:'browser',ruleId:explicit?'browser.explicit':search?'browser.lookup':'browser.context'};
 if(ctx.desktop!==false&&!ctx.browserFocused&&/\b(?:tap|choose|navigate|expand|collapse|drag|move|toggle|highlight|select|show me|go to|open this|use this)\b/i.test(body))return {...os,universal:true,activeWindow:true,ruleId:'desktop.foreground'};
 return {...base,lane:'browser',ruleId:'browser.context'};
}
function route(original,ctx){
 const {origin,memory}=ctx;
 const text=normalize(original.replace(/^desk(?:\s+|:\s*)/i,''));
 const base={origin,text,lane:'assistant'};
 const shortcuts=require('./quickActions');
 const quick=shortcuts.answer(text);
 if(quick)return [{...base,quick,ruleId:'assistant.local'}];
 const sequence=shortcuts.openings(text,part=>surface(part,ctx));
 if(sequence&&ctx.desktop===false&&sequence.some(part=>part.lane==='vlm_os'))
   return [{...base,lane:'clarify',error:'Enable desktop control in Settings before opening these apps.'}];
 if(sequence)return sequence.map(part=>({...base,...part}));
 if(/^(?:(?:please )?remember[,: ]|forget\s|(?:what do you remember|(?:pause|resume) memory|undo memory)[?.!]?$)/i.test(original))return [{...base,text:original,memory:true}];
 if(/^(?:what can you do|what are your capabilities)(?: on (?:my|this) (?:pc|computer|desktop))?[?.!]?$/i.test(text))return [base];
 const app=original.match(/^show saved app path for ([\w -]+)[.!?]?$/i)?.[1];
 if(app)return [{...base,app}];
 const name=original.match(/^open (my [\w -]+)[.!]?$/i)?.[1];
 const url=name&&memory?.get('alias',name);
 if(url&&/^https:\/\/docs\.google\.com\/document\/d\/[\w-]+(?:\/edit)?$/i.test(url))return [{...base,alias:name,url}];
 const skill=require('./skills').match(text,origin);
 if(skill)return [{...skill,ruleId:'skill.trigger',signalIds:[skill.skill]}];
 if(/^(?:open it|do something|make it better|open my notes)[.!?]?$/i.test(text))
   return [{...base,lane:'clarify',ruleId:'missing.target',reasonCode:'ambiguous_surface',error:'Which app or item should I use?'}];
 const one=surface(text,ctx);
 if(one.controlRequest||one.desktopPlan||one.direct||one.universal&&!/^(?:research|look up|compare|find sources)\b/i.test(text)||/\b(?:send|type|dictate)\b.*\b(?:saying|that says|message|text)\b/i.test(text)||one.tabs||one.native||one.snap||/["“”]|[a-z]:\\|^(?:type|paste|write|say|translate|summarize|tell me|guide|dry[ _-]?run|background)\b/i.test(text))return [one];
 const chunks=text.split(/(?:,\s*(?:and |then )?|\s+(?:and then|then|and)\s+)(?=(?:put|paste|write|save|copy|open|launch|search|look up|research|turn|set|mute|lower|raise|close|create|send|start|add|switch|show)\b)/i);
 if(chunks.length===1)return [one];
 const parts=chunks.map(t=>surface(t.trim(),ctx));
 if(parts.some(p=>p.native&&p.error))return parts;
 if(parts.some(p=>p.error)||parts.every(p=>p.lane==='browser'))return [one];
 if(parts.every(p=>p.lane==='vlm_os'))return parts.every(p=>p.native||p.desktopApp||p.tabs)?parts:[one];
 return [...parts.filter(p=>p.lane==='browser'),...parts.filter(p=>p.lane==='vlm_os').map(p=>({...p,provenance:{previousResult:'untrusted'}}))];
}
function routeWithApproval(raw,ctx={}){
 const {origin,activeGoal:g}=ctx;
 const text=String(raw??'').trim().replace(/^(?:hey )?dura[, ]+/i,'');
 if(!trusted(origin))return [{lane:'blocked',origin:'untrusted',ruleId:'untrusted',signalIds:[],reasonCode:'untrusted_origin',error:'Direct user input required'}];
 const word=polite(text);
 const control=/^(stop|cancel|abort|interrupt)(?: (?:the |this |current )*task)?$/.test(word)?'stop':
   /^(resume|continue)$/.test(word)?'resume':word==='undo'?'undo':
   /^(yes|allow|go ahead|do it|proceed)$/.test(word)?'approve':/^(no|deny|decline)$/.test(word)?'deny':null;
 if(control)return [{kind:'control',lane:'control',origin,text,control,ruleId:'control.'+control,signalIds:[control],
   resume:!!g?.paused&&(control==='resume'||control==='approve'&&g.lane==='os'&&g.awaitingDrive===true)}];
 if(require('./goalPolicy').isUpdate(g,text))return [{kind:'steer',origin,text,lane:g.lane==='os'?'vlm_os':'browser',ruleId:'active.update',signalIds:['update']}];
 return route(text,ctx).map(p=>({kind:'goal',ruleId:p.lane,signalIds:[p.ruleId||p.lane],...p}));
}
async function execute(parts,origin,{queue,browser,valid,harness}){
 const invalid=parts.find(x=>x.error||(x.confirm&&parts.length>1));
 if(invalid)return {ok:false,error:invalid.error||(invalid.confirm?'Request this action separately to confirm the target.':'OS (Beta) · Native app navigation is not available yet')};
 if(!trusted(origin)||parts.some(p=>p.origin!==origin||!['vlm_os','browser'].includes(p.lane)||p.kind!=='goal'))return {ok:false,error:'Untrusted desktop command'};
 const results=[];
 for(let i=0;i<parts.length;){
   if(!valid())return {ok:false,error:'Cancelled',results};
   if(parts[i].lane==='browser'){
     const part=parts[i++];const result=await browser(part.text,part.direct);
     if(!result?.done||result.outcome==='partial')return {ok:false,error:'Browser step incomplete',results};
     results.push(result);
   }else{
     const from=i++;
     while(i<parts.length&&parts[i].lane==='vlm_os')i++;
     const result=await queue.runFast(parts.slice(from,i),origin,harness);
     if(!result.ok)return {...result,results:[...results,...(result.results||[])]};
     results.push(...result.results);
   }
 }
 return {...results.at(-1),ok:true,results};
}
const lanes={assistant:'Local assistant information',browser:'Browser and document tools',vlm_os:'Windows accessibility and guided control',clarify:'Ask for a missing target',blocked:'Reject untrusted requests'};
const modes=['dry_run','guide','background','drive'];
module.exports={routeWithApproval,lanes,modes,trusted,execute};
