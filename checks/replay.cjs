const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const Module=require('node:module');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dura-replay-'));
const original=Module._load;
Module._load=function(name,...args){
  if(name==='electron')return {app:{getPath:()=>profile},safeStorage:{
    isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()
  }};
  return original.call(this,name,...args);
};
const Queue=require('../main/goalQueue');
const store=require('../main/taskStore');
const replay=require('../main/replay');
const workflows=require('../main/workflows');
const zoom=require('../main/zoom');
const tab={wc:{id:13,getURL:()=>'https://docs.google.com/document/d/test/edit?tab=t.0',getTitle:()=>'Test',isLoadingMainFrame:()=>false}};
const b={current:tab,tabs:[tab],available:()=>true,lock:()=>false,settle:async()=>{},sensitive:async()=>false};
let grids=[],writes=0,crash=true,actions=0;
require('../main/docEdit').editor=()=>({read:async()=>grids.flat(2).join('\n')});
require('../main/siteAdapters').getClip=()=>({});
require('../main/docTable').tables=async()=>structuredClone(grids);
b.perform=async(name,args)=>{
  if(name==='insertTableToDoc'){
    writes++;
    grids.push([args.headers,...args.rows]);
    if(crash)throw Error('Lost acknowledgement');
  }else throw Error('Unexpected tool: '+name);
  return {ok:true,verified:true};
};
let q,g,manager;
function boot(){
  const emit=(name,data)=>{
    if(name==='chooseTarget')queueMicrotask(()=>manager.respond({id:data.id,accept:true,index:1}));
  };
  q=new Queue(b,emit,()=>false);
  q.taskStore=store;
  require('../main/browserRecovery').install(q);
  manager=workflows.attach(q,{show(){},focus(){}},emit);
}
const runner={confirm:async()=>{},desktop:async cmd=>{
  actions++;
  assert.equal(cmd.desktopPlan.figure,'Total');
  return {verified:true,figure:{value:'$12',page:1}};
},remember:r=>manager.remember(r)};
async function run(){
  assert.throws(()=>replay.template(['Open GitHub','Click button Send -> heading Done']),/reversible/);
  assert.throws(()=>replay.compile(['Extract Total','Write row {{key}}'],{key:'test\nsend'}));
  assert.throws(()=>replay.template(['Open Calculator','Send a message']));
  assert.throws(()=>replay.template(['Open {{site}}']));
  assert.deepEqual(zoom.bounds(1920,1080,0,1000),{x:0,y:720,width:480,height:360});
  assert.deepEqual(zoom.remap(zoom.bounds(1920,1080,500,500),{width:1920,height:1080},{x:500,y:500}),{x:500,y:500});
  boot();
  manager.teach('Apps');
  manager.record([{text:'Open Calculator'}],{ok:true,results:[{verified:true}]});
  assert.deepEqual(manager.menu().teaching.lines,['Open Calculator']);
  manager.saveSequence(manager.menu().teaching);
  manager.saveSequence({name:'Report',lines:['Extract Total','Write row {{item}}']});
  g=manager.start({name:'Report',doc:manager.menu().doc,inputs:{item:'January'}});
  await assert.rejects(replay.run(q,g,runner));
  assert.equal(store.load().replay.index,1);
  boot();
  g=q.resume();
  await replay.run(q,g,runner);
  assert.equal(writes,1);
  assert.equal(actions,1);
  assert.deepEqual(grids,[[['Item','Total'],['January','$12']]]);
  assert.equal(store.load(),undefined);
  g=manager.start({name:'Report',doc:manager.menu().doc,inputs:{item:'January'}});
  await replay.run(q,g,runner);
  assert.equal(writes,1);
  assert.equal(actions,2);
  assert.equal(manager.menu().recipes[1].lines[1],'Write row {{item}}');
  console.log('PASS learning, fresh input binding, crash recovery and duplicate suppression');
  let page=false,clicks=0;
  const web={wc:{id:19,getURL:()=>'https://github.com/',isLoadingMainFrame:()=>false}};
  b.tabs.push(web);b.current=web;
  b.perform=async(name,args,goal)=>{
    if(name==='pointAtRole'){
      if(args.role==='textbox')return page?{pointed:true}:{reason:'Control not visible.'};
      const scope=args.scope||await b.chooseTarget(goal,args,[{scope:'one',visible:true},{scope:'two',visible:true}]);
      return {pointed:true,scope};
    }
    if(name==='actByRole'){
      clicks++;
      assert.equal(args.scope,'two');
      page=true;
      throw Error('Lost click acknowledgement');
    }
    throw Error('Unexpected tool');
  };
  manager.saveSequence({name:'Search',lines:['Open GitHub','Click button Search -> textbox Search']});
  g=manager.start({name:'Search',inputs:{}});
  await assert.rejects(replay.run(q,g,runner));
  assert.equal(store.load().replay.inFlight,true);
  boot();g=q.resume();
  await replay.run(q,g,runner);
  assert.equal(clicks,1);
  assert.equal(manager.menu().recipes.find(r=>r.name==='Search').scopes[1],'two');
  console.log('PASS ambiguous selection, remembered context, interrupted click verified without another click');
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{Module._load=original});
