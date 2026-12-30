const {classify}=require('./speechIntent');
const Live=require('../renderer/liveClient');
const desktop=require('./desktopLive');

const stopPattern=/^(?:please )?(?:stop|cancel|abort|interrupt|stop sharing|stop watching|end live control|end sharing)(?: (?:this|the current) task)?[.!?]*$/i;
function create({controller,session,signal,settings,emit,finish,connect=Live.desktop,log}){
  let channel,closed=false,started=false,transcript='',instruction='',queue=Promise.resolve(),expires,serial=0,acting=false;
  const modelControl=session.control;
  let awaitingTool=false;
  let initial=session.initial,appName,frames=0,connectionMessage='Gemini Live could not connect.';
  const allowed=()=>!closed&&!signal.aborted;
  const status=stage=>emit('desktopSharing',{name:appName,control:session.control,stage,frames});
  function connectionError({kind,code}){
    const reason={access:'Check the Gemini API key and project access',setup:'Check the Gemini Live model and setup',quota:'Gemini Live quota reached',capacity:'Gemini Live is busy',network:'Gemini Live connection lost'}[kind]||'Connection failed';
    const suffix=Number.isInteger(Number(code))?' ('+Number(code)+')':'';
    return reason+suffix+'. '+(frames?'Sharing stopped.':'No frames sent.');
  }
  function close(){
    if(closed)return;
    closed=true;
    clearTimeout(expires);
    channel?.close();
    controller.close();
    signal.removeEventListener('abort',close);
    emit('desktopSharing',null);
  }
  signal.addEventListener('abort',close,{once:true});
  function end(message){
    if(!allowed())return;
    close();
    finish(message);
  }
  const {command}=require('./liveDesktopCommands');
  const handles=text=>controller.handles?.(text)||!!command(text);
  function dispatch(user,call,turn){
    return queue=queue.then(async()=>{
      if(!allowed()||turn!==serial)return {ok:false,error:'Command superseded.'};
      acting=true;
      try{
        // Prefer an exact local match when the user named a control. Model
        // coordinates are only needed when there is no unique match.
        let result;
        if(controller.direct&&handles(user))result=await controller.direct(user);
        if(!result&&call)result=await controller.act(call,user);
        if(!result){
          if(!modelControl)return {ok:false,error:'Name one visible control or start a new control session.'};
          instruction=user;
          awaitingTool=true;
          if(channel.ready)channel.send({realtimeInput:{text:'Use one desktop tool for this request: '+user}});
          return;
        }
        if(!result.verified)return {ok:false,observedChange:true,error:'The app changed. Check the result before retrying.'};
        return result;
      }catch(error){return {ok:false,error:error.message,reasonCode:error.reasonCode}}
      finally{acting=false}
    }).then(result=>{
      if(result&&allowed()&&turn===serial){
        log?.append('target_stage',{stage:'desktop_live',code:result.ok?'verified':result.observedChange?'effect_unverified':result.reasonCode||require('./diagnostics').code(result.error),outcome:result.ok?'ok':'error'});
        if(session.control&&!modelControl)status('streaming');
        emit('osStatus',result.ok?'Desktop action verified':result.error);
      }
      return result;
    }).catch(()=>end('Desktop action interrupted.'));
  }
  function input(text,typed=false){
    if(!allowed()||typeof text!=='string'||!text.trim())return false;
    if(stopPattern.test(text.trim())){
      end('Stopped sharing');
      return true;
    }
    if(acting){
      end('Desktop action interrupted. Check the app before retrying.');
      return false;
    }
    serial++;
    awaitingTool=false;
    if(typed)transcript='';
    if(!typed&&classify(text,{active:true})!=='accept'&&!handles(text)){
      instruction='';
      emit('interrupt');
      return false;
    }
    instruction=text.trim();
    if(controller.direct&&handles(instruction)){
      const user=instruction;
      instruction='';
      dispatch(user,null,serial);
    }else if(typed)channel.send({realtimeInput:{text:instruction}});
    return true;
  }
  function receive(msg){
    if(!allowed())return;
    const content=msg.serverContent;
    if(msg.diagnostic){connectionMessage=connectionError(msg.diagnostic);return}
    if(msg.setupComplete){
      if(started)return;
      started=true;
      emit('ready',{model:msg.liveModel});
      expires=setTimeout(()=>end('Desktop sharing ended after 60 seconds.'),60000);
      status('capture');
      log?.append('target_stage',{stage:'desktop_live',code:'connected'});
      controller.start(packet=>{
        if(!allowed())return;
        if(!channel.ready||channel.send(packet)===false)return end(connectionMessage);
        frames++;
        if(frames===1)log?.append('target_stage',{stage:'desktop_live',code:'first_frame'});
        status('streaming');
        if(initial){
          const user=initial;
          initial=null;
          input(user,true);
        }
      },error=>end('Capture stopped · '+error.message+' · '+frames+' frames sent.'));
      return;
    }
    if(content?.interrupted||msg.toolCallCancellation){
      if(acting)return end('Desktop action interrupted. Check the app before retrying.');
      serial++;
      transcript=instruction='';
      awaitingTool=false;
      emit('interrupt');
    }
    if(content?.inputTranscription?.text){
      transcript+=content.inputTranscription.text;
      if(stopPattern.test(transcript.trim()))return end('Stopped sharing');
    }
    if((msg.toolCall||content?.turnComplete)&&transcript.trim()){
      const text=transcript;
      transcript='';
      if(msg.toolCall){
        serial++;
        instruction=classify(text,{active:true})==='accept'||handles(text)?text.trim():'';
      }else input(text);
    }
    if(msg.toolCall?.functionCalls){
      const calls=msg.toolCall.functionCalls;
      awaitingTool=false;
      const direct=instruction;
      const turn=serial;
      instruction='';
      const respond=result=>{
        if(!allowed()||!channel.ready)return;
        const response=result||{ok:false,error:session.control?'One direct user request is required per action.':'This window is view-only.'};
        channel.send({toolResponse:{functionResponses:calls.map(({id,name})=>({id,name,response}))}});
      };
      if(calls.length===1&&modelControl&&direct)dispatch(direct,calls[0],turn).then(respond);
      else respond();
    }
    if(content?.turnComplete){
      if(awaitingTool){
        awaitingTool=false;
        emit('osStatus','No action was selected. Name the app and the control you want to use.');
        log?.append('target_stage',{stage:'desktop_live',code:'no_tool_call',outcome:'error'});
      }
      instruction='';transcript='';
    }
    for(const part of content?.modelTurn?.parts||[]){
      if(part.inlineData?.mimeType?.startsWith('audio/pcm'))emit('play',part.inlineData.data);
    }
    if(content?.turnComplete)emit('turn');
  }
  async function begin(){
    const name=await controller.prepare();
    if(!allowed())return;
    appName=name;
    status('connecting');
    channel=connect(settings().geminiApiKey,false,()=>(controller.scope||desktop.scope)(modelControl),receive,
      ()=>end(connectionMessage),
      ()=>{if(started)end(connectionMessage);else status('retrying')});
    return name;
  }
  return {begin,close,input,handles:text=>!!controller.handles?.(text),send:packet=>{if(allowed()&&channel?.ready)channel.send(packet)},get ready(){return !!channel?.ready&&!closed}};
}
module.exports={create,stopPattern};
