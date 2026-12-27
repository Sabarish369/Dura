const workspace=require('./workspace');
const inspect=require('./researchPage');
const {isIP}=require('net');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function steer(text){
 const s=text.toLowerCase().trim().replace(/[.!?]+$/,'');
 if(/^(please )?(go |navigate )?back$/.test(s))return 'back';
 if(/^(please )?scroll (up|down)/.test(s))return s.includes('up')?'up':'down';
 const m=s.match(/^(?:please )?(?:click|open|choose)(?: on)?(?: that| the)? (first|second|third|fourth|fifth|[1-9])(?:st|nd|rd|th)? (?:link|result)/);
 if(m)return Number(m[1])||['','first','second','third','fourth','fifth'].indexOf(m[1]);
}
async function research(b,{query,maxSites=2,splitScreen=true},goal={}){
 if(typeof query!=='string'||!query.trim()||query.length>300||/https?:\/\/\S+[?#]|[\w.+-]+@[\w.-]+|AIza[\w-]{20,}|bearer\s+\S+|(?:password|token|api[_ -]?key)\s*[:=]/i.test(query))throw Error('Use a short public search query without private information');
 if(!Number.isInteger(maxSites)||maxSites<1||maxSites>10||typeof splitScreen!=='boolean'||/[\r\n\t]/.test(query))throw Error('Use one public query and 1–10 sources');
 if(b.lock()||await b.sensitive())throw Error('PRIVACY_PAUSE');
 const fixture=b.testing&&b.fixtureOrigin,from=b.current,work=workspace.task(goal);
 const start=fixture?fixture+'/search-home':'https://www.google.com/';
 const status=text=>b.emit('researchStatus',text);
 const valid=url=>{
   try{
     const u=new URL(url);
     if(fixture)return u.origin===fixture&&u.pathname.startsWith('/evidence');
     return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.hostname.includes('.')&&!isIP(u.hostname.replace(/^\[|\]$/g,''))&&!/^(?:www\.)?google\.com$|\.local$|\.internal$|\.localhost$/.test(u.hostname);
   }catch{return false}
 };
 const r=b.research={command:null,partial:'',hold:0,feed(text){
   this.partial=text;this.hold=Date.now()+650;
   this.command=steer(text)||null;
 }};
 const findings=[],visitedUrls=[];
 let resultsURL,tab,chosen,back=false;
 try{
   status('Searching Google…');
   const prior=b.tabs.find(t=>t.wc.id===goal.researchTabId);
   if(b.tabRegistry.reusable(prior,goal)&&!!prior.privateMode===!!from?.privateMode){
     await workspace.activate(b,prior);
     if(!b.tabRegistry.reusable(prior,goal))throw Error('Research window changed. Keep the new page open.');
     tab=prior;b.tabRegistry.research(tab,goal,true);await tab.wc.loadURL(start);
   }else tab=await b.open(start,!!from?.privateMode,splitScreen);
   b.tabRegistry.research(tab,goal,true);
   work.research=tab;
   const original=work.researchOrigin&&b.available(work.researchOrigin)&&from===work.previousResearch?work.researchOrigin:from;
   work.researchOrigin=original;work.previousResearch=tab;
   if(original&&original!==tab&&splitScreen){workspace.pair(b,original,tab,goal);await workspace.tileBrave(b,original,tab).catch(()=>status('Research window open'))}
   if(original&&require('./docTransfer').info(b,original)?.id)work.doc={tab:original,...require('./docTransfer').info(b,original)};
   if(!b.testing||tab.remote){await tab.win.show();if(!tab.remote)tab.win.focus()}
   const cmd=(name,args={})=>tab.wc.debugger.sendCommand(name,args);
   const check=()=>{
     if(b.lock())throw Error('PRIVACY_PAUSE');
     if(b.cancelled?.()||b.current!==tab||!b.available(tab)||b.research!==r)throw Error('Research cancelled or window changed');
   };
   async function privacy(){
     for(let n=0;;n++){
       check();
       try{const sensitive=await b.sensitive();check();return sensitive}
       catch(e){if(n>=5||!/frame|context|Page changed/i.test(e.message))throw e;await sleep(200)}
     }
   }
   const assess=async(op,arg)=>{
     check();
     const {frameTree}=await cmd('Page.getFrameTree');
     const {executionContextId}=await cmd('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'dura-research'});
     const result=await cmd('Runtime.evaluate',{contextId:executionContextId,expression:'('+inspect+')('+JSON.stringify(op)+','+JSON.stringify(arg)+')',returnByValue:true});
     check();return result.result?.value;
   };
   async function scroll(dir){
     check();if(await privacy())throw Error('PRIVACY_PAUSE');
     for(let i=0;i<5;i++){
       check();
       await cmd('Input.dispatchMouseEvent',{type:'mouseWheel',x:290,y:280,deltaX:0,deltaY:dir==='up'?-105:105});
       await sleep(55);
     }
   }
   async function pause(ms){
     const end=Date.now()+ms;
     do{
       check();
       if(goal.paused||r.hold>Date.now()){await sleep(60);continue}
       const op=r.command;
       if(op){
         r.command=null;r.partial='';
         if(op==='down'||op==='up'){await scroll(op);await sleep(450)}
         else if(op==='back'){back=true;return}
         else{chosen=op;return}
       }
       await sleep(50);
     }while(goal.paused||Date.now()<end||r.command||r.hold>Date.now());
   }
   const result=reason=>({ok:findings.length>0,query,visitedUrls,findings,activeTabId:tab.wc.id,...(reason?{reason}:{})});
   const searchPage=()=>{const u=new URL(tab.wc.getURL());return fixture?u.origin===fixture:['www.google.com','google.com'].includes(u.hostname)&&u.protocol==='https:'&&['/','/search','/webhp'].includes(u.pathname)};
   await b.settle();check();
   if(!searchPage()||await privacy()||!await assess('focus'))return result('Google needs attention. Check consent or sign-in in the visible window.');
   await pause(300);
   if(!searchPage()||!await assess('focus'))return result('Search field changed');
   if(await privacy())throw Error('PRIVACY_PAUSE');
   if(!searchPage()||!await assess('focus'))return result('Search changed');
   await cmd('Input.insertText',{text:query});
   await pause(500);
   if(!searchPage()||!await assess('ready',query))return result('Search changed. Review the visible field.');
   const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13};
   await cmd('Input.dispatchKeyEvent',{...enter,type:'keyDown',text:'\r'});
   await cmd('Input.dispatchKeyEvent',{...enter,type:'keyUp'});
   await sleep(550);await b.settle();check();
   let links=[];
   for(let i=0;i<25&&searchPage();i++){
     links=(await assess('links')||[]).filter(x=>valid(x.url));
     if(links.length)break;
     await pause(200);
   }
   if(!links.length)return result('No readable organic results. Check Google in the open window.');
   resultsURL=tab.wc.getURL();
   const history=await cmd('Page.getNavigationHistory');
   const entry=history.entries[history.currentIndex];
   async function returnToResults(){
     check();
     if(tab.wc.getURL()!==resultsURL){
       await cmd('Page.navigateToHistoryEntry',{entryId:entry.id});await sleep(500);await b.settle();check();
     }
     if(tab.wc.getURL()!==resultsURL)throw Error('Search window changed. Continue from the visible page.');
   }
   const tried=new Set();
   await pause(800);
   while(visitedUrls.length<maxSites){
     if(back){await returnToResults();back=false;await pause(900)}
     const item=chosen?links[chosen-1]:links.find(x=>!tried.has(x.url));
     chosen=null;
     if(!item||tried.has(item.url))break;
     await returnToResults();
     const p=await assess('highlight',item.url);
     if(!p){tried.add(item.url);continue}
     await cmd('Runtime.evaluate',{expression:'('+require('./pointerCue')+')('+JSON.stringify(p.x)+','+JSON.stringify(p.y)+')'});
     await pause(550);
     if(chosen||back)continue;
     tried.add(item.url);
     if(!await assess('hit',{...p,url:item.url}))continue;
     status('Reading site '+(visitedUrls.length+1)+'/'+Math.min(maxSites,links.length));
     try{if(await privacy())throw Error('PRIVACY_PAUSE');
       if(!await assess('hit',{...p,url:item.url}))continue;
       for(const type of ['mousePressed','mouseReleased'])await cmd('Input.dispatchMouseEvent',{type,...p,button:'left',clickCount:1})}catch(e){if(!/Page changed|context|detached/i.test(e.message))throw e}
     await sleep(550);await b.settle();check();
     if(!valid(tab.wc.getURL()))continue;
     visitedUrls.push(tab.wc.getURL());
     const host=new URL(tab.wc.getURL()).hostname.replace(/^www\./,'');
     b.emit('researchSite',{host});
     // Reuse an already loaded icon. Never issue an extra network request.
     cmd('Page.getResourceTree').then(async ({frameTree})=>{
       const icon=frameTree.resources.find(x=>/favicon|apple-touch-icon/i.test(x.url)&&x.type==='Image'&&x.contentSize<100000);
       if(!icon)return;
       const data=await cmd('Page.getResourceContent',{frameId:frameTree.frame.id,url:icon.url});
       if(data.base64Encoded&&data.content.length<150000&&b.research===r&&host===new URL(tab.wc.getURL()).hostname.replace(/^www\./,'')){
         const image=require('electron').nativeImage.createFromBuffer(Buffer.from(data.content,'base64'));
         if(!image.isEmpty())b.emit('researchSite',{host,icon:image.resize({width:32,height:32}).toDataURL()});
       }
     }).catch(()=>{});
     if(await privacy())throw Error('PRIVACY_PAUSE');
     await pause(650);
     if(!back&&!chosen){await scroll('down');await pause(950)}
     if(!back&&!chosen){
       const page=await assess('read',query);
       if(page?.excerpt&&page.url===tab.wc.getURL()&&valid(page.url)){
         visitedUrls[visitedUrls.length-1]=page.url;
         findings.push(page);
       }
     }
     if(back){await returnToResults();back=false;await pause(1500)}
   }
   return result(findings.length?undefined:'No readable source evidence. Do not claim verification.');
 }finally{
   if(tab&&b.available(tab))b.tabRegistry.release(tab);
   if(b.research===r){b.research=null;b.emit('researchSite',null)}
   status(findings.length?'Read '+findings.length+' source'+(findings.length===1?'':'s'):'Research paused');
 }
}
module.exports=Object.assign(research,{steer});
