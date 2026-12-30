const assert=require('node:assert/strict');
const desktop=require('../main/desktopLive');
const sessions=require('../main/desktopLiveSession');
const gate=require('../main/osGate');
const call={name:'move_and_click',id:'t',args:{x:100,y:150,button:'left',label:'Option',frameId:1}};
const session=desktop.parse('Control NoteTest live');
const settings=()=>({mode:'live',geminiApiKey:'test',cloudScreenshotsEnabled:true});
function fixture(options={}){
  const win={hwnd:'31',pid:17293,processName:'NoteTest',contentProcess:'NoteTest',contentPid:17293,className:'test',active:true,displayAffinity:0,visible:true,policyChecked:true,title:'Test window',passwordScanComplete:true};
  const item={name:'Option',id:'1',automationId:'control1',controlType:'CheckBox',rect:[20,40,90,30],enabled:true,patterns:['Toggle'],state:'Off'};
  const abort=new AbortController(),frames=[],errors=[],actions=[];
  const client={async request(op,signal,ticket){
    signal.throwIfAborted();
    if(op.op==='targets')return {windows:[win]};
    if(op.op==='tree')return structuredClone({window:win,nodes:[item],target:{hwnd:win.hwnd,processName:win.processName}});
    if(op.op==='point')return structuredClone(item);
    if(op.op==='act'){
      gate.consume(ticket,op,win);
      actions.push(op);
      item.state='On';
      return {dispatched:true,verified:true};
    }
    throw Error('Unexpected operation: '+op.op);
  }};
  const controller=desktop.create({client,guide:{clear(){},show(){}},settings,enabled:()=>true,emit(){},origin:'user_typed',signal:abort.signal,session,
    permission:async()=>{},observe:async()=>({thumb:Buffer.alloc(4096),rect:{x:0,y:0,width:600,height:400,space:'physical'},image:'stub'}),
    encode:()=> 'jpeg',...options});
  const start=async()=>{
    await controller.prepare();
    await controller.start(frame=>frames.push(frame),err=>errors.push(err));
    assert.deepEqual(errors,[]);
  };
  return {controller,win,item,start,frames,actions,abort};
}
async function test(){
  assert.deepEqual(session,{target:'notetest',control:true});
  assert.deepEqual(desktop.parse('Watch Calculator live'),{target:'calculator',control:false});
  for(const text of ['watch screen','watch desktop','control chrome live','open Calculator','watch YouTube live'])assert.equal(desktop.parse(text),undefined);
  for(const text of ['screen record','start screen recording','share my screen','watch my desktop']){
    assert.equal(desktop.screenRequest(text),true);
    assert.equal(desktop.parse(text),undefined);
  }
  assert.equal(desktop.parse('Share Calculator screen').target,'calculator');
  assert.deepEqual(desktop.scope(false).DURA_TOOLS,[]);
  assert.deepEqual(desktop.scope(true).DURA_TOOLS[0].functionDeclarations.map(t=>t.name),['move_and_click','type_text','press_hotkey','scroll']);
  const rules=require('../main/liveDesktopCommands');
  const route=(text,origin='user_typed',prefs={})=>rules.automatic(require('../main/router').routeWithApproval(text,{origin,desktop:true}),{desktop:true,...settings(),...prefs});
  for(const origin of ['user_voice','user_typed']){
    assert.equal(route('click the plus button in Calculator',origin).target,'calculator');
    assert.equal(route('open calculator and click 5',origin).initial,'click 5');
    assert.equal(route('scroll down in File Explorer',origin).control,true);
    assert.equal(route('press Ctrl+F in Notepad',origin).target,'notepad');
    for(const text of ['find hello','filter results','search for Hello World','focus the search box','move down','click on the plus button','focus Calculator']){
      assert.equal(route(text,origin)?.initial,text);
    }
  }
  for(const text of ['open Calculator','open Notepad and type hello','send Alex a WhatsApp message saying hello','click the button in Gmail','click the button in Chrome','visit google.com','guide: click the plus button in Calculator','show numbers','click send'])assert.equal(route(text),undefined,text);
  assert.equal(route('click the plus button in Calculator','user_typed',{cloudScreenshotsEnabled:false}),undefined);
  const diagnostics=require('../main/diagnostics');
  assert.equal(diagnostics.code('No verified action available'),'vision_no_action');
  assert.equal(diagnostics.code('The next target is unclear.'),'vision_clarification');
  assert.equal(diagnostics.code('Unverified navigation step'),'vision_navigation_unavailable');
  assert.equal(rules.command('search for "Alice" in Spotify').args.text,'Alice');
  assert.equal(rules.command('click on the plus button').args.label,'plus');
  const frame={at:100,id:1};
  assert.throws(()=>desktop.validate(call,frame,'click Option',8200),/expired/);
  assert.throws(()=>desktop.validate(call,frame,'send the message',100));
  assert.throws(()=>desktop.validate({name:'type_text',args:{text:'injected',frameId:1}},frame,'type hello',100));
  assert.throws(()=>desktop.validate({name:'press_hotkey',args:{keys:'Alt+F4',frameId:1}},frame,'press Alt+F4',100));
  const pixels=Buffer.alloc(100*100*4);
  desktop.stamp({getSize:()=>({width:100,height:100}),toBitmap:()=>pixels},1,{createFromBitmap:()=>{}});
  assert.equal(pixels.readUInt32LE(4*(3*100+4)),0xffffffff);
  let closed=0;
  const streaming=fixture({client:{fork:()=>({
    close(){closed++},
    async request(op){
      if(op.op==='targets')return {windows:[streaming.win]};
      return structuredClone({window:streaming.win,nodes:[streaming.item],target:{hwnd:streaming.win.hwnd,processName:streaming.win.processName}});
    }
  })},observe:async({stream})=>{assert.equal(stream,true);return null}});
  await streaming.start();
  assert.equal(streaming.frames.length,0);
  streaming.controller.close();
  streaming.controller.close();
  assert.equal(closed,1);
  const f=fixture();
  try{
    await f.start();
    assert.deepEqual(f.frames,[{realtimeInput:{video:{mimeType:'image/jpeg',data:'jpeg'}}}]);
    assert.equal((await f.controller.act(call,'Click Option')).verified,true);
    await assert.rejects(f.controller.act(call,'Click Option'),/expired/);
    assert.equal(f.actions.length,1);
  }finally{f.controller.close()}
  const view=fixture({session:{...session,control:false}});
  try{
    await view.start();
    await assert.rejects(view.controller.act(call,'click Option'));
    assert.equal(view.actions.length,0);
  }finally{view.controller.close()}
  const watch=fixture({session:{target:'notetest',control:false}});
  try{
    await watch.start();
    assert.equal((await watch.controller.direct('Click Option')).verified,true);
    assert.equal(watch.actions.length,1);
    await assert.rejects(watch.controller.direct('Click Option in Calculator'),/only/);
    assert.equal(watch.actions.length,1);
  }finally{watch.controller.close()}
  const rejected=fixture({session:{target:'notetest',control:false},permission:async({button})=>{if(button==='Enable control')throw Error('No control')}});
  try{
    await rejected.start();
    await assert.rejects(rejected.controller.direct('Click Option'),/No control/);
    assert.equal(rejected.actions.length,0);
  }finally{rejected.controller.close()}
  const search=fixture();
  Object.assign(search.item,{controlType:'Edit',name:'Search',patterns:['Value'],focused:false});
  try{
    await search.start();
    const result=await search.controller.direct('Search for Hello World');
    assert.equal(result.verified,true);
    assert.equal(search.actions[0].value,'Hello World');
    assert.equal(search.actions.length,1);
  }finally{search.controller.close()}
  const locked=fixture();
  locked.item.isPassword=true;
  await assert.rejects(locked.start(),/password/);
  assert.equal(locked.frames.length,0);
  locked.controller.close();
  const declined=fixture({permission:async()=>{throw Error('Declined')}});
  await assert.rejects(declined.start(),/Declined/);
  assert.equal(declined.frames.length,0);
  declined.controller.close();
  const cancelled=fixture({permission:async options=>{if(options.button==='Allow once')cancelled.abort.abort()}});
  await cancelled.start();
  await assert.rejects(cancelled.controller.act(call,'click Option'));
  assert.equal(cancelled.actions.length,0);
  const moved=fixture({permission:async options=>{if(options.button==='Allow once')moved.item.rect[0]++}});
  try{
    await moved.start();
    await assert.rejects(moved.controller.act(call,'click Option'),/changed/);
    assert.equal(moved.actions.length,0);
  }finally{moved.controller.close()}
  const typed=fixture();
  Object.assign(typed.item,{controlType:'Edit',name:'Search',patterns:['Value'],focused:true});
  try{
    await typed.start();
    const result=await typed.controller.act({name:'type_text',args:{text:'hello',frameId:1}},'type hello');
    assert.equal(result.verified,true);
    assert.equal(typed.actions[0].verifyText,true);
  }finally{typed.controller.close()}
  console.log('PASS named windows, scoped tools, frame IDs, consent, privacy, verified click and typing, stale and cancelled actions');
  let receive,fail,stopped=0,executed=0;
  const sent=[],stages=[];
  const bridge=sessions.create({session,settings,signal:new AbortController().signal,emit(name,data){if(name==='desktopSharing')stages.push(data)},finish(){stopped++},
    controller:{prepare:async()=>'Test',start(send){send(f.frames[0])},close(){},act:async()=>{executed++;return {ok:true,verified:true}}},
    connect(key,quiet,scope,listener,disconnect){
      receive=listener;fail=disconnect;
      assert.equal(scope().DURA_TOOLS.length,1);
      return {ready:true,send:data=>sent.push(data),close(){}};
    }});
  await bridge.begin();
  receive({setupComplete:true});
  assert.deepEqual(stages.map(s=>[s.stage,s.frames]),[['connecting',0],['capture',0],['streaming',1]]);
  const turn={toolCall:{functionCalls:[call]}};
  receive(turn);
  await new Promise(setImmediate);
  assert.equal(executed,0);
  receive({serverContent:{inputTranscription:{text:'click Option'}}});
  receive(turn);
  await new Promise(setImmediate);
  assert.equal(executed,1);
  assert.equal(sent.at(-1).toolResponse.functionResponses[0].response.verified,true);
  receive(turn);
  await new Promise(setImmediate);
  assert.equal(executed,1);
  bridge.input('stop sharing',true);
  fail();
  assert.equal(stopped,1);
  assert.equal(bridge.ready,false);
  assert.equal(stages.at(-1),null);
  console.log('PASS simulated Live voice, tool responses, replay rejection and stop');
  const local=fixture();
  let listener;
  const auto=sessions.create({session:{...session,initial:'Click Option'},settings,signal:local.abort.signal,emit(){},finish(){},controller:local.controller,
    connect(key,quiet,scope,receive){listener=receive;return {ready:true,send(){},close(){}}}});
  try{
    await auto.begin();
    listener({setupComplete:true});
    await new Promise(r=>setTimeout(r,300));
    assert.equal(local.actions.length,1);
    listener(turn);
    await new Promise(setImmediate);
    assert.equal(local.actions.length,1);
    listener({serverContent:{inputTranscription:{text:'click Option'},turnComplete:true}});
    await new Promise(r=>setTimeout(r,300));
    assert.equal(local.actions.length,2);
    listener(turn);
    await new Promise(setImmediate);
    assert.equal(local.actions.length,2);
  }finally{auto.close()}
  console.log('PASS automatic first action, voice fallback, no duplicate and view-only consent');
  // Exercise the actual socket setup and wire messages without opening a network connection.
  const socketEvents=[];
  global.WebSocket=class {
    constructor(){this.readyState=1;global.socket=this}
    send(data){socketEvents.push(JSON.parse(data))}
    close(){this.readyState=3}
  };
  const live=require('../renderer/liveClient').desktop('test',false,()=>desktop.scope(true),()=>{},()=>{},()=>{});
  try{
    global.socket.onopen();
    assert.deepEqual(socketEvents[0].setup.tools,desktop.scope(true).DURA_TOOLS);
    assert.deepEqual(socketEvents[0].setup.inputAudioTranscription,{});
    global.socket.onmessage({data:JSON.stringify({setupComplete:{}})});
    live.send(f.frames[0]);
    live.send({realtimeInput:{audio:{mimeType:'audio/pcm;rate=16000',data:'sample'}}});
    assert.deepEqual(socketEvents[1],f.frames[0]);
    assert.equal(socketEvents[2].realtimeInput.audio.data,'sample');
  }finally{live.close()}
  assert.equal(global.socket.readyState,3);
  console.log('PASS isolated Gemini socket setup, audio and video wire format');
}
test().catch(error=>{console.error(error);process.exitCode=1});
