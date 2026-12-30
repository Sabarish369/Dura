const assert = require('node:assert/strict');
const router = require('../main/router');
const workflow = require('../main/desktopWorkflow');
const desk = require('../main/duraDeskClient');
const resolver = require('../main/targetResolver');

const route = (text, origin='user_typed') => router.routeWithApproval(text,{origin})[0];
const phrase = "Send Alex a WhatsApp message saying I'm coming.";
for (const origin of ['user_voice', 'user_typed']) {
  const message = route(phrase,origin);
  assert.equal(message.lane,'vlm_os');
  assert.deepEqual(message.desktopPlan,{kind:'whatsapp',recipient:'Alex',message:"I'm coming.",send:true});
  assert.equal(route('Open WhatsApp and find John',origin).desktopPlan.recipient,'John');
  assert.equal(route('Open WhatsApp and prepare a message for Alex.',origin).desktopPlan.needsText,true);
  assert.equal(route('Draft a reply to this conversation.',origin).desktopPlan.current,true);
  assert.equal(route('Find my latest downloaded PDF and open it.',origin).desktopPlan.open,true);
  assert.equal(route('Open Notepad, write a shopping list and save it.',origin).desktopPlan.save,true);
  assert.equal(route('Open YouTube',origin).lane,'browser');
  assert.equal(route('Open WhatsApp Web',origin).lane,'browser');
}
assert.equal(route(phrase,'screen').lane,'blocked');
assert.equal(route('Open Spotify').lane,'vlm_os');
assert.equal(route('Open Discord').lane,'vlm_os');
assert.equal(route('Open File Explorer').lane,'vlm_os');
assert.equal(route('Open Windows Settings').lane,'vlm_os');
assert.equal(route('Open Calculator').lane,'vlm_os');
assert.equal(route('Open Notepad').lane,'vlm_os');

async function verifyConfirmation(){
  const calls = [];
  const window = {hwnd:'1',pid:9,processName:'WhatsApp.Root',active:true};
  resolver.resolve = async (cmd,origin,signal,client,options)=>{
    options.bind(window);
    return {ok:true,verified:true};
  };
  resolver.selected = async()=>window;
  desk.managed = ()=>true;
  desk.windowAction = async (name,win,options)=>{
    calls.push(name);
    if(name==='whatsapp_send')assert.equal(options.draftId,'test-draft');
    return {verified:true,recipient:'Alex',draftId:'test-draft'};
  };
  const run = plan=>workflow.run(plan,{origin:'user_typed',signal:new AbortController().signal,
    status:()=>{},check:()=>{},settings:{},folders:{}});
  desk.confirm=async()=>{calls.push('cancel');throw Error('Cancelled')};
  await assert.rejects(run(route(phrase).desktopPlan),/Cancelled/);
  assert.deepEqual(calls,['whatsapp_find','whatsapp_compose','cancel']);
  calls.length=0;
  desk.confirm=async options=>{
    assert.equal(options.detail,"I'm coming.");
    assert.match(options.message,/Alex/);
    calls.push('confirm');
  };
  assert.equal((await run(route(phrase).desktopPlan)).verified,true);
  assert.deepEqual(calls,['whatsapp_find','whatsapp_compose','confirm','focus','whatsapp_send']);
  calls.length=0;
  await run(route('Draft a WhatsApp message for Alex saying hello').desktopPlan);
  assert.deepEqual(calls,['whatsapp_find','whatsapp_compose']);
  console.log('PASS desktop routing and simulated confirmation, cancellation, send and draft');
}
verifyConfirmation().catch(error=>{console.error(error);process.exitCode=1;});
