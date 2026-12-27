const {spawn}=require('child_process'),path=require('path');
module.exports=class PrivacyGuard{
 constructor(browser,overlay,change){
   this.browser=browser;this.change=change;this.locked=false;
   this.timer=setInterval(()=>this.check(),220);
   if(process.platform!=='win32')return;
   const child=this.child=spawn(path.join(__dirname,'DuraGuard.exe'),[String(overlay)],{windowsHide:true});
   require('readline').createInterface({input:child.stdout}).on('line',line=>{
     if(line==='KILL'){this.onEmergency?.();return}
     if(['LOCK','SAFE'].includes(line)){this.native=line==='LOCK';if(this.native)this.set(true);else this.check()}
     else this.reply?.(line);
   });
   child.on('error',()=>{this.unavailable=true;this.native=false;this.check()});
   child.on('exit',()=>{if(this.closing)return;this.unavailable=true;this.native=false;this.check()});
   browser.switchApp=query=>this.command('switchApp',query);
 }
 command(name,value){
   return new Promise((resolve,reject)=>{
     if(!this.child||this.unavailable||this.reply)return reject(Error('ACCESSIBILITY_PERMISSION_REQUIRED'));
     const timer=setTimeout(()=>{this.reply=null;reject(Error('Desktop unavailable'))},4000);
     this.reply=line=>{
       clearTimeout(timer);this.reply=null;
       if(line==='PRIVATE')reject(Error('PRIVACY_PAUSE'));
       else if(line==='FAILED')reject(Error('Desktop action unavailable'));
       else resolve(line);
     };
     this.child.stdin.write(name+' '+Buffer.from(value||'').toString('base64')+'\n');
   });
 }
 set(value){if(this.locked!==value){this.locked=value;this.change(value)}}
 async check(){
   if(!this.checking)this.checking=this.browser.sensitive().then(page=>{
     this.set(!!this.native||page);return !this.locked;
   }).catch(()=>false).finally(()=>{this.checking=null});
   return this.checking;
 }
 close(){this.closing=true;clearInterval(this.timer);this.child?.kill()}
}
