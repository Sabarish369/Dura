module.exports=function docUI(op,value){
 const visible=n=>n?.getBoundingClientRect().width&&n.checkVisibility({checkVisibilityCSS:true});
 const all=(sel,root=document)=>[...root.querySelectorAll(sel)].filter(visible);
 const mode=document.querySelector('#docs-toolbar-mode-switcher')?.ariaLabel;
 const e=document.activeElement;
 if(op==='mode')return mode;
 if(op==='focus'){
   const frame=document.querySelector('iframe.docs-texteventtarget-iframe');
   frame?.contentWindow.focus();frame?.contentDocument?.querySelector('[contenteditable=true]')?.focus();
   return document.activeElement===frame;
 }
 const draft=all('.docos-input-contenteditable[contenteditable=true]').find(n=>n.ariaLabel==='Comment draft');
 if(op==='draftState'){
   if(!draft)return null;
   if(value&&draft.innerText.trim()===value.text)draft.focus();
   return {focused:document.activeElement===draft,text:draft.innerText.trim()};
 }
 if(op==='postedCount')return all('.docos-anchoreddocoview .docos-replyview-body').filter(n=>n.innerText.trim()===value).length;
 if(op==='draft')return draft===e?draft.innerText:null;
 if(op==='posted')return !draft&&all('[class*="docos-"]').some(n=>n.innerText?.trim()===value);
 const field=all('input[aria-label="Find"],input[aria-label="Find in document"]').at(-1);
 const root=field?.closest('[role=dialog],.appsDocsUiWizFindbarFindBarContainer,.appsDocsUiWizFindandreplacedialogContainer');
 if(!root)return null;
 if(op==='find'){
   for(const c of all('input[type=checkbox]',root)){
     const desired=c.labels?.[0]?.innerText==='Match case'&&value;
     if(c.checked!==desired)c.click();
   }
   field.focus();field.select();return field===document.activeElement;
 }
 const replace=root.querySelector('input[aria-label="Replace with"]');
 if(op==='clearReplacement'&&replace===e){replace.value='';replace.dispatchEvent(new Event('input',{bubbles:true}));return !replace.value}
 if(op==='replacement'&&replace){replace.focus();replace.select();return replace===document.activeElement}
 const count=root.innerText.match(/(\d+)\s+of\s+(\d+)/);
 if(op==='count'&&field.value===value&&count)return [+count[1],+count[2]];
 if(op==='apply'&&field.value===value.findText&&replace?.value===value.replaceText&&count?.[2]==='1'){
   const button=all('button',root).find(n=>n.innerText.trim()==='Replace'&&!n.disabled);
   if(button){button.click();return true}
 }
 return null;
}
