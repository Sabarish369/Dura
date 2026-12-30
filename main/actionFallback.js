
const injected=require('../vendor/playwright/injectedScriptSource').source;
const page=require('./actionPage');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const states=new WeakMap();
const names=['getAriaSnapshot','actByRole','inspectScreenVisual','pointAtRole','clickAtXY','typeAfterClickXY'];
function state(b,g){
 const key=g||b;
 let t=states.get(key);
 if(!t||t.tab!==b.current||t.version!==b.version){
   t={tab:b.current,version:b.version};
   states.set(key,t);
 }
 return t;
}
function takeImage(b,g){
 const t=state(b,g),image=t.image;delete t.image;
 return image;
}
function feedback(b,g){
 const t=state(b,g);
 if(t.view)return {tier:3,width:t.view.w,height:t.view.h,next:'Use coordinateSpace normalized and x,y on a 0–1000 scale. Never guess.'};
 if(t.aria)return {tier:2,...t.aria,next:'Use actByRole. If no matching control, inspectScreenVisual once.'};
}
async function execute(b,name,args={},g){
 const t=state(b,g),tab=t.tab;
 function check(){
   if(b.lock())throw Error('PRIVACY_PAUSE');
   if(b.cancelled?.())throw Error('Cancelled');
   if(!b.available(tab)||b.current!==tab||b.version!==t.version||tab.wc.isLoadingMainFrame())throw Error('Page changed. Reinspect the page.');
 }
 check();
 const cmd=(m,p={})=>{check();return tab.wc.debugger.sendCommand(m,p)};
 const {frameTree}=await cmd('Page.getFrameTree');
 const {executionContextId:contextId}=await cmd('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'dura-accessibility'});
 const run=async expression=>{
   const r=await cmd('Runtime.evaluate',{expression,contextId,returnByValue:true});
   check();
   if(r.exceptionDetails)throw Error('Accessibility inspection failed: '+r.exceptionDetails.exception?.description?.split('\n')[0]?.slice(0,130));
   if(r.result.value?.error)throw Error(r.result.value.error);
   return r.result.value;
 };
 const ui=(op,a={})=>run('(()=>{'+require('./privateFields').source+';return ('+page+')('+JSON.stringify(op)+','+JSON.stringify(a)+')})()');
 async function guard(){
   check();if(await b.sensitive())throw Error('PRIVACY_PAUSE');
   return ui('guard');
 }
 const viewport=await guard();
 if(!await run('!!globalThis.duraPlaywright')){
   await run('(()=>{const module={};'+injected+'\nglobalThis.duraPlaywright=new (module.exports.InjectedScript())(globalThis,{isUnderTest:false,sdkLanguage:"javascript",testIdAttributeName:"data-testid",stableRafCount:1,browserName:"chromium",customEngines:[]});return true})()');
 }
 const snapshot=async()=>{
   if(await b.sensitive(undefined,true))throw Error('Protected fields excluded from accessibility. Use the DOM index.');
   b.emit('actionTier',2);
   t.aria=await ui('snapshot');
   return {tier:2,...t.aria};
 };
 async function vision(){
   if(args.zoomX===undefined&&args.zoomY===undefined&&t.view&&Date.now()-t.view.at<=90000&&['x','y','width','height'].every(k=>t.view[k]===viewport[k]))return {tier:3,width:t.view.w,height:t.view.h,alreadyCaptured:true};
   if(!t.aria)await snapshot();
   await guard();
   if(await b.sensitive(undefined,true))throw Error('Protected fields excluded from capture. Use the DOM index.');
   const zoom=args.zoomX!==undefined||args.zoomY!==undefined;
   if(zoom&&(!t.view||t.view.crop||Date.now()-t.view.at>30000||!['x','y','width','height'].every(k=>t.view[k]===viewport[k])))throw Error('Inspect the current viewport first.');
   const crop=zoom?require('./zoom').bounds(viewport.width,viewport.height,args.zoomX,args.zoomY):null;
   const region=crop||{x:0,y:0,width:viewport.width,height:viewport.height};
   const scale=zoom?1:Math.min(1,1280/viewport.width);
   let timeout;
   const {data}=await Promise.race([cmd('Page.captureScreenshot',{format:'jpeg',quality:55,fromSurface:true,captureBeyondViewport:false,clip:{x:viewport.x+region.x,y:viewport.y+region.y,width:region.width,height:region.height,scale}}),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Capture timed out. Bring the tab to the foreground.')),6000)})]).finally(()=>clearTimeout(timeout));
   const {nativeImage}=require('electron');
   let img=nativeImage.createFromBuffer(Buffer.from(data,'base64'));
   if(img.isEmpty())throw Error('Screenshot unavailable');
   const originalWidth=img.getSize().width;
   if(originalWidth>1280)img=img.resize({width:1280});
   const {width:w,height:h}=img.getSize();
   if(await b.sensitive(undefined,true)||JSON.stringify(await guard())!==JSON.stringify(viewport))throw Error('Viewport changed. Inspect again.');
   t.view={...viewport,w,h,crop,at:Date.now()};
   t.image=w===originalWidth?data:img.toJPEG(55).toString('base64');
   b.emit('actionTier',3);
   return {tier:3,width:w,height:h,next:'Use coordinateSpace normalized and x,y from 0 to 1000 for this one JPEG. Do not guess.'};
 }
 if(name==='getAriaSnapshot')return snapshot();
 if(name==='inspectScreenVisual')return vision();
 const pointing=name==='pointAtRole';
 const role=name==='actByRole'||pointing;
 let point;
 if(role){
   if(pointing)args={...args,action:'click'};
   if(!/^[a-z]+$/.test(args.role)||typeof args.name!=='string'||!args.name.trim()||!['fill','click','dblclick','press'].includes(args.action))throw Error('Specify role, accessible name and action');
   if(!t.aria&&!await b.sensitive(undefined,true))await snapshot();
   point=await ui(args.numberOnly?'choices':'role',args);
   if(args.numberOnly)return point;
   if(point.ambiguous){
     if((g?.replay||g?.pointOnly)&&b.chooseTarget){
       const selected=await b.chooseTarget(g,args,point.choices);
       check();
       return execute(b,name,{...args,scope:selected},g);
     }
     return {executed:false,reason:'Ambiguous control. Choose the specific target.',choices:point.choices.length};
   }
   if(point.missing)return pointing||g?.replay?{executed:false,reason:'Control not visible.'}:{...await vision(),executed:false};
   if(pointing){
     await ui('ring',{x:point.x,y:point.y,role:true});
     return {ok:true,verified:true,scope:point.scope,pointed:true};
   }
 }else{
   const v=t.view;
   if(!v||Date.now()-v.at>90000||['x','y','width','height'].some(k=>v[k]!==viewport[k])){
     delete t.view;delete t.image;throw Error('Inspect the current viewport before clicking');
   }
   if(args.coordinateSpace==='normalized'){
     if(!Number.isInteger(args.x)||!Number.isInteger(args.y)||args.x<0||args.y<0||args.x>1000||args.y>1000)throw Error('Outside normalized image');
     args={...args,x:Math.min(v.w-1,Math.floor(args.x*v.w/1000)),y:Math.min(v.h-1,Math.floor(args.y*v.h/1000))};
   }else if(args.coordinateSpace&&args.coordinateSpace!=='pixels')throw Error('Specify pixels or normalized');
   if(!Number.isInteger(args.x)||!Number.isInteger(args.y)||args.x<0||args.y<0||args.x>=v.w||args.y>=v.h)throw Error('Outside screenshot');
   const region=v.crop||{x:0,y:0,width:v.width,height:v.height};
   point={x:region.x+(args.x+.5)*region.width/v.w,y:region.y+(args.y+.5)*region.height/v.h};
 }
 const {x,y}=point;
 const fill=role&&args.action==='fill',press=role&&args.action==='press',typing=name==='typeAfterClickXY';
 if((fill||typing)&&typeof args.text!=='string')throw Error('Supply text');
 const key=press?args.text:'Enter';
 const codes={Enter:13,Tab:9,Space:32,Escape:27,ArrowUp:38,ArrowDown:40,ArrowLeft:37,ArrowRight:39,Home:36,End:35,Backspace:8,Delete:46};
 if(press&&!Object.hasOwn(codes,key))throw Error('Specify one supported key in text');
 await cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
 const {label,send}=await ui('ring',{x,y,role});
 if(g?.replay){
   if(send||!role||args.action!=='click'||!(await ui('safeReplay',{x,y})).ok)throw Error('Use a separate request for this action.');
 }
 if(g&&b.confirmTarget)await b.confirmTarget(g,label,args);
 const glide=await run('('+require('./pointerCue')+')('+JSON.stringify(x)+','+JSON.stringify(y)+')');
 await wait(Math.max(210,glide));await guard();
 if(!(await ui('check',{x,y,role})).same)throw Error('Target moved before action');
 const perform=async()=>{
 delete t.image;delete t.view;delete t.aria;
 if(fill||press){
   const r=await ui(args.action,args);
   if(r.done)return {executed:true,tier:2};
 }else{
   const button=args.rightClick?'right':'left';
   for(let n=1;n<=((args.doubleClick||role&&args.action==='dblclick')?2:1);n++){
     for(const type of ['mousePressed','mouseReleased'])await cmd('Input.dispatchMouseEvent',{type,x,y,button,clickCount:n});
   }
 }
 if(typing||fill){
   await guard();
   if(!(await ui('focused')).ready)throw Error('No writable field focused. Nothing typed.');
   if(args.text)await cmd('Input.insertText',{text:args.text});
   else if(fill)await cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8}).then(()=>cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8}));
 }
 if(press||(typing||fill)&&args.submit===true){
   await guard();
   for(const type of ['keyDown','keyUp'])await cmd('Input.dispatchKeyEvent',{type,key:key==='Space'?' ':key,code:key,windowsVirtualKeyCode:codes[key],...(type==='keyDown'&&['Enter','Space'].includes(key)?{text:key==='Enter'?'\r':' '}:{})});
 }
 return {executed:true,tier:role?2:3,scope:point.scope};
 };
 const submitting=press?key==='Enter':fill||typing?args.submit===true:send&&!args.rightClick;
 return submitting?require('./aiWait').submit(b,perform):perform();
}
module.exports={execute,names,takeImage,feedback};
