const {dialog,shell}=require('electron');
function auth(raw){
 try{
   const u=new URL(raw);
   return /^(accounts\.google\.com|login\.microsoftonline\.com|appleid\.apple\.com|auth\.openai\.com)$/.test(u.hostname)||
    /\/(?:oauth2?|sso|2fa|mfa|two[-_]factor|challenge|verify[-_]identity)(?:[/?#._-]|$)/i.test(u.pathname);
 }catch{return false}
}
async function handoff(browser,tab,url){
 if(!auth(url)||tab.remote||tab.handoff)return;
 tab.handoff=true;
 browser.pause?.();
 const u=new URL(url);
 if(u.protocol!=='https:'||u.username||u.password)return;
 // A callback or authorization response must never be replayed in a different profile.
 if(u.searchParams.has('code')||u.hash.includes('access_token'))return;
 const site=tab.originBeforeAuth;
 const target=site&&site.startsWith('https://')?new URL(site).origin+'/':u.origin+'/';
 const prompt=browser.testPrompt||dialog.showMessageBox.bind(dialog);
 const {response}=await prompt(tab.win,{type:'question',title:'Private sign-in',message:'Continue sign-in in your default browser?',
 detail:'Dura is using Electron. Open '+new URL(target).hostname+' in your browser and choose Sign in there. That session stays in your browser. Dura cannot import its cookies.',
 buttons:['Cancel','Open browser'],defaultId:0,cancelId:0,noLink:true});
 if(response===1&&!tab.wc.isDestroyed())await shell.openExternal(target);
}
const google='https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmyaccount.google.com%2F';
async function electronLogin(browser){
 const {BrowserWindow}=require('electron');
 if(browser.googleWindow&&!browser.googleWindow.isDestroyed()){
   browser.googleWindow.focus();return {browser:'Electron'};
 }
 // Never attach the automation debugger to this account window.
 const login=browser.googleWindow=new BrowserWindow({width:900,height:780,autoHideMenuBar:true,show:!browser.testing,title:'Google · Private sign-in',webPreferences:{partition:'persist:dura-browser',sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false}});
 const wc=login.webContents;
 browser.pause?.();
 login.on('closed',()=>{if(browser.googleWindow===login)browser.googleWindow=null});
 wc.setWindowOpenHandler(()=>({action:'deny'}));
 for(const name of ['will-navigate','will-redirect']){
   wc.on(name,(event,target)=>{
     try{
       const u=new URL(event.url||target?.url||target);
       if(u.protocol==='https:'&&(u.hostname==='google.com'||u.hostname.endsWith('.google.com')))return;
     }catch{}
     event.preventDefault();
   });
 }
 try{
   await wc.loadURL(google);
   if(login.isDestroyed())return {browser:'Closed'};
   const u=new URL(wc.getURL());
   const status=u.hostname==='accounts.google.com'?'Sign-in required':u.hostname==='myaccount.google.com'&&/^\/(u\/\d+\/?)?$/.test(u.pathname)?'Account page reached':'Unconfirmed';
   return {browser:'Electron',status};
 }catch(e){
   if(!login.isDestroyed())login.destroy();
   throw Error('Google sign-in could not load. Check the connection or select Brave in settings.');
 }
}
async function googleLogin(browser,win){
 await browser.ensureBackend();
 if(browser.remote){
   await browser.open(google);
   return {browser:'Brave'};
 }
 return electronLogin(browser);
}
module.exports={auth,handoff,googleLogin,google,electronLogin};
