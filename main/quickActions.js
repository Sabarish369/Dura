// Local shortcuts share the same parser across typed, spoken and preview requests.
const {polite} = require('./desktopActions');

const units = {
  km: ['length', 1000], m: ['length', 1], cm: ['length', 0.01],
  miles: ['length', 1609.344], feet: ['length', 0.3048], inches: ['length', 0.0254],
  kg: ['mass', 1], g: ['mass', 0.001], pounds: ['mass', 0.45359237],
  hours: ['time', 3600], minutes: ['time', 60], seconds: ['time', 1]
};
const aliases = {
  mile:'miles', foot:'feet', ft:'feet', inch:'inches', in:'inches',
  kilometer:'km', kilometers:'km', kilometre:'km', kilometres:'km',
  meter:'m', meters:'m', metre:'m', metres:'m', centimeters:'cm',
  pound:'pounds', lb:'pounds', lbs:'pounds', kilograms:'kg', grams:'g',
  hour:'hours', hr:'hours', minute:'minutes', min:'minutes', second:'seconds', sec:'seconds'
};
const format = n => new Intl.NumberFormat('en-US', {maximumSignificantDigits:12}).format(n);
const number = '(-?(?:\\d{1,12}(?:\\.\\d{1,10})?|\\.\\d{1,10}))';
const arithmetic = new RegExp('^(?:calculate |compute |what is |what’s |what\\x27s )?' + number +
  '\\s*(\\+|-|\\*|×|x|/|÷|plus|minus|times|divided by|% of|percent of)\\s*' + number + '$');
const conversion = new RegExp('^(?:convert )?' + number + ' ?([a-z]+) (?:to|in|into) ([a-z]+)$');

function answer(raw) {
  const text = polite(raw);
  const math = text.match(arithmetic);
  if (math) {
    const left = Number(math[1]), right = Number(math[3]);
    const op = math[2];
    if (['/', '÷', 'divided by'].includes(op) && !right) return {error:'Division by zero is undefined.'};
    const result = {
      '+':left+right, plus:left+right, '-':left-right, minus:left-right,
      '*':left*right, x:left*right, '×':left*right, times:left*right,
      '/':left/right, '÷':left/right, 'divided by':left/right,
      '% of':left*right/100, 'percent of':left*right/100
    }[op];
    return {detail:format(result), label:'Calculate locally'};
  }
  const match = text.replace(/^how many ([a-z]+) (?:are )?in (.+)$/,'$2 to $1').match(conversion);
  if (!match) return;
  const from = units[aliases[match[2]] || match[2]];
  const to = units[aliases[match[3]] || match[3]];
  if (!Array.isArray(from) || !Array.isArray(to)) return;
  if (from[0] !== to[0]) return {error:'Choose units of the same kind.'};
  return {detail:format(Number(match[1]) * from[1] / to[1]) + ' ' + match[3], label:'Convert locally'};
}

function openings(text, surface) {
  const clean = text.replace(/^(?:please |can you |could you )/i,'').trim();
  if (!/^(?:open|visit|launch|go to) /i.test(clean)) return;
  if (/["“”]|\b(?:saying|message|write|type|draft|send|compose)\b/i.test(clean)) return;
  const parts = clean.split(/(?:,\s*|\s+(?:and then|then|and)\s+)(?=(?:open|launch|visit|go to)\s+)/i);
  if (parts.length < 2) return;
  const steps = parts.map(surface);
  const allowed = step => step.direct || step.desktopApp ||
    step.native && step.action === 'launchApp' && !step.confirm && step.args?.target !== 'cmd' ||
    step.desktopPlan?.kind === 'downloads';
  if (steps.length > 5 || !steps.every(allowed)) {
    return [{lane:'clarify',error:'Use up to five specific apps or sites. Check each destination first.'}];
  }
  // Preserve the first opened page when a later step opens another website.
  let seenSite = false;
  for (const step of steps) {
    if (!step.direct) continue;
    if (seenSite) step.direct = {name:'manageTabs',args:{action:'new',url:step.direct.args.url}};
    seenSite = true;
  }
  return steps;
}

const labels = {
  whatsapp:'WhatsApp', note:'Notepad', pdf:'Downloads', windows:'Open windows',
  downloads:'Downloads', calculate:'Calculator', inspect:'Inspect controls',
  adjustVolume:'Volume', mediaControl:'Media keys', openWindowsSetting:'Windows Settings',
  setBrightness:'Brightness', windowControl:'Window control', launchApp:'Open app'
};
function describe(part) {
  if (part.error) return {label:'Check request',hint:'Review the destination or action'};
  if (part.quick) return {label:part.quick.label||'Check calculation',hint:part.quick.detail||part.quick.error};
  if (part.direct) return {label:part.direct.name === 'manageTabs' ? 'New tab' : 'Open website',
    hint:new URL(part.direct.args.url).hostname};
  if(part.controlRequest)return {label:'Desktop controls',hint:({point:'Highlight only',numbers:'Show numbers',hide:'Hide numbers',click:'Check target',pick:'Confirm numbered control',type:'Verify text in the selected field'})[part.controlRequest.kind]};
  if (part.desktopPlan?.kind === 'whatsapp') return {label:'WhatsApp',
    hint:part.desktopPlan.send?'Review before sending':'Verify conversation'};
  if (part.desktopPlan?.kind === 'note') return {label:'Notepad',
    hint:part.desktopPlan.save?'Save a new file in Documents':'Write in a new tab'};
  if (part.lane === 'vlm_os') return {label:labels[part.desktopPlan?.kind] || labels[part.action] || 'Desktop',
    hint:part.confirm?'Confirmation required':part.desktopApp || part.args?.target || 'DuraDesk'};
  if (part.lane === 'control') return {label:'Task control',hint:part.control};
  return {label:part.lane==='browser'?'Browser':'Dura',hint:'Review request'};
}
module.exports = {answer, openings, describe};
