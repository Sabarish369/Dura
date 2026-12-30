const {setTimeout:delay}=require('node:timers/promises');
const journal=require('./docJournal');
const docFigure=require('./docFigure');
const directSite=require('./directSite');
const transfer=require('./docTransfer');
const {routeWithApproval}=require('./router');
const {parse}=require('./desktopRequest');

const target=/^(button|link|tab|textbox|heading|checkbox|menuitem|option) (.+)$/i;
const risky=/\b(send|post|publish|submit|purchase|buy|pay|checkout|order|delete|remove|discard|erase|reset|confirm|approve|install|download|upload|share|transfer|sign.?in|log.?in|password|payment|unsubscribe|subscribe|cancel|save|apply|accept|continue|next|finish|enable|disable|sign.?out|logout)\b/i;
function control(text){
  const match=target.exec(text.trim());
  if(!match||match[2].length>100)throw Error('Use a role and name, such as button Search.');
  return {role:match[1].toLowerCase(),name:match[2]};
}
function command(line){
  const text=line.trim();
  if(!text||text.length>240||/[\r\n\0]/.test(text))throw Error('Use one short command per line.');
  const site=directSite(text);
  if(site){
    const url=new URL(site.args.url);
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Use a public HTTPS address without query parameters.');
    return {kind:'site',url:url.href};
  }
  const desktop=parse(text);
  if(desktop&&['pdf','downloads','windows'].includes(desktop.kind))return {kind:'desktop',text};
  if(/^open (?:calculator|notepad|paint|file explorer|windows settings|settings|spotify|discord|whatsapp)$/i.test(text))return {kind:'desktop',text};
  const figure=text.match(/^extract (?:figure )?(.+)$/i);
  if(figure)return {kind:'figure',label:figure[1].trim()};
  const row=text.match(/^write row (.+)$/i);
  if(row)return {kind:'row',key:row[1].trim()};
  const check=text.match(/^(expect|wait for|point to) (.+)$/i);
  if(check)return {kind:check[1].toLowerCase(),target:control(check[2])};
  const click=text.match(/^click (.+?)\s*->\s*(.+)$/i);
  if(click){
    const before=control(click[1]),after=control(click[2]);
    if(!['button','link','tab'].includes(before.role)||risky.test(before.name))throw Error('Use a reversible navigation control. Sensitive actions need a separate request.');
    if(JSON.stringify(before)===JSON.stringify(after))throw Error('The expected control must differ from the clicked control.');
    return {kind:'click',target:before,after};
  }
  throw Error('Unsupported step. Use an app or site, a control check, or a PDF figure and document row.');
}
function compile(lines,inputs={}){
  if(!Array.isArray(lines)||!lines.length||lines.length>16)throw Error('Enter 1–16 steps.');
  let reading=false,writing=false,site;
  const steps=lines.map((line,index)=>{
    if(typeof line!=='string')throw Error('Enter one command per line.');
    const bound=line.replace(/\{\{([a-zA-Z][\w]{0,31})\}\}/g,(_,name)=>{
      const value=inputs[name];
      if(typeof value!=='string'||!value.trim()||value.length>100||/[\r\n{}<>]|->/.test(value))throw Error('Enter plain text for '+name+'.');
      return value.trim();
    });
    if(/[{}]/.test(bound))throw Error('Use named inputs like {{item}}.');
    const step=command(bound);
    if(step.kind==='site')site=new URL(step.url).origin;
    if(step.target){
      if(!site)throw Error('Open the website before selecting a control.');
      step.origin=site;
    }
    if(step.kind==='figure')reading=true;
    if(step.kind==='row'){
      if(!reading||writing||index!==lines.length-1)throw Error('Use one final row after extracting a figure.');
      writing=true;
    }
    return {...step,labelText:bound};
  });
  return steps;
}
function template(lines){
  const keys=Array.from(new Set(lines.join('\n').match(/\{\{[a-zA-Z]\w{0,31}\}\}/g)||[]),s=>s.slice(2,-2));
  if(lines.some(s=>s.includes('{{')&&!/^(?:write row |extract (?:figure )?|(?:point to|click|wait for|expect) (?:button|link|tab|textbox|heading|checkbox|menuitem|option) )/i.test(s.trim())))
    throw Error('Use inputs only for a row key, figure label or control name.');
  if(lines.some(s=>s.includes('{{')&&/->\s*\{\{/.test(s)))throw Error('Keep the expected control role fixed.');
  compile(lines,Object.fromEntries(keys.map(k=>[k,'Example'])));
  return keys;
}
function validateDoc(b,doc){
  const tab=b.tabs.find(t=>t.wc.id===doc?.tabId);
  const info=tab&&transfer.info(b,tab);
  if(!info?.id||tab.privateMode||doc.id!==info.id||doc.section!==info.section)throw Error('Choose an open, regular Google Doc.');
  return {sourceTabId:tab.wc.id,sourceUrl:tab.wc.getURL(),docId:info.id,section:info.section};
}
function start(q,recipe,data,origin){
  if(!require('./router').trusted(origin))throw Error('Direct user input required.');
  if(!q.taskStore||q.pending()||q.inFlight||q.taskStore.load()||q.browser.current?.privateMode)throw Error('Finish your current task and leave private mode first.');
  template(recipe.lines);
  const steps=compile(recipe.lines,data.inputs);
  const row=steps.at(-1);
  const dest=row.kind==='row'?validateDoc(q.browser,data.doc):{};
  const g=q.start('Run workflow '+recipe.name,{lane:'replay',total:steps.length});
  Object.assign(g,dest);
  g.goalTitle=recipe.name;
  g.replay={name:recipe.name,steps,index:0,origin,scopes:recipe.scopes||{}};
  if(row.kind==='row'){
    g.tasks=[{id:1,label:row.key,status:'pending'}];
    g.writeRequired=true;
  }
  q.checkpoint(g,true);
  return g;
}
async function run(q,g,{desktop,confirm,remember}){
  const b=q.browser,r=g.replay,signal=g.controller.signal;
  b.cancelled=()=>signal.aborted||q.currentGoal!==g||!g.autoContinue;
  const check=()=>{
    q.check(g);
    if(!g.autoContinue||b.current?.privateMode)throw Error('Workflow stopped.');
  };
  const save=()=>{check();q.checkpoint(g,true)};
  const browser=async(name,args)=>{
    const result=await q.enqueue(g,{name,args});
    if(name==='completeGoal'&&result?.done)return result;
    check();
    if(result?.ok===false||result?.executed===false)throw Error(result?.reason||result?.error||'The control was not verified.');
    return result;
  };
  const find=async(step,target,scope)=>{
    if(!b.available(b.current)||new URL(b.current.wc.getURL()).origin!==step.origin)throw Error('Return to the original site before continuing.');
    const response=await b.perform('pointAtRole',{...target,scope},g);
    check();
    if(response?.pointed)return response;
    if(response?.reason==='Control not visible.')return null;
    throw Error('Choose a unique visible control.');
  };
  const waitFor=async(step,target,scope)=>{
    const deadline=Date.now()+10000;
    do{
      await q.waitForResume(g);
      const hit=await find(step,target,scope);
      if(hit)return hit;
      await delay(200,null,{signal});
    }while(Date.now()<deadline);
    throw Error('Expected control did not appear. Review the page before resuming.');
  };
  try{
    await q.restoreCheckpoint(g);
    while(r.index<r.steps.length){
      await q.waitForResume(g);
      const step=r.steps[r.index];
      const scope=r.scopes[r.index];
      g.currentStepIndex=r.index;
      q.emit('osStatus','Workflow '+(r.index+1)+'/'+r.steps.length+' · '+step.labelText);
      if(step.kind==='site'){
        const matches=b.tabs.filter(t=>b.available(t)&&!t.privateMode&&t.wc.getURL()===step.url);
        if(matches.length>1)throw Error('Multiple tabs match. Choose a single destination.');
        if(matches.length===1)await require('./workspace').activate(b,matches[0]);
        else{
          if(r.inFlight)throw Error('The previous navigation is uncertain. Open the intended page before resuming.');
          r.inFlight=true;save();
          await browser('manageTabs',{action:'new',url:step.url});
        }
        await b.settle();
        if(!b.current||b.current.wc.getURL()!==step.url||await b.sensitive())throw Error('The website did not open at the expected address.');
      }else if(step.kind==='desktop'||step.kind==='figure'){
        if(r.inFlight)throw Error('The desktop action may already have run. Check it before starting a new workflow.');
        const text=step.kind==='figure'?'Find my latest downloaded PDF':step.text;
        const [cmd]=routeWithApproval(text,{origin:r.origin,desktop:true});
        if(cmd?.lane!=='vlm_os'||cmd.confirm||cmd.error||!(cmd.desktopApp||cmd.desktopPlan||cmd.action==='launchApp'||cmd.openInstalled))throw Error('Desktop command unavailable.');
        if(step.kind==='figure')cmd.desktopPlan={kind:'pdf',open:true,figure:step.label};
        r.inFlight=true;save();
        const result=await desktop(cmd,r.origin,signal);
        check();
        if(!result?.verified)throw Error(result?.error||'Windows did not verify the result.');
        if(step.kind==='figure'){
          if(!result.figure?.value)throw Error('No verified figure.');
          r.figure={...result.figure,label:step.label};
        }
      }else if(step.kind==='row'&&g.tasks[0].status!=='done'){
        if(!r.figure)throw Error('Extract a figure first.');
        if(!g.written){
          const snapshot=await journal.read(b,g);
          const change=docFigure.plan(snapshot.grids,step.key,r.figure.label,r.figure.value);
          if(change.name==='replaceFigure'){
            if(snapshot.text.toLowerCase().split(change.old.toLowerCase()).length!==2)throw Error('The existing value is not unique. Choose the row manually.');
            await confirm('Replace the value for '+step.key+'?',change.old+' → '+change.value,signal);
            check();
            const fresh=await journal.read(b,g);
            if(journal.hash(fresh.grids)!==journal.hash(snapshot.grids)||fresh.text!==snapshot.text)throw Error(journal.conflict);
            g.pendingWrite={name:change.name,taskId:1,docId:g.docId,section:g.section,expectedHash:journal.hash(change.expected),headers:change.expected.at(-1)[0]};
            save();
            await docFigure.replace(b,g,change);
            await journal.reconcile(b,g);
            save();
          }else await browser(change.name,change.args);
        }
        if(!g.written)throw Error('The row was not verified.');
        await browser('updateTaskItem',{id:1,status:'done',result:'Verified figure on page '+r.figure.page});
      }else if(step.kind==='row'){
        // The row and item were committed before the cursor checkpoint.
        if(!g.tasks[0].verified||!g.tableHash)throw Error('Cannot verify the completed row.');
      }else if(step.kind==='click'){
        if(!r.inFlight){
          const hit=await find(step,step.target,scope);
          if(!hit)throw Error('The requested control was not visible.');
          if(await find(step,step.after))throw Error('The expected control is already visible. Choose a distinct result.');
          await confirm('Click '+step.target.name+'?',step.origin+' · Expected result: '+step.after.name,signal);
          check();
          r.inFlight=true;save();
          await browser('actByRole',{...step.target,action:'click',unique:true,scope:hit.scope});
        }
        await waitFor(step,step.after);
      }else if(step.kind==='wait for')await waitFor(step,step.target,scope);
      else if(!await find(step,step.target,scope))throw Error('The expected control was not visible.');
      check();
      delete r.inFlight;
      r.index++;
      g.currentStepIndex=r.index;
      g.lastVerified={name:step.kind,index:r.index};
      save();
      q.mark('RUNNING');
    }
    const done=await browser('completeGoal',{summary:'Finished '+r.steps.length+' steps.'+(r.figure?' '+r.figure.label+' · '+r.figure.value:'')});
    if(!done?.done)throw Error('Workflow incomplete.');
    try{remember?.(r)}catch{q.emit('problem','Finished. The selected control could not be saved.')}
    return {ok:true};
  }catch(e){
    if(q.pending()===g)q.block(g,e.message);
    throw e;
  }
}
module.exports={compile,template,command,start,run};
