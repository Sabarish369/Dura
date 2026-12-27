const {screen}=require('electron');
const docs=require('./docTransfer');
const tasks=new WeakMap();
function task(g){
 if(!g)return {};
 if(!tasks.has(g))tasks.set(g,{});
 return tasks.get(g);
}
function pair(b,source,dest,g){
 if(!source||!dest||source===dest||!b.available(source)||!b.available(dest)||!!source.privateMode!==!!dest.privateMode)return;
 const t=task(g);
 const doc=docs.info(b,dest)?.id?dest:docs.info(b,source)?.id?source:null;
 if(doc){
   t.doc={tab:doc,...docs.info(b,doc)};
   if(doc===source)[source,dest]=[dest,source];
 }
 t.source=source;t.destination=dest;
 if(source.remote||dest.remote)return;
 const a=source.win,c=dest.win;
 if(!a.getBounds||a.isFullScreen()||c.isFullScreen())return;
 const {x,y,width,height}=screen.getDisplayMatching(a.getBounds()).workArea;
 if(width<960)return;
 const half=Math.floor(width/2);
 for(const [win,left,w] of [[a,x,half],[c,x+half,width-half]]){
   if(win.isMaximized())win.unmaximize();
   if(win.isMinimized())win.restore();
   win.setBounds({x:left,y,width:w,height});
   if(!b.testing&&!win.isVisible())win.showInactive();
 }
}
async function activate(b,tab){
 if(!b.available(tab)||!!b.current?.privateMode!==!!tab.privateMode)throw Error('Window no longer available');
 if(tab!==b.current){
   if(b.testing&&!tab.remote)tab.win.emit('focus');
   else{await tab.win.show();if(!tab.remote)tab.win.focus()}
   await b.settle();
 }
 if(b.current!==tab)throw Error('Window changed before activation');
}
async function route(b,url,g){
 const from=b.current;
 if(!from||!g)return false;
 const next=new URL(url),prev=new URL(from.wc.getURL());
 const t=task(g);
 const home=/^\/(?:app\/?)?$/.test(next.pathname)&&!next.search&&!next.hash;
 const app=['gemini.google.com','chatgpt.com','claude.ai','www.perplexity.ai'].includes(next.hostname);
 const matches=b.tabs.filter(tab=>{
   if(!!tab.privateMode!==!!from.privateMode)return false;
   const u=new URL(tab.wc.getURL());
   return u.href===url||app&&home&&u.origin===next.origin&&/^\/(?:app|c|chat|search)(?:\/|$)/.test(u.pathname);
 });
 let to=matches.find(tab=>tab.wc.getURL()===url)||matches.find(tab=>tab===t.source)||matches.find(tab=>tab===from);
 if(!to&&matches.length>1)throw Error('Multiple conversations open. Choose the conversation by title.');
 to??=matches[0];
 if(to){await activate(b,to);if(next.origin!==prev.origin)pair(b,from,to,g);return true}
 if(prev.origin===next.origin||!/^https?:$/.test(prev.protocol))return false;
 to=await b.open(url,!!from.privateMode,true);
 await b.settle();pair(b,from,to,g);return true;
}
function context(b,g){
 const t=tasks.get(g);
 if(!t)return;
 return [t.source,t.destination].filter(tab=>tab&&b.available(tab)).map(tab=>({tabId:tab.wc.id,site:new URL(tab.wc.getURL()).hostname,active:tab===b.current}));
}
async function tileBrave(b,left,right){
 if(!b.remote||!left?.remote||!right?.remote||left===right||left.privateMode!==right.privateMode)return;
 const get=tab=>b.remote.command('Browser.getWindowForTarget',{targetId:tab.wc.id});
 const [a,c]=await Promise.all([get(left),get(right)]);
 if(a.windowId===c.windowId||[a,c].some(w=>w.bounds.windowState==='fullscreen'))return;
 const {x,y,width,height}=screen.getDisplayMatching({x:a.bounds.left,y:a.bounds.top,width:a.bounds.width,height:a.bounds.height}).workArea;
 if(width<960)return;
 const half=Math.floor(width/2);
 for(const [win,start,w] of [[a,x,half],[c,x+half,width-half]]){
   const set=bounds=>b.remote.command('Browser.setWindowBounds',{windowId:win.windowId,bounds});
   if(win.bounds.windowState!=='normal')await set({windowState:'normal'});
   await set({left:start,top:y,width:w,height});
 }
}
module.exports={task,pair,route,activate,context,tileBrave};
