(()=>{
 const pill=$('pill'),pause=$('pause'),activity=$('activity'),reduce=matchMedia('(prefers-reduced-motion: reduce)');
 let idleToken=null,lastInteraction=0,playing=false;
 function clearIdle(){clearTimeout(finish);idleToken=null;playing=false}
 function touch(){if(idleToken!==null)lastInteraction=performance.now()}
 window.duraActivity=touch;window.afterStop=waitForIdle;
 for(const type of ['input','keydown','pointerdown','pointermove','wheel','focusin'])window.addEventListener(type,touch,true);
 function waitForIdle(){
   clearIdle();idleToken=epoch;touch();
   function tick(){
     if(idleToken!==epoch||activeGoal||!pill.classList.contains('open'))return clearIdle();
     const busy=!$('workflowPanel').hidden||!$('setup').hidden||!!engine?.sources.size||!$('settings').hidden||!$('commandPanel').hidden||retrying||!!$('request').value;
     if(busy||playing)touch();
     playing=busy;
     if(performance.now()-lastInteraction>=60000){clearIdle();collapseToCircle({reason:'idle_minimize'});return}
     finish=setTimeout(tick,100);
   }
   tick();
 }
 let paused=false,finish,tool='',site='',mode='',revision=0;
 const sections=[...document.querySelectorAll('#sections button')];
 $('connectionSettings').append(document.querySelector('.tools'),$('health'));
 $('extraSettings').append(...document.querySelectorAll('#voice details'));
 function panel(index){
   sections.forEach((button,i)=>{
     button.setAttribute('aria-pressed',String(i===index));
     $(button.dataset.panel).hidden=i!==index;
   });
   $('sections').style.setProperty('--index',index);$('settings').scrollTop=0;
   $('connectionSettings').parentElement.hidden=$('mode').value!=='live';
   bounds();
 }
 sections.forEach((button,i)=>button.onclick=()=>panel(i));
 window.openGeneral=()=>{panel(0);$('chime').checked=localStorage.duraChime!=='false'};
 openGeneral();
 for(const button of document.querySelectorAll('.icon')){
   button.onpointermove=e=>{
     if(reduce.matches)return;
     const rect=button.getBoundingClientRect();
     button.style.translate=(e.clientX-rect.left-rect.width/2)*.16+'px '+(e.clientY-rect.top-rect.height/2)*.16+'px';
   };
   button.onpointerleave=()=>button.style.translate='';
 }
 function chime(){
   if(localStorage.duraChime==='false'||micMuted||quiet)return;
   try{
     const ctx=new AudioContext(),t=ctx.currentTime;
     for(const [frequency,volume] of [[980,.035],[1964,.007]]){
       const tone=ctx.createOscillator(),gain=ctx.createGain();
       tone.frequency.value=frequency;
       gain.gain.setValueAtTime(0,t);gain.gain.linearRampToValueAtTime(volume,t+.012);
       gain.gain.exponentialRampToValueAtTime(.0001,t+.36);
       tone.connect(gain).connect(ctx.destination);tone.start();tone.stop(t+.38);
     }
     setTimeout(()=>ctx.close().catch(()=>{}),550);
   }catch{}
 }
 function paint(next){
   mode=next;pill.dataset.motion=paused?'paused':next;
   if(paused)$('status').textContent='Paused';
 }
 function setPause(v){
   paused=!!v.paused;
   pause.setAttribute('aria-pressed',String(paused));
   pause.title=paused?'Resume task':'Pause task';pause.setAttribute('aria-label',pause.title);
   pause.querySelector('path').setAttribute('d',paused?'M8 5 19 12 8 19Z':'M8 5v14M16 5v14');
   paint(mode);$('phase').textContent=paused?(v.finishing?'Pausing after this action':'Paused'):'In progress';
   if(!paused&&activeGoal)$('status').textContent='Working…';
   if(v.finishing&&paused)note('Pausing after this action',2100);
 }
 pause.onclick=async()=>{
   const v=await api.call('pauseGoal',!paused);
   if(v?.error)note(v.error);
 };
 async function refresh(){
   if($('items').hidden)return;
   const current=++revision;
   const tasks=await api.call('taskList');
   if(current!==revision||!Array.isArray(tasks))return;
   const expanded=new Set([...$('items').querySelectorAll('details[open]')].map(e=>e.dataset.id));
   const entries=tasks.map(t=>{
     const item=document.createElement('details'),title=document.createElement('summary');
     item.dataset.id=t.id;item.dataset.state=t.status;item.open=expanded.has(String(t.id));
     const mark=document.createElement('span');
     mark.textContent=({done:'✓',failed:'!',in_progress:'●',pending:'○'})[t.status];
     title.append(mark,document.createTextNode(t.label));item.append(title);
     const description=document.createElement('p');description.textContent=t.result||t.status.replace('_',' ');
     item.append(description);
     if(t.reviewFields?.length)description.textContent+=' · Review '+t.reviewFields.join(', ');
     for(const source of t.sources||[]){
       const p=document.createElement('p');
       p.textContent=source.url;
       item.append(p);
     }
     return item;
   });
   $('items').replaceChildren(...entries);
 }
 $('activityToggle').onclick=()=>{
   $('items').hidden=!$('items').hidden;
   $('activityToggle').setAttribute('aria-expanded',String(!$('items').hidden));refresh();
 };
 function task(v){
   activity.hidden=!v;
   if(!v){$('items').hidden=true;$('items').replaceChildren();$('activityToggle').setAttribute('aria-expanded','false');revision++;return}
   $('count').textContent=v.id+' / '+v.total;
   $('track').firstElementChild.style.transform='scaleX('+((v.id-1)/v.total)+')';
   const prefix=document.createElement('span');prefix.className='prefix';prefix.textContent='Task '+v.id+'/'+v.total+' · ';
   $('taskLine').replaceChildren(prefix,document.createTextNode(v.label));
   $('taskLine').dataset.label=v.label;
   if(!paused)$('phase').textContent=site||({researchAndFindPath:'Researching',insertTableToDoc:'Creating table',appendRowToDocTable:'Adding row',pasteStructuredToDoc:'Writing to Docs',pasteIntoGoogleDoc:'Writing to Docs',waitForAiResponse:'Waiting for reply'})[tool]||'In progress';
   refresh();bounds();
 }
 function badge(v){
   site=v?.host||'';
   const el=$('siteBadge');el.textContent=site?site[0].toUpperCase():'';
   if(v?.icon){const img=new Image();img.src=v.icon;el.replaceChildren(img)}
   if(!paused&&site)$('phase').textContent=site;
 }
 function reset(){
   clearIdle();paused=false;pause.hidden=true;tool='';badge(null);paint('');task(null);
 }
 window.resetMotion=reset;
 window.restoreMotion=s=>{
   pause.hidden=false;setPause(s);paint(s.live&&!s.ready?'retry':'working');
   if(s.task)task({...s.task,total:s.total});
 };
 $('request').addEventListener('input',()=>{touch();if(mode==='complete')paint('')});
 api.on((name,v)=>{
   if(name==='privacy'&&v){reset();return}
   if(window.locked)return;
   if(name==='pauseState')setPause(v);
   if(name==='progress'&&v.status==='CANCELLED'){reset();return}
   if(name==='progress'){
     clearIdle();tool=v.tool;
     pause.hidden=!activeGoal;
     if(!activeGoal||paused!==!!v.paused)setPause({paused:activeGoal&&v.paused});
     if(v.completed&&!v.failed&&$('pill').classList.contains('open')&&$('settings').hidden){
       paint('complete');$('status').textContent='Done';chime();
       waitForIdle();
     }else if(!retrying)paint(activeGoal?(v.status==='RUNNING'?'thinking':'working'):'');
   }
   if(name==='progress'&&v.status==='DONE'&&(!v.completed||v.failed))waitForIdle();
   if(name==='progress'&&v.completed&&v.failed){$('status').textContent='Partial';note('Some checklist items failed',5000)}
   if(name==='taskProgress')task(v);
   if(name==='researchSite')badge(v);
   if(name==='researchStatus'&&activeGoal&&!paused){paint('working');$('phase').textContent=v;$('status').textContent='Researching'}
   if((name==='switching'||name==='retry')&&pill.classList.contains('open'))paint('retry');
   if(['ready','offline','liveBlocked','fatal'].includes(name))paint(activeGoal?'working':'');
   if(name==='play'&&!activeGoal&&mode!=='complete')paint('');
   if(name==='transcript'||name==='play'){touch();if(mode==='complete')paint('')}
 });
 new ResizeObserver(bounds).observe(activity);
})();
