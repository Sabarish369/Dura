// Runs in the visible tab's isolated world. Never execute text from a result.
module.exports=function inspect(op,arg){
 const visible=n=>!!n?.getClientRects().length&&n.checkVisibility({checkVisibilityCSS:true,checkOpacity:true});
 if(op==='focus'||op==='ready'){
   const q=[...document.querySelectorAll('textarea[name=q],input[name=q]')].find(visible);
   if(!q)return false;
   if(op==='focus'){q.focus();q.select()}
   return document.activeElement===q&&(op==='focus'||q.value===arg);
 }
 if(op==='read'){
   const body=document.querySelector('article,main,[role=main]')||document.body;
   const text=body.innerText.slice(0,120000);
   const words=arg.toLowerCase().match(/[\p{L}\d]{3,}/gu)||[];
   const lines=text.split(/\n+|(?<=[.!?])\s+(?=[A-Z])/).map(t=>t.trim()).filter(t=>t.length>=10);
   const rank=lines.map((t,i)=>({i,t,score:words.filter(w=>t.toLowerCase().includes(w)).length})).sort((a,b)=>b.score-a.score).slice(0,6);
   return {url:location.href,title:document.title.slice(0,220),excerpt:rank.sort((a,b)=>a.i-b.i).map(x=>x.t.slice(0,480)).join(' ').slice(0,2000)};
 }
 const results=[];
 for(const h of document.querySelectorAll('a h3')){
   const a=h.closest('a');
   if(!visible(h)||!a||!a.href||a.closest('#tads,#tadsb,[data-text-ad],[data-ad-slot],[data-ad-client],[aria-label*="sponsored" i],.commercial-unit-desktop-top'))continue;
   const group=a.closest('.g,[data-sokoban-container],[data-hveid]')||(a.parentElement===document.body?a:a.parentElement);
   if(/^(sponsored|advertisement|ad|ads)$/im.test(group.innerText))continue;
   if(results.some(r=>r.url===a.href))continue;
   if(op==='highlight'&&arg===a.href){
     h.scrollIntoView({block:'center',behavior:'instant'});
     const r=h.getBoundingClientRect();
     const x=Math.floor(Math.max(2,r.left)+Math.min(60,r.width/2)),y=Math.floor(r.top+r.height/2);
     if(!a.contains(document.elementFromPoint(x,y)))return null;
     a.target='_self';
     const ring=document.createElement('div');
     Object.assign(ring.style,{position:'fixed',pointerEvents:'none',zIndex:'2147483647',left:r.left-7+'px',top:r.top-6+'px',width:r.width+14+'px',height:r.height+12+'px',borderRadius:'14px',boxShadow:'0 0 0 2px #fff,0 0 0 4px #111,0 5px 18px #0003',background:'#fff1',backdropFilter:'saturate(1.25)'});
     document.documentElement.append(ring);setTimeout(()=>ring.remove(),800);
     return {x,y};
   }
   results.push({url:a.href,title:h.innerText.slice(0,180)});
 }
 if(op==='hit')return document.elementFromPoint(arg.x,arg.y)?.closest('a')?.href===arg.url;
 return op==='links'?results.slice(0,40):null;
};
