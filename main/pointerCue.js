module.exports=function pointerCue(x,y){
 if(matchMedia('(prefers-reduced-motion: reduce)').matches)return 0;
 const before=globalThis.duraLastPoint||{x:innerWidth*.48,y:innerHeight*.7};
 globalThis.duraLastPoint={x,y};
 const node=document.createElementNS('http://www.w3.org/2000/svg','svg');
 const path=document.createElementNS(node.namespaceURI,'path');
 path.setAttribute('d','M2 2 4 22 9.2 16 13 24 17 22 13 14 21 13Z');
 path.setAttribute('fill','white');path.setAttribute('stroke','#191919');path.setAttribute('stroke-linejoin','round');path.setAttribute('stroke-width','1.5');
 node.setAttribute('aria-hidden','true');node.setAttribute('viewBox','0 0 26 26');
 Object.assign(node.style,{position:'fixed',pointerEvents:'none',width:'26px',height:'26px',left:x-2+'px',top:y-2+'px',transformOrigin:'2px 2px',zIndex:'2147483647',filter:'drop-shadow(0 2px 3px #0006)'});
 node.append(path);document.documentElement.append(node);
 const dx=before.x-x,dy=before.y-y;
 const ms=Math.min(360,145+Math.hypot(dx,dy)*.2);
 const a=node.animate([{transform:'translate('+dx+'px,'+dy+'px)',opacity:0,easing:'cubic-bezier(.22,.76,.24,1)'},{offset:.55,transform:'translate(0,0)',opacity:1},{offset:.68,transform:'scale(.76)'},{offset:.8,transform:'scale(1.06)',opacity:1},{transform:'scale(1)',opacity:0}],{duration:ms/.55,fill:'both'});
 a.onfinish=a.oncancel=()=>node.remove();setTimeout(()=>node.remove(),1100);
 return ms;
}