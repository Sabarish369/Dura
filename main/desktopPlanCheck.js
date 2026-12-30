const {isDeepStrictEqual:equal}=require('node:util');
const vision=require('./osVision');
const identity=n=>[n.id,n.name,n.automationId,n.controlType,n.enabled,n.focused,n.state,n.rect,n.patterns];
const focus=s=>s.nodes.filter(n=>n.focused).map(identity);
function sameWindow(before,after){
  const a=before.window,b=after.window;
  return a.hwnd===b.hwnd&&a.pid===b.pid&&a.title===b.title&&a.active===b.active&&
    a.contentProcess===b.contentProcess&&a.processName===b.processName&&
    before.target?.hwnd===after.target?.hwnd&&before.target?.processName===after.target?.processName;
}
function changed(before,after,id){
  if(!sameWindow(before,after)||!equal(focus(before),focus(after)))return true;
  const relevant=n=>n.id===id||['Menu','MenuItem','Window','Dialog','Edit','Document'].includes(n.controlType);
  const subset=s=>s.nodes.filter(relevant).map(identity);
  return !equal(subset(before),subset(after));
}
function frameChanged(a,b,point){
  if(!equal(a.rect,b.rect)||b.changed)return true;
  if(!point)return false;
  const x=Math.max(0,Math.min(63,Math.round(point.x*63/1000)));
  const y=Math.max(0,Math.min(63,Math.round(point.y*63/1000)));
  let total=0,count=0;
  for(let row=Math.max(0,y-4);row<=Math.min(63,y+4);row++){
    for(let col=Math.max(0,x-5);col<=Math.min(63,x+5);col++){
      const offset=row*64+col;
      total+=(a.thumb[offset]-b.thumb[offset])**2;
      count++;
    }
  }
  return total/(count*255**2)>.004;
}
async function visual({before,frame,point,observe,origin,request,signal}){
  signal.throwIfAborted();
  const after=await observe();
  if(changed(before,after))return true;
  const current=await vision.observe({window:after.window,origin,request,previous:frame.thumb});
  try{
    signal.throwIfAborted();
    return frameChanged(frame,current,point);
  }finally{current.thumb.fill(0);current.image=null}
}
module.exports={changed,frameChanged,visual};
