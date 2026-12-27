// A deterministic, offline exercise for the same queue used by model tools.
module.exports=async function demo(queue){
 const server=require('http').createServer((req,res)=>{
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
   res.end(`<!doctype html><title>Dura · Reload demo</title>
   <style>body{margin:15vh auto;width:min(600px,85vw);background:#101010;color:white;font:18px/1.55 system-ui}
   h1{font-size:56px;line-height:1.08;letter-spacing:-2px}p{color:#bbb}a,input{display:inline-block;font:inherit;color:black;background:white;border:0;border-radius:28px;padding:14px 24px;text-decoration:none}input{width:90%}small{letter-spacing:3px}</style>
   <small>DURA  /  OFFLINE DEMO</small>
   ${req.url==='/next'?'<h1>Same task, new page.</h1><p>Dura will reload this page and fill the field using the original goal.</p><input aria-label="Result" placeholder="Waiting for Dura…">':'<h1>Watch Dura follow a link.</h1><p>The assistant will open the next page, reload it and finish the same task.</p><a href="/next">Continue →</a>'}`);
 });
 await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
 const g=queue.start('Follow the link, reload and fill the result field');
 const step=(name,args)=>queue.enqueue(g,{name,args});
 try{
   const url='http://127.0.0.1:'+server.address().port;
   await step('manageTabs',{action:'new',url});
   const context=await step('getPageContext');
   await new Promise(r=>setTimeout(r,600));
   await step('clickElement',{id:context.controls[0].id});
   const result=await step('manageTabs',{action:'reload'});
   await step('typeText',{id:result.context.controls[0].id,text:'Task complete · 5 steps across 2 pages'});
   queue.mark('DONE');
 }finally{server.close()}
};
