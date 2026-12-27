// Loaded only inside Dura's isolated browser world.
function documentTools(){
 const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const inline=s=>escape(s).replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/\*([^*]+)\*/g,'<em>$1</em>');
 function markdown(input){
   let html='',list='';
   function close(){if(list)html+='</'+list+'>';list=''}
   const lines=input.replace(/\r/g,'').split('\n');
   const cells=s=>s.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());
   for(let i=0;i<lines.length;i++){
     const line=lines[i],li=line.match(/^\s*(-|\d+\.)\s+(.+)/),h=line.match(/^(#{1,3})\s+(.+)/);
     if(li){
       const tag=li[1]==='-'?'ul':'ol';
       if(tag!==list){close();list=tag;html+='<'+tag+'>'}
       html+='<li>'+inline(li[2])+'</li>';continue;
     }
     close();
     if(line.includes('|')&&lines[i+1]?.includes('|')&&cells(lines[i+1]).every(x=>/^:?-+:?$/.test(x))){
       const row=(s,t)=>'<tr>'+cells(s).map(x=>'<'+t+'>'+inline(x)+'</'+t+'>').join('')+'</tr>';
       html+='<table>'+row(line,'th');i++;
       while(lines[i+1]?.includes('|'))html+=row(lines[++i],'td');
       html+='</table>';
     }else if(h)html+='<h'+h[1].length+'>'+inline(h[2])+'</h'+h[1].length+'>';
     else if(line.trim())html+='<p>'+inline(line)+'</p>';
   }
   close();return html;
 }
 function structured(input){
   if(typeof input!=='string'||!input.trim()||input.length>200000)throw Error('Expected up to 200000 characters of Markdown or HTML');
   const template=document.createElement('template');
   template.innerHTML=/<(?:html|body|h[1-6]|p|div|table|ul|ol|strong|em|b|i|br)\b/i.test(input)?input:markdown(input);
   const tags=new Set('p div br h1 h2 h3 h4 h5 h6 ul ol li b i u strong em table tr td th thead tbody tfoot pre code blockquote'.split(' '));
   function render(n){
     if(n.nodeType===3)return {html:escape(n.data),text:n.data};
     const tag=n.localName;
     if(n.nodeType!==1||n.matches('script,style,iframe,button,svg,form,object,template,noscript,[hidden],[aria-hidden=true]'))return {text:'',html:''};
     const children=Array.from(n.childNodes,render);
     const content=children.map(c=>c.html).join('');
     const html=tag==='br'?'<br>':tags.has(tag)?'<'+tag+'>'+content+'</'+tag+'>':content;
     let text=children.map(c=>c.text).join('');
     if(tag==='li')text=(n.parentElement.localName==='ol'?(Array.from(n.parentElement.children).indexOf(n)+1)+'. ':'• ')+text;
     if(/^(h[1-6]|p|li|br|div|tr|pre|blockquote)$/.test(tag))text+='\n';
     if(tag==='td'||tag==='th')text=text.trim()+'\t';
     return {text,html};
   }
   const parts=Array.from(template.content.childNodes,render);
   const text=parts.map(c=>c.text).join('').replace(/\t\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
   if(!text)throw Error('No document text found');
   return {text,html:parts.map(c=>c.html).join('')};
 }
 function answer(site,index){
   const chat=site==='chatgpt';
   const outer=chat?'[data-message-author-role="assistant"]':'model-response,[data-test-id="model-response"]';
   let roots=[...document.querySelectorAll(outer)];
   const selector=roots.length?outer:chat?outer:'message-content,.model-response-text';
   roots=[...document.querySelectorAll(selector)].filter(el=>!el.parentElement.closest(selector)&&!el.closest('user-query,[data-message-author-role="user"],[hidden],nav,aside')&&el.getClientRects().length);
   const root=roots.at(index);
   if(!root)throw Error('No matching assistant answer. Open the conversation first.');
   if(root===roots.at(-1)&&Array.from(document.querySelectorAll('button[aria-label*="Stop generating" i],button[aria-label*="Stop response" i],button[data-testid="stop-button"]')).some(n=>n.getClientRects().length))throw Error('Answer still generating');
   if(root.matches('[aria-busy=true]')||root.querySelector('[aria-busy=true]'))throw Error('Answer still generating');
   const region=chat?root.closest('article,[data-testid^="conversation-turn"]')||root:root;
   const buttons=[...region.querySelectorAll(chat?'button[data-testid="copy-turn-action-button"]':'button[aria-label*="Copy" i],button[data-test-id*="copy" i]')].filter(btn=>!btn.closest('pre,code,code-block,table')&&!/code|link|table/i.test(btn.ariaLabel||'')&&btn.getClientRects().length);
   const body=root.querySelector(chat?'.markdown':'.model-response-text,message-content')||root;
   const clone=body.cloneNode(true);
   for(const ui of clone.querySelectorAll('button,[role=button],nav,aside,footer,svg,script,style,[hidden],[aria-hidden=true],[role=toolbar],message-actions,model-thoughts,.sr-only,.visually-hidden,[data-testid="copy-turn-action-button"]'))ui.remove();
   const content={markup:'<div>'+clone.innerHTML+'</div>'};
   let point=null;
   if(buttons.length===1){
     const button=buttons[0];
     button.scrollIntoView({block:'nearest'});
     const rect=button.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2;
     if(button.contains(document.elementFromPoint(x,y)))point={x,y};
   }
   return {...content,point};
 }
 return {structured,answer};
}
module.exports=documentTools;

// Format in a disposable offline renderer. The destination's page policies
// remain untouched and the untrusted markup stays inside an inert template.
module.exports.format=async function(input,grids=false){
 if(typeof input!=='string'||input.length>(grids?12000000:200000))throw Error('Document content too large');
 const {BrowserWindow,session}=require('electron');
 const isolated=session.fromPartition('dura-format',{cache:false});
 isolated.webRequest.onBeforeRequest((req,cb)=>cb({cancel:!req.url.startsWith('data:text/html,')}));
 const win=new BrowserWindow({show:false,webPreferences:{session:isolated,sandbox:true,contextIsolation:true,nodeIntegration:false}});
 try{
   const page='<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;">';
   await win.loadURL('data:text/html,'+encodeURIComponent(page));
   if(grids)return await win.webContents.executeJavaScript('('+function(html){
     const t=document.createElement('template');t.innerHTML=html;
     return Array.from(t.content.querySelectorAll('table'),table=>Array.from(table.rows,r=>Array.from(r.cells,c=>c.textContent)));
   }.toString()+')('+JSON.stringify(input)+')');
   return await win.webContents.executeJavaScript('('+documentTools.toString()+')().structured('+JSON.stringify(input)+')');
 }finally{if(!win.isDestroyed())win.destroy()}
};
