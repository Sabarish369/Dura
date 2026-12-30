const assert=require('node:assert/strict');
const desktop=require('../main/desktopLive');
const monitor=require('../main/desktopMonitor');
const sessions=require('../main/desktopLiveSession');
const gate=require('../main/osGate');
const {normalizedToPhysical}=require('../main/osVision');
const settings=()=>({desktop:true,mode:'live',geminiApiKey:'mock'});
const rect={x:-1000,y:-100,width:3000,height:1000,space:'physical'};
const windows=[
  {hwnd:'5',pid:5,x:0,y:0,width:1400,height:800,masked:true},
  {hwnd:'6',pid:6,x:-1000,y:-100,width:1000,height:1000,processName:'CalculatorApp',active:true},
  {hwnd:'7',pid:7,x:1400,y:0,width:600,height:800,processName:'notepad'},
  {hwnd:'8',pid:8,x:0,y:800,width:2000,height:100,shell:true,processName:'explorer'}
];
async function check(){
  for(const text of ['Control my computer','Control the entire desktop','Share my screen','Use my PC','Control all monitors']){
    assert.deepEqual(desktop.monitorRequest(text),{monitor:true,control:true});
    assert.equal(desktop.parse(text),undefined);
  }
  assert.equal(desktop.monitorRequest('watch my screen').control,false);
  assert.equal(desktop.monitorRequest('watch calculator'),undefined);
  assert.equal(monitor.shortcut('show the desktop'),'Win+D');
  assert.equal(monitor.shortcut('open start menu'),'Win');
  assert.equal(monitor.shortcut('switch windows'),'Alt+Tab');
  assert.equal(monitor.target(windows,'click in Notepad').hwnd,'7');
  assert.equal(monitor.target(windows,'click 5 in Calculator').hwnd,'6');
  assert.equal(monitor.at(windows,normalizedToPhysical(100,400,rect,1)).hwnd,'6');
  assert.throws(()=>monitor.at(windows,{x:10,y:50}),/protected/);
  assert.throws(()=>monitor.at(windows,{x:1999,y:-20}),/unavailable/);
  const hosted={...windows[1],processName:'ApplicationFrameHost',contentProcess:'CalculatorApp'};
  const diagnostics=require('../main/diagnostics');
  const trace={};
  diagnostics.scope.run(trace,()=>gate.check({action:'capture'},{
    origin:'user_typed',lane:'vlm_os',authorized:true,window:{...hosted,title:'Test',passwordScanComplete:true,displayAffinity:0}
  }));
  assert.equal(trace.windowProcessName,'CalculatorApp.exe');
  const abort=new AbortController(),signal=abort.signal;
  const calls=[],events=[],sent=[];
  let closeCount=0,receive;
  const client={fork:()=>client,close(){closeCount++},async request(op,signal,ticket){
    gate.consume(ticket,op);
    calls.push(op);
    if(op.op==='desktopFrame')return {clean:true,image:'mock',rect,windows};
    if(op.op==='desktopPoint')return {id:'1',name:'Start',automationId:'start'};
    if(op.op==='desktopInvoke')return {dispatched:true};
    throw Error('Unexpected operation');
  }};
  const session=desktop.monitorRequest('control my computer');
  const options={client,session,settings,origin:'user_typed',signal,enabled:()=>true,emit(){},guide:{clear(){},show(){}},
    encode:()=> 'image',permission:async({button})=>events.push(button)};
  const controller=monitor.create(options);
  assert.throws(()=>gate.desktopTicket(signal,{op:'desktopFrame'}),/consent/);
  const bridge=sessions.create({...options,controller,finish(){},connect(key,quiet,scope,fn){
    receive=fn;
    assert.match(scope().SYSTEM_INSTRUCTION,/all monitors/);
    return {ready:true,close(){},send(packet){sent.push(packet)}};
  }});
  try{
    await bridge.begin();
    assert.equal(calls.length,0);
    receive({setupComplete:true});
    await new Promise(setImmediate);
    assert.equal(calls[0].op,'desktopFrame');
    assert.equal(sent[0].realtimeInput.video.data,'image');
    const tool={id:'a',name:'move_and_click',args:{x:500,y:950,button:'left',label:'Start',frameId:1}};
    receive({serverContent:{inputTranscription:{text:'click Start on the taskbar'}}});
    receive({toolCall:{functionCalls:[tool]}});
    await new Promise(setImmediate);
    assert.deepEqual(calls.map(c=>c.op),['desktopFrame','desktopPoint','desktopInvoke']);
    assert.deepEqual(events,['Share desktop','Allow once']);
    assert.equal(sent.at(-1).toolResponse.functionResponses[0].id,'a');
    receive({toolCall:{functionCalls:[tool]}});
    await new Promise(setImmediate);
    assert.equal(calls.length,3);
    await assert.rejects(controller.act({...tool,args:{...tool.args,y:400}},'click Start'),/protected/);
    await assert.rejects(controller.act({...tool,args:{...tool.args,frameId:0}},'click Start'),/expired/);
    assert.equal(calls.length,3);
  }finally{bridge.close()}
  assert.equal(closeCount,1);
  assert.throws(()=>gate.desktopTicket(signal,{op:'desktopFrame'}),/consent/);
  const denied=monitor.create({...options,permission:async()=>{throw Error('cancelled')}});
  await assert.rejects(denied.prepare(),/cancelled/);
  denied.close();
  assert.equal(calls.length,3);
  console.log('PASS whole desktop consent, multi-monitor geometry, protected areas, app selection, taskbar action, stale frames and replay');
}
check().catch(error=>{console.error(error);process.exitCode=1});
