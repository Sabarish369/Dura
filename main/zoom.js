function bounds(width,height,x,y){
  if(![x,y].every(v=>Number.isInteger(v)&&v>=0&&v<=1000)||![width,height].every(v=>Number.isFinite(v)&&v>0))throw Error('Use normalized coordinates from 0 to 1000.');
  const w=Math.min(480,width),h=Math.min(360,height);
  return {x:Math.max(0,Math.min(width-w,Math.round(x*width/1000-w/2))),
    y:Math.max(0,Math.min(height-h,Math.round(y*height/1000-h/2))),width:w,height:h};
}
function remap(crop,rect,point){
  return {...point,x:1000*(crop.x+point.x*crop.width/1000)/rect.width,y:1000*(crop.y+point.y*crop.height/1000)/rect.height};
}
module.exports={bounds,remap};
