const capabilities=require('../main/capabilities');
const LIVE_MODEL_CHAIN=Object.freeze(['models/gemini-live-1','models/gemini-4-live','models/gemini-3.8-live']);
const COOLDOWN=12*60*1000;
function priority(now=Date.now){
 let index=0,until=0;
 return {
   start(){if(now()>=until)index=0;return index},
   remember(next){index=next;until=now()+COOLDOWN},
   reset(){index=0;until=0}
 };
}
function classify(code,reason=''){
 const detail=String(code)+' '+String(reason);
 if([400,1007,1008].includes(Number(code)))return 'setup';
 if([401,403].includes(Number(code))||/api.key|permission.denied|unauthorized|forbidden|unauthenticated/i.test(detail))return 'access';
 if(/\b429\b|quota|resource.exhausted|rate.limit|billing|too many requests/i.test(detail))return 'quota';
 if([1011,1013,503].includes(Number(code))||/\b503\b|overload|capacity|service.unavailable/i.test(detail)||code==='UNAVAILABLE')return 'capacity';
 return 'network';
}
function openSocket(geminiApiKey,quiet,receive,fail,minimal=false,model=LIVE_MODEL_CHAIN[0],scope=capabilities.scope){
  let socket,closed=false,transportError;
  const send=frame=>{
    if(closed||socket.readyState!==1)return false;
    try{socket.send(JSON.stringify(frame));return true}
    catch(e){fail(1006,e.message,false);return false}
  };
    socket=new WebSocket('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key='+encodeURIComponent(geminiApiKey));
    socket.binaryType='arraybuffer';
    socket.onopen=()=>{
      if(closed)return;
      if(minimal)return send({setup:{model,generationConfig:{responseModalities:['AUDIO']}}});
      const {DURA_TOOLS,SYSTEM_INSTRUCTION}=scope();
      send({setup:{model,inputAudioTranscription:{},outputAudioTranscription:{},generationConfig:{responseModalities:['AUDIO']},
      realtimeInputConfig:{automaticActivityDetection:{disabled:false,startOfSpeechSensitivity:'START_SENSITIVITY_LOW',endOfSpeechSensitivity:'END_SENSITIVITY_LOW',prefixPaddingMs:300,silenceDurationMs:900},activityHandling:quiet?'NO_INTERRUPTION':'START_OF_ACTIVITY_INTERRUPTS'},
      systemInstruction:{parts:[{text:SYSTEM_INSTRUCTION}]},tools:DURA_TOOLS}});
    };
    socket.onmessage=e=>{
      if(closed)return;
      try{
        const msg=JSON.parse(typeof e.data==='string'?e.data:new TextDecoder().decode(e.data));
        if(msg.error)return fail(msg.error.code||msg.error.status||'Service error',msg.error.message||msg.error.status);
        try{receive(msg)}catch(err){console.error('Live dispatch',err.stack||err)}
      }catch{fail(1006,'Invalid Live reply')}
    };
    socket.onclose=e=>{if(!closed)fail(e.code,e.reason||transportError,e.wasClean)};
    socket.onerror=e=>{
      if(closed)return;
      const reason=String(e.error?.message||e.message||'Transport error');
      transportError=reason;
      fail.logError?.(reason);
      setTimeout(()=>{if(!closed)fail(1006,reason,false)},600);
    };
  return {send,close(){closed=true;if(socket.readyState<2)socket.close()}};
};
module.exports=function connect(key,quiet,receive,fallback,retrying,open=openSocket,schedule=setTimeout,order=priority(),context=()=>({})){
  let index=order.start(),transition,lastEvent='connecting';
  const failures=[];
  let channel,stopped=false,ready=false,attempt=0,generation=0,timer,handshake;
  function drop(){
    generation++;ready=false;
    clearTimeout(handshake);clearTimeout(timer);
    channel?.close();channel=null;
  }
  function dial(){
    if(stopped)return;
    const id=++generation,model=LIVE_MODEL_CHAIN[index];
    function failed(code,reason,wasClean){
      if(stopped||generation!==id)return;
      const detail={...clean(key,code,reason,wasClean),model:model.slice(7),timestamp:new Date().toISOString(),lastEvent,...context()};
      console.warn('Dura Live closed',detail);
      receive({diagnostic:detail});
      drop();
      if(detail.kind==='quota'||detail.kind==='capacity'){
        failures.push({model:detail.model,kind:detail.kind,code:detail.code});
        if(failures.length<LIVE_MODEL_CHAIN.length){
          index=(index+1)%LIVE_MODEL_CHAIN.length;attempt=0;
          transition={from:detail.model,to:LIVE_MODEL_CHAIN[index].slice(7),reason:detail.kind};
          retrying(0,transition);
          timer=schedule(dial,context().active?[500,1500,3000][failures.length-1]:0);return;
        }
        order.reset();
        stopped=true;fallback(code,detail.reason,{...detail,exhausted:true,failures});return;
      }
      if(detail.kind==='network'){
        if(attempt<3){
          const delay=[500,1500,3000][attempt];
          retrying(++attempt);
          timer=schedule(dial,delay);return;
        }
      }
      stopped=true;fallback(code,detail.reason,detail);
    }
    failed.logError=reason=>console.warn('Dura Live transport error',{...clean(key,1006,reason,false),timestamp:new Date().toISOString(),model,lastEvent,...context()});
    handshake=setTimeout(()=>failed(1006,'Setup timed out'),12000);
    try{
      channel=open(key,quiet,msg=>{
        if(stopped||id!==generation)return;
        lastEvent=Object.keys(msg)[0]||'message';
        if(msg.setupComplete){
          clearTimeout(handshake);ready=true;
          if(!index)order.reset();else if(transition)order.remember(index);
          msg={...msg,liveModel:model.slice(7),transition};transition=null;
          
        }
        if(msg.toolCall||msg.serverContent?.turnComplete)attempt=0;
        receive(msg);
      },failed,false,model);
    }catch(error){failed(1006,error.message)}
  }
  dial();
  return {get ready(){return ready},send(data){return !!(ready&&channel)&&channel.send(data)!==false},close(){stopped=true;drop()}};
};
function clean(key,code,reason,wasClean){
 const text=String(reason||'').replaceAll(key,'[redacted]').replaceAll(encodeURIComponent(key),'[redacted]').slice(0,400);
 return {code,reason:text,wasClean:!!wasClean,kind:classify(code,text)};
}
// A desktop session gets its own tool set and never inherits browser context.
module.exports.desktop=function(key,quiet,scope,receive,fail,retrying){
  const open=(...args)=>openSocket(...args,scope);
  return module.exports(key,quiet,receive,fail,retrying,open);
};
module.exports.classify=classify;
module.exports.priority=priority;
module.exports.models=LIVE_MODEL_CHAIN;
module.exports.check=async function(key,quiet,signal){
 if(!key)return {error:'Enter a Gemini key first'};
 function probe(model){
   return new Promise(resolve=>{
     let channel,stable,finished=false;
     function done(detail){
       if(finished)return;
       finished=true;clearTimeout(stable);
       signal?.removeEventListener('abort',abort);clearTimeout(timeout);
       channel?.close();resolve(detail);
     }
     const abort=()=>done({code:'Cancelled'});
     const timeout=setTimeout(()=>done({code:'Timeout',reason:'Setup took over 12 seconds'}),12000);
     if(signal?.aborted)return abort();
     signal?.addEventListener('abort',abort,{once:true});
     try{
       channel=openSocket(key,quiet,msg=>{
         if(msg.setupComplete&&!stable)stable=setTimeout(()=>done({code:'Ready'}),1000);
       },(code,reason,wasClean)=>done(clean(key,code,reason,wasClean)),false,model);
     }catch(e){done(clean(key,'Network',e.message))}
   });
 }
 const attempts=[];
 for(const path of LIVE_MODEL_CHAIN){
   const model=path.slice(7);
   const result=await probe(path);
   attempts.push({model,code:result.code,kind:result.kind});
   if(!['quota','capacity'].includes(result.kind)||attempts.length===LIVE_MODEL_CHAIN.length){
     return {phase:'Live with tools',model,attempts,...result};
   }
 }
};
