const norm=v=>String(v).toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim();

const writes=new Set(['pasteIntoGoogleDoc','pasteStructuredToDoc','copyAndPasteToDoc','insertTableToDoc','appendRowToDocTable','addColumnToDocTable','copyLastAiAnswerAndPasteToDoc','editDocSnippet','commentOnDocText','commentOnDocTexts']);
function requirements(g){
 const text=(g.originalInstruction||g.instruction||'').trim();
 const count=text.match(/\b(?:all|each of|compare|research|process|check|find|review|for|the)\s+(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(?:different |listed )?(?:items?|laptops?|colleges?|products?|universities|schools?|models?|entries|companies|rows?|tasks?|sites?)\b/i);
 const expected=count?Number(count[1])||['zero','one','two','three','four','five','six','seven','eight','nine','ten'].indexOf(count[1].toLowerCase()):0;
 const list=(text.includes('\n')?text:/\b(each|all|every|list)\b/i.test(text)?g.sourceList||'':'').split(/\r?\n/).filter(x=>/^\s*(?:[-*•]|\d+[.)])\s+/.test(x)).map(x=>x.replace(/^\s*(?:[-*•]|\d+[.)])\s+/,'').trim());
 return {expected,labels:list.length>=2?list:[]};
}
function validate(g,items){
 const {expected,labels}=requirements(g);
 if(expected&&items.length!==expected)throw Error('Expected '+expected+' checklist entries. Include each requested item exactly once.');
 if(labels.length&&labels.some(label=>!items.some(item=>norm(item)===norm(label))))throw Error('Include every original list label. Missing: '+labels.filter(label=>!items.some(i=>norm(i)===norm(label))).join(', ').slice(0,400));
 if(new Set(items.map(norm)).size!==items.length)throw Error('Distinguish duplicate checklist entries by name or position');
}
function amend(g,text){
 text=text.trim();
 if(!text||g.amendments.some(a=>norm(a.text)===norm(text)))return false;
 const extra=text.match(/(?:add|include)\s+(.+?)\s+(?:to|in)\s+(?:the |my )?(?:checklist|list)\b/i)?.[1]?.trim();
 if(extra&&g.tasks.length&&!g.tasks.some(t=>norm(t.label)===norm(extra)))g.tasks.push({id:g.tasks.length+1,label:extra,status:'pending'});
 const column=!extra&&text.match(/(?:add|include|track|compare|show)\s+(?:a\s+)?(?:column\s+(?:for|with)\s+)?(.+?)(?:\s+column)?(?:\s+and\s+(?:close|remove|clean|keep)|[.,!?]|$)/i)?.[1];
 const field=column&&(/\bcolumn\b|\bports?\b|usb[\s-]?c/i.test(text)||g.tableHeaders)?column.trim():null;
 const change={text,revision:++g.revision,field,cleanup:/\b(?:close|clean up|remove)\b.*\btabs?\b/i.test(text),applied:!!extra&&!!g.tasks.length};
 g.amendments.push(change);g.instruction=g.originalInstruction+'\nUser updates in order: '+g.amendments.map(x=>x.text).join(' / ');
 return change;
}
function isUpdate(g,text){
 return !!g&&/^(?:(?:please|actually|also|wait|and|can you|could you|dura)[, ]+)*(?:add|include|exclude|remove|track|change|instead|make sure|keep|close (?:the )?(?:finished|completed|research)|use|compare|sort|skip|while|only)\b/i.test(text.trim());
}
function pending(g){return g.amendments?.filter(x=>!x.applied)||[]}
function record(g,step,result,args){
 const name=step.name;
 if(result==null||result?.ok===false||result?.executed===false||result?.alreadyPosted||result?.alreadyPasted||result?.blocked||result?.retryRequired||result===false)return;
 if(['createTaskChecklist','getTaskChecklist','updateTaskItem','getPageContext','inspectScreenVisual','getAriaSnapshot'].includes(name))return;
 if(name==='researchAndFindPath'&&!result?.findings?.length)return;
 if(name==='getPageSummary'&&!result?.text?.trim())return;
 step.evidence=true;
 if(result?.verified&&writes.has(name))step.readback=true;
 if(name==='insertTableToDoc')g.tableHeaders=args.headers;
 if(name==='addColumnToDocTable'&&result.verified)g.tableHeaders=result.headers;
 for(const a of pending(g)){
   if(a.revision>step.revision)continue;
   if(a.field){
     if(result?.verified&&g.tableHeaders?.some(h=>norm(h)===norm(a.field))&&['insertTableToDoc','addColumnToDocTable'].includes(name))a.applied=true;
   }else if(!a.cleanup&&!['getPageSummary','copyContent'].includes(name))a.applied=true;
 }
}
function checkItem(g,item){
 const events=g.steps.filter(s=>s.taskId===item.id&&s.evidence&&s.status==='DONE');
 if(!events.length&&!item.evidence?.length)throw Error('No successful action recorded for this item. Execute it first.');
 if(/\b(research|look up|fact.check|find sources)\b/i.test(g.originalInstruction)&&!item.sources?.length)throw Error('Research needs a readable source for this item.');
 if(!g.writeRequired&&/\b(open|send|click|type|create|launch|download|fill|write|paste)\b/i.test(g.originalInstruction)&&!events.some(s=>!['getPageSummary','copyContent','researchAndFindPath'].includes(s.name))&&!item.evidence?.some(n=>!['getPageSummary','copyContent','researchAndFindPath'].includes(n)))throw Error('Carry out the requested action before marking done.');
}
function gap(g){
 const update=pending(g).find(a=>a.field||!a.cleanup);
 if(update)return 'Apply the outstanding user update: '+update.text+(update.field?' Use addColumnToDocTable for existing rows, then include the new field in future rows.':'');
 if(g.tasks.length)return;
 const r=requirements(g);
 if(r.expected>1||r.labels.length>1||/\b(?:for each|every item|each item)\b/i.test(g.instruction))return 'Create a full checklist before completing this list.';
 const successful=g.steps.filter(s=>s.status==='DONE'&&s.evidence);
 if(/\b(?:create|make|start) (?:me )?(?:a |an |the )?(?:new )?(?:google )?doc(?:ument)?\b/i.test(g.instruction)&&!successful.some(s=>s.createdDoc||s.pastedChars))return 'Create the requested document before completing.';
 if(/\b(?:paste|append|insert|write|edit|comment)\b/i.test(g.instruction)&&/\b(?:google )?docs?\b/i.test(g.instruction)&&!successful.some(s=>writes.has(s.name)||s.createdDoc))return 'The requested document change has not been recorded.';
 if(successful.length&&g.steps.at(-1)?.status==='FAILED')return 'The latest step failed. Resolve the error before completing.';
 if(/\b(research|look up|fact.check)\b/i.test(g.instruction)&&!successful.some(s=>s.publicSearchResult?.findings?.length))return 'No readable source. Research before completing.';
 if(/\b(?:open|launch|click|send|type|create|download|edit|paste|insert|write|close|volume|brightness|mute|play|pause|navigate)\b/i.test(g.instruction)&&!successful.some(s=>!['getPageSummary','copyContent','researchAndFindPath'].includes(s.name)))return 'No successful action yet. Execute the request before completing.';
 if(g.steps.some(s=>s.status==='ERROR'||s.status==='FAILED')&&!successful.length)return 'No successful outcome after an error.';
}
module.exports={writes,validate,isUpdate,amend,pending,record,checkItem,gap};
