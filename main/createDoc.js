const transfer=require('./docTransfer');
const adapters=require('./siteAdapters');
const workspace=require('./workspace');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const creations=new WeakMap();
module.exports=async function create(b,{title='',content='',openInNewTab=true},g={}){
 if(typeof title!=='string'||title.length>255||/[\r\n]/.test(title)||typeof content!=='string'||content.length>200000||typeof openInNewTab!=='boolean')throw Error('Check the new document title, content and tab choice');
 title=title.trim();
 const previous=creations.get(g);
 if(previous){
   if(previous.title!==title||previous.content!==content||!previous.result)throw Error('Docs transfer stopped. Check the document already opened for this request.');
   await transfer.activate(b,previous.target);
   return {...previous.result,alreadyCreated:true};
 }
 if(b.lock()||await b.sensitive())throw Error('PRIVACY_PAUSE');
 const operation={title,content};
 creations.set(g,operation);
 const from=b.current;
 let target;
 if(!openInNewTab&&b.available(from)){
   const url=(b.testing&&b.fixtureOrigin?b.fixtureOrigin+'/docs':'https://docs.google.com')+'/document/create';
   await from.wc.loadURL(url);await b.settle();
   for(let i=0;i<60&&transfer.info(b,from)?.create;i++)await wait(200);
   if(b.current!==from||!transfer.info(b)?.id)throw Error('Document creation needs attention. Check the open tab.');
   transfer.remember(b,g,url);
 }
 target=await transfer.resolve(b,g,{createNew:true});
 operation.target=target;
 const s=adapters.session(b);
 for(let i=0;;i++){
   transfer.verify(b,target);
   if(await b.sensitive())throw Error('PRIVACY_PAUSE');
   if(await s.inspect('extractContent'))break;
   if(i>=65)throw Error('Document editor still loading. Continue in the open tab.');
   await wait(250);
 }
 if(title)await adapters.execute(b,'renameGoogleDoc',{title},g);
 transfer.verify(b,target);
 if(content.trim())await adapters.execute(b,'pasteStructuredToDoc',{markdownOrHtml:content,createNew:false,append:false},g);
 transfer.verify(b,target);
 const tab=target.tab;
 workspace.task(g).doc=target;
 return operation.result={ok:true,url:tab.wc.getURL(),title:title||tab.wc.getTitle().replace(/\s*[-–—]\s*Google Docs\s*$/i,''),tabId:tab.wc.id,contentVerified:!!content.trim()&&!b.testing};
};
