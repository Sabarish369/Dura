const {contextBridge,ipcRenderer}=require('electron');
const win={
 openFile:filePath=>ipcRenderer.invoke('dura','openFile',{filePath}),
 wingetInstall:packageId=>ipcRenderer.invoke('dura','wingetInstall',{packageId}),
 sendKeys:keys=>ipcRenderer.invoke('dura','sendKeys',{keys}),
};
contextBridge.exposeInMainWorld('dura',{win});
contextBridge.exposeInMainWorld('desktop',{win,...win,
 call:(name,data)=>ipcRenderer.invoke('dura',name,data),
 audio:(pcm,active)=>ipcRenderer.send('pcm',pcm,active),
 on:fn=>{const listener=(_,name,data)=>fn(name,data);ipcRenderer.on('update',listener);return ()=>ipcRenderer.removeListener('update',listener)},
 bounds:rect=>ipcRenderer.send('bounds',rect)
});
