const {app,BrowserWindow}=require('electron'),fs=require('fs'),path=require('path');
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.whenReady().then(async()=>{
 const root=path.join(__dirname,'fixtures/grounding');fs.mkdirSync(root,{recursive:true});
 for(let i=0;i<20;i++){
 const [width,height]=[[960,540],[800,600],[540,860]][i%3];
 const win=new BrowserWindow({width,height,frame:false,enableLargerThanScreen:true,useContentSize:true,show:false,webPreferences:{offscreen:true,sandbox:true}});
 const variant=i%10,target=['Save changes','Search','Show details','Enable alerts','Reports tab','Print menu item','Bold','Continue','Export','Blue circle'][variant];
 const control=['<button>Save changes</button>','<button>🔍</button>','<input type=checkbox>Show details','<button style="border-radius:20px">◯</button> Enable alerts','<button>Reports</button>','<li>Print</li>','<button>B</button>','<button>Continue</button>','<button style="color:#aaa">Export</button>','<canvas width=48 height=48></canvas>'][variant];
 const html='<meta charset=utf-8><style>body{font:16px Segoe UI;padding:18px;'+(i>=10||variant===7?'background:#222;color:white':'')+'}button{padding:6px;margin:1px}section{position:absolute;left:'+(10+i*13%52)+'%;top:'+(16+i*17%63)+'%}</style><h2>Workspace</h2><button>File</button> <button>Home</button> <button>Tools</button><section>'+(variant===6?'<button>I</button><button>U</button><button>S</button><button>A</button>':'<button>Back</button>')+'<span id=t>'+control+'</span><button>Close</button></section>';
 await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
 const box=await win.webContents.executeJavaScript(`(()=>{const t=document.querySelector('#t').firstElementChild;if(t.tagName==='CANVAS'){const c=t.getContext('2d');c.fillStyle='blue';c.beginPath();c.arc(24,24,22,0,7);c.fill()}return t.getBoundingClientRect().toJSON()})()`);
 await new Promise(r=>setTimeout(r,130));const image=await win.webContents.capturePage();
 if(image.getSize().width!==width||image.getSize().height!==height)throw Error('Fixture size mismatch');
 fs.writeFileSync(path.join(root,i+'.png'),image.toPNG());fs.writeFileSync(path.join(root,i+'.json'),JSON.stringify({target,width,height,box}));win.destroy();
 }
 app.exit(0);
}).catch(e=>{fs.writeFileSync(path.join(__dirname,'fixture-error.txt'),e.stack);app.exit(1)});
app.on('window-all-closed',()=>{});