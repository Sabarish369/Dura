# DuraDesk

A local Windows 11 desktop controller that lets an AI agent (**Dura**) drive any Windows app through
**controls (name / role)** instead of blind pixel clicking.

```
Dura ──HTTP──▶ 127.0.0.1:8765 ──▶ server.py ──▶ safety.py (gate, kill switch, takeover)
                                      │
                                      └──▶ engine.py   Tier 1 system · Tier 2 UI Automation · Tier 3 screenshot/raw input
GUI (gui.py) ──▶ same HTTP API (POST /command), so manual tests behave exactly like Dura
```

## Run (3 lines)

```powershell
cd DuraDesk
py -3.12 -m venv .venv ; .\.venv\Scripts\Activate.ps1 ; pip install -r requirements.txt
python main.py        # starts the FastAPI server thread + the GUI  (use pythonw main.py for no console)
```

Smoke test from another terminal:

```powershell
curl.exe http://127.0.0.1:8765/health
```

## Safety model

| Feature | Behaviour |
|---|---|
| Binding | `127.0.0.1:8765` only. No CORS middleware; requests with a browser `Origin` or non-local `Host` get `403`. Optional shared secret: set env `DURADESK_TOKEN`, send header `X-DuraDesk-Token`. |
| Kill switch | **Ctrl+Shift+Esc** or **F12** (global). Sets `PAUSED`, kills any running PowerShell child process tree, and the in-flight API call returns `status:"paused"` immediately. Note: Windows also opens Task Manager on Ctrl+Shift+Esc; **F12** is the clean alternative. The GUI **STOP** button does the same. |
| Physical takeover | While an action is running, a *physical* mouse click, or more than 30 px of physical mouse movement (`DURADESK_TAKEOVER_PX`), pauses everything. Synthetic input from pywinauto/pyautogui is recognised via the `LLMHF_INJECTED` hook flag and ignored. |
| Confirmation gate | `delete_file`, `send_message` and `shell` commands with destructive patterns (`Remove-Item`, `rm`, `del`, `Stop-Process`, `iex`, `reg delete`, downloads, shutdown, …) return `status:"drafted"` instead of running. Re-send with `"auto_confirm": true`, or `{"action":"confirm","target":"<draft_id>"}`. Any action can be forced into the gate with `"params":{"requires_confirm":true}`. |
| Wrong-window protection | `type` / `hotkey ... in <window>` verify the target is the foreground window right before sending keys and refuse otherwise. |
| UIPI / elevation | If the target window is elevated and DuraDesk is not, you get `error.code = "elevation_required"` with instructions: run DuraDesk from an *Administrator* terminal. |
| Fail-safe | Tier 3 uses `pyautogui.FAILSAFE = True` (mouse into a screen corner = abort + pause). |

While paused every action (except `pause`/`resume`) returns `status:"paused"` until `POST /resume`.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | `status`, `paused`, `pause_reason`, `running`, `active_window`, `elevated` |
| GET | `/windows` | visible top-level windows (title, hwnd, pid, process, minimized, foreground, elevated) |
| POST | `/execute` | structured action → `{"status": "ok\|drafted\|paused\|error", "result": ..., "error": ...}` |
| POST | `/command` | plain-text command (same parser as the GUI input bar) |
| POST | `/pause`, `/resume` | toggle the kill switch |

Errors are always JSON: `"error": {"code": "...", "message": "...", "details": {...}}`, e.g.
`window_not_found` (lists open windows), `control_not_found` (lists closest control names),
`elevation_required`, `focus_failed`, `shell_timeout`, `bad_request`.

### Actions for `/execute`

| Tier | `action` | `target` | `text` | `params` |
|---|---|---|---|---|
| 1 | `launch` | app name / exe / URI (`whatsapp:`, `ms-settings:`, `spotify:`) | – | `wait` (true), `timeout` (15) |
| 1 | `shell` | – | PowerShell command | `timeout` (30) |
| 1 | `clipboard_get` / `clipboard_set` | – | text (set) | – |
| 1 | `list_windows`, `focus`, `close`, `wait_window` | window title | – | `timeout` |
| 1 | `delete_file` | path | – | `permanent` (false = Recycle Bin) |
| 2 | `ui_tree` | window title | – | `max_items` (150), `include_text`, `backend` (`auto`/`uia`/`win32`) |
| 2 | `click` | window title | control name or AutomationId | `control_type` (`Button`, `Hyperlink`, `ListItem`, …) |
| 2 | `type` | window title | text to paste | `control` (name), `press_enter`, `clear` |
| 2 | `hotkey` | window title (optional) | `^f`, `^s`, `%{TAB}` or `ctrl+shift+s` | – |
| 2 | `send_message` | window title | message | `control` (default `"Type a message"`) – **gated** |
| 3 | `screenshot` | window title (optional = active window) | – | `include_base64`, `max_width` |
| 3 | `raw_click` | – | – | `x`, `y`, `button`, `clicks`, `window` (x/y become window-relative) |
| 3 | `raw_drag` | – | – | `x1`,`y1`,`x2`,`y2`, `duration`, `window` |
| 3 | `raw_type` | – | text | `paste` (true) |
| – | `confirm`, `pause`, `resume` | draft id (confirm) | – | – |

Tier 3 is **never** used automatically. `ui_tree` returns a `hint` when an app exposes no usable UIA tree.

### Example payloads

Launch and read the screen without screenshots:

```json
{ "action": "launch", "target": "whatsapp:" }
{ "action": "ui_tree", "target": "WhatsApp" }
```

`ui_tree` result (`result.tree`) – compact, token-efficient:

```
# window "WhatsApp" pid=8124 backend=uia controls=7
Edit "Search or start new chat" #SearchBox
ListItem "Mum, Lunch tomorrow?"
Button "New chat" #NewChatButton
Edit "Type a message" #InputBox
Button "Send" #SendButton (disabled)
```

Click a real control, type into a field:

```json
{ "action": "click", "target": "WhatsApp", "text": "New chat", "params": { "control_type": "Button" } }
{ "action": "type", "target": "WhatsApp", "text": "Hello!", "params": { "control": "Type a message", "press_enter": false } }
```

Send a message – first call returns a **draft**, the user approves, second call sends:

```json
{ "action": "send_message", "target": "WhatsApp", "text": "Running 10 min late" }
{ "action": "send_message", "target": "WhatsApp", "text": "Running 10 min late", "auto_confirm": true }
```

### curl (Windows)

PowerShell / Windows Terminal (`curl.exe`, not the `curl` alias):

```powershell
curl.exe -s http://127.0.0.1:8765/health
curl.exe -s http://127.0.0.1:8765/windows

# robust quoting: put JSON in a file
'{"action":"ui_tree","target":"WhatsApp"}' | Out-File -Encoding ascii payload.json
curl.exe -s -X POST http://127.0.0.1:8765/execute -H "Content-Type: application/json" -d "@payload.json"

# or Invoke-RestMethod
Invoke-RestMethod http://127.0.0.1:8765/execute -Method Post -ContentType "application/json" `
  -Body (@{action="click"; target="WhatsApp"; text="Send"} | ConvertTo-Json)

# plain-text command
curl.exe -s -X POST http://127.0.0.1:8765/command -H "Content-Type: application/json" -d "@cmd.json"   # {"command":"open whatsapp"}
```

cmd.exe (escape the inner quotes):

```bat
curl -s -X POST http://127.0.0.1:8765/execute -H "Content-Type: application/json" -d "{\"action\":\"shell\",\"text\":\"Get-Date\"}"
curl -s -X POST http://127.0.0.1:8765/pause
curl -s -X POST http://127.0.0.1:8765/resume
```

Python client for Dura (stdlib only):

```python
import json, urllib.request

def duradesk(action, target=None, text=None, params=None, auto_confirm=False):
    body = json.dumps({"action": action, "target": target, "text": text,
                       "params": params or {}, "auto_confirm": auto_confirm}).encode()
    req = urllib.request.Request("http://127.0.0.1:8765/execute", body, {"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=300))

print(duradesk("ui_tree", "WhatsApp")["result"]["tree"])
```

### Text commands (`/command` and the GUI bar)

```
open whatsapp                         focus WhatsApp                 close Notepad
windows                               ui WhatsApp [--text]           wait Calculator
click "Send" in WhatsApp [as Button]
type "Hello" into "Message" in WhatsApp [enter] [--clear]
send "Hello" to WhatsApp [--control "Type a message"]     → drafted; then:  confirm  (or add --yes)
hotkey ctrl+f in Notepad              shell Get-Date                 clipboard [get | set TEXT]
screenshot [Window] [--base64]        click_xy 400 300 [right] [double]      drag 100 100 300 300
delete C:\temp\old.txt                pause / resume
```

## Project layout

```
main.py       entry: server thread + GUI          commands.py   text → /execute parser
engine.py     3-tier execution engine             requirements.txt
safety.py     kill switch, takeover, gate         screenshots/  (created on first screenshot, last 50 kept)
server.py     FastAPI on 127.0.0.1:8765
gui.py        tkinter command bar
```

## Notes & limits

* Python threads can't be force-killed. Aborts are cooperative: engine code checks the `PAUSED` flag between
  steps, child processes are killed instantly, and the API answers `paused` immediately.
* Waiting uses `pywinauto.timings.wait_until_passes` (window/foreground polling), never fixed sleep loops.
* All engine work runs serially on one dedicated COM-initialised (MTA) thread.
* `type` replaces nothing by default (it pastes at the caret); use `"clear": true` to Ctrl+A/Backspace first.
  The clipboard is overwritten by paste-based typing.
* Electron/WebView apps (WhatsApp, Teams, Discord) expose UIA lazily; if `ui_tree` is sparse, run it again after
  the window has been focused a second, or use `include_text`.
