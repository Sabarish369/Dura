// Speaker-dependent template matching. Only spectral features are retained.
let wakeSession;
function stopWakeWord(){
  const old=wakeSession;
  wakeSession=null;
  if(!old)return;
  clearInterval(old.timer);
  old.stream?.getTracks().forEach(t=>t.stop());
  old.node?.port.close();Promise.resolve(old.detector?.release()).catch(console.warn);old.ctx.close().catch(console.warn);
}
function pauseWakeWord(){stopWakeWord()}
function phraseDistance(a,b){
  if(!a.length||!b.length||Math.max(a.length,b.length)>1.65*Math.min(a.length,b.length))return Infinity;
  let prev=Array(b.length+1).fill(Infinity);prev[0]=0;
  for(const row of a){
    const next=[Infinity];
    b.forEach((col,j)=>{
      const cost=1-row.reduce((sum,x,k)=>sum+x*col[k],0);
      next.push(cost+Math.min(prev[j],prev[j+1]+.025,next[j]+.025));
    });
    prev=next;
  }
  return prev[b.length]/Math.max(a.length,b.length);
}
async function startWakeWord(onDetected,profile,enroll=false){
  stopWakeWord();
  if(!enroll&&((!profile?.length&&!profile?.key)||DuraFSM.state!=='IDLE'||window.locked))return;
  const session=wakeSession={ctx:new AudioContext({sampleRate:16000})};
  const ctx=session.ctx;
  try{
    await ctx.resume();
    if(session!==wakeSession)return;
    const stream=await navigator.mediaDevices.getUserMedia({audio:{noiseSuppression:true,echoCancellation:true}});
    if(session!==wakeSession){stream.getTracks().forEach(t=>t.stop());return}
    session.stream=stream;
    for(const track of stream.getAudioTracks())track.addEventListener('ended',()=>{
      if(session!==wakeSession)return;
      stopWakeWord();
      if(!enroll&&DuraFSM.state==='IDLE'&&!window.locked)setTimeout(()=>{
        if(!wakeSession&&DuraFSM.state==='IDLE'&&!window.locked&&!document.hidden)arm().catch(console.warn);
      },1200);
    },{once:true});
    if(profile?.key){
      const {Porcupine}=await import('../vendor/porcupine/porcupine.js');
      const load=async name=>({base64:name.endsWith('.ppn')?profile.keyword:profile.params,customWritePath:name});
      const detector=await Porcupine.create(profile.key,{...await load('hey_dura.ppn'),label:'Hey Dura'},()=>{
        if(wakeSession===session){stopWakeWord();onDetected()}
      },await load('porcupine_params.pv'));
      if(session!==wakeSession){await detector.release();return}
      session.detector=detector;
      await ctx.audioWorklet.addModule('./pcmWorklet.js');
      if(session!==wakeSession)return;
      const node=session.node=new AudioWorkletNode(ctx,'dura-pcm',{channelCount:1,channelCountMode:'explicit'});
      ctx.createMediaStreamSource(stream).connect(node).connect(ctx.destination);
      let pending=[],chain=Promise.resolve(),queued=0;
      node.port.onmessage=e=>{
        if(session!==wakeSession||document.hidden||window.locked||DuraFSM.state!=='IDLE')return stopWakeWord();
        pending.push(...new Int16Array(e.data));
        while(pending.length>=detector.frameLength){
          const frame=new Int16Array(pending.splice(0,detector.frameLength));
          if(queued>=12)continue;
          queued++;chain=chain.then(()=>session===wakeSession&&detector.process(frame)).catch(()=>{if(session===wakeSession)stopWakeWord()}).finally(()=>queued--);
        }
      };
      return;
    }
    const fft=ctx.createAnalyser();fft.fftSize=512;fft.smoothingTimeConstant=.15;
    ctx.createMediaStreamSource(stream).connect(fft);
    const bins=new Float32Array(256),samples=new Float32Array(512);
    let phrase=[],quiet=0,noise=.004;
    session.timer=setInterval(()=>{
      if(!enroll&&(DuraFSM.state!=='IDLE'||document.hidden||window.locked))return stopWakeWord();
      fft.getFloatTimeDomainData(samples);
      const rms=Math.sqrt(samples.reduce((v,x)=>v+x*x,0)/512);
      if(!phrase.length&&rms<.03)noise=noise*.95+rms*.05;
      if(rms<Math.max(.009,Math.min(.035,noise*(phrase.length?1.45:2.1)))){
        if(++quiet>=9&&phrase.length){
          const p=phrase;phrase=[];
          if(p.length>=12&&p.length<=80&&(enroll||profile.some(ref=>phraseDistance(p,ref)<.17))){
            stopWakeWord();onDetected(p);
          }
        }
        return;
      }
      quiet=0;
      if(phrase.length>80)return;
      fft.getFloatFrequencyData(bins);
      const row=[];
      for(let i=3;i<132;i+=4)row.push(Math.max(-85,...bins.subarray(i,i+4)));
      const mean=row.reduce((s,v)=>s+v,0)/row.length;
      const norm=Math.hypot(...row.map(v=>v-mean))||1;
      phrase.push(row.map(v=>Number(((v-mean)/norm).toFixed(3))));
    },25);
  }catch(e){if(wakeSession===session)stopWakeWord();throw e}
}
