const DuraFSM = window.DuraFSM = {
  state:'IDLE', history:[], listeners:new Set(),
  subscribe(fn){this.listeners.add(fn); return ()=>this.listeners.delete(fn)},
  transition(to,meta={}){
    const from=this.state;
    const edges={IDLE:['LISTENING'],SPEAKING:['LISTENING','PARSING_DOM','IDLE','ERROR'],LISTENING:['SPEAKING','PARSING_DOM','IDLE','ERROR'],
      PARSING_DOM:['EXECUTING','ERROR','IDLE'],EXECUTING:['LISTENING','ERROR','IDLE'],ERROR:['IDLE','LISTENING']};
    edges.PRIVACY_PAUSE=['IDLE'];if(to!=='PRIVACY_PAUSE'&&!edges[from].includes(to)) throw Error('Invalid transition '+from+' → '+to);
    this.state=to;
    this.history.push({from,to,at:performance.now(),meta});
    if(this.history.length>8)this.history.shift();
    for(const fn of this.listeners)fn(this);
  }
};

