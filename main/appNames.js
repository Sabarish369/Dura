
const fs=require('fs'),path=require('path');
const configured=require('../config/desktop_apps.json').map(x=>x.toLowerCase());
const names=new Set([...configured,...require('./desktopActions').apps]);
const launches=new Set([...configured,'chrome','google chrome']);
// Index display names only. Shortcuts are never opened or used as commands.
async function index(){
 async function visit(dir,depth){
   let entries;
   try{entries=await fs.promises.readdir(dir,{withFileTypes:true})}catch{return}
   for(const entry of entries){
     if(entry.isSymbolicLink())continue;
     if(entry.isDirectory()&&depth)await visit(path.join(dir,entry.name),depth-1);
     if(entry.isFile()&&/\.lnk$/i.test(entry.name)){
       const name=entry.name.slice(0,-4).trim().toLowerCase();
       if(name.length>=3&&!/^(?:chrome|google chrome|firefox|brave|edge|google|mail|photos|calendar|music|notes)$/.test(name))names.add(name);
     }
   }
 }
 for(const root of [process.env.APPDATA,process.env.ProgramData].filter(Boolean))
   await visit(path.join(root,'Microsoft','Windows','Start Menu','Programs'),3);
}
function match(text,extra=[]){
 const words=' '+text.toLowerCase().replace(/[^\p{L}\d+#]+/gu,' ')+' ';
 let best,at=Infinity;
 for(const name of [...names,...extra]){
   const key=String(name).toLowerCase().replace(/[^\p{L}\d+#]+/gu,' ').trim();
   const pos=words.indexOf(' '+key+' ');
   if(key&&pos>=0&&(pos<at||pos===at&&key.length>best.length)){at=pos;best=key}
 }
 return best;
}
module.exports={index,match,launchable:name=>launches.has(name)};
