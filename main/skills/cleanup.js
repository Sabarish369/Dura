const fs=require('fs'),path=require('path'),gate=require('../osGate');
const {spawn}=require('child_process');
// File.Move on Windows refuses overwrite. Pass paths through stdin only.
function move(m){
 return new Promise(resolve=>{
 const script="$ErrorActionPreference='Stop';try{$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine()))|ConvertFrom-Json;$f=[IO.File]::Open($p.src,'Open','Read','None');$f.Dispose();[IO.File]::Move($p.src,$p.dst);exit 0}catch{exit 1}";
 const child=spawn(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['pipe','ignore','ignore'],timeout:5000});
 child.once('error',()=>resolve(false));child.once('close',code=>resolve(code===0));child.stdin.on('error',()=>{});
 child.stdin.end(Buffer.from(JSON.stringify(m)).toString('base64')+'\n');
 });
}
module.exports=async({moves,counts,skipped},{signal,origin,check,root,browser,snap,tabs})=>{
 const undo=path.join(root,'undo'),file=path.join(undo,require('crypto').randomUUID()+'.json'),records=[],totals={};
 const permitted=()=>{check();if(!gate.check({action:'organizeDownloads'},{origin,goal:signal}).ok)throw Error('Paused: your turn')};
 if(moves.length){
   if(!await gate.confirmMoves(signal,counts))throw Error('Paused: your turn');
   permitted();fs.mkdirSync(undo,{recursive:true});
   const save=()=>{fs.writeFileSync(file+'.tmp',JSON.stringify(records));fs.renameSync(file+'.tmp',file)};
   for(const {src,dst,ino,mtime,month} of moves){
     permitted();
     const dir=path.dirname(dst);
     const st=fs.lstatSync(src,{throwIfNoEntry:false});
     if(!st?.isFile()||st.ino!==ino||st.mtimeMs!==mtime||fs.existsSync(dst)){skipped++;continue}
     if(!fs.existsSync(dir))fs.mkdirSync(dir);
     if(!fs.lstatSync(dir).isDirectory()){skipped++;continue}
     const entry={src,dst,status:'pending'};records.push(entry);save();
     permitted();
     const ok=await move({src,dst});
     if(!ok||fs.existsSync(src)||fs.lstatSync(dst,{throwIfNoEntry:false})?.ino!==ino){skipped++;entry.status='check'}
     else{entry.status='moved';totals[month]=(totals[month]||0)+1}
     save();
   }
 }
 check();
 const cleaned=await tabs?.();check();
 const snapped=await snap();check();
 const content=['Dura tabs closed · '+(cleaned?.closedCount||0),'Windows snapped · '+snapped,'Downloads skipped · '+skipped+' (excluded, locked, changed or unavailable)',...Object.entries(totals).map(([month,n])=>month+' · '+n)].join('\n');
 const doc=await browser.call('createGoogleDoc',{title:'Cleanup summary',content});
 if(!doc?.tabId)throw Error('Summary not verified');
 return cleaned?.ok?{ok:true,detail:content}:{ok:false,error:cleaned?.error||'Tab cleanup unavailable'};
};