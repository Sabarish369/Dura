// One consented desktop feed. It never gives the model a raw Windows handle,
// unrestricted keystrokes, or authority to change the selected display.
const desktop=require('./desktopLive');
const gate=require('./osGate');
const {command,blocked,match}=require('./liveDesktopCommands');
const {polite}=require('./desktopActions');
const {confirm}=require('./duraDeskClient');
const {normalizedToPhysical}=require('./osVision');
const {setTimeout:delay}=require('node:timers/promises');
const apps=require('../config/apps.json');

function shortcut(text){
  const request=polite(text);
  if(/^(?:show (?:the |my )?desktop|press (?:win|windows)[ +]d)$/.test(request))return 'Win+D';
  if(/^(?:open (?:the )?start menu|press (?:the )?(?:windows|win)(?: key)?)$/.test(request))return 'Win';
  if(/^(?:switch (?:apps|windows)|press alt[ +]tab)$/.test(request))return 'Alt+Tab';
}
function at(windows,p){
  const w=windows.find(w=>p.x>=w.x&&p.y>=w.y&&p.x<w.x+w.width&&p.y<w.y+w.height);
  if(!w||w.masked)throw Error('That area is protected or unavailable.');
  return w;
}
function target(windows,text,explicitName){
  const name=explicitName||polite(text).match(/ (?:in|on|inside) (?:the )?([\w .+-]+?)(?: desktop app| app)?$/)?.[1];
  const app=name&&Object.hasOwn(apps,name)&&apps[name];
  const matches=windows.filter(w=>!w.masked&&!w.shell&&(app?app.processes?.some(p=>p.toLowerCase()===w.processName.toLowerCase()):w.active));
  if(matches.length>1&&matches.filter(w=>w.active).length===1)return matches.find(w=>w.active);
  if(matches.length!==1)throw Error('Bring the intended app forward or name it explicitly.');
  return matches[0];
}
function scope(control){
  const spec=desktop.scope(control);
  spec.SYSTEM_INSTRUCTION=spec.SYSTEM_INSTRUCTION.replace('one Windows application','the Windows desktop across all monitors')+
    ' The image spans the entire virtual desktop. Never interact with masked areas. Use coordinates relative to the full image, not an individual window. Use a tool for requested actions. Never report success without confirmation.';
  return spec;
}
function create(options){
  const {signal,session,origin,guide,emit,enabled,settings,permission=confirm,dispatchApp}=options;
  const client=options.client.fork();
  let stopped=false,timer,frame,sequence=0,capturing,acting=false,windows=[];
  function check(){
    signal.throwIfAborted();
    if(stopped||!enabled()||settings().cloudScreenshotsEnabled===false)throw Error('Desktop sharing stopped.');
  }
  function close(){
    if(stopped)return;
    stopped=true;
    clearTimeout(timer);
    frame=null;
    guide.clear();
    gate.releaseDesktop(signal);
    client.close();
    signal.removeEventListener('abort',close);
  }
  signal.addEventListener('abort',close,{once:true});
  async function request(op){
    check();
    const result=await client.request(op,signal,gate.desktopTicket(signal,op));
    check();
    return result;
  }
  async function prepare(){
    check();
    if(!require('./router').trusted(origin)||settings().mode!=='live'||!settings().geminiApiKey)throw Error('Enable Gemini Live and desktop controls.');
    await permission({message:'Share your entire Windows desktop with Gemini Live?',detail:'All connected displays, open apps, the taskbar and notifications may be visible, including private messages. Dura masks protected windows and pauses if privacy checks fail. Sharing lasts up to 60 seconds. Press F12 or Stop sharing at any time.',button:'Share desktop',signal});
    check();
    gate.authorizeDesktop(signal,origin);
    return 'All displays';
  }
  function start(send,fail){
    async function tick(){
      if(stopped)return;
      const started=Date.now();
      try{
        if(!acting){
          capturing=request({op:'desktopFrame'});
          const result=await capturing;
          windows=result.windows||[];
          if(!result.idle){
            if(!result.clean||!result.image||!result.windows)throw Error('Desktop privacy check failed.');
            const data=(options.encode||desktop.jpeg)(result,session.control?++sequence:0);
            frame={id:sequence,at:Date.now(),rect:result.rect,windows:result.windows};
            send({realtimeInput:{video:{mimeType:'image/jpeg',data}}});
          }
        }
        if(!stopped)timer=setTimeout(tick,Math.max(50,1000-(Date.now()-started)));
      }catch(error){if(!stopped)fail(error)}
    }
    return tick();
  }
  async function windowAction(win,user,call,focus=false){
    if(win.masked||win.shell)throw Error('Choose an ordinary application.');
    const rows=await client.request({op:'targets'},signal);
    const selected=rows.windows.find(w=>w.hwnd===win.hwnd&&w.pid===win.pid);
    if(!selected)throw Error('The window closed or moved.');
    if(!selected.visible||selected.minimized||selected.cloaked||(selected.contentProcess||selected.processName)!==win.processName)throw Error('The target changed.');
    const control=desktop.create({...options,session:{control:true},client:options.client});
    try{
      await control.prepare(selected);
      if(focus)return await control.focusWindow();
      return call?await control.actOnWindow(call,user):await control.direct(user);
    }finally{control.close()}
  }
  async function shellAction(win,p,call,user){
    if(call.args.button!=='left'||call.args.doubleClick)throw Error('Use a single click for a taskbar item.');
    const point={...p,target:win.hwnd,pid:win.pid};
    const node=await request({op:'desktopPoint',...point});
    const requested=command(user)?.args.label?.replace(/^(?:the )?taskbar /,'').replace(/ (?:on the taskbar|desktop icon|desktop shortcut)$/,'');
    if(!match(call.args.label,node)||!match(requested,node))throw Error('Name the exact taskbar item.');
    await guide.show({shape:'point',rect:[p.x-1,p.y-1,2,2],label:node.name},signal);
    await permission({message:'Open '+node.name+'?',detail:'Windows desktop',button:'Allow once',signal});
    guide.clear();
    const result=await request({op:'desktopInvoke',...point,id:node.id,name:node.name,automationId:node.automationId});
    if(!result.dispatched)throw Error('Windows did not acknowledge the action.');
    return {ok:true,verified:false,observedChange:true};
  }
  async function run(user,call){
    check();
    if(!session.control)throw Error('This desktop is view-only. Start control with “Control my computer”.');
    if(blocked.test(user)||require('./osPermissions').needsReview(user))throw Error('Use a separate command for that action.');
    await capturing;
    check();
    if(!frame||acting)throw Error('Wait for the next desktop frame.');
    acting=true;
    try{
      const key=shortcut(user);
      if(key){
        const active=windows.find(w=>w.active&&!w.masked);
        if(!active)throw Error('Bring an ordinary window forward first.');
        await permission({message:'Press '+key+'?',detail:'Windows desktop',button:'Allow once',signal});
        if(!await gate.requestDrive(signal))throw Error('Desktop control cancelled.');
        const result=await request({op:'desktopKey',action:'press',arg:key,threshold:4,target:active.hwnd,pid:active.pid});
        if(!result.dispatched)throw Error('Windows did not accept the shortcut.');
        await delay(250,null,{signal});
        const next=await request({op:'desktopFrame'});
        windows=next.windows||[];
        const current=windows.find(w=>w.active&&!w.masked);
        return {ok:true,verified:!!current&&current.hwnd!==active.hwnd&&(key==='Alt+Tab'||key==='Win+D'&&current.shell||key==='Win'&&/StartMenu/i.test(current.processName))};
      }
      const namedFocus=polite(user).match(/^focus (?:the )?(.+?)(?: window| app)?$/)?.[1];
      if(namedFocus&&Object.hasOwn(apps,namedFocus))return await windowAction(target(windows,user,namedFocus),user,null,true);
      if(namedFocus&&/^(?:this|current|active|window|app)$/.test(namedFocus))return await windowAction(target(windows,user),user,null,true);
      if(!call&&dispatchApp&&/^(?:open|launch|start|run|switch to) /i.test(polite(user))&&!/^open (?:this|that|it)\b/i.test(polite(user))){
        const result=await dispatchApp(user,signal);
        if(result.verified&&!/^switch to /i.test(user))return result;
        const name=polite(user).replace(/^(?:open|launch|start|run|switch to) (?:the )?/,'');
        const app=Object.hasOwn(apps,name)&&apps[name];
        if(!app)return result;
        const rows=await client.request({op:'targets'},signal);
        return {...result,verified:rows.windows.some(w=>w.visible&&!w.cloaked&&!w.minimized&&(!/^switch to /i.test(user)||w.active)&&require('./targetResolver').match(w,app))};
      }
      if(!call){
        if(!command(user))return;
        const name=polite(user);
        if(/\b(?:taskbar|desktop icon|desktop shortcut)\b/.test(name))return;
        return await windowAction(target(windows,user),user);
      }
      const a=desktop.validate(call,frame,user,Date.now(),true);
      if(call.name!=='move_and_click')return await windowAction(target(windows,user),user,call);
      const p=normalizedToPhysical(a.x,a.y,frame.rect,1);
      const win=at(frame.windows,p);
      const fresh=at(windows,p);
      if(fresh.hwnd!==win.hwnd||fresh.pid!==win.pid||fresh.x!==win.x||fresh.y!==win.y||fresh.width!==win.width||fresh.height!==win.height)throw Error('The desktop changed. Wait for the next frame.');
      if(win.shell)return await shellAction(win,p,call,user);
      return await windowAction(win,user,{...call,args:{...a,...p}});
    }finally{acting=false;guide.clear()}
  }
  return {prepare,start,close,scope,direct:user=>run(user),act:(call,user)=>run(user,call),
    handles:text=>!!shortcut(text)||!!command(text)||/^(?:open|launch|start|run|switch to|focus|navigate|go to|use this|show me|move|scroll|press|search|find|look for|filter)\b/i.test(polite(text))};
}
module.exports={create,scope,at,target,shortcut};
