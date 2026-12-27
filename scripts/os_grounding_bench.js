const fs=require('fs'),path=require('path'),v=require('../main/osVision');
const flags=process.argv.slice(2),option=(name,otherwise)=>flags.includes(name)?flags[flags.indexOf(name)+1]:otherwise;
const mock=flags.includes('--mock'),model=option('--model',require('../config/os_harness.json').vlm_model),repeat=Number(option('--repeat',1)),key=process.env.GEMINI_API_KEY||savedKey();
function savedKey(){
 if(mock||!process.versions.electron)return;
 try{const {safeStorage,app}=require('electron');const prefs=JSON.parse(fs.readFileSync(path.join(app.getPath('userData'),'preferences.json'),'utf8'));if(prefs.secret)return safeStorage.decryptString(Buffer.from(prefs.secret,'base64'))}catch{}
}
module.exports=(async()=>{
 if(!mock&&!key){console.error('No model key configured; run with --mock to test the script only.');process.exitCode=2;return}
 if(!Number.isInteger(repeat)||repeat<1)throw Error('Invalid repeat');
 let errors=0,hits=0,near=0;const times=[],miss=[];
 for(let i=0;i<20*repeat;i++){
 const base=path.join(__dirname,'fixtures','grounding',String(i%20));
 const {box:b,width,height,target}=JSON.parse(fs.readFileSync(base+'.json'));
 const image=fs.readFileSync(base+'.png','base64'),controller=new AbortController(),start=performance.now();
 const stream=mock?['click '+Math.round(1000*(b.x+b.width/2)/width)+' '+Math.round(1000*(b.y+b.height/2)/height)]:v.generate({request:'Click '+target,image,model,key,signal:controller.signal});
 let p;
 try{for await(const line of stream){const a=v.parse(line);if(a?.action==='click')p=v.normalizedToPhysical(a.x,a.y,{space:'physical',x:0,y:0,width,height});break}}catch(e){if(/^Vision HTTP/.test(e.message))throw e;errors++;console.error("No prediction",i+1,e.name==="TimeoutError"?"timeout":"stream error")}finally{controller.abort()}
 times.push(performance.now()-start);
 const distance=p?Math.hypot(Math.max(0,b.left-p.x,p.x-b.right),Math.max(0,b.top-p.y,p.y-b.bottom)):Infinity;
 if(distance===0)hits++;else{
 if(distance<=Math.hypot(b.width,b.height)*.02)near++;
 miss.push({target,expected:[b.x,b.y,b.width,b.height].join(','),point:p?[p.x,p.y].join(','):'missing',distance});
 }
 }
 times.sort((a,b)=>a-b);const n=times.length;
 if(errors===n)throw Error('No model results');console.log('Incomplete responses counted as misses',errors);console.log(mock?'MOCK box centers only':model,n,'hits %',hits/n*100,'near %',near/n*100,'mean ms',times.reduce((a,b)=>a+b)/n,'p95 ms',times[Math.ceil(.95*n)-1]);console.table(miss);
 console.log(!mock&&!errors&&hits/n>=.8?'GO for manual enablement':'NO-GO. Requires 80% real hits.');
})().catch(e=>{console.error(/^Vision HTTP/.test(e.message)?e.message:'Benchmark failed');process.exitCode=1});