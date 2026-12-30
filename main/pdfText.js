// The worker receives bytes only. PDF text is never sent to a model or parsed as a command.
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');

async function extract(bytes,label){
  const pdf=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const job=pdf.getDocument({data:bytes,isEvalSupported:false,useSystemFonts:false,disableFontFace:true,
    useWorkerFetch:false,stopAtErrors:true,verbosity:0});
  try{
    const doc=await job.promise;
    if(doc.numPages>100)throw Error('Use a PDF with at most 100 pages.');
    const matches=[];
    const prefix=label.trim().toLowerCase();
    for(let i=1;i<=doc.numPages;i++){
      const page=await doc.getPage(i);
      const content=await page.getTextContent();
      let line='',previous;
      const finish=()=>{
        const text=line.replace(/\s+/g,' ').trim();
        line='';
        if(!text.toLowerCase().startsWith(prefix))return;
        const value=text.slice(prefix.length).trim().replace(/^[:=]\s*/,'');
        if(!/^(?:[A-Z]{3}\s*)?[$€£₹]?\s*[+-]?\d[\d,.]*(?:\s*(?:%|[A-Z]{3}))?$/i.test(value))return;
        matches.push({value,page:i});
      };
      for(const item of content.items){
        if(typeof item.str!=='string')continue;
        const y=item.transform[5];
        if(previous!==undefined&&Math.abs(y-previous)>3)finish();
        previous=y;
        line+=' '+item.str;
        if(item.hasEOL)finish();
      }
      finish();
      page.cleanup();
    }
    if(matches.length!==1)throw Error('Expected one labeled figure. Check for several matches or a scanned PDF.');
    return matches[0];
  }finally{await job.destroy()}
}
if(!isMainThread&&workerData?.duraPdf){
  extract(workerData.bytes,workerData.label).then(result=>parentPort.postMessage({result}),
    ()=>parentPort.postMessage({error:'Could not verify a single labeled number. Check the label and use a text PDF.'}));
}
async function read(file,folder,label,signal){
  signal.throwIfAborted();
  const real=await fs.realpath(file);
  if(path.dirname(real).toLowerCase()!==(await fs.realpath(folder)).toLowerCase()||!/^\.pdf$/i.test(path.extname(real)))throw Error('Choose a PDF directly inside Downloads.');
  const stat=await fs.stat(real);
  if(!stat.isFile()||stat.size>16*1024*1024)throw Error('Use a PDF smaller than 16 MB.');
  const data=await fs.readFile(real,{signal});
  if(data.length!==stat.size||data.subarray(0,5).toString()!=='%PDF-')throw Error('The PDF is incomplete or changed.');
  const digest=createHash('sha256').update(data).digest('hex');
  const bytes=new Uint8Array(data);
  return new Promise((resolve,reject)=>{
    const worker=new Worker(__filename,{workerData:{duraPdf:true,label,bytes},transferList:[bytes.buffer],resourceLimits:{maxOldGenerationSizeMb:192}});
    const finish=(err,result)=>{
      clearTimeout(timer);
      signal.removeEventListener('abort',cancel);
      void worker.terminate();
      if(err)reject(err);else resolve({...result,digest});
    };
    const cancel=()=>finish(Error('Cancelled'));
    const timer=setTimeout(()=>finish(Error('PDF reading timed out.')),20000);
    signal.addEventListener('abort',cancel,{once:true});
    worker.once('message',({result,error})=>finish(error&&Error(error),result));
    worker.once('error',()=>finish(Error('PDF reader unavailable.')));
    worker.once('exit',()=>finish(Error('PDF reader stopped.')));
    if(signal.aborted)cancel();
  });
}
module.exports={read,extract};
