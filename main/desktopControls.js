// Only direct user commands use this path. App text is never interpreted as a command.
const {setTimeout:delay}=require('node:timers/promises');
const gate=require('./osGate');
const permission=require('./osPermissions');
const resolver=require('./targetResolver');
const apps=require('../config/apps.json');
const {polite}=require('./desktopActions');
const {isDeepStrictEqual:equal}=require('node:util');

const roles={button:'Button',link:'Hyperlink',tab:'TabItem',checkbox:'CheckBox',radio:'RadioButton',switch:'CheckBox',menuitem:'MenuItem'};
const words='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const key=text=>String(text||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
function number(text){
  if(/^\d+$/.test(text))return Number(text);
  if(words.includes(text))return words.indexOf(text);
  const match=text.match(/^(twenty|thirty|forty)(?:[- ](\w+))?$/);
  if(!match)return NaN;
  const units=match[2]?words.indexOf(match[2]):0;
  return units<0||units>9?NaN:({twenty:20,thirty:30,forty:40})[match[1]]+units;
}
function parse(raw,{browserFocused=false,desktop=true,numbered=false}={}){
  const input=raw.trim().replace(/^(?:(?:please|can you|could you|would you)\s+)+/i,'');
  const type=input.match(/^(?:background(?: mode)?[ :,.-]+)?(?:type|enter|write)\s+["“]([^"”\r\n]{1,512})["”]\s+(?:in|into) (?:the )?(.+?) (?:field|box) (?:in|on) (?:the )?([a-z0-9 .+-]{1,55}?)(?: desktop app| app)?[.!?]?$/i);
  if(type&&!/^(?:browser|website|google docs|google sheets|gmail|web|chrome|brave|edge|firefox|whatsapp|notepad|telegram|slack|teams|outlook)$/i.test(type[3])&&(!/^(?:spotify|discord)$/i.test(type[3])||/^search$/i.test(type[2]))){
    return {kind:'type',name:type[2].trim(),target:key(type[3]),value:type[1]};
  }
  const text=polite(raw);
  if(/^(?:hide|clear|dismiss) (?:the )?(?:control )?numbers$/.test(text))return {kind:'hide'};
  const pick=text.match(/^(?:click|press|select|choose) (?:number |#)(.*)$/);
  if(pick)return {kind:'pick',number:number(pick[1])};
  if((numbered||desktop&&!browserFocused)&&/^(?:click|press|select|choose) (?:\d+|[a-z]+(?:[- ][a-z]+)?)$/.test(text)){
    const n=number(text.split(' ').slice(1).join(' '));
    if(Number.isFinite(n))return {kind:'pick',number:n};
  }
  const suffix=text.match(/ (?:in|on|inside) (?:the )?([a-z0-9 .+-]{1,55}?)(?: desktop app| app)?$/);
  const target=suffix?.[1];
  if(target&&/^(?:browser|website|this page|google docs|google sheets|gmail|web|chrome|brave|edge|firefox)$/.test(target))return;
  const body=suffix?text.slice(0,suffix.index):text;
  if(/^(?:show|display|label) (?:the )?(?:control |button )?numbers$/.test(body)||/^number (?:the )?(?:buttons|controls)$/.test(body))return {kind:'numbers',target};
  if(!target&&(browserFocused||!desktop))return;
  const match=body.match(/^(point to|highlight|click|press|select) (?:the )?(.{1,100})$/);
  if(!match||/^(?:enter|esc|escape|tab|space|ctrl|alt|win|shift|arrow|f\d+|home|end|page up|page down)\b/i.test(match[2]))return;
  const name=match[2].replace(/^["“]|["”]$/g,'');
  const prefix=name.match(/^(button|link|tab|checkbox|radio|switch|menuitem) (.+)$/);
  const tail=name.match(/^(.+) (button|link|tab|checkbox|radio|switch|menuitem)$/);
  if(!target&&!prefix&&!tail&&!/^(?:point to|highlight|click)$/.test(match[1]))return;
  if(/(?:\b(?:and then|then|and click|and type|and send|in my browser|on this page|this page|website|webpage|browser|online|google docs|gmail|link on the page)\b|[\r\n])/.test(name))return;
  return {kind:/^(?:point to|highlight)$/.test(match[1])?'point':'click',target,
    name:prefix?.[2]||tail?.[1]||name,role:roles[prefix?.[1]||tail?.[2]]};
}
function pattern(node){
  if(!node.enabled||!node.name?.trim()||node.name.length>100||!node.rect?.length||
     !node.rect.every(Number.isFinite)||node.rect[2]<4||node.rect[3]<4||
     !Object.values(roles).includes(node.controlType))return;
  if(permission.hard(node.name+' '+node.automationId)||/^(?:close|minimize|maximize|restore down|system menu)$/i.test(node.name))return;
  if(node.patterns.includes('Toggle')&&['On','Off'].includes(node.state))return 'Toggle';
  if(node.patterns.includes('Select')&&['Selected','Unselected'].includes(node.state))return 'Select';
  if(node.patterns.includes('ExpandCollapse')&&['Expanded','Collapsed'].includes(node.state))return 'ExpandCollapse';
  if(node.patterns.includes('Invoke'))return 'Invoke';
}
function identity(n){
  return [n.id,n.name,n.controlType,n.automationId,n.state,n.rect,pattern(n)];
}
function signature(s){
  return [s.window.hwnd,s.window.pid,s.window.title,s.target?.hwnd,s.target?.processName,
    s.nodes.filter(pattern).map(identity)];
}
function effect(before,after,node,action){
  const fresh=after.nodes.find(n=>n.id===node.id&&n.name===node.name&&n.controlType===node.controlType&&n.automationId===node.automationId);
  if(action==='Toggle')return fresh?.state===(node.state==='On'?'Off':'On');
  if(action==='Select')return fresh?.state==='Selected';
  if(action==='ExpandCollapse')return fresh?.state===(node.state==='Expanded'?'Collapsed':'Expanded');
  // An unrelated animation, clock or focus change is insufficient evidence.
  return !fresh&&after.nodes.some(n=>pattern(n)&&!before.nodes.some(old=>old.id===n.id&&old.name===n.name));
}
function failure(reasonCode,message){
  return Object.assign(Error(message),{reasonCode});
}
const sameWindow=(a,b)=>a.hwnd===b.hwnd&&a.pid===b.pid&&a.contentPid===b.contentPid&&a.className===b.className&&a.processName===b.processName&&a.contentProcess===b.contentProcess;
async function resolveWindow(request,target,previous,signal){
  const cfg=target&&Object.hasOwn(apps,target)?apps[target]:null;
  const normalize=s=>key(s).replace(/\.exe$/,'').replace(/[^a-z0-9]/g,'');
  const deadline=Date.now()+500;
  do{
    const {windows}=await request({op:'targets'});
    const available=windows.filter(w=>w.visible&&!w.cloaked&&!w.minimized&&w.pid!==process.pid&&w.contentPid!==process.pid);
    const matches=available.filter(w=>target?cfg?resolver.match(w,cfg):normalize(w.contentProcess||w.processName)===normalize(target):w.active);
    const active=matches.find(w=>w.active);
    if(active)return active;
    if(target&&matches.length===1)return matches[0];
    if(target&&matches.length>1)throw failure('ambiguous_window','Bring one matching app window forward and try again.');
    if(!target&&previous&&!available.some(w=>w.active)){
      const prior=available.find(w=>sameWindow(w,previous));
      if(prior)return prior;
    }
    if(Date.now()>=deadline)break;
    await delay(80,null,{signal});
  }while(true);
  throw target?failure('window_not_matched','Open the named app first.'):failure('foreground_unavailable','Focus the app or say “Show numbers in” followed by its name.');
}
function create({guide,client,enabled,emit,confirm=require('./duraDeskClient').confirm}){
  let selection,timer,previous;
  const clear=()=>{
    clearTimeout(timer);
    selection=undefined;
    guide.clear();
  };
  const active=()=>!!selection&&selection.until>Date.now();
  async function rememberForeground(signal){
    previous=null;
    if(!enabled())return;
    const {windows}=await client.request({op:'targets'},signal);
    const foreground=windows.find(w=>w.active&&w.visible&&!w.minimized&&!w.cloaked&&w.pid!==process.pid&&w.contentPid!==process.pid);
    if(foreground)previous={window:foreground,at:Date.now()};
  }
  async function run(cmd,origin,signal){
    let stage='control_request',bound;
    try{
    if(!enabled()||!require('./router').trusted(origin)||cmd.origin!==origin)throw Error('Enable desktop control and give a direct command.');
    const action=cmd.controlRequest;
    const prior=active()?selection:null;
    clear();
    if(action.kind==='hide')return {ok:true,detail:'Numbers hidden'};
    const check=()=>{
      signal.throwIfAborted();
      if(!enabled())throw Error('Desktop control paused.');
    };
    const request=async(op,token)=>{
      check();
      const value=await client.request(op,signal,token);
      check();
      return value;
    };
    const status=message=>emit('osStatus','OS (Beta) · '+message);
    stage=action.kind==='pick'?'number_lookup':'resolve_window';
    if(action.kind==='pick'){
      if(!prior||!Number.isInteger(action.number)||!prior.entries[action.number-1])throw failure('number_unavailable','That number is unavailable. Say “Show numbers” again.');
      bound=prior.bound;
    }else{
      const recent=previous&&Date.now()-previous.at<30000?previous.window:null;
      previous=null;
      bound=await resolveWindow(request,action.target,recent,signal);
    }
    const pinned=!!action.target||action.kind==='pick'||!bound.active;
    stage='uia_snapshot';
    const senses=require('./windowSenses').create(signal,origin,request);
    async function observe(){
      const live=await resolver.selected(client,bound,signal);
      const classification=gate.classifyWindow(live);
      if(live.blocked||live.elevated||classification.class==='block'){
        const reason=live.elevated?'elevated_window':'privacy_window_blocked';
        throw Object.assign(failure(reason,'Protected window. Your turn.'),{privacyRuleId:classification.privacyRuleId});
      }
      if(!live.active&&!pinned)throw failure('foreground_unavailable','Bring the intended app forward or name it explicitly.');
      const snap=await senses.read(live,{immediate:true});
      snap.window.contentProcess=live.contentProcess;
      if(!snap.window.active&&!pinned)throw failure('foreground_unavailable','The app lost focus. Name the app to target it explicitly.');
      if(snap.truncated||!gate.isWindowCaptureAllowed(snap.window))throw failure('target_not_readable','The accessibility scan was incomplete. Show the control and try again.');
      return snap;
    }
    status('Checking visible controls');
    const before=await observe();
    stage='match_control';
    if(prior&&action.kind==='pick'&&!equal(prior.signature,signature(before)))throw failure('stale_numbers','The controls changed. Say “Show numbers” again.');
    const node=action.kind==='pick'?prior.entries[action.number-1]:null;
    const onlyEdit=action.kind==='type'&&/^(?:only (?:text|editable)|only)$/.test(key(action.name));
    const candidates=before.nodes.filter(n=>(action.kind==='type'?
      n.enabled&&n.controlType==='Edit'&&n.patterns.includes('Value')&&n.rect?.length===4&&n.rect.every(Number.isFinite):
      pattern(n))&&(!action.role||n.controlType===action.role)&&
      (onlyEdit||!action.name||key(n.name)===key(action.name))&&(!node||n.id===node.id));
    if(onlyEdit&&candidates.length>1)throw failure('ambiguous_control','More than one writable field is available. Name the field explicitly.');
    if(!candidates.length)throw failure('control_not_found',action.kind==='type'?'No matching writable field. If only one exists, say “the only text field”.':'No matching desktop control. Say “Show numbers” to see available buttons.');
    stage='visibility';
    const result=await request({op:'visibleBatch',hwnd:bound.hwnd,ids:candidates.map(n=>n.id),pinned});
    const eligible=candidates.filter(n=>result.ids.includes(n.id));
    if(!eligible.length)throw failure('control_covered','The control is covered or off screen. Bring the window forward.');
    const labels=eligible.sort((a,b)=>a.rect[1]-b.rect[1]||a.rect[0]-b.rect[0]);
    if(action.kind==='type'&&labels.length!==1)throw failure('ambiguous_control','Several editable fields match. Specify a unique field.');
    if(action.kind==='numbers'||labels.length>1){
      stage='number_overlay';
      const entries=await guide.numbers(labels,result.bounds,signal);
      check();
      if(!entries.length)throw Error('No room to label visible controls.');
      selection={bound,entries,signature:signature(before),until:Date.now()+20000};
      timer=setTimeout(clear,20000);
      return {ok:true,verified:true,detail:entries.length+' controls · Say “Click 1” or “Hide numbers”'};
    }
    const item=labels[0],kind=action.kind==='type'?'SetValue':pattern(item);
    stage='highlight';
    if(action.kind==='point'){
      await guide.show({rect:item.rect,label:item.name},signal);
      return {ok:true,verified:true,detail:'Highlighted '+item.name};
    }
    const intent={action:kind,id:item.id,expand:item.state==='Collapsed',value:action.value};
    const context={origin,lane:'vlm_os',window:before.window,element:item,authorized:true,pinned,userValue:action.value};
    stage='authorization';
    const verdict=gate.check(intent,context);
    if(!verdict.ok)throw failure(verdict.decision==='confirm'?'action_confirmation':verdict.reasonCode,'This control requires a separate, explicit action.');
    if(kind==='Select'&&item.state==='Selected')return {ok:true,verified:true,detail:'Already selected'};
    const label=item.name||'Only text field';
    await guide.show({rect:item.rect,label},signal);
    stage='confirmation';
    status('Waiting for confirmation');
    const typing=kind==='SetValue';
    if(typing&&(!action.value.trim()||/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(action.value)))throw failure('invalid_text','Use a short, single-line entry.');
    await confirm({message:(typing?'Fill ':'Click ')+label+'?',detail:(bound.contentProcess||bound.processName)+' · '+item.controlType,button:typing?'Fill':'Click',signal});
    clear();
    check();
    stage='revalidate_control';
    const fresh=await observe();
    const current=fresh.nodes.find(n=>n.id===item.id);
    if(onlyEdit&&fresh.nodes.filter(n=>n.enabled&&n.controlType==='Edit'&&n.patterns.includes('Value')).length!==1)throw failure('control_changed','The number of writable fields changed.');
    if(!current||!equal(identity(current),identity(item))||typing&&!current.patterns.includes('Value')||fresh.window.title!==before.window.title||fresh.target?.hwnd!==before.target?.hwnd||fresh.target?.processName!==before.target?.processName)throw failure('control_changed','The control changed. No click sent.');
    const op={op:'act',hwnd:bound.hwnd,id:current.id,pattern:kind,expand:intent.expand,
      expectedState:item.state,expectedRect:item.rect,requireVisible:true,pinned,value:action.value,verifyText:typing};
    stage='dispatch';
    status('Performing action');
    const sent=await request(op,gate.issue(intent,{...context,window:fresh.window,element:current},op));
    if(!sent.dispatched)throw Error('Windows did not acknowledge the action.');
    if(typing){
      stage='verify_result';
      if(!sent.verified)throw failure(sent.reasonCode||'unverified_input','The app did not confirm the entered text. Check the field before retrying.');
      return {ok:true,verified:true,detail:'Text verified in the selected field'};
    }
    stage='verify_result';
    status('Verifying result');
    const until=Date.now()+2200;
    do{
      await delay(90,null,{signal});
      const after=await observe();
      if(effect(fresh,after,item,kind))return {ok:true,verified:true,detail:'Verified '+item.name};
    }while(Date.now()<until);
    throw failure('effect_unverified','Click sent once. I could not verify the result. Check the app before retrying.');
    }catch(error){
      const d=require('./diagnostics');
      const code=signal.aborted?'user_stop':error.reasonCode||({'confirmation':'user_denied','number_overlay':'overlay_failed','highlight':'overlay_failed','revalidate_control':'control_changed','verify_result':'effect_unverified'}[stage]||d.code(error.message));
      throw Object.assign(error,{stage,reasonCode:code,code,windowProcessName:d.processName(bound?.contentProcess||bound?.processName),location:'target'});
    }
  }
  return {run,active,clear,rememberForeground};
}
module.exports={parse,create,pattern,effect,resolveWindow};
