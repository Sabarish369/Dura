
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const router=require('../main/router');
const input=(text,activeGoal)=>router.routeWithApproval(text,{origin:'user_typed',activeGoal});
const cases={
 vlm_os:['Okay, can you open WhatsApp and send a message to myself WhatsApp desktop app?',
 'search for Spotify in the start menu','search my downloads folder for invoices','turn down the volume',
 'open calculator','launch notepad','open file explorer','open settings','open WhatsApp','open Telegram',
 'open Teams','open Slack','open Discord','open Spotify','open Word','open Excel','launch VS Code',
 'set brightness to 50','switch windows','mute','turn on night light','find messages in Slack',
 'look up my contacts in Teams','show files on my computer','open start menu','open desktop app'],
 browser:['look up the best laptop under 800','open WhatsApp web',"look up what WhatsApp's new feature is",
 'create the table here','open Gmail','open Google Docs','go to Google Sheets','research laptops',
 'open https://spotify.com','read this tab','open the browser','open Word online','open example.org'],
 clarify:['open it','do something','make it better','open my notes'],
 control:['yes','stop','resume','undo','go ahead','no','cancel']
};
for(const [lane,items] of Object.entries(cases))for(const text of items){
 const [p]=input(text);assert.equal(p.lane,lane,text);
 if(lane==='vlm_os')assert.equal(p.mode,'drive',text);
}
const mixed=input('research laptops and put it in Word');
assert.deepEqual(mixed.map(p=>p.lane),['browser','vlm_os']);
assert.equal(mixed[1].provenance.previousResult,'untrusted');
assert.equal(input('yes')[0].resume,false);
assert.equal(input('allow',{lane:'os',paused:true,awaitingDrive:true})[0].resume,true);
assert.equal(input('include Spotify',{lane:'browser'})[0].kind,'steer');
assert.equal(router.routeWithApproval('open Word',{origin:'screen'})[0].lane,'blocked');
assert.equal(router.route,undefined);
for(const folder of ['main','renderer','preload']){
 const dir=path.join(__dirname,'..',folder);
 for(const file of fs.readdirSync(dir,{recursive:true})){
   if(!file.endsWith('.js')||file==='router.js')continue;
   const js=fs.readFileSync(path.join(dir,file),'utf8');
   assert.doesNotMatch(js,/(?:routes|router|require\(['"][^'"]*\/router['"]\))\.(?:route|approval|classify)\s*\(/,file);
 }
}
