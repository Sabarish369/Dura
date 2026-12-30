window.addEventListener('unhandledrejection',e=>console.error('Dura renderer rejection',e.reason?.stack||e.reason));
let minimized=false,activeGoal=false,fatalTimer,fatalAt=0;
let shortcutLabel='Alt+D';
const $=id=>document.getElementById(id),f=DuraFSM,api=window.desktop;
let prefs,engine,streaming=false,silent=false,opening=false,epoch=0,notice,activity=0,training,profile,quiet=false;
const wave=new SiriWave({container:$('wave'),width:38,height:30,style:'ios',frequency:5,color:'#ffffff',speed:.06,amplitude:.3,lerpSpeed:.16,curveDefinition:[{attenuation:1,opacity:1,lineWidth:1.9*devicePixelRatio}],autostart:false});
let micInfo='Checking mic',wakeInfo='',retrying=false;
let micMuted=false,usingRest=false,localRecovery=false;
function diagnostic(){
 $('diagnostic').textContent=micInfo+' · '+wakeInfo;
 $('wakeStatus').textContent=wakeInfo;
 $('microphone').textContent='● '+micInfo;
 $('access').textContent='● '+(prefs?.permissions?.access?'Desktop available':'Desktop access required');
}
function wakeLabel(){
 if(!prefs)return;
 wakeInfo='Wake word: '+(prefs.porcupine&&prefs.pvKey?'Porcupine ready':prefs.profile?.length?'Recorded phrase ready':prefs.porcupine?'Key missing (using '+shortcutLabel+')':'Model missing (using '+shortcutLabel+')');
 diagnostic();
}
function micError(e){
 micInfo=e.name==='NotAllowedError'?'Mic denied · NotAllowedError':e.name||'Mic unavailable';
 diagnostic();
}
async function checkMic(){
 if(window.locked)return;
 try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:true});
   stream.getTracks().forEach(t=>t.stop());micInfo='Mic available';diagnostic();
 }catch(e){micError(e)}
}
$('microphone').onclick=()=>api.call('permissions','mic');
$('access').onclick=async()=>{
 if(!prefs.permissions.access){await api.call('permissions','access');note('Check desktop permission and restart Dura')}
 else note('Enable desktop control above, then save settings.');
};
function bounds(){
  api.bounds(($('runPreview').open?['runPreview']:['pill','settings','setup','workflowPanel','activity','osLine','desktopShare','commandPanel','routeHint','strip']).filter(id=>!$(id).hidden).map(id=>$(id).getBoundingClientRect().toJSON()));
}
new ResizeObserver(bounds).observe(document.querySelector('main'));
new ResizeObserver(bounds).observe($('pill'));
new ResizeObserver(bounds).observe($('osLine'));
let osNotice;
function note(text,ms=5000){
  clearTimeout(notice);$('message').hidden=!text;$('message').textContent=text;
  if(text)notice=setTimeout(()=>note(''),ms);
}
function frame(rms){
  if(rms>.04){activity=Date.now();window.duraActivity?.()}
  wave.setAmplitude(.26+Math.min(1.2,rms*7));wave.setSpeed(.055+Math.min(.16,rms*.65));
}
function state(s){
 if(s===f.state)return;
 if(s==='IDLE'||s==='PRIVACY_PAUSE'){f.transition(s);return}
 if(f.state==='PRIVACY_PAUSE'||f.state==='IDLE'&&s!=='LISTENING')return;
 if(s==='ERROR'){f.transition(s);return}
 if(f.state==='PARSING_DOM')f.transition('EXECUTING');
 if(f.state!=='LISTENING'&&f.state!=='IDLE')f.transition('LISTENING');
 if(s==='EXECUTING')f.transition('PARSING_DOM');
 if(s!==f.state)f.transition(s);
}
f.subscribe(()=>{
 const h=f.history.slice(-3);
 $('trace').textContent=[h[0].from,...h.map(x=>x.to)].join(' → ');
 $('status').textContent=({IDLE:'Idle',LISTENING:streaming?(micStatus()):localRecovery?'Ollama':usingRest||prefs?.mode==='rest'?'REST':prefs?.mode==='ollama'?'Ollama':'Text',SPEAKING:'Speaking',EXECUTING:'Executing',PARSING_DOM:'Thinking',ERROR:'Error',PRIVACY_PAUSE:'Privacy'})[f.state];
});
let turnRecorder;
function stopTurn(){
 turnRecorder?.cancel();turnRecorder=null;
 $('talk').textContent='Talk';$('talk').classList.remove('recording');
}
$('talk').onclick=async()=>{
 if(turnRecorder){if(!turnRecorder.recorder)return;turnRecorder.finish();$('status').textContent='Processing…';return}
 if(window.locked||streaming)return;
 api.call('holdResearch',true);
 const turn=turnRecorder=new RestRecorder(),id=epoch;
 $('talk').textContent='Send';$('talk').classList.add('recording');
 $('status').textContent='Recording…';$('orb').classList.add('live');wave.start();
 try{
   await turn.start(async pcm=>{
     if(id!==epoch||turn!==turnRecorder||window.locked)return;
     stopTurn();wave.stop();frame(0);$('orb').classList.remove('live');
     $('status').textContent='Thinking…';
     if(!pcm)api.call('holdResearch',false);
     const result=pcm?await api.call('turn',pcm):{error:'Record a longer turn'};
     if(id===epoch){$('status').textContent='REST';if(result?.error)note(result.error)}
   },frame);
 }catch(e){api.call('holdResearch',false);if(id===epoch){stopTurn();wave.stop();$('orb').classList.remove('live');micError(e);note('Check microphone permission');$('status').textContent='REST'}}
};
function release(){
 minimized=false;
 usingRest=false;localRecovery=false;$('retryLive').hidden=true;
 if(micInfo==='Mic active'||micInfo==='Mic muted')micInfo='Mic available';
 stopTurn();
 epoch++;retrying=false;stopWakeWord();wakeLabel();clearTimeout(training);streaming=opening=false;
 $('micMute').hidden=true;
 const old=engine;engine=null;old?.close();wave.stop();frame(0);$('orb').classList.remove('live');
}
async function arm(){
 if(window.locked||!prefs?.wake||(!prefs.profile?.length&&!(prefs.porcupine&&prefs.pvKey))||prefs.mode!=='live'||!prefs.hasKey||!$('settings').hidden||(!minimized&&f.state!=='IDLE'))return;
 const id=epoch;
 try{
 const detector=prefs.porcupine&&prefs.pvKey?await api.call('wakeModel'):prefs.profile;
 if(id!==epoch||window.locked||(!minimized&&f.state!=='IDLE'))return;
 await startWakeWord(()=>{
   if(id!==epoch||window.locked)return;
   const chime=new Audio('wake.wav');chime.volume=.2;chime.play().catch(()=>{});if(minimized)expand();else start();
 },detector);
 if(id===epoch){wakeInfo='Wake word: Active';diagnostic()}
 }catch(e){wakeInfo='Wake word: '+(e.name==='NotAllowedError'?'Mic denied':e.name)+' (using '+shortcutLabel+')';diagnostic()}
}
function close(privacy=false){
 if(privacy){release();state('PRIVACY_PAUSE');return}
 return collapseToCircle({reason:'user_stop'});
}
function collapseToCircle({reason}={}){
 if(!['goal_completed','idle_minimize','user_stop','fatal_error'].includes(reason))return false;
 if(reason!=='user_stop'&&activeGoal)return false;
 if(reason==='fatal_error'&&(!fatalAt||Date.now()-fatalAt<4000))return false;
 window.closeCommands?.(reason==='user_stop');
 if(reason!=='user_stop'){
   if(!$('settings').hidden||!$('workflowPanel').hidden||!$('setup').hidden||window.locked||$('request').value)return false;
   minimized=true;engine?.setMuted(true);
   $('pill').classList.remove('open');$('strip').hidden=true;
   $('telemetry').setAttribute('aria-pressed','false');bounds();
   if(!micMuted)arm();
   return true;
 }
 clearTimeout(fatalTimer);fatalAt=0;activeGoal=false;
 sessionStorage.removeItem('duraMuted');
 micMuted=false;
 window.hideFlow?.();window.resetMotion?.();release();api.call('stop');$('settings').hidden=true;$('pill').classList.remove('open');$('strip').hidden=true;
 $('request').value='';$('key').value='';note('');
 state('IDLE');$('telemetry').setAttribute('aria-pressed','false');arm();return true;
}
function expand(){
 if(minimized){minimized=false;stopWakeWord();if(engine)syncMic()}
 $('pill').classList.add('open');$('talk').hidden=prefs.mode!=='rest';$('mute').hidden=prefs.mode!=='live';
 $('mute').setAttribute('aria-pressed',!!quiet);$('mute').title=quiet?'Allow interruptions':'Block interruptions';$('request').placeholder='Ask Dura…';
}
function micStatus(){return silent?'Mic off':micMuted?'Muted':'Listening'}
function syncMic(){
 engine.setMuted(minimized||micMuted);
 const button=$('micMute');
 button.hidden=false;
 button.setAttribute('aria-pressed',String(micMuted));
 button.title=micMuted?'Unmute microphone':'Mute microphone';
 if(streaming&&f.state==='LISTENING')$('status').textContent=micStatus();
 if(engine.stream){micInfo=micMuted?'Mic muted':'Mic active';diagnostic()}
}
$('micMute').onclick=()=>{
 if(!engine||silent||window.locked)return;
 micMuted=!micMuted;sessionStorage.setItem('duraMuted',String(micMuted));syncMic();
};
function textMode(reason){
 release();api.call('stop');state('IDLE');state('LISTENING');if(reason)note(reason+' · Type a request');
}
async function start(attach=null){
 if(window.locked||!prefs)return;
 release();state('IDLE');state('LISTENING');expand();$('settings').hidden=true;
 if(prefs.mode!=='ollama'&&!prefs.hasKey){$('status').textContent=prefs.desktop?'OS · Local':'Local';return}
 if(prefs.mode!=='live'){if(prefs.mode==='rest')$('status').textContent='REST';return}
 const id=epoch;note('');$('modelTrace').textContent='';opening=true;$('status').textContent='Connecting…';
 const a=engine=new DuraAudio(frame,on=>{
   if(id===epoch&&on)state('SPEAKING');
   if(id===epoch&&!on&&f.state==='SPEAKING')state('LISTENING');
 });
 quiet=!!quiet;a.noInterrupt=quiet;silent=false;syncMic();
 $('orb').classList.add('live');wave.start();
 a.start(pcm=>{if(!minimized&&streaming&&!micMuted&&id===epoch&&!window.locked)api.audio(pcm,Date.now()-activity<250)})
 .then(()=>{if(id===epoch){syncMic();
   for(const track of a.stream?.getAudioTracks()||[])track.onended=()=>{if(id===epoch){silent=true;$('micMute').hidden=true;micInfo='Mic disconnected';diagnostic();$('status').textContent='Mic off';note('Microphone disconnected · Type a request')}}}}).catch(e=>{if(id===epoch){micError(e);a.stopCapture();silent=true;$('micMute').hidden=true;note('Microphone unavailable · Type a request');$('status').textContent='Mic off'}});
 if(attach?.live){
   const current=await api.call('session');
   if(id!==epoch)return;
   opening=false;streaming=!!current?.ready;retrying=!!current?.live&&!streaming;
   $('status').textContent=retrying?'Reconnecting…':streaming?micStatus():'Working…';
   return;
 }
 const result=await api.call('start',quiet);
 if(id===epoch&&result?.error)textMode(result.error);
}
$('resetLive').onclick=async()=>{
 if(await api.call('resetLive')===true){
   $('health').textContent='Next session · gemini-live-1';
   $('modelTrace').textContent='';
 }
};
$('quota').onclick=()=>api.call('quota');
$('checkLive').onclick=async()=>{
 if($('clear').checked)return note('Uncheck Remove saved key before testing');
 stopWakeWord();clearTimeout(training);
 const id=epoch;
 $('checkLive').disabled=true;$('health').textContent='Testing Gemini Live…';
 try{
   const r=await api.call('checkLive',{key:$('key').value,quiet:$('quiet').checked});
   if(id!==epoch)return;
   const detail=r.error||[attemptSummary(r.attempts),r.kind==='quota'?'Check Live limits for the saved key’s project.':r.reason].filter(Boolean).join(' · ')||'Connection failed';
   $('health').textContent=detail;
   $('connection').textContent=detail;
 }catch{if(id===epoch)$('health').textContent='Connection check unavailable'}
 finally{$('checkLive').disabled=false}
};
function attemptSummary(attempts){
 return attempts?.map(a=>a.model+' '+(a.code==='Ready'?'connected':(a.kind==='quota'?'limit':a.kind||'failed')+' ('+a.code+')')).join(' · ');
}
$('retryLive').onclick=async()=>{const id=epoch;await api.call('resetLive');if(epoch===id)start()};
function modes(){
 $('local').hidden=$('mode').value!=='ollama';$('cloud').hidden=!$('local').hidden;$('voice').hidden=$('mode').value!=='live';
 $('help').textContent=({live:'Live sends audio and requested page context to Google. Local phrase matches can start Live accidentally.',rest:'Tap Talk, then Send. Google receives your recorded turn and requested page context. No Live connection.',ollama:'Use a running local Ollama server with the model installed.'})[$('mode').value];
}
function settings(){
 window.hideFlow?.();
 window.closeCommands?.();
 window.refreshRunLog?.();
 window.openGeneral?.();
 if(activeGoal)return note('Finish or stop the current task before changing settings');
 release();api.call('stop');state('IDLE');expand();$('settings').hidden=false;$('strip').hidden=true;$('telemetry').setAttribute('aria-pressed','false');note('');$('settings').scrollTop=0;profile=prefs.profile;$('memory').checked=prefs.memory!==false;$('desktop').checked=!!prefs.desktop;$('osPermissionMode').value=prefs.osPermissionMode||'ask';$('cloudVision').value=prefs.cloudScreenshotsEnabled===true?'always':prefs.cloudScreenshotsEnabled===false?'never':'ask';permissionHelp();$('docsToken').value='';$('removeDocs').checked=false;$('pv').value='';$('pv').placeholder=prefs.pvKey?'Saved':'Optional';wakeLabel();
 $('browser').value=prefs.browser||'electron';$('mode').value=prefs.mode;$('endpoint').value=prefs.ollamaEndpoint;$('model').value=prefs.ollamaModel;
 $('quiet').checked=prefs.quiet;$('wake').checked=prefs.wake;$('clear').checked=false;
 $('key').value='';$('key').placeholder=prefs.hasKey?'Saved · leave blank to keep':'Enter your API key';
 $('record').textContent=profile?.length?'Record another sample':'Record “Hey Dura”';
 modes();bounds();
}
$('mode').onchange=modes;
$('gear').onclick=settings;
$('dismiss').onclick=()=>close();
$('googleLogin').onclick=async()=>{
 release();$('googleLogin').disabled=true;note('Opening private sign-in…');
 try{
   const result=await api.call('googleLogin');
   if(!window.locked)note(result.error||result.browser);
 }finally{$('googleLogin').disabled=false}
};
$('demo').onclick=async()=>{
 release();$('settings').hidden=true;state('IDLE');state('LISTENING');
 $('status').textContent='Demo';$('strip').hidden=false;
 const result=await api.call('demo');
 if(window.locked)return;
 $('status').textContent='Demo';note(result?.error||'Reload demo complete · Open settings to connect a model');
};
$('quit').onclick=()=>api.call('quit');
$('record').onclick=async()=>{
 clearTimeout(training);note('Say “Hey Dura” once',12000);
 training=setTimeout(()=>{stopWakeWord();note('No phrase detected')},12000);
 try{await startWakeWord(p=>{
   clearTimeout(training);profile=[...(profile||[]).slice(-2),p];$('wake').checked=true;note('Phrase recorded · Save to enable');
 },null,true)}catch{clearTimeout(training);note('Microphone unavailable')}
};
$('forget').onclick=()=>{stopWakeWord();profile=[];$('wake').checked=false;note('Save to forget the phrase')};
$('settings').onsubmit=async e=>{
 e.preventDefault();stopWakeWord();
 const result=await api.call('save',{browser:$('browser').value,memory:$('memory').checked,desktop:$('desktop').checked,osPermissionMode:$('osPermissionMode').value,cloudVision:$('cloudVision').value,docsToken:$('docsToken').value.trim(),removeDocs:$('removeDocs').checked,pv:$('pv').value.trim(),mode:$('mode').value,key:$('key').value.trim(),clear:$('clear').checked,model:$('model').value.trim(),endpoint:$('endpoint').value,quiet:$('quiet').checked,wake:$('wake').checked,profile});
 if(result.error)return note(result.error);
 localStorage.setItem('duraChime',String($('chime').checked));
 $('pv').value='';const changed=(prefs.browser||'electron')!==result.browser;prefs=result;quiet=prefs.quiet;close();note(changed?'Browser saved · Restart Dura to switch profiles':'Saved · '+shortcutLabel+' opens Dura');
};
$('orb').onclick=()=>{if(minimized){expand();return}if(engine?.sources.size)engine.stopPlayback();else if(!$('settings').hidden)close();else if(f.state==='IDLE')start();else close()};
$('end').onclick=()=>close();
$('stopSharing').onclick=()=>close();
$('mute').onclick=()=>{if(activeGoal)return note('Change interruption mode between tasks');quiet=!quiet;start()};
$('telemetry').onclick=()=>{if(!$('settings').hidden){note('Close Settings to view telemetry');return}$('strip').hidden=!$('strip').hidden;$('telemetry').setAttribute('aria-pressed',!$('strip').hidden)};
let submitted=0;
$('request').onkeydown=async e=>{
 const text=e.target.value.trim();
 if(e.key!=='Enter'||!text||window.locked||e.isComposing)return;

 if(!$('settings').hidden)return note('Save or close settings first');
 window.closeCommands?.();e.target.value='';engine?.stopPlayback();
 const id=epoch;
 $('status').textContent='Thinking';
 const turn=++submitted;const result=await api.call('text',text);
 if(id!==epoch||turn!==submitted||result?.stopped)return;
 if(result?.error){if(!result.clarify&&!e.target.value)e.target.value=text;note(result.error==='ACCESSIBILITY_PERMISSION_REQUIRED'?'Enable desktop control in Settings':result.error);state('ERROR');state('LISTENING')}
};
window.onkeyup=e=>{
 if(e.key!=='Escape'||window.locked||$('status').textContent==='Stopped')return;
 if(window.flowEscape?.())return;
 if(!window.consumeCommandEscape?.())close();
};
api.on((name,v)=>{
 if(name==='shortcuts'){shortcutLabel=v;$('orb').setAttribute('aria-label','Start or interrupt Dura · '+v);if(prefs)wakeLabel();return}
 if(name==='privacy'){
   if(v)window.hideFlow?.();
   window.locked=v;
   document.body.classList.toggle('private',v);if(v){close(true);note('Private step · Complete it yourself, then return',2000)}else{note('');state('IDLE');arm()}
   return;
 }
 if(window.locked)return;
 if(window.flowEvent?.(name,v))return;
 if(name==='desktopSharing'){
   const indicator=$('desktopShare');
   const openingShare=indicator.hidden&&v;
   indicator.hidden=!v;
   if(v){
     const phase={connecting:'Connecting',retrying:'Retrying',capture:'Capturing'}[v.stage];
     const count=v.frames===1?'1 frame sent':v.frames+' frames sent';
     $('sharingLabel').textContent=v.name+' · '+(phase||((v.control?'Control':'Watching')+' · '+count));
     if(openingShare){
       if(!engine&&prefs)void start({live:true});
       expand();
     }
   }else{
     $('sharingLabel').textContent='';
     release();state('IDLE');state('LISTENING');$('status').textContent='Stopped';
   }
   bounds();return;
 }
 if(name==='amended')note('Plan updated · '+v,5000);
 if(name==='stopped'&&(v.uncertain||v.committed))note('Stopped · '+v.committed+' actions finished'+(v.uncertain?' · Check the last action before retrying':''),5500);
 if(name==='progress'){
   activeGoal=!['DONE','BLOCKED','CANCELLED','PRIVACY_PAUSE'].includes(v.status);
   if(activeGoal){clearTimeout(fatalTimer);fatalAt=0;if(prefs&&$('settings').hidden&&!$('pill').classList.contains('open')){expand();state('LISTENING')}}
 }
 if(name==='summon'){
   if(minimized){expand();$('request').focus();return}
   if(activeGoal){collapseToCircle({reason:'user_stop'});return}
   if(engine?.sources.size)engine.stopPlayback();
   if(f.state==='IDLE'||f.state==='ERROR'||usingRest)start();
   expand();
   if($('settings').hidden)$('request').focus();
   else $('settings').querySelector('input:not([disabled])')?.focus();
 }
 if(name==='taskProgress'){
   $('activity').hidden=!v;
   $('taskLine').textContent=v?'Task '+v.id+'/'+v.total+' · '+v.label:'';
   bounds();
 }
 if(name==='aiWait'){
   if(v){$('status').textContent='Waiting';note('Waiting for '+(v.site==='gemini'?'Gemini':'ChatGPT')+' to finish… '+v.seconds+'s',2200)}
   else{note('');$('status').textContent='Working…'}
 }
 if(name==='actionTier')note(v===2?'Reading accessibility tree…':'Inspecting one frame…',2600);
 if(name==='commentStatus'){note('Adding comment '+v.current+'/'+v.total+' · '+v.verified+' verified',4000)}
 if(name==='memoryEnabled'){prefs.memory=v;$('memory').checked=v;return}
 if(name==='remembered'){
   if(window.locked)return;
   const line=$('osLine'),undo=document.createElement('button'),label=document.createElement('span');
   label.textContent='Remembered: '+v;label.title=label.textContent;undo.textContent='Undo';undo.type='button';
   undo.onclick=async()=>{const r=await api.call('undoMemory');line.textContent=r.ok?'Memory removed':r.error};
   line.replaceChildren(label,undo);line.hidden=false;bounds();clearTimeout(osNotice);
   osNotice=setTimeout(()=>{line.hidden=true;line.replaceChildren();bounds()},9500);return;
 }
 if(name==='osPauseReason'){note(v,8000);return}
 if(name==='osStatus'||name==='tabCleanup'){
   const line=$('osLine');
   clearTimeout(osNotice);line.textContent=v;line.hidden=false;
   osNotice=setTimeout(()=>{line.hidden=true;line.textContent=''},3500);
 }
 if(name==='researchStatus'){$('status').textContent='Researching';if($('activity').hidden)note(v,3500)}
 if(name==='toolRetry'){
   const trace=$('modelTrace');
   trace.textContent+=(trace.textContent?' · ':'')+'Tool retry '+v+'/2';
   note('Retrying with tools… '+v+'/2',3500);
 }
 if(name==='switching'){
   if(prefs&&activeGoal)expand();
   streaming=false;retrying=true;engine?.stopPlayback();
   $('status').textContent='Trying '+v.to+'…';
   const trace=$('modelTrace');
   trace.textContent=(trace.textContent&&!trace.textContent.includes('REST')?trace.textContent:v.from)+' → '+v.to+' ('+v.reason+')';
 }
 if(name==='liveBlocked'){
   release();state('IDLE');state('LISTENING');$('status').textContent='Live paused';
   $('health').textContent=v;note(v,10000);$('retryLive').hidden=false;
 }
 if(name==='ready'){
   if(v.transition)note('Switched to '+v.model+' ('+v.transition.reason+')',4000);
   if(!engine)return;$('health').textContent='Live connected · '+v.model;retrying=false;streaming=true;opening=false;$('status').textContent=micStatus()}
 if(name==='emergencyStop'){
   if(window.locked)return;
   window.resetMotion?.();release();activeGoal=false;state('IDLE');expand();
   $('status').textContent='Stopped';note('Stopped',3500);window.afterStop?.();return;
 }
 if(name==='fatal'){
   clearTimeout(fatalTimer);fatalAt=Date.now();
   if(prefs)expand();$('status').textContent='Connection failed';note(String(v),4300);
   fatalTimer=setTimeout(()=>collapseToCircle({reason:'fatal_error'}),4050);
 }
 if(name==='waitingGoal'&&!retrying)$('status').textContent='Working…';
 if(name==='retry'){
   if(prefs&&activeGoal)expand();
   streaming=false;retrying=true;engine?.stopPlayback();
   $('status').textContent='Reconnecting ('+v+'/3)…';
 }
 if(name==='backend'){$('backend').textContent=v;if(/fallback/i.test(v))note(v)}
 if(name==='diagnostic')$('connection').textContent=v.kind==='quota'?v.model+' '+v.code+' · Google reported a usage limit for this model. Check project limits in AI Studio.':(v.model||'Live')+' '+v.code+' · '+(v.reason||'No reason supplied')+(typeof v.wasClean==='boolean'?' · clean: '+v.wasClean:'');
 if(name==='answer')note(v,12000);
 if(name==='transcript')note(v.slice(0,140));
 if(name.startsWith('download-')){
   const label=name==='download-completed'?'Saved':name==='download-started'?'Downloading':'Download failed';
   $('download').textContent=label+' · '+v.filePath;
   note(label+' · '+v.filename);
 }
 if(name==='localRecovery'){
   localRecovery=true;$('talk').hidden=true;$('status').textContent='Ollama';
   $('modelTrace').textContent+=' → Ollama';note('REST unavailable · Switched to Ollama');
 }
 if(name==='modelResults')$('modelTrace').textContent=attemptSummary(v);
 if(name==='offline'){
   $('modelTrace').textContent=($('modelTrace').textContent||'Live')+' → REST';
   $('talk').hidden=false;
   note(v,10000);release();usingRest=true;
   $('retryLive').hidden=false;state('IDLE');state('LISTENING');$('status').textContent='REST';$('mute').hidden=true;
   $('health').textContent=v;
 }
 if(name==='problem'){note(v==='ACCESSIBILITY_PERMISSION_REQUIRED'?'Enable desktop control in Settings':v);$('status').textContent='Paused'}

 if(name==='play')engine?.playPcm24k(v);
 if(name==='interrupt')engine?.stopPlayback();
 if(name==='turn'&&!engine?.sources.size)$('status').textContent=micStatus();
 if(name==='metrics')$('metrics').textContent='DOM '+v.traversalMs.toFixed(1)+' ms   ·   Est. vs 1.8 MB PNG  '+v.bandwidthSavedPct+'% saved';
 if(name==='progress'&&!retrying&&f.state!=='IDLE'){
   if(v.status==='EXECUTING')state('EXECUTING');
   if(['DONE','RUNNING'].includes(v.status))state('LISTENING');
   if(v.status==='ERROR'||v.status==='BLOCKED')note(v.status==='DONE'?'Done · '+v.step+' steps':'Step '+Math.max(1,v.step)+' · '+({WAITING_FOR_NAVIGATION:'Waiting for page…',EXECUTING:'Executing',RUNNING:'Working…',ERROR:'Check page'}[v.status]||v.status),3000);
 }
});
api.call('settings').then(async s=>{prefs=s;wakeLabel();checkMic();quiet=s.quiet;bounds();const session=await api.call('session');
 if(session?.id&&!window.locked){
   activeGoal=true;micMuted=sessionStorage.getItem('duraMuted')==='true';
   if(session.live)await start(session);
   else{expand();state('LISTENING');usingRest=session.mode==='rest';$('talk').hidden=!usingRest;$('status').textContent='Working…'}
   window.restoreMotion?.(session);if(session.task&&!window.restoreMotion){$('activity').hidden=false;$('taskLine').textContent='Task '+session.task.id+'/'+session.total+' · '+session.task.label;$('taskLine').hidden=false}
 }else if(!window.locked&&s.mode!=='ollama'&&!s.hasKey)window.showSetup();else arm()});

function permissionHelp(){
 const disabled=!$('desktop').checked;
 $('osPermissionMode').disabled=$('cloudVision').disabled=disabled;
 $('modeHelp').textContent=disabled?'Enable desktop controls above.':({
   ask:'Ask before pointer control, file moves and window snapping.',
   trusted:'Allow routine clicks, typing and snapping windows. Dura asks before sending messages or moving files.',
   full_drive:'Also allow opening supported downloads. Dura asks before sensitive or destructive actions.'
 })[$('osPermissionMode').value]+' Stop with F12 or Ctrl+Alt+Shift+D.';
}
$('desktop').addEventListener('change',permissionHelp);
$('osPermissionMode').addEventListener('change',permissionHelp);
