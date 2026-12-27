
// Web origins get only the capability requested for this foreground action.
// Dura's own microphone lives in the separate overlay session.
function allow(b,wc,permission,origin,details={}){
 if(!wc||wc!==b.current?.wc||wc.isDestroyed()||!wc.isFocused()||b.lock()||details.isMainFrame===false)return false;
 try{
   const site=new URL(wc.getURL());
   if(site.protocol!=='https:'||new URL(origin||details.requestingUrl||details.securityOrigin).origin!==site.origin)return false;
   if(permission==='clipboard-sanitized-write')return true;
   const scoped=b.websiteGrant;
   if(!scoped||scoped.wc!==wc||scoped.version!==b.version||scoped.origin!==site.origin||b.cancelled?.())return false;
   if(permission==='clipboard-read')return scoped.clipboard;
   if(permission==='media'){
     const types=details.mediaTypes||[details.mediaType];
     return !!types.length&&types.every(type=>type==='audio'?scoped.audio:type==='video'&&scoped.video);
   }
 }catch{}
 return false;
}
function scope(b,g){
 const wc=b.current?.wc;
 if(!wc||!g?.instruction)return;
 const text=g.instruction.toLowerCase();
 if(/\b(don't|do not|never|avoid|without)\b/.test(text))return;
 try{
   const grant=type=>new RegExp('\\b(?:allow|enable|use|turn on|share) (?:the |my |this )?'+type+'\\b').test(text);
   b.websiteGrant={wc,version:b.version,origin:new URL(wc.getURL()).origin,clipboard:/\b(?:paste|read (?:my |the )?clipboard)\b/.test(text),audio:grant('(?:mic|microphone)'),video:grant('(?:camera|webcam)')};
 }catch{}
}
function install(ses,b){
 ses.setPermissionRequestHandler((wc,p,cb,d)=>cb(allow(b,wc,p,d?.requestingUrl,d)));
 ses.setPermissionCheckHandler((wc,p,origin,d)=>allow(b,wc,p,origin,d));
}
module.exports={scope,install,allow};
