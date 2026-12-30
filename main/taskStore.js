
const {app,safeStorage}=require('electron');
const fs=require('fs'),path=require('path');
const file=()=>path.join(app.getPath('userData'),'unfinished-checklist.bin');
function save(g){
 if(g.privateMode||!g.tasks.length&&!g.replay)return;
 if(!safeStorage.isEncryptionAvailable())throw Error('Encrypted checkpoints are unavailable.');
 const previous=load();
 if(previous&&previous.id!==g.id)throw Error('Resume the unfinished checklist before starting another one.');
 const {id,goalTitle,instruction,tasks,sourceUrl,docId,section,writeRequired,written,workCount,retryAt,itemResearch,lastTableRow,originalInstruction,revision,amendments,tableHeaders,pendingWrite,fields,tableHash,lastVerified,approvedPlan,recipe,replay}=g;
 const bytes=safeStorage.encryptString(JSON.stringify({id,goalTitle,instruction,tasks,sourceUrl,docId,section,writeRequired,written,workCount,retryAt,itemResearch,lastTableRow,originalInstruction,revision,amendments,tableHeaders,pendingWrite,fields,tableHash,lastVerified,approvedPlan,recipe,replay}));
 const fd=fs.openSync(file()+'.tmp','w');
 try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
 fs.renameSync(file()+'.tmp',file());
 return true;
}
function load(){
 if(!fs.existsSync(file()))return;
 if(!safeStorage.isEncryptionAvailable())throw Error('Cannot decrypt the saved checklist.');
 return JSON.parse(safeStorage.decryptString(fs.readFileSync(file())));
}
function clear(g){
 if(!g.privateMode&&(g.tasks.length||g.replay)&&load()?.id===g.id)fs.unlinkSync(file());
}
module.exports={save,load,clear};
