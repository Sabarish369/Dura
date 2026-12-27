const fs=require('fs'),path=require('path');
function plan({downloads}){
 const moves=[],counts={},reserved=new Set();let skipped=0;
 for(const item of fs.readdirSync(downloads,{withFileTypes:true})){
 if(!item.isFile()||/\.(crdownload|tmp|part)$/i.test(item.name)){skipped++;continue}
 const src=path.join(downloads,item.name);
 try{
 const stat=fs.lstatSync(src);if(!stat.isFile()||Date.now()-stat.mtimeMs<600000){skipped++;continue}
 const month=stat.mtime.toISOString().slice(0,7);
 const dir=path.join(downloads,month);
 if(fs.existsSync(dir)&&!fs.lstatSync(dir).isDirectory()){skipped++;continue}
 const ext=path.extname(item.name);let dst=path.join(dir,item.name),n=1;
 while(fs.existsSync(dst)||reserved.has(dst.toLowerCase()))dst=path.join(dir,path.basename(item.name,ext)+' ('+(n++)+')'+ext);
 reserved.add(dst.toLowerCase());moves.push({src,dst,month,mtime:stat.mtimeMs,ino:stat.ino});counts[month]=(counts[month]||0)+1;
 }catch{skipped++}
 }
 return {moves,counts,skipped};
}
module.exports={description:"Preview Downloads organization and window snapping. Clean verified duplicates and finished research tabs.",id:'save_my_mess',triggers:[/^save my mess[.!]?$/i],params:{},risk:'confirm',supportsDryRun:true,parse:()=>({}),plan,
 async run(p,ctx){
 const {moves,counts,skipped}=plan(ctx);
 const summary='Dura tabs only · Downloads '+moves.length+' · skipped '+skipped;
 if(ctx.dry)return {ok:true,detail:summary,counts};
 return ctx.cleanup({moves,counts,skipped,summary});
 }};