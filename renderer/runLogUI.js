(()=>{
const el=id=>document.getElementById(id),api=window.desktop,dlg=el('runPreview');
let selected,version=0;
function info(data){
 if(!data)return;
 el('runDetail').checked=!!data.next;
 el('runIndicator').hidden=!data.recording&&!data.next;
 el('runIndicator').textContent=data.recording?'Detailed log · Recording':'Detailed log · Next run';
 if(data.outcome)el('runOutcome').textContent=data.outcome;
}
window.refreshRunLog=async()=>info(await api.call('logInfo'));
async function preview(id){
 const n=++version;
 el('runSave').disabled=el('runCopy').disabled=true;
 const p=await api.call('logPreview',id);if(n!==version||window.locked)return;
 selected=p?.id;
 el('runText').textContent=p?.ok?p.summary+'\n\nJSONL\n'+p.jsonl:'';
 el('runCount').textContent=p?.ok?p.count+' redactions or omissions · Read both files before sharing.':p?.error||'No runs';
 el('runPicker').replaceChildren(...(p?.ids||[]).map((v,i)=>new Option((i?'Run '+(i+1):'Latest')+' · '+v.slice(0,8),v,false,v===selected)));
 el('runText').scrollTop=0;
 el('runSave').disabled=el('runCopy').disabled=!p?.ok;
 if(!dlg.open)dlg.showModal();bounds();
}
el('runDetail').onchange=e=>api.call('logDetail',e.target.checked);
el('runExport').onclick=()=>preview();
el('runPicker').onchange=e=>preview(e.target.value);
el('runClose').onclick=()=>dlg.close();
dlg.onclose=()=>{version++;selected=null;el('runText').textContent='';bounds()};
for(const action of ['Save','Copy'])el('run'+action).onclick=async e=>{
 if(!selected||!dlg.open||!e.isTrusted)return;
 const r=await api.call('log'+action,selected);
 if(!r?.ok||r.warning)el('runCount').textContent=r.warning||r.error;
 else if(action==='Save')dlg.close();else el('runCount').textContent='Summary copied';
};
api.on((key,data)=>{if(key==='logInfo')info(data);if(key==='showLog')preview();if(key==='privacy'&&data)dlg.close()});
window.refreshRunLog();
})();