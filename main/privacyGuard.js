const {spawn}=require('child_process'),path=require('path');
module.exports=class PrivacyGuard{
 constructor(browser,overlay,change,kill){
   this.browser=browser;this.change=change;this.locked=this.native=process.platform==='win32';
   this.lastReason=this.native?"native_startup":null;this.epoch=0;
   this.timer=setInterval(()=>this.check(),220);
   if(!this.native)return;
   const child=this.child=spawn(path.join(__dirname,'DuraGuard.exe'),[String(overlay)],{windowsHide:true});
   kill?.track(child,{persistent:true});
   this.reader=require('readline').createInterface({input:child.stdout});
   const fail=()=>this.fail();
   this.reader.on('line',line=>{
     if(this.unavailable||this.closing)return;
     if(line==='KILL'){this.onEmergency?.();return}
     const lock=/^LOCK(?::(secure_desktop|credential_dialog|focus_unavailable|window_unavailable|password_field|otp_field|payment_field|uia_unavailable))?$/.exec(line);
     if(lock||line==='SAFE'){
       clearTimeout(this.heartbeat);this.heartbeat=setTimeout(fail,4000);
       this.native=!!lock;
       this.nativeReason=lock?.[1]?'native_'+lock[1]:'native_lock';
       if(this.native)this.set(true,this.nativeReason);else this.check();
     }else this.reply?.(line);
   });
   this.heartbeat=setTimeout(fail,6000);
   this.reader.once('close',fail);child.once('exit',fail);
   for(const stream of [child,child.stdin,child.stdout])stream.on('error',fail);
   browser.switchApp=query=>this.command('switchApp',query);
 }
 fail(){
   if(this.unavailable)return;
   this.unavailable=this.native=true;clearTimeout(this.heartbeat);
   this.reply?.('PRIVATE');this.reader?.close();
   if(!this.closing)this.set(true,'native_guard_unavailable');
   if(this.child?.exitCode===null&&!this.child.killed)this.child.kill();
 }
 command(name,value){
   return new Promise((resolve,reject)=>{
     if(!this.child||this.unavailable||this.reply||this.locked)return reject(Error('ACCESSIBILITY_PERMISSION_REQUIRED'));
     const timer=setTimeout(()=>this.fail(),4000);
     this.reply=line=>{
       clearTimeout(timer);this.reply=null;
       if(line==='PRIVATE'&&!this.closing)this.set(true,'native_command');
       if(line==='PRIVATE'||this.locked)reject(Error('PRIVACY_PAUSE'));
       else if(!['OK','FOCUSED'].includes(line)&&!line.startsWith('App: '))reject(Error('Desktop action unavailable'));
       else resolve(line);
     };
     try{this.child.stdin.write(name+' '+Buffer.from(value||'').toString('base64')+'\n')}catch{this.fail()}
   });
 }
 set(value,reason='browser_interaction'){
   if(this.closing)return;
   if(this.unavailable)reason='native_guard_unavailable';
   else if(this.native)reason=this.nativeReason||'native_lock';
   value=!!(value||this.unavailable||this.native);
   if(value)this.epoch++;
   this.lastReason=value?reason:null;
   if(this.locked!==value){this.locked=value;this.change(value,this.lastReason)}
 }
 async check(){
   if(this.native||this.closing)return false;
   if(this.checking)return this.checking;
   const epoch=this.epoch,tab=this.browser.current,rev=tab?.rev;
   const changed=()=>tab!==this.browser.current||rev!==tab?.rev||tab?.wc?.isDestroyed?.()||tab?.wc?.isLoadingMainFrame?.();
   this.checking=Promise.resolve().then(()=>this.browser.sensitive()).then(page=>{
     if(epoch!==this.epoch||this.closing)return false;
     this.retrySince=null;
     if(!page&&changed())return false;
     this.set(page,this.browser.googleWindow?'browser_sign_in':'browser_sensitive');
     return !this.locked;
   }).catch(err=>{
     // Navigation destroys isolated worlds. Discard obsolete polls, never authorize a tool from them.
     if(epoch!==this.epoch||this.closing)return false;
     if(changed()||/Page changed during privacy check|privacy check unavailable|execution context was destroyed|cannot find (?:context|frame)|no frame|frame (?:was |is )?detached|frame with given id|context with specified id/i.test(err?.message||'')){
       this.retrySince??=Date.now();
       if(Date.now()-this.retrySince<3000)return false;
     }
     this.set(true,'browser_check_unavailable');return false;
   }).finally(()=>{this.checking=null});
   return this.checking;
 }
 close(){this.closing=true;clearInterval(this.timer);this.fail()}
}
