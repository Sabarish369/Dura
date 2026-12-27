
// No planner, screenshots or API calls. Only a DOM evaluation in the source tab.
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const ready=new WeakMap();
const DEFAULT_TIMEOUT=30000;
const pending=new WeakMap();
const timeoutError=()=>Error('AI wait timed out. Conversation kept open. Do not resend the prompt or copy a partial answer.');
async function boundedRead(b,tab,site,deadline){
 let timer;
 try{
   return await Promise.race([read(b,tab,site),new Promise((_,reject)=>{
     timer=setTimeout(()=>reject(timeoutError()),Math.max(1,deadline-Date.now()));
   })]);
 }finally{clearTimeout(timer)}
}
function detect(b,tab=b.current){
 if(!tab||!b.available(tab))return;
 const u=new URL(tab.wc.getURL());
 if(b.testing&&b.fixtureOrigin===u.origin)return /^\/(gemini|chatgpt)(?:\/|$)/.exec(u.pathname)?.[1];
 if(u.origin==='https://gemini.google.com')return 'gemini';
 if(u.origin==='https://chatgpt.com')return 'chatgpt';
}
function observe(site){
 const gemini=site==='gemini';
 const visible=e=>e.getClientRects().length&&e.checkVisibility({checkVisibilityCSS:true,checkOpacity:true});
 const outer=gemini?'model-response,[data-test-id="model-response"]':'[data-message-author-role="assistant"]';
 const selector=gemini&&!document.querySelector(outer)?'message-content,.model-response-text':outer;
 const blocks=[...document.querySelectorAll(selector)].filter(el=>!el.parentElement?.closest(selector)&&!el.closest('user-query,[data-message-author-role="user"],[hidden],nav,aside')&&el.getClientRects().length);
 const last=blocks.at(-1);
 const body=last?.querySelector(gemini?'.model-response-text,message-content':'.markdown')||last;
 const user=[...document.querySelectorAll(gemini?'user-query,[data-test-id="user-query"]':'[data-message-author-role="user"]')].at(-1);
 const awaiting=!!user&&(!last||!!(last.compareDocumentPosition(user)&Node.DOCUMENT_POSITION_FOLLOWING));
 const selectors='button[aria-label^="Stop" i]:not([aria-label*="reading" i]):not([aria-label*="audio" i]),button[data-testid="stop-button"],[data-is-streaming="true"]'+(gemini?', [aria-busy="true"], mat-spinner, mat-progress-spinner, [role=progressbar], .loading-spinner, .response-loading, [data-test-id="loading-spinner"]':'');
 const busy=[...document.querySelectorAll(selectors)].some(visible);
 return {count:blocks.length,text:body?.innerText?.trim()||'',awaiting,busy};
}
function check(b,tab,site){
 if(b.lock())throw Error('PRIVACY_PAUSE');
 if(b.cancelled?.())throw Error('Cancelled');
 if(b.current!==tab||detect(b,tab)!==site)throw Error('AI wait stopped. The conversation tab changed.');
}
async function read(b,tab,site){
 check(b,tab,site);
 const cmd=(m,p)=>tab.wc.debugger.sendCommand(m,p);
 const {frameTree}=await cmd('Page.getFrameTree');
 const {executionContextId}=await cmd('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'dura-response'});
 const result=await cmd('Runtime.evaluate',{contextId:executionContextId,expression:'('+observe+')('+JSON.stringify(site)+')',returnByValue:true});
 check(b,tab,site);
 if(!result.result?.value)throw Error('AI response context unavailable');
 return result.result.value;
}
const transient=e=>/context|detached|no frame|cannot find frame|page changed|navigation/i.test(e.message);
async function waitForAiResponse(b,{site='auto',timeoutMs=DEFAULT_TIMEOUT}={},baseline){
 const tab=baseline?.tab||b.current,detected=detect(b,tab);
 if(!detected||site!=='auto'&&site!==detected)throw Error('Open the requested Gemini or ChatGPT conversation first');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>2147483647)throw Error('Use a positive timeout in milliseconds');
 if(b.aiWait)throw Error('Already waiting for the active answer');
 site=detected;
 const start=Date.now(),end=start+Math.min(timeoutMs,DEFAULT_TIMEOUT);
 baseline??=pending.get(tab);
 const token=b.aiWait={site,tab};
 let previous,stableSince=0,polls=0,lastSecond=-1;
 const cached=ready.get(tab);
 try{
   while(Date.now()<end){
     check(b,tab,site);
     const second=Math.floor((Date.now()-start)/1000);
     if(second!==lastSecond){b.emit('aiWait',{site,seconds:second});lastSecond=second}
     let state;
     try{state=await boundedRead(b,tab,site,end)}catch(e){if(!transient(e))throw e}
     const now=Date.now();
     if(now>=end)break;
     const fresh=state&&(!baseline||state.count>baseline.count||state.text!==baseline.text);
     if(!fresh||state.busy||state.awaiting||!state.text){
       previous=null;polls=0;ready.delete(tab);
     }else{
       if(previous?.text!==state.text||previous.count!==state.count){
         stableSince=now;polls=0;previous=state;
       }else polls++;
       const same=!baseline&&lastSecond===0&&cached&&cached.url===tab.wc.getURL()&&cached.text===state.text&&cached.count===state.count&&ready.get(tab)===cached;
       if(same||polls>=5&&now-stableSince>=2500){
         check(b,tab,site);
         pending.delete(tab);
         ready.set(tab,{url:tab.wc.getURL(),count:state.count,text:state.text});
         return {ok:true,site,waitedMs:now-start,textLength:state.text.length,preview:state.text.slice(0,120)};
       }
     }
     await delay(Math.max(0,Math.min(500,end-Date.now())));
   }
   throw timeoutError();
 }finally{
   if(b.aiWait===token){b.aiWait=null;b.emit('aiWait',null)}
 }
}
async function submit(b,fn){
 const tab=b.current,site=detect(b,tab);
 if(!site)return fn();
 const before=await boundedRead(b,tab,site,Date.now()+DEFAULT_TIMEOUT);
 if(before.busy)throw Error('An answer is already generating. Wait before submitting another prompt.');
 ready.delete(tab);
 let result;
 try{result=await fn()}catch(e){
   if(!transient(e)||tab!==b.current||detect(b,tab)!==site)throw e;
   result={submitRequested:true};
 }
 if(result?.executed===false||result?.cleared||result?.alreadyEmpty||result?.submitRequested===false)return result;
 pending.set(tab,{tab,...before});
 const response=await waitForAiResponse(b,{site});
 return {...(typeof result==='object'?result:{}),submitRequested:true,response};
}
async function confirmReady(b,tab,site){
 const cached=ready.get(tab);
 if(!cached)throw Error('AI wait required before copying.');
 const state=await boundedRead(b,tab,site,Date.now()+3000);
 if(state.busy||state.awaiting||!state.text||cached.url!==tab.wc.getURL()||cached.count!==state.count||cached.text!==state.text){
   ready.delete(tab);
   throw Error('AI wait stopped. The answer changed during copying. Leave the conversation open.');
 }
}
module.exports={detect,submit,waitForAiResponse,confirmReady};
