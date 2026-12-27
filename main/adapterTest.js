const assert=require('assert');
exports.fixture=path=>{
 if(path==='/search-home')return '<form action="/search"><input name="q"><button>Search</button></form>';
 if(path.startsWith('/search?q='))return '<div id="tads"><a href="/evidence-ad"><h3>Sponsored</h3></a></div><a href="/evidence1"><h3>Guide</h3></a><a href="/evidence2"><h3>Docs help</h3></a>';
 if(path==='/evidence1'||path==='/evidence2')return '<main style="height:2400px">Choose Insert. Select Table. Google Docs table instructions.</main>';
 if(path==='/docs/document/')path='/docs/';
 if(path==='/docs/document/d/newfile/edit')path='/docs/document/d/abc/edit';
 if(path==='/docs/document/create')return '<script>location.replace("/docs/document/d/newfile/edit")</script>';
 const editor='<script>window.sent=0;window.focusedByClick=false;document.addEventListener("click",e=>{if(e.isTrusted&&e.target.closest("[contenteditable],textarea"))focusedByClick=true;if(e.isTrusted&&e.target.matches("button:not([aria-label^=Copy])")){sent++;if(!["/gemini","/chatgpt"].includes(location.pathname))return;const answer=document.createElement(location.pathname==="/gemini"?"model-response":"article");answer.dataset.messageAuthorRole="assistant";answer.innerText="Completed sample "+sent;document.body.append(answer)}})</script>';
 const node='<div style="min-height:40px" contenteditable=true role=textbox ';
 return ({
  '/gemini':editor+'<rich-textarea>'+node+'class="ql-editor"></div></rich-textarea><button aria-label="Send message">Send</button>',
  '/chatgpt':editor+'<textarea placeholder="Ask anything"></textarea><button data-testid="send-button">Send</button>',
  '/claude':editor+node+'class="ProseMirror"></div><button aria-label="Send">Send</button>',
  '/perplexity':editor+'<textarea></textarea><button aria-label="Submit">Submit</button>',
  '/docs/':'<div role=option ondblclick="location.href=\'/docs/document/d/abc/edit\'">Project notes</div>',
  '/docs/document/d/abc/edit':'<div class="kix-appview-editor"><div class="kix-page" style="position:relative;width:520px;height:210px"><canvas style="pointer-events:none"></canvas><div style="position:absolute;inset:0" onclick="document.querySelector(&quot;iframe&quot;).contentDocument.body.focus()"></div></div></div><iframe class="docs-texteventtarget-iframe" srcdoc="<body contenteditable=true></body>"></iframe><script>window.keys="";window.onload=()=>{document.querySelector("iframe").contentDocument.onkeydown=e=>{e.preventDefault();if(e.ctrlKey&&e.isTrusted&&e.key!=="Control")keys+=e.key}}</script>',
  '/source':'<article>Transfer sample</article>'
 })[path];
};
exports.test=async(b,queue,url,report)=>{
 b.fixtureOrigin=url;
 const g=queue.start('Adapter fixtures');
 const step=(name,args)=>queue.enqueue(g,{name,args});
 const read=async expression=>(await b.current.wc.debugger.sendCommand('Runtime.evaluate',{expression,returnByValue:true})).result.value;
 await step('navigateUrl',{url:url+'/gemini'});
 const ctx=await step('getPageContext');
 const input=ctx.controls.find(e=>e.isContentEditable&&e.role==='textbox');
 assert(input);
 await step('typeText',{id:input.id,text:'Draft'});
 assert(await read('focusedByClick&&sent===0&&document.querySelector(".ql-editor").innerText==="Draft"'));
 const submitted=await step('typeText',{id:(await step('getPageContext')).controls[0].id,text:'Updated',submit:true});
 assert(submitted.response?.waitedMs>=2500&&submitted.response.site==='gemini');
 assert.equal(await read('sent'),1);
 await assert.rejects(b.perform('insertPrompt',{site:'gemini',text:'avoid overwrite'}),/draft/);
 await read('document.querySelector(".ql-editor").innerHTML="<p>First line</p><p><strong>Second line</strong></p>";window.deletes=0;document.addEventListener("input",e=>{if(e.isTrusted&&e.inputType.startsWith("delete"))deletes++})');
 assert((await step('clearDraft')).cleared);
 assert(await read('!document.querySelector(".ql-editor").innerText.trim()&&deletes===1&&sent===1'));
 assert((await step('clearDraft')).alreadyEmpty);
 await step('insertPrompt',{site:'Gemini',text:'New draft'});
 await step('typeText',{id:(await step('getPageContext')).controls[0].id,text:'',submit:true});
 assert(await read('!document.querySelector(".ql-editor").innerText.trim()&&deletes===2&&sent===1'));
 report.push(b.backend+' multiline Gemini draft cleared, empty retry, replacement and empty typeText without submit passed');
 report.push(b.backend+' rich index, trusted focus, draft protection, replacement and single Send passed');
 if(!b.current.remote){
   await step('navigateUrl',{url:url+'/docs/'});
   const source=b.current;
   let copies=0;
   b.fixtureClipboard={readText:()=>copies++?'Document sample':'Previous'};
   const result=await step('transferText',{sourceQuery:'Project notes',targetSite:'ChatGPT',promptPrefix:'Review: ',submit:true});
   assert.equal(await source.wc.executeJavaScript('keys'),'ac');
   assert(result.submitRequested&&result.response?.site==='chatgpt'&&result.response.waitedMs>=2500);
   assert(await read('focusedByClick&&sent===1&&document.querySelector("textarea").value==="Review: Document sample"'));
   assert(!JSON.stringify(g.steps).includes('Document sample'));
   await assert.rejects(b.perform('transferText',{targetSite:'https://chatgpt.com.example.org/'}),/Choose/);
   source.win.emit('focus');
   await assert.rejects(b.perform('transferText',{targetSite:'gemini'}),/did not change/);
   assert.equal(b.current,source);
   report.push('Rejected lookalike destination and unchanged clipboard without switching tabs');
   b.tabs.at(-1).win.emit('focus');
   await read('document.querySelector("textarea").value=""');
   await source.wc.loadURL(url+'/source');source.win.emit('focus');
   const count=b.tabs.length;
   await step('transferText',{targetSite:'chatgpt.com',submit:false});
   assert.equal(b.tabs.length,count);
   assert(await read('sent===1&&document.querySelector("textarea").value==="Transfer sample"'));
   for(const site of ['claude','perplexity']){
     await step('navigateUrl',{url:url+'/'+site});
     await step('insertPrompt',{site,text:'Test message',submit:true});
     assert(await read('focusedByClick&&sent===1'));
   }
   report.push('Local Docs picker double click, canvas Ctrl+A/C, simulated clipboard, ChatGPT textarea, new and existing tabs, Claude and Perplexity passed');
 }
 await require('./workflowTest')(b,queue,url,report);
 delete b.fixtureOrigin;delete b.fixtureClipboard;
};
