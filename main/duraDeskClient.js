const {spawn} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const {existsSync} = require('node:fs');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {AsyncLocalStorage} = require('node:async_hooks');
const privacy = require('../config/os_privacy.json');

const standalone = 'http://127.0.0.1:8765';
let base = standalone;
const tasks = new AsyncLocalStorage();
let child, starting, token, current, protocol, stopRequest;

function runtime() {
  const root = path.resolve(__dirname, '../duradesk');
  const packaged = path.join(root, 'runtime', 'DuraDesk.exe');
  if (existsSync(packaged)) return {program: packaged, args: [], root};
  const home = process.env.DURADESK_HOME || (existsSync(path.join(__dirname, 'deskHome.json')) ?
    require('./deskHome.json') : path.join(process.env.USERPROFILE || '', 'Downloads', 'duradesk-windows-automation-engine', 'DuraDesk'));
  const candidates = [
    path.join(root, '.venv', 'Scripts', 'python.exe'),
    path.join(home, 's1', 'Scripts', 'python.exe'),
    path.join(home, '.venv', 'Scripts', 'python.exe')
  ];
  const program = candidates.find(file => existsSync(file));
  if (!program) throw Error('DuraDesk is missing. Run npm run setup or install the portable build.');
  return {program, args: ['-B', path.join(root, 'dura_server.py')], root};
}

async function call(endpoint, body, signal, timeout = 20000, address = base) {
  const headers = {'Content-Type': 'application/json', 'X-DuraDesk-Source': 'Dura'};
  const secret = address === base && token || process.env.DURADESK_TOKEN;
  if (secret) headers['X-DuraDesk-Token'] = secret;
  const response = await fetch(address + endpoint, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers,
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)].filter(Boolean))
  });
  if (!response.ok) throw Error('DuraDesk access failed (' + response.status + '). Check the running service.');
  return response.json();
}

async function health(signal, address = base) {
  const state = await call('/health', null, signal, 2500, address);
  if (state.status !== 'ok' || state.elevated || state.paused ||
      !state.safety?.kill_switch?.startsWith('active') || !state.safety?.takeover?.startsWith('active') ||
      state.listeners_ready === false) {
    throw Error(state.paused ? 'DuraDesk is paused. Resume it in DuraDesk.' : 'DuraDesk safety checks unavailable.');
  }
  return state;
}

async function freePort() {
  const socket = require('node:net').createServer();
  await new Promise((resolve,reject) => socket.once('error',reject).listen(0,'127.0.0.1',resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function start(signal) {
  let state;
  try {
    state = await health(signal);
    if (state.running) throw Error('DuraDesk is busy.');
  } catch (error) {
    if (error.cause?.code !== 'ECONNREFUSED' || child) throw error;
  }
  // An existing standalone 1.x GUI has no identity-bound actions. Leave its
  // listener running and use a private worker from the same DuraDesk engine.
  if (!state || state.dura_protocol !== 2) {
    const port = state ? await freePort() : 8765;
    signal.throwIfAborted();
    base = 'http://127.0.0.1:' + port;
    state = null;
    const {program, args, root} = runtime();
    token = randomBytes(32).toString('hex');
    const processChild = child = spawn(program, args, {
      cwd: root, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'],
      env: {...process.env, DURADESK_TOKEN: token, DURA_DESK_PORT:String(port), PYTHONNOUSERSITE: '1'}
    });
    const ended = () => {
      if (child !== processChild) return;
      child = null;
      token = null;
      base = standalone;
      current?.controller.abort();
    };
    child.on('error', ended);
    child.stdin.on('error', ended);
    child.once('exit', ended);
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline && child === processChild) {
      await delay(150, null, {signal});
      try {
        state = await health(signal);
        break;
      } catch (error) {
        if (error.cause?.code !== 'ECONNREFUSED') throw error;
      }
    }
    if (!state) throw Error('DuraDesk failed to start. Check the Windows helper installation.');
  }
  protocol = state.dura_protocol || 1;
  if (state.running) throw Error('DuraDesk is busy.');
}

function close() {
  if (child) {
    const owned = child;
    child = null;
    token = null;
    base = standalone;
    owned.stdin.end();
    owned.kill();
  }
}

function stop() {
  if (!current) return;
  current.controller.abort();
  if (child) close();
  else if (current.active && !stopRequest) {
    stopRequest = call('/pause', {}, undefined, 2000).catch(() => {}).finally(() => { stopRequest = null; });
  }
}

async function execute(body, signal = tasks.getStore()?.signal) {
  signal?.throwIfAborted();
  let response;
  const readOnly = ['list_windows','ui_tree','latest_pdf','whatsapp_current'].includes(body.action);
  try {
    response = await call('/execute', body, signal);
  } catch (error) {
    if (!readOnly || signal?.aborted || !['ECONNRESET','ECONNREFUSED','UND_ERR_SOCKET'].includes(error.cause?.code)) throw error;
    await delay(150,null,{signal});
    await health(signal);
    response = await call('/execute', body, signal);
  }
  signal?.throwIfAborted();
  if (response.status === 'paused') {
    if (child) close();
    current?.controller.abort();
    throw Error('DuraDesk stopped.');
  }
  if (response.status !== 'ok') {
    const code = response.error?.code || response.status;
    const message = protocol === 2 && !['internal_error', 'connect_failed', 'ui_tree_failed','window_not_found','timeout','launch_failed'].includes(code)
      ? response.error?.message : null;
    throw Object.assign(Error(message || 'DuraDesk could not verify the action (' + code + ').'), {reasonCode: code});
  }
  return response.result;
}

async function session(active, signal, preserveDraft = false) {
  if (protocol !== 2) return;
  const result = await execute({action:'session', params:{
    active, preserveDraft, titleRegex: privacy.titleRegex, processBlocklist: privacy.processBlocklist, ocrCues: privacy.ocrCues
  }}, signal);
  if (result.active !== active) throw Error('DuraDesk session unavailable.');
}

async function withTask(signal, run, onStop) {
  if (current) throw Error('DuraDesk is busy.');
  const controller = new AbortController();
  const combined = AbortSignal.any([signal, controller.signal]);
  const context = current = {controller, signal: combined, active: false};
  const abort = () => stop();
  signal.addEventListener('abort', abort, {once:true});
  let timer, polling = false;
  try {
    await stopRequest;
    combined.throwIfAborted();
    starting ||= start(combined).finally(() => {starting = null;});
    await starting;
    if (base !== standalone) await health(combined, standalone);
    await session(true, combined);
    context.active = true;
    timer = setInterval(async () => {
      if (polling || combined.aborted || current !== context) return;
      polling = true;
      try {
        await health(combined);
      } catch {
        if (!combined.aborted && current === context) {
          stop();
          onStop?.();
        }
      } finally {
        polling = false;
      }
    }, 250);
    return await tasks.run(context, () => run(combined));
  } finally {
    clearInterval(timer);
    signal.removeEventListener('abort', abort);
    if ((combined.aborted || !context.active) && child) close();
    if (context.active && !combined.aborted) {
      try { await session(false, combined); } catch { close(); }
    }
    if (!context.active && !child) base = standalone;
    current = null;
  }
}

async function withDialog(show) {
  const context = tasks.getStore();
  if (!context) return show();
  const {signal} = context;
  if (protocol === 2) {
    await session(false, signal);
    context.active = false;
  }
  const result = await show(signal);
  signal.throwIfAborted();
  if (protocol === 2) {
    await session(true, signal, true);
    context.active = true;
  }
  return result;
}
async function confirm(options) {
  const {response} = await withDialog(signal=>require('electron').dialog.showMessageBox({
    type:'question', buttons:['Cancel', options.button], message:options.message,
    detail:options.detail, defaultId:0, cancelId:0, noLink:true, signal:signal||options.signal
  }));
  if (response !== 1) throw Error('Cancelled. No action taken.');
}

function windowAction(action, window, params = {}, text) {
  return execute({action, target:'hwnd:' + window.hwnd, params:{...params, pid:window.pid}, text});
}
function managed() { return !!tasks.getStore() && protocol === 2; }
function active() { return !!tasks.getStore(); }
function launch(target) { return execute({action:'launch', target, params:{wait:false}}); }
module.exports = {withTask, execute, windowAction, managed, active, launch, confirm, withDialog, stop, close};
