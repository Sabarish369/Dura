
const {app,safeStorage}=require('electron');
const fs=require('fs'),path=require('path');
const file=()=>path.join(app.getPath('userData'),'unfinished-checklist.bin');
function save(g){
 if(g.privateMode||!g.tasks.length||!safeStorage.isEncryptionAvailable())return;
 const {id,goalTitle,instruction,tasks,sourceUrl,docId,section,writeRequired,written,workCount,retryAt,itemResearch,lastTableRow,originalInstruction,revision,amendments,tableHeaders,pendingWrite}=g;
 const bytes=safeStorage.encryptString(JSON.stringify({id,goalTitle,instruction,tasks,sourceUrl,docId,section,writeRequired,written,workCount,retryAt,itemResearch,lastTableRow,originalInstruction,revision,amendments,tableHeaders,pendingWrite}));
 fs.writeFileSync(file()+'.tmp',bytes);
 fs.renameSync(file()+'.tmp',file());
}
function load(){
 if(!fs.existsSync(file())||!safeStorage.isEncryptionAvailable())return;
 return JSON.parse(safeStorage.decryptString(fs.readFileSync(file())));
}
function clear(g){
 if(!g.privateMode&&g.tasks.length&&load()?.id===g.id)fs.unlinkSync(file());
}
module.exports={save,load,clear};
