// Parse direct user instructions only. Message bodies are never interpreted as commands.
function unquote(value) {
  const quoted = value.match(/^(?:"([^"]*)"|“([^”]*)”|'([^']*)')$/s);
  return (quoted ? quoted[1] ?? quoted[2] ?? quoted[3] : value).trim();
}

function whatsapp(text) {
  const prefix = /^(?:open|launch|start) whatsapp(?: desktop)?(?: and then| and| then|,)\s+/i;
  const body = text.replace(prefix, '').replace(/\s+\(desktop app\)[.!?]?$/i,'');
  if (/^whatsapp\s+\+[1-9]\d{6,14}\s*:/i.test(body)) {
    const [phone, ...rest] = body.slice('whatsapp '.length).split(':');
    return {kind:'whatsapp', recipient:phone.trim(), message:unquote(rest.join(':')),send:false};
  }
  const named = body.match(/^(?:send|draft|prepare|write|compose) (?:a )?(?:whatsapp )?(?:message|text) (?:on whatsapp )?(?:to|for) (.+?)(?: (?:on|via) whatsapp)?(?:\s*:\s*|\s+(?:saying|that says|with the text)\s+)(.+)$/is)
    || body.match(/^(?:send|message|text) (.+?) (?:a )?(?:whatsapp(?: message)?|message (?:on|via) whatsapp)(?:\s*:\s*|\s+(?:saying|that says)\s+)(.+)$/is)
    || body.match(/^(?:whatsapp|send (?:a )?whatsapp(?: message)? to) (\+[1-9][0-9 ()-]{5,23}[0-9])(?:\s*:\s*|\s+saying\s+|\s+)(.+)$/is);
  if (named && (/whatsapp/i.test(text) || text !== body)) {
    return {kind:'whatsapp', recipient:unquote(named[1]), message:unquote(named[2]), send:/^send\b/i.test(body)};
  }
  const find = body.match(/^(?:find|search(?: for)?|open (?:the )?chat with|look for) (.+?)(?: (?:in|on) whatsapp)?[.!?]?$/i);
  if (find && (body !== text || /\b(?:in|on) whatsapp/i.test(body))) {
    return {kind:'whatsapp', recipient:unquote(find[1])};
  }
  const reply = body.match(/^(?:draft|write|prepare|compose) (?:a )?reply (?:to|in) (?:this|the current) (?:conversation|chat)(?: (?:on|in) whatsapp)?(?:\s*:\s*|\s+saying\s+)?(.*)$/i);
  if (reply) return {kind:'whatsapp', current:true, message:unquote(reply[1])};
  const prepare = body.match(/^(?:prepare|draft|compose|write|send) (?:a )?(?:whatsapp )?message (?:to|for) (.+?)(?: (?:on|via) whatsapp)?[.!?]?$/i);
  if (prepare && /\bwhatsapp\b/i.test(text)) return {kind:'whatsapp',recipient:prepare[1],needsText:true,send:/^send\b/i.test(body)};
  if (/\bwhatsapp\b/i.test(text) && /^(?:send|prepare|compose|write|draft|message|text)\b/i.test(body)) {
    return {kind:'whatsapp', missing:true};
  }
}

function note(text) {
  const request = text.match(/^(?:(?:open|launch|start) (?:a new )?notepad(?:,| and then| and| then)\s+)?(?:type|write|enter|create|put|make) (.+)$/is);
  if (!request || !/\bnotepad\b/i.test(text)) return;
  let content = request[1].replace(/\s+(?:in|into|on) (?:the )?notepad\b/i, '');
  const save = content.match(/(?:,|\s)+(?:and then |and |then )?save(?: it| the (?:note|file|list))?(?: as (.+?))?[.!?]?$/i);
  if (save) content = content.slice(0, save.index);
  const list = content.match(/^(?:a |my |the )?(?:shopping|grocery) list(?: (?:with|of|for|including)|:)?\s*(.*)$/is);
  if (list) {
    const items = list[1].split(/(?:,|\band\b|\n)/i).map(item => item.trim()).filter(Boolean);
    content = ['Shopping list', ...items.map(item => '- ' + item)].join('\r\n');
  }
  return {kind:'note', content:unquote(content), list:!!list, save:!!save, filename:save?.[1] && unquote(save[1])};
}

function parse(text) {
  const body = text.trim().replace(/^(?:(?:please|can you|could you|would you)\s+)+/i, '');
  if (/^desk(?:\s|:|$)/i.test(body)) {
    const request = body.replace(/^desk:?\s*/i, '');
    return parse(request) || (/^(?:list |show )?windows$/i.test(request) ? {kind:'windows'} : undefined);
  }
  if (/^(?:list|show|inspect) (?:my |all |the )?(?:open |visible )?(?:desktop )?windows[.!?]?$/i.test(body)) return {kind:'windows'};
  const inspect = body.match(/^(?:inspect|list|show) (?:the )?(?:ui |desktop )?controls (?:of|in|on|for) (?:the )?(.+?)[.!?]?$/i);
  if (inspect && !/browser|web|chrome|brave|google docs|gmail/i.test(inspect[1])) return {kind:'inspect',name:inspect[1]};
  if (/^(?:find|open|show|get) (?:my |the )?(?:latest|most recent|newest|last) (?:downloaded )?pdf(?: (?:in|from) (?:my )?downloads)?(?: and open it)?[.!?]?$/i.test(body)) {
    return {kind:'pdf', open:/^open\b|and open it/i.test(body)};
  }
  if (/^(?:open|launch|start) (?:the )?(?:file explorer|explorer) (?:and |then )?open (?:my |the )?downloads(?: folder)?[.!?]?$/i.test(body)
      || /^(?:open|show) (?:my |the )?downloads(?: folder)?[.!?]?$/i.test(body)) return {kind:'downloads'};
  if (/^(?:open|launch|start) (?:the )?(?:calculator|calc)(?:,| and then| and| then)\s+(?:calculate|compute|multiply)\b/i.test(body)) return {kind:'calculate'};
  if (/\bwhatsapp web\b/i.test(body)) return;
  return whatsapp(body) || note(body);
}
module.exports = {parse};
