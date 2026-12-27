const keys=new Map();
for(const [pair,code,vk] of [
 [';:','Semicolon',186],['=+','Equal',187],[',<','Comma',188],['-_','Minus',189],['.>','Period',190],['/?','Slash',191],
 ['\x60~','Backquote',192],['[{','BracketLeft',219],['\\|','Backslash',220],[']}', 'BracketRight',221],["'\"", 'Quote',222]
])Array.from(pair,(ch,i)=>keys.set(ch,{code,windowsVirtualKeyCode:vk,modifiers:i*8}));
for(let n=0;n<10;n++)keys.set(')!@#$%^&*('[n],{code:'Digit'+n,windowsVirtualKeyCode:48+n,modifiers:8});
module.exports=ch=>{
 const key=ch==='\n'?'Enter':ch==='\t'?'Tab':ch;
 if(keys.has(ch))return {key,...keys.get(ch)};
 const code=/[a-z]/i.test(ch)?'Key'+ch.toUpperCase():/\d/.test(ch)?'Digit'+ch:ch===' '?'Space':key;
 return {key,code,windowsVirtualKeyCode:key==='Enter'?13:key==='Tab'?9:ch.codePointAt(0)>127?0:ch.toUpperCase().charCodeAt(0),modifiers:/[A-Z]/.test(ch)?8:0};
};