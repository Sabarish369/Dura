const {BrowserWindow,screen}=require('electron');
function overlay(){
 let win,timer;
 function clear(){clearTimeout(timer);if(win&&!win.isDestroyed())win.destroy();win=null}
 async function show({rect,shape='highlight',label='Here'},signal){
   clear();signal?.throwIfAborted();
   const [x,y,width,height]=rect;
   if(![x,y,width,height].every(Number.isFinite)||width<=0||height<=0)throw Error('Missing UIA bounds');
   const p=screen.screenToDipPoint({x:Math.round(x),y:Math.round(y)});
   const end=screen.screenToDipPoint({x:Math.round(x+width),y:Math.round(y+height)});
   const w=Math.max(10,end.x-p.x),h=Math.max(10,end.y-p.y);

   const d=screen.getDisplayNearestPoint(p).bounds;
   const wide=Math.max(w+44,300),above=p.y-d.y>=74;
   const left=Math.max(d.x,Math.min(p.x+Math.round((w-wide)/2),d.x+d.width-wide));
   const top=p.y-(above?74:20),cx=p.x-left+w/2;
   const bounds={x:left,y:top,width:wide,height:h+94};
   const b=win=new BrowserWindow({...bounds,enableLargerThanScreen:true,transparent:true,frame:false,show:false,focusable:false,skipTaskbar:true,alwaysOnTop:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
   b.setIgnoreMouseEvents(true);b.setAlwaysOnTop(true,'screen-saver');
   const text=String(label).replace(/[^a-z0-9 .·→-]/gi,'').slice(0,36);
   const point=shape==='point',rw=point?16:w+12,rh=point?16:h+12;
   const html=`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
   <style>
    body{margin:0;overflow:hidden;background:transparent}
    div{position:absolute;box-sizing:border-box}
    #label{left:${Math.min(wide-145,Math.max(145,cx))}px;transform:translateX(-50%);${above?'top':'bottom'}:6px;
      padding:7px 14px;background:#080808;color:white;font:600 14px "Segoe UI";white-space:nowrap;border:2px solid white;border-radius:30px;box-shadow:0 3px 8px #0006}
    #ring{left:${cx-rw/2}px;top:${p.y-top+(h-rh)/2}px;width:${rw}px;height:${rh}px;
      border-radius:${point||shape==='circle'?'50%':'14px'};background:${point?'black':'transparent'};border:3px solid white;
      box-shadow:0 0 0 3px black,inset 0 0 0 2px black,0 2px 10px #0008}
    #ring:before{content:'';position:absolute;inset:-6px;border-radius:inherit;border:2px solid black;outline:2px solid white;animation:pulse 1.5s ease-out infinite}
    #ring:after{position:absolute;left:50%;transform:translateX(-50%);${above?'bottom':'top'}:calc(100% + 4px);content:'${above?'▼':'▲'}';font:18px Arial;color:black;filter:drop-shadow(0 0 2px white)}
    @keyframes pulse{to{inset:-16px;opacity:0}}
    @media(prefers-reduced-motion:reduce){#ring:before{animation:none}}
   </style><div id="label">${text}</div><div id="ring"></div>`;
   try{
     await b.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
     signal?.throwIfAborted();if(b!==win)throw Error('Stopped');
     b.setBounds(bounds);b.showInactive();timer=setTimeout(clear,10000);
   }catch(e){if(b===win)clear();throw e}
 }
 async function numbers(nodes,bounds,signal){
   clear();
   signal.throwIfAborted();
   const dip=(x,y)=>screen.screenToDipPoint({x:Math.round(x),y:Math.round(y)});
   const p=dip(bounds.x,bounds.y),end=dip(bounds.x+bounds.width,bounds.y+bounds.height);
   const width=end.x-p.x,height=end.y-p.y;
   if(width<=0||height<=0)throw Error('Invalid window bounds.');
   const marks=[],entries=[];
   for(const node of nodes){
     const [x,y,w,h]=node.rect;
     const center=dip(x+w/2,y+h/2);
     const left=Math.round(center.x-p.x-14),top=Math.round(center.y-p.y-14);
     if(left<0||top<0||left+28>width||top+28>height||marks.some(m=>Math.abs(left-m.left)<30&&Math.abs(top-m.top)<30))continue;
     marks.push({left,top});entries.push(node);
     if(entries.length===48)break;
   }
   if(!entries.length)return [];
   const overlay=win=new BrowserWindow({x:p.x,y:p.y,width,height,transparent:true,frame:false,show:false,
     enableLargerThanScreen:true,focusable:false,skipTaskbar:true,alwaysOnTop:true,
     webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
   overlay.setIgnoreMouseEvents(true);
   overlay.setAlwaysOnTop(true,'screen-saver');
   const html='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">'+
     '<style>body{margin:0;overflow:hidden}b{position:absolute;box-sizing:border-box;width:28px;height:28px;border:2px solid white;border-radius:50%;background:black;color:white;box-shadow:0 2px 6px #0007;text-align:center;font:600 14px/24px Segoe UI}</style>'+
     marks.map(({left,top},i)=>'<b style="left:'+left+'px;top:'+top+'px">'+(i+1)+'</b>').join('');
   try{
     await overlay.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
     signal.throwIfAborted();
     if(overlay!==win)throw Error('Stopped');
     overlay.setBounds({x:p.x,y:p.y,width,height});
     overlay.showInactive();
     timer=setTimeout(clear,20000);
     return entries;
   }catch(e){if(overlay===win)clear();throw e}
 }
 return {show,clear,numbers};
}
module.exports={overlay};
