const {systemPreferences:sys,shell}=require('electron');
const {execFile}=require('child_process');
const mac=process.platform==='darwin';
module.exports=class OSControl{
 constructor(guard){this.guard=guard;this.allowed=false}
 status(){
   return {access:mac?sys.isTrustedAccessibilityClient(false):!!this.guard.child?.pid&&!this.guard.child.killed&&!this.guard.unavailable,
     mic:sys.getMediaAccessStatus('microphone'),enabled:this.allowed};
 }
 async permissions(which){
   if(mac&&!this.asked){
     this.asked=true;
     if(!sys.isTrustedAccessibilityClient(false))sys.isTrustedAccessibilityClient(true);
     if(sys.getMediaAccessStatus('microphone')==='not-determined')await sys.askForMediaAccess('microphone');
   }
   if(which==='mic'||which==='access'){
     if(mac)await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_'+(which==='mic'?'Microphone':'Accessibility'));
     else if(which==='mic')await shell.openExternal('ms-settings:privacy-microphone');
   }
   return this.status();
 }
 async perform(name,a){
   if(this.confirming)throw Error('Waiting for user confirmation');
   if(!this.allowed||!this.status().access)throw Error('ACCESSIBILITY_PERMISSION_REQUIRED');
   if(this.guard.locked)throw Error('PRIVACY_PAUSE');
   const keys={Enter:13,Tab:9,Escape:27,Backspace:8,ArrowLeft:37,ArrowRight:39,ArrowUp:38,ArrowDown:40,Space:32};
   let value='';
   if(name==='osKeyPress'){
     if(!Object.hasOwn(keys,a.key))throw Error('Unsupported key');
     value=String(keys[a.key]);
   }else if(name==='osType'){
     if(typeof a.text!=='string'||!a.text.length||a.text.length>1000||/[\x00-\x1f]/.test(a.text))throw Error('Plain text only');
     value=a.text;
   }else if(name==='osClick'){
     if(!Number.isInteger(a.x)||!Number.isInteger(a.y))throw Error('Screen coordinates required');
     value=a.x+','+a.y;
   }else if(name!=='osGetActiveApp')throw Error('Invalid desktop action');
   if(!mac)return this.guard.command(name,value);
   const scripts={
    osGetActiveApp:'return name of first application process whose frontmost is true',
    osType:'keystroke (item 1 of argv)',
    osClick:'click {(item 1 of argv as integer), (item 2 of argv as integer)}',
    osKeyPress:'key code (item 1 of argv as integer)'
   };
   const args=name==='osClick'?value.split(','):name==='osKeyPress'?[String(({13:36,9:48,27:53,8:51,37:123,38:126,39:124,40:125,32:49})[value])]:[value];
   const code='on run argv\ntell application "System Events"\nset targetApp to first application process whose frontmost is true\nif subrole of (value of attribute "AXFocusedUIElement" of targetApp) is "AXSecureTextField" then error "private"\n'+scripts[name]+'\nend tell\nend run';
   return new Promise((resolve,reject)=>execFile('/usr/bin/osascript',['-e',code,'--',...args],{timeout:4000},(err,out)=>err?reject(Error('ACCESSIBILITY_PERMISSION_REQUIRED')):resolve(out.trim()||'Done')));
 }
};
