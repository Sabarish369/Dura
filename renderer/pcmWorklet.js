registerProcessor('dura-pcm',class extends AudioWorkletProcessor{
    constructor(){
      super();
      this.buffer=new DataView(new ArrayBuffer(3200));
      this.offset=0;
    }
    process(inputs){
      const samples=inputs[0]?.[0];
      if(samples)for(const s of samples){
        this.buffer.setInt16(this.offset,Math.max(-32768,Math.min(32767,Math.round(s*32768))),true);
        this.offset+=2;
        if(this.offset===3200){
          this.port.postMessage(this.buffer.buffer);
          this.offset=0;
        }
      }
      return true;
    }
  });
