window.DuraAudio=class {
    constructor(frame,speaking){
      this.frame=frame;
      this.speaking=speaking;
      this.sources=new Set();
      this.out=new AudioContext({sampleRate:24000});
      this.next=0;
    }
    setMuted(muted){
      this.muted=!!muted;
      for(const track of this.stream?.getAudioTracks()||[])track.enabled=!this.muted;
    }
    async start(onAudioChunk){
      const ctx=this.ctx=new AudioContext({sampleRate:16000});
      await Promise.all([ctx.resume(),this.out.resume(),ctx.audioWorklet.addModule(new URL('./pcmWorklet.js',document.baseURI).href).catch(()=>{throw new DOMException('Could not load the microphone processor','WorkletError')})]);
      if(this.closed)return;
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
      if(this.closed){stream.getTracks().forEach(t=>t.stop());return}
      this.stream=stream;this.setMuted(this.muted);
      const src=ctx.createMediaStreamSource(stream);
      const analyser=ctx.createAnalyser();
      analyser.fftSize=256;
      analyser.smoothingTimeConstant=.8;
      src.connect(analyser);
      const node=this.node=new AudioWorkletNode(ctx,'dura-pcm',{channelCount:1,channelCountMode:'explicit'});
      src.connect(node).connect(ctx.destination);
      node.port.onmessage=e=>{if(!this.closed&&!this.muted&&!(this.noInterrupt&&this.sources.size))onAudioChunk(btoa(String.fromCharCode(...new Uint8Array(e.data))))};
      const bins=new Uint8Array(128),samples=new Float32Array(256);
      const draw=()=>{
        analyser.getByteFrequencyData(bins);
        analyser.getFloatTimeDomainData(samples);
        const rms=Math.min(1,Math.sqrt(samples.reduce((s,v)=>s+v*v,0)/256));
        this.frame(rms,Array.from({length:16},(_,i)=>Math.max(...bins.subarray(i*8,i*8+8))/255));
        this.raf=requestAnimationFrame(draw);
      };
      draw();
    }
    playPcm24k(data){
      const bytes=Uint8Array.from(atob(data),x=>x.charCodeAt(0));
      if(!bytes.length||this.closed)return;
      const view=new DataView(bytes.buffer);
      const buf=this.out.createBuffer(1,bytes.length>>1,24000),samples=buf.getChannelData(0);
      for(let i=0;i<samples.length;i++)samples[i]=view.getInt16(i*2,true)/32768;
      const src=this.out.createBufferSource();
      src.buffer=buf;src.connect(this.out.destination);
      this.sources.add(src);
      src.onended=()=>{if(this.sources.delete(src)&&!this.sources.size)this.speaking(false)};
      const start=Math.max(this.next,this.out.currentTime+.012);
      src.start(start);this.next=start+buf.duration;
      this.speaking(true);
    }
    stopPlayback(){
      for(const src of this.sources){src.stop();src.disconnect()}
      this.sources.clear();this.next=0;this.speaking(false);
    }
    stopCapture(){
      cancelAnimationFrame(this.raf);
      this.node?.port.close();
      this.stream?.getTracks().forEach(t=>t.stop());
      if(this.ctx&&this.ctx.state!=='closed')this.ctx.close();
    }
    close(){
      if(this.closed)return;this.closed=true;this.stopCapture();this.stopPlayback();
      if(this.out.state!=='closed')this.out.close();
    }
  };
