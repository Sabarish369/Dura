const duraTargets=new Map();
function indexViewportControls(){
  const start=performance.now(), items=[], previous=new Map();
  for(const [id,el] of duraTargets)previous.set(el,id);
  duraTargets.clear();
  let next=1;
  const visible=[];
  const extra=location.hostname==='docs.google.com'&&!/\/d\//.test(location.pathname)?',[aria-label][tabindex],[aria-label][data-id]':'';
  for(const el of document.querySelectorAll('button,a[href],input,select,textarea,video,[role="button"],[tabindex="0"],[contenteditable=true],[contenteditable=""],[contenteditable=plaintext-only],[role=textbox],[role=option],.docs-homescreen-grid-item,.docs-homescreen-list-item,[data-docid],[data-testid=send-button]'+extra)){
    if(privateTarget(el))continue;
    const r=el.getBoundingClientRect();
    if(!r.width||!r.height||r.bottom<0||r.top>innerHeight||r.right<0||r.left>innerWidth||
      el.matches(':disabled')||el.closest('[inert],[aria-hidden="true"]')||
      !el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))continue;
    visible.push([el,r]);
    if(previous.has(el))duraTargets.set(previous.get(el),el);
  }
  for(const [el,r] of visible){
    while(duraTargets.has(next))next++;
    const id=previous.get(el)??next++;
    duraTargets.set(id,el);
    if(el.dataset.duraId!==String(id))el.dataset.duraId=String(id);
    const label=(el.ariaLabel||el.labels?.[0]?.innerText||el.dataset.placeholder||el.getAttribute("aria-placeholder")||(!el.isContentEditable&&el.innerText?.trim())||el.placeholder||el.title||
      el.querySelector('img')?.alt||(el.matches('input[type=submit],input[type=button]')?el.value:'')||el.name||el.tagName).replace(/\s+/g,' ').slice(0,120);
    items.push({id,...(el.matches('[data-testid=send-button],button.send-button')?{aiSend:true}:{}),tag:el.localName,role:el.role||"",isContentEditable:el.isContentEditable,value:el.matches("select,input[type=button],input[type=submit]")?el.value.slice(0,80):"",label,rect:{x:r.x,y:r.y,w:r.width,h:r.height}});
  }
  for(const [el,id] of previous)if(!duraTargets.has(id)||duraTargets.get(id)!==el)delete el.dataset.duraId;
  const payloadBytes=new Blob([JSON.stringify(items)]).size,baselineScreenshotBytes=1800000;
  return {hasSensitive:hasSensitiveField(),items,payloadBytes,traversalMs:performance.now()-start,baselineScreenshotBytes,
    bandwidthSavedPct:((1-payloadBytes/baselineScreenshotBytes)*100).toFixed(1)};
}


let duraSnapshot=new Map();
function getPageContext(){
  if(hasSensitiveField())throw Error('PRIVACY_PAUSE');
  const stats=indexViewportControls();
  duraSnapshot=new Map(stats.items.map(x=>[x.id,{el:duraTargets.get(x.id),label:x.label}]));
  updateTelemetry(stats);
  const url=new URL(location.href);
  const typingPrompt=Array.from(document.querySelectorAll('#words .word')).filter(el=>el.getBoundingClientRect().height&&el.getBoundingClientRect().top<innerHeight&&!el.classList.contains('correct')).slice(0,60).map(el=>el.textContent).join(' ').slice(0,2400);
  return {typingPrompt,title:document.title,url:url.origin+url.pathname,hasSensitive:stats.hasSensitive,controls:stats.items};
}
function highlight(el){
  const r=el.getBoundingClientRect(),ring=document.createElement('div');
  ring.className='ring';
  Object.assign(ring.style,{top:r.top+'px',left:r.left+'px',width:r.width+'px',height:r.height+'px'});
  Object.assign(ring.style,{position:'fixed',outline:'2px solid white',boxShadow:'0 0 0 4px black',pointerEvents:'none',zIndex:2147483647,borderRadius:'6px'});document.documentElement.append(ring);
  const ms=pointerCue(r.left+r.width/2,r.top+r.height/2);
  if(ms)ring.animate([{opacity:0},{opacity:1,offset:.5},{opacity:0}],{duration:ms+360,fill:'forwards'});
  setTimeout(()=>ring.remove(),ms+370);
  return ms;
}
async function executeTool(name,args={}){
  try{
    if(hasSensitiveField())throw Error('PRIVACY_PAUSE');
    let result='Done';
    if(name==='_adapter'){
      if(!['docUI','watchPaste','pasteStatus','structured','answer','titleInput','canvasActive','draftSelected','findInput','findSend','selectItem','extractContent','focused','selectAll','watchKey','keyReceived','selected','sourceText','pagePoint'].includes(args.action))throw Error('Invalid adapter method');
      result=adapter[args.action](...args.params);
    }else if(name==='getPageContext')result=getPageContext();
    else if(name==='getPageSummary'){
      const text=[];
      const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
      let n,size=0;
      while((n=walker.nextNode())&&size<6000){
        const el=n.parentElement,s=n.textContent.trim();
        if(!s||!el||privateTarget(el)||el.closest('script,style,textarea,[contenteditable],[aria-hidden=true]')||!el.checkVisibility())continue;
        const r=el.getBoundingClientRect();
        if(r.bottom>0&&r.top<innerHeight&&r.left<innerWidth&&r.right>0){text.push(s.slice(0,6000-size));size+=s.length}
      }
      result={title:document.title,text:text.join(' ')};
    }else if(name==='scrollPage'){
      if(!['up','down'].includes(args.direction))throw Error('Invalid direction');
      window.scrollBy({top:(args.direction==='up'?-1:1)*Math.min(5000,Math.abs(Number(args.amount)||500)),behavior:'smooth'});
    }else if(name==='controlMedia'){
      const list=[...document.querySelectorAll('video,audio')];
      const media=list.find(m=>!m.paused)||list.find(m=>m.getClientRects().length)||list[0];
      if(!media||!['play','pause','toggle'].includes(args.action))throw Error('No media');
      if(args.action==='play'||args.action==='toggle'&&media.paused)await media.play();else media.pause();
    }else if(['clickElement','typeText'].includes(name)){
      const saved=duraSnapshot.get(args.id),el=saved?.el;
      if(!el||el.dataset.duraId!==String(args.id))throw Error('STALE_ELEMENT_REINDEX_REQUIRED');
      if(privateTarget(el))throw Error('PRIVACY_PAUSE');
      const stats=indexViewportControls();
      updateTelemetry(stats);
      if(!el||el.dataset.duraId!==String(args.id)||el!==duraTargets.get(args.id)||saved.label!==stats.items.find(x=>x.id===args.id)?.label)throw Error('STALE_ELEMENT_REINDEX_REQUIRED');
      duraSnapshot.clear();
      if(el.matches('input[type=password],input[type=file],[autocomplete^="cc-"],[autocomplete="one-time-code"]'))throw Error('Protected field');
      const duration=highlight(el);
      if(duration){
        await new Promise(resolve=>setTimeout(resolve,duration));
        if(!el.isConnected||el.dataset.duraId!==String(args.id)||duraTargets.get(args.id)!==el)throw Error('STALE_ELEMENT_REINDEX_REQUIRED');
        if(hasSensitiveField()||privateTarget(el))throw Error('PRIVACY_PAUSE');
      }
      if(name==='clickElement'&&adapter.isCard(el))result={doubleClick:adapter.selectItem('',args.id)};
      else if(name==='clickElement')el.click();
      else if(el.isContentEditable||el.matches('textarea[placeholder*="Ask" i],textarea#prompt-textarea'))result={rich:true};
      else{
        if(!el.matches('input,textarea,select')||el.readOnly||typeof args.text!=='string')throw Error('Not editable');
        el.focus();
        if(hasSensitiveField()||privateTarget(el)||!el.isConnected)throw Error('PRIVACY_PAUSE');
        const proto=el instanceof HTMLInputElement?HTMLInputElement.prototype:el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLSelectElement.prototype;
        Object.getOwnPropertyDescriptor(proto,'value').set.call(el,args.text);
        for(const type of ['input','change'])el.dispatchEvent(new Event(type,{bubbles:true,composed:true}));
        if(args.submit===true){
          const form=el.form;
          let submitted=false;
          const mark=()=>submitted=true;
          form?.addEventListener('submit',mark);
          const ok=el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true}));
          form?.removeEventListener('submit',mark);
          if(ok&&!submitted&&form?.isConnected)form.requestSubmit();
        }
      }
    }else throw Error('Unsupported action');
    return {ok:true,result};
  }catch(e){return {ok:false,error:e.message}}
}
