"""DuraDesk actions for the managed service. No free-form shell or clipboard API."""
import ctypes
import os
import re
import time
import uuid
from pathlib import Path
from ctypes import wintypes

import engine
from engine import EngineError, user32
from safety import safety

drafts = {}
policy = {}
blocked = re.compile(r"^(?:dura|duradesk|codex|cmd|powershell|pwsh|windowsterminal|consent|credentialuibroker|1password|bitwarden|keepass|lastpass|dashlane|keychain)$", re.I)
sensitive = re.compile(r"password|passcode|one[ -]?time|verification code|security code|\b(?:otp|2fa|cvv|cvc)\b|card number|payment|checkout|incognito|inprivate|private browsing|sign[ -]?in", re.I)
risky = re.compile(r"\b(?:send|post|publish|share|delete|erase|remove|reset|close|sign out|buy|pay|order|purchase|install|submit|approve|transfer|format|shutdown|restart|uninstall|download|admin|security|firewall|defender|allow access)\b", re.I)
user32.GetWindowDisplayAffinity.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.OpenInputDesktop.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
user32.OpenInputDesktop.restype = wintypes.HANDLE
user32.CloseDesktop.argtypes = [wintypes.HANDLE]
user32.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
user32.GetAncestor.restype = wintypes.HWND


def clear_drafts():
    drafts.clear()


def session(req):
    safety.check()
    safety.session = req.params.get("active") is True
    if safety.session and not req.params.get("preserveDraft"):
        clear_drafts()
        policy.clear()
        for key in ("titleRegex", "processBlocklist", "ocrCues"):
            policy[key] = req.params.get(key, [])
    return {"active": safety.session}


def check_desktop():
    safety.check()
    desktop = user32.OpenInputDesktop(0, False, 1)
    if not desktop or engine.is_admin():
        raise EngineError("secure_desktop", "Windows desktop unavailable.")
    user32.CloseDesktop(desktop)


def check_window(win):
    check_desktop()
    name = Path(engine.process_name(win.pid)).stem
    if (not name or blocked.fullmatch(name) or name.casefold() in
            {p.casefold() for p in policy.get("processBlocklist", [])}
            or sensitive.search(win.title) or any(re.search(p, win.title, re.I) for p in policy.get("titleRegex", []))):
        raise EngineError("privacy_window_blocked", "This window is protected.")
    flag = wintypes.DWORD()
    if (not user32.GetWindowDisplayAffinity(win.hwnd, ctypes.byref(flag)) or flag.value
            or engine.is_process_elevated(win.pid)):
        raise EngineError("privacy_window_blocked", "Windows restricted access to this window.")
    return name


def inventory(req):
    check_desktop()
    result = []
    for win in engine._enum_windows():
        try:
            name = check_window(win)
        except EngineError:
            continue
        result.append({"hwnd": str(win.hwnd), "pid": win.pid, "process": name,
                       "active": user32.GetForegroundWindow() == win.hwnd, "minimized": win.minimized})
    return result


def target(req):
    if not safety.session:
        raise EngineError("no_session", "No active desktop task.")
    win = engine.find_window(req.target or "")
    if win.pid != req.params.get("pid") or req.target != f"hwnd:{win.hwnd}":
        raise EngineError("wrong_target_window", "The target window changed.")
    check_window(win)
    return win


def launch(req):
    check_desktop()
    value = req.target or ""
    if not safety.session or not (re.fullmatch(r"ms-settings:[a-z0-9-]*|whatsapp:|spotify:|shell:AppsFolder\\[\w.!-]+", value, re.I)
            or re.fullmatch(r"[a-z]:\\[^\r\n:*?\"<>|]+\.(?:exe|lnk)", value, re.I)):
        raise EngineError("bad_request", "Unsupported launch target.")
    if blocked.fullmatch(Path(value).stem):
        raise EngineError("privacy_window_blocked", "Protected application.")
    result = engine.launch(value, wait=False)
    return {"requested": result["method"]}


def focus(req):
    win = target(req)
    engine.focus_window(win)
    check_window(win)
    engine._ensure_foreground(win)
    return {"verified": True}


def read_ui(req):
    win = target(req)
    root = engine._connect(win, "uia")
    result = []
    for index, (control, props) in enumerate(engine._scan(root, 801)):
        if index >= 800:
            raise EngineError("incomplete_scan", "The control scan was incomplete.")
        raw = control.element_info.element
        if raw.CurrentIsPassword:
            raise EngineError("password_element", "Private input detected.")
        if not props["visible"] or not props["enabled"]:
            continue
        kind = props["type"]
        if kind in ("Edit", "Document", "ComboBox"):
            if sensitive.search(props["name"] + " " + props["aid"] + " " + (raw.CurrentHelpText or "")):
                raise EngineError("privacy_window_blocked", "Sensitive input detected.")
        result.append((control, props))
    safety.check()
    return win, result


def inspect(req):
    win, rows = read_ui(req)
    controls = []
    for _, props in rows:
        kind = props["type"]
        label = props["name"]
        if kind in ("Edit", "Document", "ComboBox") and not re.fullmatch(
                r"Search(?: or start new chat)?|Type a message|Document|Find", label, re.I):
            label = ""
        if kind in ("Button", "TabItem", "ListItem", "CheckBox", "MenuItem", "Edit", "Document", "Hyperlink"):
            controls.append({"name": label, "aid": props["aid"], "type": kind})
    return {"count": len(controls), "controls": controls[:150], "active": win.hwnd == user32.GetForegroundWindow()}


def one(rows, predicate, description):
    matches = [(control, props) for control, props in rows if predicate(props)]
    if len(matches) != 1:
        raise EngineError("ambiguous_control" if matches else "control_not_found",
                          f"Expected one {description}. Found {len(matches)}.")
    return matches[0]


def activate(win, control, props, allow_send=False):
    check_window(win)
    engine._ensure_foreground(win)
    raw = control.element_info.element
    if (raw.CurrentIsPassword or not raw.CurrentIsEnabled or raw.CurrentIsOffscreen
            or raw.CurrentAutomationId != props["aid"] or raw.CurrentName != props["name"]):
        raise EngineError("wrong_target_window", "The control changed.")
    if not allow_send and risky.search(props["name"] + " " + props["aid"]):
        raise EngineError("confirmation_required", "This action needs confirmation.")
    safety.check()
    if props["type"] in ("ListItem", "TabItem") and raw.GetCurrentPropertyValue(30036):
        control.iface_selection_item.Select()
    elif raw.GetCurrentPropertyValue(30031):
        control.iface_invoke.Invoke()
    elif props["type"] == "CheckBox" and raw.GetCurrentPropertyValue(30041):
        control.iface_toggle.Toggle()
    else:
        raise EngineError("unsupported_control", "No accessible action for this control.")


def invoke(req):
    win, rows = read_ui(req)
    selector = req.params
    control, props = one(rows, lambda p: p["type"] == selector.get("role")
                         and p["aid"] == selector.get("aid") and p["name"] == selector.get("label"),
                         "matching control")
    activate(win, control, props)
    return {"dispatched": True}


def field_value(control):
    raw = control.element_info.element
    if raw.CurrentIsPassword:
        raise EngineError("password_element", "Private input detected.")
    if raw.GetCurrentPropertyValue(30043):
        return control.iface_value.CurrentValue
    if raw.GetCurrentPropertyValue(30040):
        return control.iface_text.DocumentRange.GetText(-1)
    raise EngineError("unreadable_field", "Unable to verify this field.")


def fill(win, control, text, replace=False):
    if not isinstance(text, str) or not text.strip() or len(text) > 4000 or "\x00" in text:
        raise EngineError("bad_request", "Provide text to enter.")
    check_window(win)
    engine._ensure_foreground(win)
    raw = control.element_info.element
    if not replace and field_value(control).strip():
        raise EngineError("existing_text", "The field already has text. Nothing was overwritten.")
    control.set_focus()
    safety.check()
    engine._ensure_foreground(win)
    if not raw.CurrentHasKeyboardFocus or raw.CurrentIsPassword or not raw.CurrentIsEnabled:
        raise EngineError("wrong_target_window", "The intended input did not receive focus.")
    if raw.GetCurrentPropertyValue(30043) and not control.iface_value.CurrentIsReadOnly:
        control.iface_value.SetValue(text)
    else:
        # Avoid the system clipboard. Verify focus before each small Unicode batch.
        for offset in range(0, len(text), 24):
            safety.check()
            engine._ensure_foreground(win)
            if not raw.CurrentHasKeyboardFocus or raw.CurrentIsPassword:
                raise EngineError("wrong_target_window", "Focus changed while typing.")
            literal = re.sub(r"([+^%~(){}\[\]])", r"{\1}", text[offset:offset+24])
            engine.send_keys(literal, with_spaces=True, with_newlines=True,
                             pause=0.001, vk_packet=True)
    expected = text.replace("\r\n", "\n")
    for _ in range(15):
        safety.check()
        engine._ensure_foreground(win)
        if field_value(control).replace("\r\n", "\n").rstrip("\n") == expected.rstrip("\n"):
            return
        time.sleep(.05)
    raise EngineError("unverified_input", "The editor did not confirm the text.")


def search(req):
    win, rows = read_ui(req)
    if Path(engine.process_name(win.pid)).stem.lower() not in ("spotify", "discord"):
        raise EngineError("wrong_target_window", "Unexpected search application.")
    control, _ = one(rows, lambda p: p["type"] == "Edit" and
                     re.fullmatch(r"Search(?: or start new chat)?", p["name"], re.I), "search input")
    fill(win, control, req.text)
    return {"verified": True}


def write_note(req):
    win, rows = read_ui(req)
    if Path(engine.process_name(win.pid)).stem.casefold() != "notepad":
        raise EngineError("wrong_target_window", "Choose a blank Notepad window.")
    if req.params.get("newTab"):
        tabs = sum(p["type"] == "TabItem" for _, p in rows)
        previous, _ = one(rows, lambda p: p["type"] in ("Document", "Edit"), "Notepad editor")
        was_empty = not field_value(previous).strip()
        previous_id = tuple(previous.element_info.element.GetRuntimeId())
        button = one(rows, lambda p: p["aid"] == "AddButton" and p["type"] == "Button", "new tab button")
        activate(win, *button)
        for _ in range(12):
            safety.check()
            time.sleep(.1)
            win, rows = read_ui(req)
            editor, _ = one(rows, lambda p: p["type"] in ("Document", "Edit"), "Notepad editor")
            changed = tuple(editor.element_info.element.GetRuntimeId()) != previous_id
            if (sum(p["type"] == "TabItem" for _, p in rows) == tabs + 1 or changed or
                    not was_empty and not field_value(editor).strip()) and editor.element_info.element.CurrentHasKeyboardFocus:
                break
        else:
            raise EngineError("unverified_tab", "Notepad did not confirm a new tab.")
    control, _ = one(rows, lambda p: p["type"] in ("Document", "Edit"), "Notepad editor")
    fill(win, control, req.text)
    return {"verified": True}


def calculator(req):
    """Read the displayed operand after every press, including the equals key."""
    operands = req.params.get("operands")
    if not isinstance(operands, list) or len(operands) != 2 or not all(
            isinstance(n, str) and re.fullmatch(r"[0-9]{1,7}", n) for n in operands):
        raise EngineError("bad_request", "Provide two whole numbers.")
    left, right = operands
    win, rows = read_ui(req)
    if Path(engine.process_name(win.pid)).stem.lower() not in ("calculator", "calculatorapp", "applicationframehost"):
        raise EngineError("wrong_target_window", "Calculator is unavailable.")

    def display(controls):
        _, item = one(controls, lambda p: p["aid"] == "CalculatorResults", "calculator display")
        digits = re.sub(r"[^\d]", "", item["name"])
        if not digits:
            raise EngineError("unverified_display", "Calculator display is unreadable.")
        return int(digits)

    def expression(controls):
        return next((p["name"] for _, p in controls if p["aid"] == "CalculatorExpression"), "")

    previous = expression(rows)
    if previous and not previous.strip().endswith("=") or not previous and display(rows) != 0:
        raise EngineError("existing_calculation", "Finish the current calculation first.")
    keys = [(f"num{n}Button", int(left[:i+1])) for i, n in enumerate(left)]
    keys += [("multiplyButton", int(left))]
    keys += [(f"num{n}Button", int(right[:i+1])) for i, n in enumerate(right)]
    keys += [("equalButton", int(left) * int(right))]
    for key, expected in keys:
        button = one(rows, lambda p: p["aid"] == key and p["type"] == "Button", "calculator key")
        activate(win, *button)
        deadline = time.monotonic() + 2
        while True:
            safety.check()
            time.sleep(.05)
            win, rows = read_ui(req)
            actual = display(rows)
            formula = expression(rows)
            if actual == expected and (key != "multiplyButton" or formula and not formula.endswith("=")) \
                    and (key != "equalButton" or formula.endswith("=")):
                break
            if time.monotonic() >= deadline:
                raise EngineError("unverified_display", "Calculator did not confirm the last key.")
    return {"verified": True, "result": actual}


def note_file(req):
    check_desktop()
    if not safety.session:
        raise EngineError("no_session", "No active task.")
    path = Path(req.target or "")
    if not path.is_absolute() or path.suffix.lower() != ".txt" or not path.parent.is_dir():
        raise EngineError("bad_request", "Choose a new text file in an existing folder.")
    if not req.text or len(req.text) > 4000:
        raise EngineError("bad_request", "Enter a short note.")
    content = req.text.encode("utf-8")
    try:
        with path.open("xb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
    except FileExistsError:
        raise EngineError("existing_file", "That file exists. Choose a new name.")
    safety.check()
    if path.read_bytes() != content:
        raise EngineError("unverified_file", "The saved contents did not match.")
    return {"verified": True}


def latest_pdf(req):
    check_desktop()
    if not safety.session:
        raise EngineError("no_session", "No active task.")
    folder = Path(req.target or "")
    if not folder.is_absolute() or not folder.is_dir():
        raise EngineError("bad_request", "Downloads folder unavailable.")
    candidates = []
    for path in folder.iterdir():
        safety.check()
        if path.suffix.lower() != ".pdf" or path.is_symlink() or not path.is_file():
            continue
        stat = path.stat()
        if stat.st_file_attributes & 0x400:
            continue
        candidates.append((stat.st_mtime_ns, path))
    if not candidates:
        raise EngineError("file_not_found", "No PDF found in Downloads.")
    _, path = max(candidates)
    with path.open("rb") as stream:
        if stream.read(5) != b"%PDF-":
            raise EngineError("invalid_pdf", "The newest PDF has an invalid header.")
    return {"path": str(path), "name": path.name}


def open_file(req):
    check_desktop()
    if not safety.session:
        raise EngineError("no_session", "No active task.")
    path = Path(req.target or "")
    if not path.is_absolute() or path.suffix.lower() not in (".txt", ".pdf") or not path.is_file() or path.is_symlink():
        raise EngineError("bad_request", "The selected file changed.")
    if path.suffix.lower() == ".pdf":
        with path.open("rb") as stream:
            if stream.read(5) != b"%PDF-":
                raise EngineError("invalid_pdf", "The PDF changed.")
    safety.check()
    if path.suffix.lower() == ".txt":
        engine.subprocess.Popen([str(Path(os.environ["SystemRoot"]) / "System32" / "notepad.exe"), str(path)])
    else:
        os.startfile(path)
    return {"requested": True}


def file_visible(req):
    check_desktop()
    if not safety.session:
        raise EngineError("no_session", "No active task.")
    path = Path(req.target or "")
    matching = []
    for win in engine._enum_windows():
        if not re.search(r"(?<![\w.])" + re.escape(path.name) + r"(?![\w.])", win.title, re.I):
            continue
        name = check_window(win)
        if path.suffix.lower() == ".txt" and name.casefold() != "notepad":
            continue
        matching.append(win)
    if len(matching) != 1:
        return {"verified": False}
    win = matching[0]
    if win.hwnd != user32.GetForegroundWindow():
        engine.focus_window(win)
    current = engine.find_window(f"hwnd:{win.hwnd}")
    check_window(current)
    return {"verified": current.pid == win.pid and current.title == win.title and
            current.hwnd == user32.GetForegroundWindow()}


def folder(req):
    check_desktop()
    path = Path(req.target or "")
    if not safety.session or not path.is_absolute() or not path.is_dir():
        raise EngineError("bad_request", "Choose a local folder.")
    if req.action == "open_folder":
        os.startfile(path)
        return {"requested": True}
    import win32com.client
    shell = win32com.client.Dispatch("Shell.Application")
    for view in shell.Windows():
        try:
            win = engine.find_window(f"hwnd:{view.HWND}")
            if check_window(win).casefold() != "explorer":
                continue
            if os.path.normcase(view.Document.Folder.Self.Path) != os.path.normcase(str(path)):
                continue
        except (EngineError, AttributeError, OSError):
            continue
        if win.hwnd != user32.GetForegroundWindow():
            engine.focus_window(win)
        return {"verified": user32.GetForegroundWindow() == win.hwnd and
                os.path.normcase(view.Document.Folder.Self.Path) == os.path.normcase(str(path))}
    return {"verified": False}


ACTIONS = {"session": session, "list_windows": inventory, "launch": launch, "focus": focus,
           "ui_tree": inspect, "invoke": invoke, "write_note": write_note, "save_note": note_file,
           "latest_pdf": latest_pdf, "open_file": open_file, "file_visible": file_visible,
           "calculator": calculator, "open_folder": folder, "folder_visible": folder, "search": search}
