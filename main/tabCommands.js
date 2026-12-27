function parse(text){
 const preview=/^dry[ _-]?run/i.test(text);
 const s=text.toLowerCase().replace(/^dry[ _-]?run[ :,]+/,'').replace(/^(?:please |can you )/,'').replace(/[.!?]+$/,'');
 const undo=s.match(/^(?:undo (?:last )?tab cleanup|restore (?:the )?(?:last )?(\d+ )?closed tabs|undo last close)$/);
 if(undo)return {undo:true,limit:Number(undo[1]||5),preview};
 const domain=s.match(/^close (?:all )?tabs (?:from|for|on) ([\w.-]+\.[a-z]{2,})$/);
 if(domain)return {mode:'domain',domain:domain[1],preview};
 const mode={'clean up tabs':'duplicates_and_research','clean up my tabs':'duplicates_and_research','close duplicate tabs':'duplicates','close finished tabs':'research','close finished research tabs':'research','close all unprotected tabs':'all_non_protected'}[s];
 if(typeof mode==='string')return {mode,preview};
}
async function run(browser,text,origin,signal){
 const manager=require('./tabManager').forBrowser(browser),args=parse(text);
 if(!args)throw Error('Invalid tab request');
 const policy={...args,origin,signal,sourceTabId:browser.activeGoal?.sourceTabId};
 if(args.undo&&args.preview)return {ok:true,detail:'Preview · restore up to '+args.limit+' tabs'};
 const r=args.undo?await manager.undoLastClose(args.limit,policy):await manager.closeTabsFlawlessly(policy);
 return {...r,detail:args.undo?'Restored '+(r.restoredCount||0)+' tabs':args.preview?'Preview · '+r.planned+' tabs':'Closed '+r.closedCount+' tabs · '+r.afterCount+' open'};
}
module.exports={parse,run};