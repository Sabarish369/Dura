(() => {
  const panel = $('commandPanel'), rows = $('commandRows'), input = $('request');
  const hint = $('routeHint'), trigger = $('commands'), status = $('status');
  const shortcuts = [
    ['Calculate', 'What is 15% of 240?', 'Local'],
    ['Convert a distance', 'Convert 10 km to miles', 'Local'],
    ['Open two sites', 'Open GitHub and then open YouTube', 'Browser'],
    ['Inspect windows', 'List open windows', 'Desktop'],
    ['Control the whole desktop', 'Control my computer', 'Desktop Live'],
    ['Watch Calculator', 'Watch Calculator live', 'Desktop Live'],
    ['Control Calculator', 'Control Calculator live', 'Desktop Live'],
    ['Find a PDF', 'Find my latest downloaded PDF', 'Desktop'],
    ['Write a shopping list', 'Open Notepad, write a shopping list and save it', 'Desktop']
  ];
  const toolLabels = {
    navigateUrl:'Open website', manageTabs:'Manage tabs', getPageContext:'Read page',
    getPageSummary:'Read page', insertPrompt:'Enter prompt', waitForAiResponse:'Wait for reply',
    researchAndFindPath:'Research sources', copyLastAiAnswerAndPasteToDoc:'Transfer to Docs',
    createGoogleDoc:'Create document', pasteStructuredToDoc:'Write to Docs',
    clickElement:'Click control', typeText:'Enter text', UIA:'Desktop action',
    insertTableToDoc:'Insert table', updateTaskItem:'Update checklist', completeGoal:'Finish'
  };
  let view, last, selected = -1, revision = 0, timer, suggestions = [], closingWithEscape = false;
  const visible = () => !window.locked && $('workflowPanel').hidden && $('setup').hidden && $('settings').hidden && $('pill').classList.contains('open');
  const item = (tag, text, css) => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (css) el.className = css;
    return el;
  };
  function hide(clear = false) {
    clearTimeout(timer);
    revision++;
    view = null;
    selected = -1;
    hint.hidden = panel.hidden = true;
    trigger.setAttribute('aria-expanded','false');
    status.setAttribute('aria-expanded','false');
    if (clear) {
      last = null;
      rows.replaceChildren();
      hint.replaceChildren();
    }
    bounds();
  }
  window.closeCommands = hide;

  function open(next) {
    if (!visible()) return;
    hide();
    view = next;
    $('flows').hidden=next!=='actions'||activeGoal;
    panel.hidden = false;
    (next === 'actions' ? trigger : status).setAttribute('aria-expanded','true');
    $('commandTitle').textContent = next === 'actions' ? 'Quick actions' : 'Activity';
    if (next === 'actions') {
      input.focus();
      drawActions();
    } else drawActivity();
    bounds();
  }

  function pick(index) {
    const choice = suggestions[index];
    if (!choice) return;
    hide();
    input.value = choice[1];
    input.focus();
    input.select();
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function drawActions() {
    const query = input.value.trim().toLowerCase();
    suggestions = shortcuts.filter(row => row.join(' ').toLowerCase().includes(query));
    rows.replaceChildren();
    suggestions.forEach(([title, example, group], index) => {
      const button = item('button','','commandRow');
      button.type = 'button';
      button.dataset.selected = String(index === selected);
      button.append(item('span',title),item('small',group));
      button.title = example;
      button.onclick = () => pick(index);
      rows.append(button);
    });
    if (!suggestions.length) rows.append(item('p','No matching shortcuts. Press Enter to ask Dura.'));
    $('commandFoot').textContent = '↑ ↓ to choose  ·  Enter to edit';
    bounds();
  }

  function drawActivity() {
    rows.replaceChildren();
    const actions = last?.actions || [];
    if (!actions.length) rows.append(item('p',activeGoal?'Preparing your request…':'Your next task will appear here.'));
    for (const action of actions) {
      const label = toolLabels[action.label] || action.label.replace(/([a-z])([A-Z])/g,'$1 $2');
      const running = ['EXECUTING','WAITING_FOR_NAVIGATION','RUNNING'].includes(action.status);
      const outcome = action.status==='DONE' ? (action.verified?'Verified':'Done') :
        running ? (last.paused?'Paused':'Working') : action.status==='FAILED'?'Failed':action.status.toLowerCase();
      const row = item('div','','commandRow');
      row.dataset.state = outcome;
      row.append(item('span',label),item('small',outcome));
      rows.append(row);
      if (action.windowNames?.length) {
        const list = item('div','','windowList');
        for (const name of action.windowNames) list.append(item('span',name));
        rows.append(list);
      }
    }
    const finished = last?.status === 'DONE';
    $('commandFoot').textContent = last?.status === 'BLOCKED' ? 'Review the last action before trying again.' :
      finished ? 'Task complete' : activeGoal ? 'F12 to stop' : '';
    bounds();
  }

  async function preview() {
    const id = ++revision;
    const value = input.value.trim();
    hint.hidden = true;
    if (!visible() || !value || activeGoal || view) return;
    const parts = await api.call('previewRequest',value).catch(()=>null);
    if (id !== revision || input.value.trim() !== value || !visible() || activeGoal || view || !Array.isArray(parts)) return;
    const route = parts.map(p=>p.label).join('  →  ');
    const detail = parts.length === 1 ? parts[0].hint : parts.map(p=>p.hint).join(' → ');
    hint.replaceChildren(item('strong',route),item('span',detail));
    hint.hidden = !route;
    bounds();
  }
  input.addEventListener('input',()=>{
    selected = -1;
    revision++;
    clearTimeout(timer);
    hint.hidden = true;
    if (view==='actions') drawActions();
    else timer = setTimeout(preview,140);
  });
  trigger.onclick = () => view==='actions'?hide():open('actions');
  status.onclick = () => view==='activity'?hide():open('activity');
  $('commandClose').onclick = () => { hide(); input.focus(); };
  window.addEventListener('keydown',event=>{
    if (!visible() || event.isComposing) return;
    if (event.ctrlKey && event.key.toLowerCase()==='k') {
      event.preventDefault();
      trigger.click();
    } else if (view && event.key==='Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      closingWithEscape = true;
      hide();
      input.focus();
    } else if (view==='actions' && suggestions.length && ['ArrowUp','ArrowDown','Enter'].includes(event.key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key==='Enter') return pick(Math.max(0,selected));
      selected = selected < 0 ? (event.key==='ArrowDown'?0:suggestions.length-1) :
        (selected + (event.key==='ArrowDown'?1:-1) + suggestions.length) % suggestions.length;
      drawActions();
      rows.children[selected]?.scrollIntoView({block:'nearest'});
    }
  },true);
  window.consumeCommandEscape = () => {
    if (!view && !closingWithEscape) return false;
    closingWithEscape = false;
    hide();
    input.focus();
    return true;
  };
  api.on((name, data)=>{
    if (name==='privacy' && data || name==='emergencyStop') return hide(true);
    if (name!=='progress' || window.locked) return;
    if (data.status==='CANCELLED') return hide(true);
    if (data.id!==last?.id) {
      note('');
      $('osLine').hidden = true;
      if (view==='activity') hide();
    }
    if (view==='actions') hide();
    last = data;
    revision++;
    hint.hidden = true;
    if (data.completed && data.actions?.some(step=>step.windowNames)) open('activity');
    else if (view==='activity') drawActivity();
    if (data.total>1 && activeGoal && !data.paused) status.textContent = 'Step '+Math.max(1,data.step)+' of '+data.total;
  });
})();
