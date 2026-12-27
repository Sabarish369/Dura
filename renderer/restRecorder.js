// Use a short, explicit turn. Discard unfinished recordings on stop or privacy pause.
class RestRecorder{
 async start(submit,level){
   const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
   if(this.cancelled||window.locked){stream.getTracks().forEach(t=>t.stop());return}
   this.stream=stream;
   this.ctx=new AudioContext({sampleRate:16000});
   const analyser=this.ctx.createAnalyser();analyser.fftSize=256;
   this.ctx.createMediaStreamSource(stream).connect(analyser);
   const samples=new Float32Array(256),freq=new Uint8Array(128);
   const tick=()=>{
     analyser.getFloatTimeDomainData(samples);analyser.getByteFrequencyData(freq);
     level(Math.sqrt(samples.reduce((s,x)=>s+x*x,0)/256),Array.from({length:16},(_,i)=>Math.max(...freq.subarray(i*8,i*8+8))/255));
     this.raf=requestAnimationFrame(tick);
   };
   const recorder=this.recorder=new MediaRecorder(stream,{mimeType:'audio/webm;codecs=opus'});
   const chunks=[];
   recorder.ondataavailable=e=>chunks.push(e.data);
   recorder.onstop=async()=>{
     if(this.cancelled||window.locked)return;
     try{
       const audio=await this.ctx.decodeAudioData(await new Blob(chunks).arrayBuffer());
       if(this.cancelled||window.locked)return;
       const pcm=audio.getChannelData(0),bytes=new Uint8Array(44+pcm.length*2),view=new DataView(bytes.buffer);
       const tag=(at,s)=>bytes.set(new TextEncoder().encode(s),at);
       const u32=(at,n)=>view.setUint32(at,n,true),u16=(at,n)=>view.setUint16(at,n,true);
       tag(0,'RIFF');u32(4,bytes.length-8);tag(8,'WAVEfmt ');u32(16,16);u16(20,1);u16(22,1);
       u32(24,audio.sampleRate);u32(28,audio.sampleRate*2);u16(32,2);u16(34,16);tag(36,'data');u32(40,pcm.length*2);
       pcm.forEach((x,i)=>view.setInt16(44+2*i,Math.max(-32768,Math.min(32767,x*32768)),true));
       let raw='';
       for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
       submit(btoa(raw));
     }catch{if(!this.cancelled)submit(null)}
     finally{if(this.ctx.state!=='closed')this.ctx.close()}
   };
   recorder.start();tick();this.timeout=setTimeout(()=>this.finish(),30000);
 }
 finish(){
   clearTimeout(this.timeout);cancelAnimationFrame(this.raf);
   if(this.recorder?.state==='recording')this.recorder.stop();
   this.stream?.getTracks().forEach(t=>t.stop());
 }
 cancel(){
   this.cancelled=true;this.finish();if(this.ctx&&this.ctx.state!=='closed')this.ctx.close();
 }
}
