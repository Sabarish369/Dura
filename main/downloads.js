const {app}=require('electron');
const fs=require('fs'),path=require('path');
const sessions=new WeakSet(),reserved=new Set(),recent=new Map();
function destination(dir,filename){
 const cleaned=path.basename(filename).replace(/[<>:"/\\|?*\x00-\x1f\u202a-\u202e]/g,'_').replace(/[. ]+$/,'')||'Download';
 const ext=path.extname(cleaned).slice(0,24);
 let base=path.basename(cleaned,path.extname(cleaned)).slice(0,140);
 if(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base))base='_'+base;
 let file;
 for(let i=0;i<10000;i++){
   file=path.join(dir,base+(i?' ('+i+')':'')+ext);
   if(!reserved.has(file.toLowerCase())&&!fs.existsSync(file))return file;
 }
 throw Error('No free filename');
}
module.exports=function attach(ses,browser){
 if(sessions.has(ses))return;
 sessions.add(ses);
 ses.on('will-download',(event,item,wc)=>{
   try{
     const dir=browser.testing?path.join(app.getPath('userData'),'downloads'):app.getPath('downloads');
     fs.mkdirSync(dir,{recursive:true});
     const key=JSON.stringify([wc?.id,item.getURL(),item.getFilename()]);
     const previous=recent.get(key);
     if(previous&&Date.now()-previous<30000){event.preventDefault();return}
     const filePath=destination(dir,item.getFilename());
     item.setSavePath(filePath);
     reserved.add(filePath.toLowerCase());
     recent.set(key,Date.now());
     setTimeout(()=>recent.delete(key),30000).unref();
     const info={filePath,filename:path.basename(filePath),wcId:wc?.id};
     browser.onDownload('download-started',info);
     item.once('done',(_,status)=>{
       reserved.delete(filePath.toLowerCase());
       if(status!=='completed')recent.delete(key);
       browser.onDownload(status==='completed'?'download-completed':'download-failed',{...info,status});
     });
   }catch(e){event.preventDefault();browser.emit('problem','Cannot save to Downloads')}
 });
};
module.exports.destination=destination;
