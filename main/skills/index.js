const registry=['windows_setting_toggle','compare_and_doc','save_my_mess'].map(id=>require('./'+id));

function match(text,origin){
 const dry=/^dry[ _-]?run\b/i.test(text);
 const body=text.replace(/^dry[ _-]?run(?: mode)?[ :,.-]+/i,'');
 const skill=registry.find(s=>s.triggers.some(t=>t.test(body)));if(!skill)return;
 const params=skill.parse(body);
 return {lane:'vlm_os',origin,text,skill:skill.id,params,mode:dry?'dry_run':'drive',...(!params&&{error:skill.id==='compare_and_doc'?'Which two to five subjects?':'Which setting, page and desired state?'})};
}
function context(browser,goal){
 const tab=id=>browser.tabs.find(t=>t.wc.id===id);
 return {
 ids:()=>browser.tabs.map(t=>t.wc.id),
 call:async(name,args)=>{goal.controller.signal.throwIfAborted();const result=await browser.perform(name,args,goal);if(result?.ok===false||result?.executed===false)throw Error(result.error||'Browser step failed');return result},
 pin:id=>{goal.sourceTabId=id;browser.tabRegistry.source(goal)},
 activate:async id=>{if(browser.current!==tab(id))await browser.perform('manageTabs',{action:'switch',query:tab(id).wc.getURL()},goal);if(browser.current!==tab(id))throw Error('Document not active')},
 close:async id=>{const t=tab(id);if(goal.researchTabId===id)goal.researchTabId=null;if(t&&browser.tabRegistry.safe(t,goal))await browser.perform('manageTabs',{action:'close',query:t.wc.getURL()},goal)}
 };
}
module.exports={registry,match,context};