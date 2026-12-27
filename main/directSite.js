const sites={
 youtube:'www.youtube.com',github:'github.com',gmail:'mail.google.com',reddit:'www.reddit.com',
 google:'www.google.com','google docs':'docs.google.com/document/','google sheets':'docs.google.com/spreadsheets/',
 'google drive':'drive.google.com','google maps':'maps.google.com',gemini:'gemini.google.com',
 chatgpt:'chatgpt.com','chat gpt':'chatgpt.com',wikipedia:'www.wikipedia.org',monkeytype:'monkeytype.com',
 linkedin:'www.linkedin.com',instagram:'www.instagram.com',facebook:'www.facebook.com',
 'whatsapp web':'web.whatsapp.com','discord web':'discord.com/app',claude:'claude.ai'
};
function directSite(raw){
 const match=raw.trim().match(/^(?:(?:please|can you|could you|would you)\s+)*(?:open|go to|visit|navigate to)\s+(?:the\s+)?(.+?)(\s+in (?:a )?new tab)?[.!]?$/i);
 if(!match)return;
 const input=match[1].replace(/\s+(?:website|site)$/i,'').trim();
 const key=input.toLowerCase().replace(/^(?:you tube|git hub|g mail)$/,v=>v.replace(' ',''));
 let url;
 if(Object.hasOwn(sites,key))url='https://'+sites[key];
 else if(/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,63}(?:[/?#][^\s]*)?$/i.test(input)){
   try{url=new URL(/^https?:/i.test(input)?input:'https://'+input).href}catch{return}
 }
 if(!url&&/\s+(?:site|website)$/i.test(match[1])&&/^[a-z][a-z0-9-]{1,60}$/i.test(input))url='https://'+key+'.com/';
 if(url)return match[2]?{name:'manageTabs',args:{action:'new',url}}:{name:'navigateUrl',args:{url}};
}
module.exports=directSite;
