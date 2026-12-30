(() => {
  const $=id=>document.getElementById(id);
  const api=window.desktop;
  const panel=document.getElementById('workflowPanel');
  const setup=document.getElementById('setup');
  let pending,scene,step=0,provider='live';
  const el=(tag,text)=>{
    const node=document.createElement(tag);
    if(text!==undefined)node.textContent=text;
    return node;
  };
  const button=(text,action,primary=false)=>{
    const node=el('button',text);
    node.type='button';
    node.onclick=action;
    if(primary)node.classList.add('primary');
    return node;
  };
  const field=(title,type,value='',placeholder='')=>{
    const label=el('label',title);
    const input=el(type==='area'?'textarea':'input');
    if(type!=='area')input.type=type;
    input.value=value;
    input.placeholder=placeholder;
    input.autocomplete='off';
    input.spellcheck=false;
    label.append(input);
    return label;
  };
  window.hideFlow=()=>{
    panel.hidden=setup.hidden=true;
    $('flowBody').replaceChildren();
    $('setupFields').replaceChildren();
    pending=null;
    bounds();
  };
  function dismiss(){
    if(pending)api.call('reviewPlan',{id:pending,accept:false});
    if(!setup.hidden)$('key').value='';
    window.hideFlow();
  }
  window.flowEscape=()=>{
    if(panel.hidden&&setup.hidden)return false;
    dismiss();
    return true;
  };
  function setupScreen(){
    const pages=[
      ['Meet Dura','Speak or type a request. Watch Dura work in your browser and on your desktop.','Get started'],
      ['Choose your assistant','Connect Gemini for voice and text, or use an installed Ollama model for local text.','Continue'],
      ['Connect '+(provider==='ollama'?'Ollama':'Gemini'),provider==='ollama'?'Use your local server and an installed model.':'Your key is encrypted on this PC.','Continue'],
      ['Choose your controls','Desktop control is optional. You can change permissions in Settings.','Save and start']
    ];
    const [title,detail,next]=pages[step];
    $('setupHeading').textContent=title;
    $('setupText').textContent=detail;
    $('setupNext').textContent=next;
    $('setupBack').hidden=step===0;
    $('setupError').textContent='';
    $('setupSteps').replaceChildren(...pages.map((_,i)=>{
      const bar=el('i');bar.classList.toggle('lit',i<=step);return bar;
    }));
    const fields=$('setupFields');
    fields.replaceChildren();
    if(step===1){
      const select=el('select');
      for(const [value,name] of [['live','Gemini Live'],['rest','Gemini REST'],['ollama','Ollama']])select.add(new Option(name,value));
      select.value=provider;
      select.onchange=()=>{provider=select.value};
      fields.append(select);
    }
    if(step===2){
      if(provider==='ollama'){
        fields.append(field('Server','url',$('endpoint').value),field('Model','text',$('model').value));
      }else fields.append(field('Gemini API key','password','','Paste your key'));
    }
    if(step===3){
      const choice=field('Enable desktop control','checkbox');
      choice.lastChild.checked=$('desktop').checked;
      fields.append(choice,el('p',provider==='ollama'?'Type a request in the pill.':'Use the microphone or type in the pill. Microphone access is requested when you use voice.'));
    }
    scene.climb([0,.18,.36,.58][step]);
    bounds();
  }
  window.showSetup=()=>{
    settings();
    $('settings').hidden=true;
    setup.hidden=false;
    step=0;provider=$('mode').value;
    scene??=new Sky($('sky'));
    setupScreen();
  };
  $('setupBack').onclick=()=>{step--;setupScreen()};
  $('setupClose').onclick=()=>{window.hideFlow();close()};
  $('setupNext').onclick=async()=>{
    const inputs=$('setupFields').querySelectorAll('input');
    if(step===2){
      if([...inputs].some(input=>!input.value.trim()))return $('setupError').textContent='Fill in the connection details.';
      if(provider==='ollama'){
        $('endpoint').value=inputs[0].value.trim();
        $('model').value=inputs[1].value.trim();
      }else $('key').value=inputs[0].value.trim();
    }
    if(step<3){step++;setupScreen();return}
    $('mode').value=provider;
    $('desktop').checked=inputs[0].checked;
    $('setupNext').disabled=true;
    try{
      await $('settings').onsubmit(new Event('submit'));
      if(provider==='ollama'?prefs.mode==='ollama':prefs.hasKey){
        window.hideFlow();$('key').value='';start();
      }else $('setupError').textContent='Check your connection details and try again.';
    }finally{$('setupNext').disabled=false}
  };
  function show(title){
    window.closeCommands?.();
    $('strip').hidden=true;
    $('flowTitle').textContent=title;
    $('flowError').textContent='';
    $('flowBody').replaceChildren();
    panel.hidden=false;
    expand();bounds();
    return $('flowBody');
  }
  function edit(plan,recipe){
    const body=show(recipe?recipe.name:'Review plan');
    let doc=plan.doc||plan.docs?.[0];
    if(!doc){body.append(el('p','Open your destination Google Doc, then reopen Workflows.'));return}
    const location=el('p','Destination · '+doc.title+' · '+doc.id.slice(-6));
    location.title=doc.id;
    body.append(el('p',recipe?'New inputs · '+(recipe.research?'Research each item and write a row':'Write one row per item'):'Source · '+plan.source));
    if(recipe&&plan.docs?.length>1){
      const select=el('select');
      for(const tab of plan.docs)select.add(new Option(tab.title+' · '+tab.id.slice(-6),String(tab.tabId)));
      select.value=String(doc.tabId);
      select.onchange=()=>{doc=plan.docs.find(tab=>String(tab.tabId)===select.value)};
      const label=el('label','Destination');
      label.append(select);
      body.append(label);
    }else body.append(location);
    if(!recipe)body.append(el('p',plan.request));
    const items=field('Items · one per line','area',(plan.items||[]).join('\n'),'Enter new items');
    const fields=field('Columns · one per line','area',(plan.fields||[]).join('\n'),'Optional for non-table tasks');
    body.append(items,fields);
    const submit=button('Start workflow',async()=>{
      const data={items:items.lastChild.value.split('\n'),fields:fields.lastChild.value.split('\n')};
      if(!data.items.some(x=>x.trim())||recipe&&!data.fields.some(x=>x.trim()))return $('flowError').textContent='Enter the items and required columns.';
      submit.disabled=true;
      const result=await api.call(recipe?'runWorkflow':'reviewPlan',recipe?{...data,...doc,name:recipe.name}:{...data,id:pending,accept:true});
      if(result?.error){
        if(panel.hidden)note(result.error);else $('flowError').textContent=result.error;
        submit.disabled=false;
      }
    },true);
    body.append(submit);
    if(recipe)items.lastChild.focus();
    bounds();
  }
  const help='One command per line. Use {{name}} for a fresh input. Examples:';
  const examples='Open GitHub\nPoint to button Search\nClick button Search -> textbox Search\nOpen Calculator\nExtract Total\nWrite row {{item}}';
  function editor(recipe={}){
    const body=show('Teach a workflow');
    const name=field('Workflow name','text',recipe.name||'','Monthly figures');
    const lines=field('Steps','area',recipe.lines?.join('\n')||'',examples);
    lines.lastChild.rows=6;
    body.append(name,el('p',help),lines,el('p','For PDF figures, use Extract Total followed by Write row {{item}}. Dura opens the latest downloaded PDF and checks the last Docs table.'));
    const save=button('Save workflow',async()=>{
      const result=await api.call('saveSequence',{name:name.lastChild.value,lines:lines.lastChild.value.split('\n'),previous:recipe.inputs?recipe.name:undefined});
      if(result.error)$('flowError').textContent=result.error;
      else await api.call('workflowMenu');
    },true);
    body.append(save);
    if(!recipe.inputs){
      body.append(button('Learn commands',async()=>{
        const response=await api.call('teachWorkflow',name.lastChild.value);
        if(response.error)return $('flowError').textContent=response.error;
        window.hideFlow();
        note('Say or type supported commands, then “Review workflow”',9000);
        $('request').focus();
      }));
    }
    bounds();
  }
  function sequence(recipe,data){
    const body=show(recipe.name);
    const list=el('ol');
    for(const line of recipe.lines)list.append(el('li',line));
    body.append(list);
    const inputs=new Map();
    for(const key of recipe.inputs){
      const label=field(key,'text');
      inputs.set(key,label.lastChild);
      body.append(label);
    }
    let doc=data.doc||data.docs[0];
    if(recipe.lines.some(line=>/^write row /i.test(line))){
      if(!doc){body.append(el('p','Open the destination Google Doc, then return to this workflow.'));return}
      const choice=el('select');
      for(const tab of data.docs)choice.add(new Option(tab.title+' · '+tab.id.slice(-6),String(tab.tabId)));
      choice.value=String(doc.tabId);
      choice.onchange=()=>{doc=data.docs.find(t=>String(t.tabId)===choice.value)};
      const label=el('label','Destination');
      label.append(choice);
      body.append(label);
    }
    const run=button('Run locally',async()=>{
      run.disabled=true;
      const result=await api.call('runWorkflow',{sequence:true,name:recipe.name,doc,inputs:Object.fromEntries([...inputs].map(([key,input])=>[key,input.value]))});
      if(result?.error){
        if(panel.hidden)note(result.error,8000);
        else $('flowError').textContent=result.error;
        run.disabled=false;
      }
    },true);
    body.append(run,button('Edit steps',()=>editor(recipe)));
    bounds();
  }
  function choose(v){
    pending=v.id;
    const body=show('Choose a control');
    body.append(el('p','Select the number beside the '+v.role+' “'+v.name+'” on the page.'));
    v.choices.forEach((choice,index)=>{
      const item=button((index+1)+' · '+(choice.scope||'No unique label'),async()=>{
        const result=await api.call('reviewPlan',{id:pending,accept:true,index});
        if(result.error)$('flowError').textContent=result.error;
      });
      item.disabled=!choice.visible||!choice.scope||v.choices.filter(c=>c.scope===choice.scope).length!==1;
      body.append(item);
    });
    body.append(button('Show numbers again',async()=>{
      const result=await api.call('renumber',pending);
      if(result?.error)$('flowError').textContent=result.error;
    }));
    bounds();
  }
  function menu(data){
    const body=show('Workflows');
    const match=data.command?.match(/run workflow (.+?)[.!]?$/i);
    const selected=match&&data.recipes.find(r=>r.name.toLowerCase()===match[1].toLowerCase());
    const open=recipe=>recipe.lines?sequence(recipe,data):edit({...recipe,doc:data.doc,docs:data.docs},recipe);
    if(selected)return open(selected);
    if(/^review workflow/i.test(data.command)&&data.teaching)return editor(data.teaching);
    if(/^teach workflow/i.test(data.command)||/^learn workflow/i.test(data.command)){
      window.hideFlow();
      return note('Teach mode · Give commands, then say “Review workflow”',9000);
    }
    body.append(button('Teach a workflow',()=>editor(),true));
    if(data.teaching)body.append(button('Review '+data.teaching.lines.length+' learned steps',()=>editor(data.teaching)),
      button('Cancel teaching',async()=>{await api.call('cancelTeach');await api.call('workflowMenu')}));
    if(data.resume){
      body.append(el('p',data.resume.title+' · '+data.resume.done+' of '+data.resume.total+' finished'),
        el('p',data.resume.replay?'Resume from the last verified step. Check the original site and document first.':data.resume.pendingWrite?'Open the original Doc. Dura will check the interrupted write before continuing.':'Open the original source tab to resume.'),
        button('Resume checklist',async()=>{
          window.hideFlow();
          const result=await api.call('text','Resume checklist');
          if(result?.error)note(result.error);
        },true));
      const discard=button('Discard checkpoint',()=>{
          const confirm=button('Confirm discard',async()=>{
            const result=await api.call('discardChecklist',data.resume.id);
            if(result.error)$('flowError').textContent=result.error;
            else await api.call('workflowMenu');
          });
          discard.replaceWith(el('p','Check the original document first. This removes the saved progress and leaves the document untouched.'),confirm);
        });
        body.append(discard);
    }
    for(const item of data.review||[])body.append(el('p','Review · '+item.label+' · '+item.fields.join(', ')));
    if(data.canSave){
      const name=field('Save the last verified workflow','text','','Workflow name');
      body.append(name,button('Save workflow',async()=>{
        const res=await api.call('saveWorkflow',name.lastChild.value);
        if(res.error)$('flowError').textContent=res.error;
        else await api.call('workflowMenu');
      },true));
    }
    if(!data.recipes.length)body.append(el('p','Teach a sequence of commands or save a verified table checklist here.'));
    for(const recipe of data.recipes){
      const row=el('div');
      row.className='flowRow';
      const entry=button(recipe.name,()=>open(recipe));
      const remove=button('Remove',async()=>{
        const result=await api.call('removeWorkflow',recipe.name);
        if(result.error)$('flowError').textContent=result.error;
        else await api.call('workflowMenu');
      });
      row.append(entry,remove);body.append(row);
    }
    bounds();
  }
  $('flowClose').onclick=dismiss;
  $('flows').onclick=async()=>{
    const result=await api.call('workflowMenu');
    if(result?.error)note(result.error);
  };
  window.flowEvent=(name,v)=>{
    if(name==='chooseTarget'){choose(v);return true}
    if(name==='teaching'){note(v+' steps learned · Say “Review workflow”',7000);return true}
    if(name==='planReview'){pending=v.id;edit(v);return true}
    if(name==='planClosed'&&pending===v){window.hideFlow();return true}
    if(name==='workflowMenu'){menu(v);return true}
    if(name==='workflowReady'){note('Verified · Save this workflow in Quick actions',7000);return true}
    if(name==='progress'&&v.status==='RUNNING'&&!pending&&!panel.hidden)window.hideFlow();
    return false;
  };
})();
