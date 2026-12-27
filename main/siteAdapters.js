const aiWait=require('./aiWait');
const workspace=require('./workspace');
const transfers=require('./docTransfer');
const {clipboard,ClipboardItem}=require('electron');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const generic=['[contenteditable=true]','[contenteditable=""]','[contenteditable=plaintext-only]','textarea'];
const send=['button[aria-label^="Send" i]','button[aria-label^="Submit" i]'];
const sites={
 gemini:{url:'https://gemini.google.com/app',inputs:['rich-textarea .ql-editor[contenteditable=true]','div.ql-editor[contenteditable=true]','rich-textarea [contenteditable=true]','[role=textbox][contenteditable=true]','rich-textarea textarea','textarea[aria-label*="prompt" i]'],buttons:['button.send-button',...send]},
 chatgpt:{url:'https://chatgpt.com/',inputs:['#prompt-textarea','div[contenteditable=true][id*="prompt"]','textarea[placeholder*="Ask" i]','div[contenteditable=true][data-placeholder]'],buttons:['[data-testid=send-button]',...send]},
 claude:{url:'https://claude.ai/new',inputs:['.ProseMirror[contenteditable=true]',...generic],buttons:send},
 perplexity:{url:'https://www.perplexity.ai/',inputs:['#ask-input',...generic],buttons:send},
 docs:{url:'https://docs.google.com/document/u/0/'},
 generic:{inputs:generic,buttons:send}
};
function identify(raw,b){
 const url=new URL(raw);
 if(b.testing&&url.origin===b.fixtureOrigin)return url.pathname.split('/')[1]||'generic';
 if(url.protocol!=='https:'||url.port)return 'generic';
 return Object.keys(sites).find(k=>sites[k].url&&new URL(sites[k].url).hostname===url.hostname)|| (url.hostname==='perplexity.ai'?'perplexity':'generic');
}
function target(site,b){
 const key=String(site||'').trim().toLowerCase();
 const name=Object.hasOwn(sites,key)?key:identify(key.startsWith('https://')?key:'https://'+key,b);
 if(!Object.hasOwn(sites,name)||!sites[name].url||name==='docs')throw Error('Choose Gemini, ChatGPT, Claude or Perplexity');
 return {name,url:b.testing&&b.fixtureOrigin?b.fixtureOrigin+'/'+name:sites[name].url};
}
// This factory runs only in the isolated tools world, sharing the index and privacy checks.
function createAdapter(config){
 let editor;
 const cards='[role=option],.docs-homescreen-grid-item,.docs-homescreen-list-item,[data-docid]';
 const available=el=>el&&displayed(el)&&!el.matches(':disabled,[aria-disabled=true],:read-only:is(input,textarea)')&&!el.closest('[inert],[aria-hidden=true]')&&!el.matches(sensitiveSelector);
 const find=(selectors,root=document)=>{
   for(const selector of selectors){
     const matches=[...root.querySelectorAll(selector)].filter(available);
     if(matches.length>1)throw Error('Multiple matches. Choose a specific control.');
     if(matches.length)return matches[0];
   }
 };
 function point(el){
   if(!available(el))return null;
   const r=el.getBoundingClientRect();
   const x=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2,y=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
   if(!el.contains(document.elementFromPoint(x,y)))throw Error('Control is covered');
   return {x,y};
 }
 function findInput(id){
   editor=id?duraTargets.get(id):find(config.inputs);
   if(!editor)return null;
   if(!editor.isContentEditable&&!editor.matches('textarea,input[type=text],input:not([type]),input[type=search]'))throw Error('Not editable');
   return point(editor);
 }
 function findSend(){
   const form=editor?.closest('form');
   return point((form&&find(config.buttons,form))||find(config.buttons));
 }
 function selectItem(query,id){
   if(id)return point(duraTargets.get(id)?.closest(cards)||duraTargets.get(id));
   const key=query.trim().toLowerCase();
   if(!key)throw Error('Specify a document title');
   const candidates=[...document.querySelectorAll(cards+',[aria-label]')].filter(available);
   const labels=e=>[e.innerText,e.ariaLabel].filter(Boolean).map(s=>s.trim().toLowerCase());
   let choices=candidates.filter(e=>labels(e).includes(key));
   if(!choices.length)choices=candidates.filter(e=>e.matches(cards)&&labels(e).some(l=>l.includes(key)));
   const unique=[...new Set(choices.map(e=>e.closest(cards)||e))];
   if(unique.length>1)throw Error('Multiple documents match. Specify the exact title.');
   return point(unique[0]);
 }
 function extractContent(query){
   if(config.docs){
     const view=document.querySelector('.kix-appview-editor');
     if(view){
       const vr=view.getBoundingClientRect();
       for(const page of view.querySelectorAll('.kix-page,.kix-canvas-tile-content,canvas')){
         const r=page.getBoundingClientRect();
         const left=Math.max(vr.left,r.left,0),right=Math.min(vr.right,r.right,innerWidth);
         const top=Math.max(vr.top,r.top,0),bottom=Math.min(vr.bottom,r.bottom,innerHeight);
         if(right-left<30||bottom-top<30)continue;
         for(const fraction of [.4,.65,.2]){
           const x=(left+right)/2,y=top+(bottom-top)*fraction;
           const hit=document.elementFromPoint(x,y);
           if(hit&&view.contains(hit)&&!hit.closest('button,a,input,textarea,[role=dialog],[role=menu],[role=toolbar]'))return {x,y};
         }
       }
       return null;
     }
     // A single document can span many visible canvas tiles.
     for(const selector of ['.kix-page canvas','.kix-canvas-tile-content','canvas','.kix-appview-editor']){
       for(const tile of document.querySelectorAll(selector)){
         if(!available(tile))continue;
         try{return point(tile)}catch{/* another tile may be unobstructed */}
       }
     }
     return null;
   }
   const selected=getSelection()?.toString();
   if(selected&&!query)return selected;
   const roots=[...document.querySelectorAll('article,main,[role=main],textarea,[contenteditable=true]')].filter(available);
   const text=e=>e.matches('textarea')?e.value:e.innerText;
   const matches=roots.filter(e=>!query||[e.ariaLabel,text(e)].some(s=>s?.toLowerCase().includes(query.toLowerCase())));
   const leaves=matches.filter(e=>!matches.some(other=>other!==e&&e.contains(other)));
   if(leaves.length!==1)throw Error('Select the source text or specify one matching section');
   return text(leaves[0]);
 }
 function focused(){
   if(!available(editor)||document.activeElement!==editor)throw Error('Editor lost focus');
   return editor.isContentEditable?editor.innerText:editor.value;
 }
 let watched,received=false;
 function watchKey(key){
   watched?.abort();
   watched=new AbortController();received=false;
   let target=document;
   while(target.activeElement?.tagName==='IFRAME'){
     const child=target.activeElement.contentDocument;
     if(!child)return false;
     target=child;
   }
   target.addEventListener('keydown',event=>{
     if(event.isTrusted&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()===key.toLowerCase())received=true;
   },{capture:true,signal:watched.signal});
   return true;
 }
 function keyReceived(){watched?.abort();return received}
 function selected(){
   const el=document.activeElement;
   if(el?.matches(sensitiveSelector))throw Error('PRIVACY_PAUSE');
   if(el?.matches('input,textarea'))return el.value.slice(el.selectionStart,el.selectionEnd);
   return getSelection()?.toString()||'';
 }
 function sourceText(selector){
   const list=[...document.querySelectorAll(selector)].filter(available);
   if(list.length!==1)throw Error('Specify one visible source element');
   const el=list[0];
   if(el.closest(sensitiveSelector)||el.querySelector(sensitiveSelector))throw Error('Protected field');
   return el.innerText;
 }
 function pagePoint(){
   for(const el of document.querySelectorAll('main,article,[role=main],body')){
     const r=el.getBoundingClientRect();
     for(const frac of [.5,.25,.75,.1,.9]){
       const x=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2;
       const y=Math.max(0,r.top)+(Math.min(innerHeight,r.bottom)-Math.max(0,r.top))*frac;
       const at=document.elementFromPoint(x,y);
       if(el.contains(at)&&!at.closest('button,a,input,textarea,select,[onclick],[role=button],[contenteditable]'))return {x,y};
     }
   }
   throw Error('Select the text or specify a source element');
 }
 function draftSelected(){
   const text=focused();
   if(!editor.isContentEditable)return editor.selectionStart===0&&editor.selectionEnd===text.length;
   const selection=getSelection();
   if(!selection.rangeCount||selection.isCollapsed)return false;
   const range=selection.getRangeAt(0);
   if(!editor.contains(range.commonAncestorContainer))return false;
   const all=document.createRange();all.selectNodeContents(editor);
   return range.toString()===all.toString();
 }
 function titleInput(){
   editor=find(['input.docs-title-input','input[aria-label="Document title" i]']);
   return point(editor);
 }
 let pasteWatch;
 function watchPaste(expected){
   pasteWatch?.controller.abort();
   const controller=new AbortController(),state=pasteWatch={controller,paste:false,input:false};
   const frame=document.querySelector('iframe.docs-texteventtarget-iframe');
   const targets=[document,frame?.contentDocument,document.activeElement?.contentDocument].filter(Boolean);
   for(const target of new Set(targets)){
     const opts={capture:true,signal:controller.signal};
     target.addEventListener('paste',e=>{if(e.isTrusted&&e.clipboardData?.getData('text/plain')?.replaceAll('\r\n','\n')===expected.replaceAll('\r\n','\n'))state.paste=true},opts);
     target.addEventListener('input',e=>{
       if(!e.isTrusted)return;
       const norm=s=>s?.replace(/\s+/g,' ').trim();
       if(e.inputType==='insertFromPaste'||e.data===expected||e.target.isContentEditable&&norm(e.target.innerText)?.includes(norm(expected)))state.input=true;
     },opts);
   }
   return true;
 }
 function pasteStatus(stop){
   if(stop)pasteWatch?.controller.abort();
   return {paste:!!pasteWatch?.paste,input:!!pasteWatch?.input};
 }
 function canvasActive(){
   const el=document.activeElement;
   const target=document.querySelector('iframe.docs-texteventtarget-iframe');
   if(target)return el===target;
   return !!el?.matches('canvas,.docs-texteventtarget-iframe,iframe[title*="document" i],.kix-appview-editor,.kix-appview-editor [contenteditable=true]');
 }
 return {docUI,...docTools,titleInput,canvasActive,watchPaste,pasteStatus,draftSelected,findInput,findSend,selectItem,extractContent,focused,watchKey,keyReceived,selected,sourceText,pagePoint,
   selectAll(){focused();if(editor.isContentEditable)getSelection().selectAllChildren(editor);else editor.select();return true},
   isCard:el=>config.docs&&!/\/document\/(?:u\/\d+\/)?d\//.test(location.pathname)&&!!el.closest(cards+',[aria-label][tabindex]:not(button):not(input):not(a),[aria-label][data-id]')};
}
function config(b){
 const key=identify(b.current.wc.getURL(),b);
 return {...(Object.hasOwn(sites,key)?sites[key]:sites.generic),docs:key==='docs'};
}
function session(b){
 const tab=b.current;let version=b.version;
 const initial=tab&&new URL(tab.wc.getURL());
 const documentEpoch=tab?.documentEpoch;
 async function check(){
   if(b.cancelled?.())throw Error('Cancelled');
   if(b.lock())throw Error('PRIVACY_PAUSE');
   if(version!==b.version&&b.available(tab)&&tab===b.current&&initial.hostname==='docs.google.com'&&documentEpoch===tab.documentEpoch){
     const now=new URL(tab.wc.getURL());
     if(initial.origin===now.origin&&initial.pathname===now.pathname&&(!initial.searchParams.get('tab')||initial.searchParams.get('tab')===now.searchParams.get('tab'))){version=b.version;initial.search=now.search}
   }
   if(!b.available(tab)||tab!==b.current||version!==b.version||tab.wc.isLoadingMainFrame())throw Error('Page changed during transfer');
 }
 async function command(method,params,expected){
   await check();
   if(await b.sensitive())throw Error('PRIVACY_PAUSE');
   await check();
   if(expected!==undefined&&!sameText(await getClip(b).readText(),expected))throw Error('Clipboard changed before paste');
   if(params.type==='rawKeyDown'&&['Backspace','Delete'].includes(params.key)){
     if(!await inspect('draftSelected'))throw Error('Draft selection changed. Nothing deleted.');
   }
   return tab.wc.debugger.sendCommand('Input.'+method,params);
 }
 async function inspect(action,...params){
   await check();const result=await b.page('_adapter',{action,params});await check();return result;
 }
 async function wait(action,...params){
   for(let i=0;i<35;i++){
     const p=await inspect(action,...params);
     if(p)return p;
     await sleep(200);
   }
   throw Error('No visible '+action+' match');
 }
 async function click(point,count=1){
   for(let clickCount=1;clickCount<=count;clickCount++){
     for(const type of ['mousePressed','mouseReleased'])await command('dispatchMouseEvent',{...point,type,button:'left',clickCount});
   }
 }
 async function dispatchKey(key,expected,retry=true){
   const verify=key!=='Enter'&&await inspect('watchKey',key);
   const enter=key==='Enter',end=key==='End';
   const data={key,code:enter||end?key:'Key'+key.toUpperCase(),windowsVirtualKeyCode:enter?13:end?35:key.toUpperCase().charCodeAt(0),modifiers:enter?0:process.platform==='darwin'?4:2};
   const mac=process.platform==='darwin';
   const modifier={key:mac?'Meta':'Control',code:mac?'MetaLeft':'ControlLeft',windowsVirtualKeyCode:mac?91:17,modifiers:data.modifiers};
   if(!enter)await command('dispatchKeyEvent',{...modifier,type:'rawKeyDown'});
   try{
   await command('dispatchKeyEvent',{...data,type:enter?'keyDown':'rawKeyDown',...(enter?{text:'\r'}:{})},expected);
   await command('dispatchKeyEvent',{...data,type:'keyUp'});
   }finally{
     if(!enter&&b.available(tab))await tab.wc.debugger.sendCommand('Input.dispatchKeyEvent',{...modifier,type:'keyUp',modifiers:0}).catch(()=>{});
   }
   if(verify&&!await inspect('keyReceived')){
     if(retry&&(key==='End'||key==='a')){
       await sleep(200);
       return dispatchKey(key,expected,false);
     }
     throw Error(key==='v'?'Paste unconfirmed. Check the document before retrying.':'Editor missed Ctrl+'+key+'. Transfer stopped.');
   }
 }
 async function shortcut(action){
   const map={heading1:'A1',heading2:'A2',heading3:'A3',normal:'A0',bold:'b',italic:'i',underline:'u',bulletList:'S8',numberedList:'S7',alignCenter:'Se',alignLeft:'Sl',undo:'z',selectAll:'a'};
   if(!Object.hasOwn(map,action))throw Error('Unknown document shortcut');
   const combo=map[action],key=combo.slice(-1),digit=/[0-9]/.test(key);
   const modifiers=(process.platform==='darwin'?4:2)|(combo.startsWith('A')?1:combo.startsWith('S')?8:0);
   const data={modifiers,key:combo==='S8'?'*':combo==='S7'?'&':combo.startsWith('S')?key.toUpperCase():key,code:(digit?'Digit':'Key')+key.toUpperCase(),windowsVirtualKeyCode:key.toUpperCase().charCodeAt(0)};
   await command('dispatchKeyEvent',{...data,type:'rawKeyDown'});
   await command('dispatchKeyEvent',{...data,type:'keyUp'});
 }
 return {click,key:dispatchKey,shortcut,inspect,wait,check,command};
}
const hasDraft=text=>!!text.replace(/[\s\u200b\ufeff]/g,'');
async function clearDraft(b,id){
 if(!b.available(b.current)||identify(b.current.wc.getURL(),b)!=='gemini')throw Error('Open the Gemini prompt first');
 const s=session(b);
 await s.click(await s.wait('findInput',id));
 const original=await s.inspect('focused');
 if(!hasDraft(original))return {cleared:true,alreadyEmpty:true};
 for(const key of ['Backspace','Delete']){
   if(await s.inspect('focused')!==original)throw Error('Draft changed. Check the prompt before retrying.');
   await s.inspect('selectAll');
   const data={key,code:key,windowsVirtualKeyCode:key==='Backspace'?8:46};
   await s.command('dispatchKeyEvent',{...data,type:'rawKeyDown'});
   await s.command('dispatchKeyEvent',{...data,type:'keyUp'});
   await sleep(250);
   if(!hasDraft(await s.inspect('focused'))){
     await sleep(200);
     if(!hasDraft(await s.inspect('focused')))return {cleared:true};
   }
 }
 throw Error('Gemini kept the draft. Nothing was sent.');
}
async function insert(b,{text,submit},id){
 if(text===''&&b.current&&identify(b.current.wc.getURL(),b)==='gemini')return clearDraft(b,id);
 if(typeof text!=='string'||!text.trim()||text.length>200000)throw Error('Expected 1–200000 characters');
 const s=session(b);
 let draft;
 for(let attempt=0;attempt<3;attempt++){
   await s.click(await s.wait('findInput',id));
   await sleep(90);
   try{draft=await s.inspect('focused');break}
   catch(e){if(e.message!=='Editor lost focus'||attempt===2)throw e;await s.check();await sleep(180)}
 }
 if(!id&&hasDraft(draft))throw Error('Editor already has a draft. Use clearDraft on Gemini only if the user asked to delete or replace it.');
 if(id||draft)await s.inspect('selectAll');
 await s.command('insertText',{text});
 await sleep(160);
 const normalize=x=>x.replace(/\s+/g,' ').trim();
 if(normalize(await s.inspect('focused'))!==normalize(text))throw Error('Check the inserted text. Submission stopped.');
 if(submit===true){
   let button;
   for(let i=0;i<8&&!button;i++){button=await s.inspect('findSend');if(!button)await sleep(120)}
   if(normalize(await s.inspect('focused'))!==normalize(text))throw Error('Draft changed. Submission stopped.');
   if(button)await s.click(button);else await s.key('Enter');
 }
 return {inserted:text.length,submitRequested:submit===true};
}
async function switchTo(b,dest){
 const active=b.current;
 if(active&&identify(active.wc.getURL(),b)===dest.name)return;
 const matches=b.tabs.filter(t=>b.available(t)&&!!t.privateMode===!!active?.privateMode&&identify(t.wc.getURL(),b)===dest.name);
 if(matches.length>1)throw Error('Multiple target tabs. Close extras or select one.');
 if(matches.length){
   const tab=matches[0];
   await tab.win.show();if(!tab.remote)tab.win.focus();
   if(b.testing&&!tab.remote)tab.win.emit('focus');
 }else await b.open(dest.url,!!active?.privateMode);
 await b.settle();
 if(!b.current||identify(b.current.wc.getURL(),b)!==dest.name)throw Error('Target changed. Nothing inserted.');
}
async function selectDocument(b,query){
 let s=session(b);
 if(!config(b).docs)throw Error('Open Google Docs first');
 const inside=()=>b.available(b.current)&&config(b).docs&&/\/document\/(?:u\/\d+\/)?d\//.test(new URL(b.current.wc.getURL()).pathname);
 if(!inside()){
   if(!query)throw Error('Open the Google Doc or specify its title');
   await s.click(await s.wait('selectItem',query),2);
   for(let i=0;i<60&&!inside();i++){if(b.cancelled?.()||b.lock())throw Error('Transfer stopped');await sleep(200);await b.remote?.sync()}
   await b.settle();
   if(!inside())throw Error('Open the source document first');
 }
}
async function openDocument(b,query){
 await selectDocument(b,query);
 const s=session(b);
 const tab=b.current;
 if(!b.testing){
   if(!tab.remote){if(tab.win.isMinimized())tab.win.restore();tab.win.show();tab.win.focus();tab.wc.focus()}
   else await tab.win.focus();
 }
 for(let attempt=0;attempt<3;attempt++){
   await s.click(await s.wait('extractContent'));
   await sleep(250);
   if(await s.inspect('canvasActive'))break;
   if(attempt===2)throw Error('Google Docs editor did not get focus. Check for a dialog or view-only access.');
 }
 await s.check();
 return s;
}
function sameText(a,b){return a.replaceAll('\r\n','\n')===b.replaceAll('\r\n','\n')}
function getClip(b){
 const clip=b.testing?b.fixtureClipboard:clipboard;
 if(!clip)throw Error('Clipboard test unavailable');
 return clip;
}
async function readCopy(b,s,all){
 const clip=getClip(b);
 if(all){await s.key('a');await sleep(150)}
 await s.check();
 const selection=config(b).docs?'':await s.inspect('selected');
 const before=await clip.readText();
 await s.key('c');await sleep(150);
 for(let i=0;i<20;i++){
   await sleep(80);await s.check();
   const value=await clip.readText();
   if(value&&(value!==before||selection&&selection.trim()===value.trim())){await sleep(80);await s.check();if(await clip.readText()!==value)throw Error('Clipboard changed during transfer');return value;}
 }
 throw Error('Copy did not change the clipboard. No text transferred.');
}
async function extract(b,query){
 if(!config(b).docs)return session(b).inspect('extractContent',query);
 return readCopy(b,await openDocument(b,query),true);
}
async function copyContent(b,{mode='selection',selector}){
 if(!b.available(b.current))throw Error('Open the source page first');
 const s=session(b);
 if(selector){
   if(['gemini','chatgpt'].includes(identify(b.current.wc.getURL(),b))&&/^(?:html|body|main|\*)$/i.test(selector.trim()))return {ok:true,text:(await copyAnswer(b,{})).text};
   const text=await s.inspect('sourceText',selector);
   if(!text?.trim())throw Error('No visible source text');
   await getClip(b).writeText(text);
   return {ok:true,text};
 }
 if(!['selection','doc','page'].includes(mode))throw Error('Invalid copy mode');
 if(mode==='page'&&['gemini','chatgpt'].includes(identify(b.current.wc.getURL(),b)))return {ok:true,text:(await copyAnswer(b,{})).text};
 if(mode==='doc'||mode==='page'&&config(b).docs)return {ok:true,text:await readCopy(b,await openDocument(b),true)};
 if(mode==='page'){
   await s.click(await s.inspect('pagePoint'));await sleep(150);
 }
 return {ok:true,text:await readCopy(b,s,mode==='page')};
}
async function paste(b,goal,{docQuery='',createNew=false,append=false,text,markdownOrHtml},html,grid){
 if(typeof docQuery!=='string'||typeof append!=='boolean'||typeof createNew!=='boolean'||(createNew&&docQuery.trim()))throw Error('Choose one Google Docs destination');
 const clip=getClip(b);
 let content=markdownOrHtml===undefined&&text===undefined?await clip.readText():text;
 if(markdownOrHtml===undefined&&(typeof content!=='string'||!content.length))throw Error('No text to paste');
 const pipe=t=>typeof t==='string'&&t.split(/\r?\n/).some(line=>{
   const value=line.trim();
   return value.includes('|')&&(value.startsWith('|')&&value.endsWith('|')&&value.length>2||value.includes('-')&&/^[ \t|:-]+$/.test(value));
 });
 if(!grid&&pipe(content))markdownOrHtml=content;
 if(markdownOrHtml!==undefined){const rich=await require('./documentTools').format(markdownOrHtml);content=text=rich.text;html=rich.html;}
 if(!grid&&pipe(content))throw Error('Use insertTableToDoc for pipe tables');
 const origin=b.current;
 const target=await transfers.resolve(b,goal,{docQuery,createNew},query=>selectDocument(b,query));
 workspace.pair(b,origin,target.tab,goal);
 return transfers.deliver(b,goal,target,content,async beforeSend=>{
 if(b.lock()||await b.sensitive())throw Error('PRIVACY_PAUSE');
 transfers.verify(b,target);
 const audit=!b.testing?require('./docEdit').editor(b,target):null;
 const baseline=audit?await audit.read(true):null;
  const s=audit&&append?session(b):await openDocument(b,'');
 await sleep(200);await s.check();
 if(append){if(audit)await audit.focus();await s.key('End');await sleep(100)}
 await s.check();
 if(grid&&append&&baseline?.trim()){
   if(!await s.inspect('canvasActive'))throw Error('Docs lost focus before inserting table');
   beforeSend();await s.key('Enter');await sleep(180);await s.check();
 }
 if(html)await clip.write([new ClipboardItem({'text/plain':content,'text/html':html})]);else if(audit||text!==undefined)await clip.writeText(content);
 if(!sameText(await clip.readText(),content))throw Error('Clipboard changed before paste');
 if(!await s.inspect('canvasActive'))throw Error('Google Docs lost focus before paste');
 await s.inspect('watchPaste',content);
 const tab=b.current;
 try{
   if(!tab.remote&&!b.testing){
     if(await b.sensitive())throw Error('PRIVACY_PAUSE');
     await s.check();
     if(!tab.wc.isFocused())throw Error('Google Docs window is not focused');
     if(!sameText(await clip.readText(),content))throw Error('Clipboard changed before paste');
     await s.check();beforeSend();
     try{await tab.wc.paste()}catch(e){if(!audit)throw e}
   }else{
     beforeSend();await s.key('v',content);
     if(b.testing&&clip.deliver)await clip.deliver(tab);
   }
   let delivery;
   for(let i=0;i<15;i++){
     await sleep(100);
     const result=await s.inspect('pasteStatus',false).catch(e=>{if(!audit)throw e});
     if(!result)break;
     if(result.input||result.paste){delivery=result.input?'input':'paste';break}
   }
   if(audit){
     // A lost renderer acknowledgement must never trigger a second paste.
     const clean=t=>t.normalize('NFC').replace(/^[ \t]*(?:•|\d+\.)[ \t]+/gm,'').replace(/[\s\u200b\ufeff]/g,'');
     const old=clean(baseline),added=clean(content);
     for(const delay of [500,1100,2300,4000]){
       await sleep(delay);transfers.verify(b,target);
       let now;
       try{now=clean(await require('./docEdit').editor(b,target).read())}
       catch(e){if(/privacy|cancel|transfer stopped/i.test(e.message))throw e;continue}
       const i=now.indexOf(added);
       if(added&&i>=0&&now.length===old.length+added.length&&[i,now.lastIndexOf(added)].some(pos=>now.slice(0,pos)+now.slice(pos+added.length)===old)){
         transfers.verify(b,target);
         if(grid){
           const tables=require('./docTable');
           if(!(await tables.tables(clip)).some(t=>tables.equal(t,grid)))continue;
         }
         if(html)await clip.write([new ClipboardItem({'text/plain':content,'text/html':html})]);else await clip.writeText(content);
         return {ok:true,verified:true,pastedChars:content.length,delivery:delivery||'readback'};
       }
     }
     throw Error('Paste unconfirmed. Readback differed.');
   }
   if(!delivery)throw Error('Paste unconfirmed. No editor acknowledgement.');
   await sleep(250);
   return {ok:true,pastedChars:content.length,delivery};
 }finally{await s.inspect('pasteStatus',true).catch(()=>{})}
 });
}
async function copyAnswer(b,{site,targetIndex=-1},transfer=false){
 if(!Number.isInteger(targetIndex))throw Error('Specify a whole answer index');
 const active=b.current&&identify(b.current.wc.getURL(),b);
 if(!['gemini','chatgpt'].includes(active)||site&&target(site,b).name!==active)throw Error('Activate the requested Gemini or ChatGPT conversation first');
 const sourceTab=b.current;
 if(targetIndex===-1||transfer)await aiWait.waitForAiResponse(b,{site:active});
 const s=session(b),clip=getClip(b);
 const {markup,point}=await s.inspect('answer',active,targetIndex);
 const answer={...await require('./documentTools').format(markup),point};
 if(targetIndex===-1||transfer)await aiWait.confirmReady(b,sourceTab,active);
 if(transfer)return answer;
 if(answer.point){
   const before=await clip.readText();
   await s.click(answer.point);await sleep(180);await s.check();
   const value=await clip.readText();
   const normalized=t=>t.replace(/[\s*_#|~-]/g,'');
   if(value&&value!==before&&normalized(value)===normalized(answer.text))return {...answer,text:value};
 }
 await s.check();await clip.writeText(answer.text);
 return answer;
}
async function docsOperation(b,name,args){
 if(!b.current||!config(b).docs||!/\/document\/(?:u\/\d+\/)?d\//.test(new URL(b.current.wc.getURL()).pathname))throw Error('Open a Google document first');
 const s=session(b);
 if(name==='renameGoogleDoc'){
   const title=args.title?.trim();
   if(!title||title.length>255||/[\r\n]/.test(title))throw Error('Use a single-line title');
   await s.click(await s.wait('titleInput'));
   await s.inspect('selectAll');await s.command('insertText',{text:title});
   if(await s.inspect('focused')!==title)throw Error('Title did not update');
   await s.key('Enter');return {ok:true,title};
 }
 if(!await s.inspect('canvasActive')){
   if(!['selectAll','undo'].includes(args.action))throw Error('Select text or place the caret inside the document first');
   await openDocument(b);
 }
 await s.shortcut(args.action);
 return {ok:true,action:args.action};
}
async function execute(b,name,args,goal){
 if(b.lock()||await b.sensitive())throw Error('PRIVACY_PAUSE');
 if(b.cancelled?.())throw Error('Cancelled');
 if(name==='formatDocSelection'||name==='renameGoogleDoc')return docsOperation(b,name,args);
 if(name==='appendRowToDocTable')return require('./docTable').append(b,goal,args);
 if(name==='insertTableToDoc'){
   const {text,html,grid}=require('./docTable').build(args);
   return paste(b,goal,{text,append:args.append??true},html,grid);
 }
 if(name==='pasteStructuredToDoc'){
   if(typeof args.markdownOrHtml!=='string'||!args.markdownOrHtml.trim())throw Error('Supply Markdown or HTML');
   return paste(b,goal,args);
 }
 if(name==='copyLastAiAnswer'||name==='copyLastAiAnswerAndPasteToDoc'){
   const w=workspace.task(goal);
   const desired=args.site?target(args.site,b).name:null;
   if(name==='copyLastAiAnswerAndPasteToDoc'&&b.current&&(!['gemini','chatgpt'].includes(identify(b.current.wc.getURL(),b))||desired&&identify(b.current.wc.getURL(),b)!==desired)){
     const matches=b.tabs.filter(t=>b.available(t)&&!!t.privateMode===!!b.current.privateMode&&(desired?[desired]:['gemini','chatgpt']).includes(identify(t.wc.getURL(),b)));
     const source=matches.includes(w.source)?w.source:matches.length===1?matches[0]:null;
     if(!source)throw Error('Select the source conversation first');
     workspace.pair(b,source,b.current,goal);
     await workspace.activate(b,source);
   }
   const content=await copyAnswer(b,args,name==='copyLastAiAnswerAndPasteToDoc');
   if(name==='copyLastAiAnswer')return {ok:true,text:content.text};
   return paste(b,goal,{...args,text:content.text},content.html);
 }
 if(name==='clearDraft')return clearDraft(b);
 if(name==='copyContent')return copyContent(b,args);
 if(name==='pasteIntoGoogleDoc')return paste(b,goal,args);
 if(name==='copyAndPasteToDoc'){
   const {text}=await copyContent(b,{selector:args.sourceSelector,mode:args.mode});
   if(b.lock()||await b.sensitive())throw Error('PRIVACY_PAUSE');
   if(b.cancelled?.())throw Error('Cancelled');
   return paste(b,goal,{...args,text});
 }
 const transfer=name==='transferText';
 const dest=transfer?target(args.targetSite,b):args.site?target(args.site,b):null;
 let text=args.text;
 if(transfer){
   if(!b.current)throw Error('Open the source page first');
   const source=await extract(b,String(args.sourceQuery||''));
   if(!source?.trim())throw Error('No source text');
   text=String(args.promptPrefix||'')+source;
   if(b.lock()||await b.sensitive())throw Error('PRIVACY_PAUSE');
   if(b.cancelled?.())throw Error('Cancelled');
 }
 if(dest){const from=b.current;await switchTo(b,dest);workspace.pair(b,from,b.current,goal)}
 if(!b.current||config(b).docs)throw Error('Open a prompt editor');
 const send=()=>insert(b,{text,submit:args.submit});
 return args.submit===true?aiWait.submit(b,send):send();
}
module.exports={waitForAiResponse:aiWait.waitForAiResponse,session,getClip,createAdapter,config,execute,insert,doubleClick:(b,point)=>session(b).click(point,2)};
