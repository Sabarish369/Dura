
// Executed only in Dura's isolated CDP world, using Playwright Core 1.55.1.
module.exports=function actionPage(op,a){
 const pw=globalThis.duraPlaywright;
 const active=()=>{let e=document.activeElement;while(e?.shadowRoot?.activeElement)e=e.shadowRoot.activeElement;return e};
 const hit=(x,y)=>{
   let e=document.elementFromPoint(x,y);
   while(e?.shadowRoot){const child=e.shadowRoot.elementFromPoint(x,y);if(!child||child===e)break;e=child}
   return e;
 };
 const visible=n=>n.getClientRects().length&&n.checkVisibility({checkVisibilityCSS:true,checkOpacity:true});
 const protectedField='input[type=file],input[type=password],input[autocomplete*="cc-"],[autocomplete~="one-time-code"]';
 const blocked=e=>!e||privateTarget(e)||e.matches(protectedField)||e.closest('[inert],[aria-disabled=true],:disabled');
 const dimensions=()=>({width:innerWidth,height:innerHeight,x:scrollX,y:scrollY});
 if(op==='guard'){
   if([...document.querySelectorAll('iframe[src*="recaptcha"],iframe[src*="hcaptcha"],iframe[src*="challenges.cloudflare"],[id="captcha"],[id="challenge-form"]')].some(visible)
     ||/verify (?:that )?you are human|i.m not a robot|complete the captcha/i.test(document.body?.innerText?.slice(0,2000)||''))return {error:'Human verification or protected checkout requires manual input'};
   return dimensions();
 }
 if(op==='snapshot'){
   if(hasSensitiveField(document,true))return {error:'Protected fields excluded from accessibility. Use the DOM index.'};
   const yaml=pw.ariaSnapshot(document.body,{mode:'expect'});
   return {yaml:yaml.slice(0,16000),truncated:yaml.length>16000};
 }
 if(op==='role'||op==='point'||op==='choices'){ 
   const selector='internal:role='+a.role+'[name='+JSON.stringify(a.name)+'s]';
   const els=pw.querySelectorAll(pw.parseSelector(selector),document).filter(visible);
   if(!els.length)return {missing:true};
   const scope=el=>{
     const parent=el.parentElement?.closest('[aria-label],[id]');
     const area=parent?.getAttribute('aria-label')||parent?.id||'';
     const url=el.closest('a[href]')?.href;
     const link=url?new URL(url):null;
     return [area.slice(0,100),link?.origin===location.origin?link.pathname:''].join('|');
   };
   const matches=els.filter(el=>!blocked(el)&&(!a.scope||scope(el)===a.scope));
   if(!matches.length||matches.length!==els.length&&!a.scope)return {error:'Protected or changed target'};
   if(matches.length>1||op==='choices'){
     if(matches.length>8) return {error:'Too many matching controls. Choose a more specific name.'};
     const choices=matches.map((el,i)=>{
       const rect=el.getBoundingClientRect();
       const visible=rect.bottom>0&&rect.top<innerHeight&&rect.right>0&&rect.left<innerWidth;
       if(visible){
         const tag=document.createElement('div');
         tag.textContent=String(i+1);
         Object.assign(tag.style,{position:'fixed',left:rect.left+'px',top:rect.top+'px',background:'black',color:'white',border:'2px solid white',padding:'5px 9px',borderRadius:'9px',font:'bold 15px sans-serif',zIndex:2147483647,pointerEvents:'none'});
         document.documentElement.append(tag);
         setTimeout(()=>tag.remove(),12000);
       }
       return {scope:scope(el),visible};
     });
     return {ambiguous:matches.length>1,choices};
   }
   const el=matches[0];
   if(privateTarget(el))return {error:'PRIVACY_PAUSE'};
   if(blocked(el))return {error:'Protected or disabled control'};
   el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
   const r=el.getBoundingClientRect(),x=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2,y=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
   if(!el.contains(hit(x,y)))return {missing:true};
   globalThis.duraRole=el;
   return {x,y,scope:scope(el)};
 }
 if(op==='safeReplay'){
   const e=hit(a.x,a.y);
   const control=globalThis.duraRole;
   if(blocked(e)||!control?.contains(e)||control.closest('form,[role=dialog],[role=alertdialog]')||control.matches('input,button[type=submit],a[download],a[target]'))return {ok:false};
   if(control.matches('a[href]')){
     const url=new URL(control.href);
     if(url.origin!==location.origin||url.search)return {ok:false};
   }
   return {ok:true};
 }
 if(op==='fill'||op==='press'){
   const el=globalThis.duraRole;
   if(el?.isConnected&&privateTarget(el))return {error:'PRIVACY_PAUSE'};
   if(!el?.isConnected||blocked(el))return {error:'Control changed'};
   if(op==='fill'){
     if(el.readOnly||!(el.matches('input,textarea')||el.isContentEditable))return {error:'Control is not writable'};
     const result=pw.fill(el,a.text);
     if(result==='done')return {done:true};
     if(result!=='needsinput')return {error:'Unable to select field'};
   }else el.focus();
   if(active()!==el)return {error:'Focus changed'};
   return {ready:true};
 }
 if(op==='focused'){
   const e=active();
   return {ready:!blocked(e)&&!e.readOnly&&(e.matches('input,textarea')||e.isContentEditable||e.matches('canvas,[role=textbox]'))};
 }
 const e=hit(a.x,a.y);
 if(privateTarget(e))return {error:'PRIVACY_PAUSE'};
 if(blocked(e)||a.role&&!globalThis.duraRole?.contains(e))return {error:'Protected or changed target'};
 if(op==='check')return {same:e===globalThis.duraHit};
 globalThis.duraHit=e;
 const control=e.closest('button,a,[role=button],[role=link],input,textarea')||e;
 const label=(control.ariaLabel||control.title||control.innerText||'').slice(0,140);
 const ring=document.createElement('div');
 Object.assign(ring.style,{position:'fixed',pointerEvents:'none',zIndex:2147483647,top:a.y-16+'px',left:a.x-16+'px',width:'32px',height:'32px',borderRadius:'50%',outline:'2px solid white',boxShadow:'0 0 0 4px black,0 4px 14px #0004',background:'#fff2',backdropFilter:'blur(1px)'});
 document.documentElement.append(ring);setTimeout(()=>ring.remove(),530);
 return {label,send:control.matches('[data-testid=send-button],button.send-button')||/^send(?: (?:message|prompt))?$/i.test(label.trim())};
};
