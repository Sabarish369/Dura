// A rejected preflight may use the UI. Never replay an uncertain write.
module.exports=async function update(token,target,find,replace,beforeWrite,baseline,signal){
 const url='https://docs.googleapis.com/v1/documents/'+encodeURIComponent(target.id);
 const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 const request=(path,opts={})=>fetch(url+path,{headers,redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(9000)]):AbortSignal.timeout(9000),...opts});
 async function load(){
   const r=await request('?includeTabsContent=true');
   if(!r.ok)return;
   const doc=await r.json();
   const flatten=tabs=>tabs.flatMap(t=>[t,...flatten(t.childTabs||[])]);
   const tabs=flatten(doc.tabs||[]);
   const tab=target.section?tabs.find(t=>t.tabId===target.section):tabs.length===1?tabs[0]:null;
   if(!tab?.tabId||!doc.revisionId)return;
   const body=tab.documentTab;
   if(body.headers||body.footers||body.footnotes)return;
   let text='';
   for(const item of body.body.content){
     if(item.sectionBreak)continue;
     if(!item.paragraph)return;
     for(const part of item.paragraph.elements){
       if(!part.textRun||part.suggestedInsertionIds?.length||part.suggestedDeletionIds?.length)return;
       text+=part.textRun.content;
     }
   }
   return {text,revision:doc.revisionId,id:tab.tabId};
 }
 const current=await load().catch(()=>null);
 if(!current||current.text.split(find).length!==2||current.text.trimEnd()!==baseline.trimEnd())return false;
 await beforeWrite();
 const result=await request(':batchUpdate',{method:'POST',body:JSON.stringify({
   writeControl:{requiredRevisionId:current.revision},
   requests:[{replaceAllText:{containsText:{text:find,matchCase:true},replaceText:replace,tabsCriteria:{tabIds:[current.id]}}}]
 })});
 if(!result.ok||(await result.json()).replies?.[0]?.replaceAllText?.occurrencesChanged!==1)throw Error('Docs API change unconfirmed. Inspect before retrying.');
 if((await load())?.text!==current.text.replace(find,()=>replace))throw Error('Docs API readback mismatch');
 return true;
};
