const fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto');
function lookup(i,nodes,root,language){
 if(!root||!require('../../config/os_harness.json').settings_cache_enabled)return;
 const file=path.join(root,'os_skill_cache.json');
 const key=crypto.createHash('sha256').update(JSON.stringify([i.page,i.target,os.release(),language])).digest('hex');
 let cache={};try{cache=JSON.parse(fs.readFileSync(file,'utf8'))}catch{}
 const valid=nodes.filter(n=>n.enabled&&n.patterns.includes('Toggle')&&n.name.toLowerCase()===i.target.toLowerCase());
 if(valid.length>1)throw Error('Ambiguous setting');
 const id=valid[0]?.automationId;
 if(cache[key]&&cache[key]===id)return id;
 delete cache[key];
 if(id&&/^[\w.-]{1,120}$/.test(id))cache[key]=id;
 fs.writeFileSync(file+'.tmp',JSON.stringify(cache));fs.renameSync(file+'.tmp',file);
 return cache[key];
}
module.exports={lookup};