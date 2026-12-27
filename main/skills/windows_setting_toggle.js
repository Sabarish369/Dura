module.exports={description:"Check or change a named Windows toggle and verify the result.",id:'windows_setting_toggle',triggers:[/^(?:windows setting|settings skill)\b/i,/^(?:turn (?:on|off)|enable|disable|toggle) .+ in (?:sound|display|bluetooth|wifi|battery|apps) settings[.!]?$/i],params:{page:'string',label:'string',desired:'string'},risk:'confirm',supportsDryRun:true,
 parse(text){
 const m=text.replace(/^(?:windows setting|settings skill)[: ]+/i,'').match(/^(turn on|turn off|enable|disable|toggle) ([\w -]{2,70}) in (sound|display|bluetooth|wifi|battery|apps) settings[.!]?$/i);
 if(m)return {page:m[3].toLowerCase(),label:m[2],desired:/on|enable/i.test(m[1])?'On':/off|disable/i.test(m[1])?'Off':''};
 },plan(p){return [{action:'setting',...p}]}};