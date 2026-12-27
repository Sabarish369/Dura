const gate=require('./osGate'),cfg=require('../config/os_harness.json');
const {scope,processName}=require('./diagnostics');
const {spendSense}=require('./targetResolver');
const {setTimeout:wait}=require('node:timers/promises');
function stop(reasonCode='target_not_readable',signals=[]){
 throw Object.assign(Error(reasonCode),{reasonCode,signals});
}
function create(signal,origin,request){
 let warmed=false;
 const record=data=>scope.getStore()?.log?.append('window_senses',data);
 async function read(bound){
   const sensesUsed=['uia'];
   let warmup_ms=0,classification,signals=[],count=0;
   const log=outcome=>record({windowProcessName:processName(bound.contentProcess||bound.processName),classification,signals,sensesUsed,warmup_ms,count,outcome});
   function classify(win,nodes){
     let r;
     try{
       r=gate.classifyWindow(win,nodes);
       if(!['safe','unknown','block'].includes(r.class)||!Array.isArray(r.signals))throw Error();
     }catch{stop('gate_classifier_error',['classifier_error'])}
     classification=r.class;signals=r.signals;
     if(classification==='block'){
       const reasonCode=signals.includes('uia_password_element')?'password_element':signals.includes('ocr_cue')?'ocr_cue':'privacy_window_blocked';
       throw Object.assign(Error(reasonCode),{reasonCode,privacyRuleId:r.privacyRuleId,signals});
     }
   }
   const query=async timeoutMs=>{
     const s=await request({op:'tree',hwnd:bound.hwnd,timeoutMs});
     if(s.timings)scope.getStore()?.log?.append('uia_timing',s.timings);
     if(!s.window){signals=['uia_timeout'];stop('target_not_readable',signals)}
     if(s.window.pid!==bound.pid||s.window.hwnd!==bound.hwnd)stop('wrong_target_window');
     count=s.nodes.length;
     classify({...s.window,contentProcess:bound.contentProcess,className:bound.className,aumid:bound.aumid},s.nodes);
     return s;
   };
   try{
     classify(bound,[]);
     let s=await query(1500);
     if(classification==='unknown'&&!warmed){
       log('warming');
       if(!spendSense(signal))stop();
       warmed=true;sensesUsed.push('warmup');
       const start=Date.now();
       try{
         while(Date.now()-start<1750){
           await wait(250,null,{signal});
           const previous=count,remaining=2000-(Date.now()-start);
           if(remaining<20)break;
           s=await query(Math.min(1500,remaining));
           if(count===previous&&count>cfg.sparse_threshold)break;
         }
       }finally{warmup_ms=Date.now()-start}
     }
     log(classification==='unknown'?'local_ocr_required':'uia_ready');
     return {...s,classification,signals};
   }catch(e){
     if(['password_element','privacy_window_blocked','ocr_cue'].includes(e.reasonCode))classification='block';
     signals=e.signals||[e.reasonCode||'uia_error'];log('incomplete');throw e;
   }
 }
 async function scan(snapshot,label){
   if(snapshot.scan)return snapshot.scan;
   if(!spendSense(signal))stop();
   const w=snapshot.window;
   const ctx={origin,lane:'vlm_os',window:{...w,hasPassword:false},authorized:true};
   const op={op:'capture',localOnly:true,label,hwnd:w.hwnd,width:cfg.frame_max_width};
   const event={classification:snapshot.classification,signals:snapshot.signals,sensesUsed:['uia','ocr'],windowProcessName:processName(w.processName)};
   try{
     const r=await request(op,gate.issue({action:'capture'},ctx,op));
     if(!r.clean)stop();
     record({...event,outcome:r.point?'label_found':'clean'});
     return snapshot.scan=r;
   }catch(e){
     signal.throwIfAborted();
     const blocked=['ocr_cue','privacy_window_blocked','password_element','secure_desktop','elevated_window','otp_or_payment'].includes(e.reasonCode);
     record({...event,classification:blocked?'block':event.classification,signals:[e.reasonCode||'ocr_unavailable'],outcome:blocked?'pause':'unreadable'});
     if(blocked)throw e;
     stop();
   }
 }
 function cloud(snapshot,settings){
   if(!snapshot.scan?.clean||!cfg.vlm_fallback_enabled||(settings.cloudScreenshotsEnabled??cfg.cloud_screenshots_enabled)!==true||!settings.geminiApiKey||!spendSense(signal))stop();
   record({classification:snapshot.classification,signals:snapshot.signals,sensesUsed:['uia','ocr','vlm'],outcome:'fallback'});
 }
 return {read,scan,cloud};
}
module.exports={create,stop};
