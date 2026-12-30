"""DuraDesk 3-tier Windows execution engine.

Tier 1  Direct system / fast path : launch, PowerShell, clipboard, list/focus/close windows
Tier 2  UI Automation (name/role) : ui_tree, click_control, type_into, send_hotkey
Tier 3  Screenshot + raw input    : screenshot, raw_click, raw_drag, raw_type (explicit only)

Every public function returns plain JSON-serialisable data or raises ``EngineError``
(bad window / missing control / UIPI problems) or ``PausedError`` (kill switch).
"""
from __future__ import annotations

import sys

# pywinauto + comtypes: use the multithreaded apartment so UIA works from worker threads
# and does not clash with tkinter. Must be set before comtypes is imported.
if "comtypes" not in sys.modules:
    sys.coinit_flags = 2  # type: ignore[attr-defined]

import base64
import ctypes
import difflib
import io
import json
import os
import re
import shutil
import subprocess
import time
from ctypes import wintypes
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Iterator, Optional, Union

import pyperclip
from pywinauto import Application, timings
from pywinauto.keyboard import send_keys

from safety import PausedError, kill_process_tree, safety

# --------------------------------------------------------------------------- #
# Win32 plumbing
# --------------------------------------------------------------------------- #
try:  # consistent pixel coordinates between GetWindowRect, ImageGrab and pyautogui
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
dwmapi = ctypes.WinDLL("dwmapi")
shell32 = ctypes.WinDLL("shell32")

WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
user32.EnumWindows.argtypes = [WNDENUMPROC, wintypes.LPARAM]
user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.GetWindowThreadProcessId.restype = wintypes.DWORD
user32.IsWindowVisible.argtypes = [wintypes.HWND]
user32.IsWindow.argtypes = [wintypes.HWND]
user32.IsIconic.argtypes = [wintypes.HWND]
user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
user32.SetForegroundWindow.argtypes = [wintypes.HWND]
user32.BringWindowToTop.argtypes = [wintypes.HWND]
user32.GetForegroundWindow.restype = wintypes.HWND
user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
user32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
user32.GetWindowLongW.restype = ctypes.c_long
user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
kernel32.OpenProcess.restype = wintypes.HANDLE
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
kernel32.GetCurrentThreadId.restype = wintypes.DWORD
kernel32.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
advapi32.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
advapi32.GetTokenInformation.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
dwmapi.DwmGetWindowAttribute.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]

SW_RESTORE = 9
WM_CLOSE = 0x0010
GWL_EXSTYLE = -20
WS_EX_TOOLWINDOW = 0x80
WS_EX_APPWINDOW = 0x40000
ERROR_ACCESS_DENIED = 5
CREATE_NO_WINDOW = 0x08000000
SCREENSHOT_DIR = Path(__file__).resolve().parent / "screenshots"


class EngineError(Exception):
    """A clear, user-facing failure (becomes status=error in the API)."""

    def __init__(self, code: str, message: str, details: Optional[dict[str, Any]] = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}

    def to_dict(self) -> dict[str, Any]:
        return {"code": self.code, "message": self.message, "details": self.details}


class _Retry(Exception):
    """Internal: condition not met yet, keep polling."""


def _safe(fn, default: Any = None) -> Any:
    try:
        return fn()
    except PausedError:
        raise
    except Exception:
        return default


def _wait(func, timeout: float, interval: float = 0.2, desc: str = "condition") -> Any:
    """Poll with pywinauto's wait_until_passes (no hand-rolled sleep loops)."""

    def probe() -> Any:
        safety.check()
        return func()

    try:
        return timings.wait_until_passes(timeout, interval, probe, (AssertionError, _Retry))
    except timings.TimeoutError:
        raise EngineError("timeout", f"Timed out after {timeout:g}s waiting for {desc}")


# --------------------------------------------------------------------------- #
# Process / elevation helpers
# --------------------------------------------------------------------------- #
def is_admin() -> bool:
    try:
        return bool(shell32.IsUserAnAdmin())
    except Exception:
        return False


def is_process_elevated(pid: int) -> bool:
    """True if the process runs elevated (or we are denied even basic query access)."""
    h = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return ctypes.get_last_error() == ERROR_ACCESS_DENIED
    try:
        tok = wintypes.HANDLE()
        if not advapi32.OpenProcessToken(h, 0x0008, ctypes.byref(tok)):  # TOKEN_QUERY
            return ctypes.get_last_error() == ERROR_ACCESS_DENIED
        try:
            elev = wintypes.DWORD()
            ret = wintypes.DWORD()
            if advapi32.GetTokenInformation(tok, 20, ctypes.byref(elev), ctypes.sizeof(elev), ctypes.byref(ret)):
                return bool(elev.value)
            return False
        finally:
            kernel32.CloseHandle(tok)
    finally:
        kernel32.CloseHandle(h)


def uipi_blocked(pid: int) -> bool:
    return (not is_admin()) and is_process_elevated(pid)


def process_name(pid: int) -> str:
    h = kernel32.OpenProcess(0x1000, False, pid)
    if not h:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(1024)
        size = wintypes.DWORD(1024)
        if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
            return os.path.basename(buf.value)
        return ""
    finally:
        kernel32.CloseHandle(h)


# --------------------------------------------------------------------------- #
# Window model
# --------------------------------------------------------------------------- #
@dataclass
class WinInfo:
    hwnd: int
    title: str
    pid: int

    @property
    def minimized(self) -> bool:
        return bool(user32.IsIconic(self.hwnd))

    def to_dict(self) -> dict[str, Any]:
        return {
            "title": self.title,
            "hwnd": self.hwnd,
            "pid": self.pid,
            "process": process_name(self.pid),
            "minimized": self.minimized,
            "foreground": user32.GetForegroundWindow() == self.hwnd,
            "elevated": is_process_elevated(self.pid),
        }


def _window_title(hwnd: int) -> str:
    n = user32.GetWindowTextLengthW(hwnd)
    if n <= 0:
        return ""
    buf = ctypes.create_unicode_buffer(n + 1)
    user32.GetWindowTextW(hwnd, buf, n + 1)
    return buf.value


def _enum_windows() -> list[WinInfo]:
    """Visible, titled, non-cloaked top-level windows in z-order (own windows excluded)."""
    found: list[WinInfo] = []
    own = os.getpid()

    @WNDENUMPROC
    def callback(hwnd: int, _lparam: int) -> bool:
        try:
            if not user32.IsWindowVisible(hwnd):
                return True
            ex = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
            if (ex & WS_EX_TOOLWINDOW) and not (ex & WS_EX_APPWINDOW):
                return True
            cloaked = wintypes.DWORD(0)
            dwmapi.DwmGetWindowAttribute(hwnd, 14, ctypes.byref(cloaked), ctypes.sizeof(cloaked))
            if cloaked.value:
                return True
            title = _window_title(hwnd)
            if not title:
                return True
            pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if pid.value == own:
                return True
            found.append(WinInfo(int(hwnd), title, int(pid.value)))
        except Exception:
            pass
        return True

    user32.EnumWindows(callback, 0)
    return found


def active_window_title() -> str:
    hwnd = user32.GetForegroundWindow()
    return _window_title(hwnd) if hwnd else ""


def find_window(query: str) -> WinInfo:
    """Resolve a window by exact title, prefix, substring (case-insensitive),
    ``re:<pattern>`` or ``hwnd:<int>``. Raises a descriptive EngineError."""
    if not query or not query.strip():
        raise EngineError("bad_request", "A window title is required")
    q = query.strip()
    wins = _enum_windows()
    if q.lower().startswith("hwnd:"):
        try:
            h = int(q[5:], 0)
        except ValueError:
            raise EngineError("bad_request", f"Invalid hwnd in '{q}'")
        for w in wins:
            if w.hwnd == h:
                return w
    elif q.lower().startswith("re:"):
        try:
            rx = re.compile(q[3:], re.I)
        except re.error as exc:
            raise EngineError("bad_request", f"Invalid regex: {exc}")
        for w in wins:
            if rx.search(w.title):
                return w
    else:
        ql = q.casefold()
        for test in (
            lambda t: t.casefold() == ql,
            lambda t: t.casefold().startswith(ql),
            lambda t: ql in t.casefold(),
        ):
            for w in wins:
                if test(w.title):
                    return w
    raise EngineError(
        "window_not_found",
        f"No visible window matches '{q}'.",
        {"open_windows": [w.title for w in wins][:30], "hint": "Use list_windows, or launch the app first."},
    )


def _as_win(w: Union[str, WinInfo]) -> WinInfo:
    return w if isinstance(w, WinInfo) else find_window(w)


# =========================================================================== #
# TIER 1 - direct system / fast path
# =========================================================================== #
def list_windows() -> list[dict[str, Any]]:
    safety.check()
    return [w.to_dict() for w in _enum_windows()]


def _bring_to_front(hwnd: int) -> None:
    fg = user32.GetForegroundWindow()
    cur = kernel32.GetCurrentThreadId()
    fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
    attach = bool(fg_tid) and fg_tid != cur
    if attach:
        user32.AttachThreadInput(cur, fg_tid, True)
    try:
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
    finally:
        if attach:
            user32.AttachThreadInput(cur, fg_tid, False)


def focus_window(window: Union[str, WinInfo], strict: bool = True) -> dict[str, Any]:
    win = _as_win(window)
    safety.check()
    if user32.IsIconic(win.hwnd):
        user32.ShowWindow(win.hwnd, SW_RESTORE)
    _bring_to_front(win.hwnd)

    def at_front() -> None:
        if user32.GetForegroundWindow() != win.hwnd:
            _bring_to_front(win.hwnd)
            raise AssertionError("not foreground yet")

    try:
        _wait(at_front, 3.0, 0.1, f"window '{win.title}' to take focus")
    except EngineError:
        if strict:
            extra = " The target is elevated (Admin)." if uipi_blocked(win.pid) else ""
            raise EngineError("focus_failed", f"Could not bring '{win.title}' to the foreground.{extra}")
    return {"focused": win.title, "hwnd": win.hwnd}


def close_window(window: str, timeout: float = 5.0) -> dict[str, Any]:
    win = find_window(window)
    if uipi_blocked(win.pid):
        raise _elevation_error(win)
    safety.check()
    user32.PostMessageW(win.hwnd, WM_CLOSE, 0, 0)

    def gone() -> None:
        if user32.IsWindow(win.hwnd) and user32.IsWindowVisible(win.hwnd):
            raise AssertionError("still open")

    try:
        _wait(gone, timeout, 0.2, f"'{win.title}' to close")
        return {"closed": win.title}
    except EngineError:
        return {"closed": False, "title": win.title, "note": "Close requested; the app may be showing a save/confirm dialog."}


def wait_window(window: str, timeout: float = 15.0) -> dict[str, Any]:
    def probe() -> WinInfo:
        try:
            return find_window(window)
        except EngineError as exc:
            if exc.code == "window_not_found":
                raise _Retry()
            raise

    win = _wait(probe, timeout, 0.3, f"a window matching '{window}'")
    return win.to_dict()


def _encode_ps(script: str) -> str:
    return base64.b64encode(script.encode("utf-16-le")).decode("ascii")


def _ps(script: str, timeout: float) -> tuple[int, str, str]:
    safety.check()
    full = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; " + script
    proc = subprocess.Popen(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", _encode_ps(full)],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=CREATE_NO_WINDOW,
    )
    safety.register_process(proc)
    try:
        try:
            out, err = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            kill_process_tree(proc)
            out, err = proc.communicate()
            safety.check()
            raise EngineError(
                "shell_timeout",
                f"PowerShell command exceeded {timeout:g}s and was killed.",
                {"stdout": out[-4000:], "stderr": err[-4000:]},
            )
    finally:
        safety.unregister_process(proc)
    safety.check()  # killed by kill switch -> PausedError
    return proc.returncode, out, err


def run_powershell(command: str, timeout: float = 30.0) -> dict[str, Any]:
    code, out, err = _ps(command, timeout)
    limit = 20000
    return {
        "exit_code": code,
        "stdout": out[:limit] + ("\n...[truncated]" if len(out) > limit else ""),
        "stderr": err[:limit] + ("\n...[truncated]" if len(err) > limit else ""),
    }


def get_clipboard() -> dict[str, Any]:
    safety.check()
    return {"text": pyperclip.paste()}


def set_clipboard(text: str) -> dict[str, Any]:
    safety.check()
    pyperclip.copy(text)
    return {"length": len(text)}


_URI_RE = re.compile(r"^[A-Za-z][A-Za-z0-9+.\-]+:")


def _find_start_app(name: str) -> Optional[dict[str, str]]:
    safe = re.sub(r"[\[\]*?'`\"$]", "", name)
    script = (
        "Get-StartApps | Where-Object { $_.Name -like '*" + safe + "*' } "
        "| Select-Object Name,AppID | ConvertTo-Json -Compress"
    )
    _code, out, _err = _ps(script, 25)
    out = out.strip()
    if not out:
        return None
    data = json.loads(out)
    apps = [data] if isinstance(data, dict) else list(data)
    if not apps:
        return None
    nl = name.casefold()
    apps.sort(key=lambda a: (a["Name"].casefold() != nl, not a["Name"].casefold().startswith(nl), len(a["Name"])))
    return {"name": apps[0]["Name"], "app_id": apps[0]["AppID"]}


def launch(target: str, wait: bool = True, timeout: float = 15.0) -> dict[str, Any]:
    """Launch by URI scheme (whatsapp:, ms-settings:), executable path/name, or Start Menu name."""
    t = (target or "").strip().strip('"')
    if not t:
        raise EngineError("bad_request", "launch needs a target (app name, executable or URI)")
    safety.check()
    before = {w.hwnd for w in _enum_windows()}
    method: str
    detail: dict[str, Any] = {}
    exe = t if os.path.isfile(t) else shutil.which(t)
    try:
        if t.startswith("shell:AppsFolder\\") and re.fullmatch(r"shell:AppsFolder\\[\w.\-!]+", t):
            method = "start_menu"
            subprocess.Popen(["explorer.exe", t])
        elif _URI_RE.match(t):
            method = "uri"
            os.startfile(t)  # type: ignore[attr-defined]
        elif exe:
            method = "executable"
            detail["path"] = exe
            subprocess.Popen([exe], creationflags=0x00000200)  # CREATE_NEW_PROCESS_GROUP
        else:
            app = _find_start_app(t)
            if not app:
                raise EngineError("app_not_found", f"No executable, URI or Start Menu app matches '{t}'.")
            method = "start_menu"
            detail.update(app)
            subprocess.Popen(["explorer.exe", "shell:AppsFolder\\" + app["app_id"]])
    except OSError as exc:
        raise EngineError("launch_failed", f"Could not launch '{t}': {exc}")

    result: dict[str, Any] = {"launched": t, "method": method, **detail, "window": None}
    if not wait:
        return result
    needle = t.rstrip(":").casefold()
    if method == "start_menu":
        needle = detail["name"].casefold()
    elif method == "executable":
        needle = os.path.splitext(os.path.basename(exe or t))[0].casefold()

    def appeared() -> WinInfo:
        for w in _enum_windows():
            if w.hwnd not in before or needle in w.title.casefold():
                return w
        raise AssertionError("no window yet")

    try:
        result["window"] = _wait(appeared, timeout, 0.3, f"a window for '{t}'").to_dict()
    except EngineError:
        result["note"] = f"Launched, but no new window appeared within {timeout:g}s (app may be starting or tray-only)."
    return result


_PROTECTED = {os.environ.get("SystemRoot", r"C:\Windows").lower(), os.environ.get("USERPROFILE", "").lower()}


def delete_file(path: str, permanent: bool = False) -> dict[str, Any]:
    """Move a file/folder to the Recycle Bin (default) or delete permanently."""
    p = Path(path).expanduser()
    if not p.exists():
        raise EngineError("file_not_found", f"Path does not exist: {p}")
    rp = p.resolve()
    if rp.parent == rp or str(rp).lower() in _PROTECTED:
        raise EngineError("refused", f"Refusing to delete protected path: {rp}")
    safety.check()
    if permanent:
        shutil.rmtree(rp) if rp.is_dir() else rp.unlink()
        return {"deleted": str(rp), "permanent": True}
    lit = str(rp).replace("'", "''")
    method = "DeleteDirectory" if rp.is_dir() else "DeleteFile"
    script = (
        "Add-Type -AssemblyName Microsoft.VisualBasic; "
        f"[Microsoft.VisualBasic.FileIO.FileSystem]::{method}('{lit}','OnlyErrorDialogs','SendToRecycleBin')"
    )
    code, _out, err = _ps(script, 30)
    if code != 0:
        raise EngineError("delete_failed", err.strip() or "Recycle Bin delete failed")
    return {"deleted": str(rp), "permanent": False, "recycled": True}


# =========================================================================== #
# TIER 2 - UI Automation (name / role based)
# =========================================================================== #
INTERACTIVE_TYPES = {
    "Button", "SplitButton", "Edit", "Document", "Hyperlink", "ListItem", "MenuItem", "TabItem",
    "CheckBox", "RadioButton", "ComboBox", "TreeItem", "Slider", "Spinner", "DataItem",
}
_TYPE_ALIASES = {
    "link": "Hyperlink", "hyperlink": "Hyperlink", "textbox": "Edit", "input": "Edit", "textfield": "Edit",
    "edit": "Edit", "listitem": "ListItem", "tab": "TabItem", "tabitem": "TabItem", "menuitem": "MenuItem",
    "checkbox": "CheckBox", "combobox": "ComboBox", "radio": "RadioButton", "radiobutton": "RadioButton",
    "button": "Button", "document": "Document", "doc": "Document", "treeitem": "TreeItem", "text": "Text",
}


def _norm_type(t: Optional[str]) -> Optional[str]:
    if not t:
        return None
    key = re.sub(r"[\s_\-]", "", t).casefold()
    return _TYPE_ALIASES.get(key, t)


def _elevation_error(win: WinInfo) -> EngineError:
    return EngineError(
        "elevation_required",
        f"'{win.title}' runs as Administrator but DuraDesk does not. Windows (UIPI) blocks input and UI "
        "Automation into elevated windows. Restart DuraDesk from an elevated terminal (Run as administrator).",
        {"pid": win.pid, "process": process_name(win.pid)},
    )


def _connect(win: WinInfo, backend: str):
    if uipi_blocked(win.pid):
        raise _elevation_error(win)
    safety.check()
    try:
        app = Application(backend=backend).connect(handle=win.hwnd, timeout=5)
        return app.window(handle=win.hwnd).wrapper_object()
    except (EngineError, PausedError):
        raise
    except Exception as exc:
        raise EngineError(
            "connect_failed",
            f"Could not attach to '{win.title}' with backend '{backend}': {type(exc).__name__}: {exc}",
        )


def _clean(s: Any, limit: int = 80) -> str:
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    return s if len(s) <= limit else s[: limit - 1] + "…"


def _props(w: Any) -> dict[str, Any]:
    ei = w.element_info
    return {
        "type": _safe(lambda: ei.control_type, "") or "",
        "name": _clean(_safe(lambda: ei.name, "")),
        "aid": _safe(lambda: getattr(ei, "automation_id", "") or "", ""),
        "visible": _safe(lambda: bool(ei.visible), True),
        "enabled": _safe(lambda: bool(ei.enabled), True),
    }


def _scan(root: Any, limit: int) -> Iterator[tuple[Any, dict[str, Any]]]:
    it: Iterable[Any]
    try:
        it = root.iter_descendants() if hasattr(root, "iter_descendants") else root.descendants()
    except Exception as exc:
        raise EngineError("ui_tree_failed", f"Could not enumerate controls: {type(exc).__name__}: {exc}")
    try:
        for i, w in enumerate(it):
            if i >= limit:
                return
            if i % 25 == 0:
                safety.check()
            yield w, _props(w)
    except (PausedError, EngineError):
        raise
    except Exception as exc:
        raise EngineError("ui_tree_failed", f"Control enumeration failed: {type(exc).__name__}: {exc}")


def _collect(root: Any, max_items: int, include_text: bool) -> tuple[list[dict[str, Any]], bool]:
    kinds = set(INTERACTIVE_TYPES) | ({"Text"} if include_text else set())
    items: dict[tuple[str, str, str], dict[str, Any]] = {}
    truncated = False
    for _w, p in _scan(root, 4000):
        if not p["visible"] or p["type"] not in kinds:
            continue
        if not p["name"] and not p["aid"] and p["type"] not in ("Edit", "Document", "ComboBox"):
            continue
        key = (p["type"], p["name"], p["aid"])
        if key in items:
            items[key]["n"] += 1
            continue
        if len(items) >= max_items:
            truncated = True
            break
        items[key] = {**p, "n": 1}
    return list(items.values()), truncated


def ui_tree(window_title: str, max_items: int = 150, include_text: bool = False, backend: str = "auto") -> dict[str, Any]:
    """Compact text list of visible interactive controls: ``Type "Name" #AutomationId``."""
    win = find_window(window_title)
    backends = ["uia", "win32"] if backend == "auto" else [backend]
    best: Optional[tuple[str, list[dict[str, Any]], bool]] = None
    last_err: Optional[EngineError] = None
    for b in backends:
        try:
            root = _connect(win, b)
        except EngineError as exc:
            if exc.code == "elevation_required":
                raise
            last_err = exc
            continue
        items, truncated = _collect(root, max_items, include_text)
        if best is None or len(items) > len(best[1]):
            best = (b, items, truncated)
        if items:
            break
    if best is None:
        raise last_err or EngineError("connect_failed", f"Could not read UI tree of '{win.title}'")
    b, items, truncated = best
    lines = [f'# window "{win.title}" pid={win.pid} backend={b} controls={len(items)}' + (" (truncated)" if truncated else "")]
    for it in items:
        line = f'{it["type"] or "?"} "{it["name"]}"'
        if it["aid"]:
            line += f' #{it["aid"]}'
        if not it["enabled"]:
            line += " (disabled)"
        if it["n"] > 1:
            line += f' x{it["n"]}'
        lines.append(line)
    result: dict[str, Any] = {"window": win.title, "backend": b, "count": len(items), "truncated": truncated, "tree": "\n".join(lines)}
    if not items:
        result["hint"] = (
            "No interactive controls exposed (custom-drawn/canvas app?). Tier 3 fallback: call 'screenshot' "
            "then 'raw_click' / 'raw_type' explicitly."
        )
    return result


def _find_control(root: Any, name: Optional[str], control_type: Optional[str], kinds: Optional[set[str]]):
    want = _norm_type(control_type)
    nl = name.casefold().strip() if name else None
    best: Optional[tuple[Any, dict[str, Any]]] = None
    best_key: Optional[tuple[int, bool]] = None
    seen: list[str] = []
    for w, p in _scan(root, 6000):
        if not p["visible"]:
            continue
        t = p["type"]
        if want and t.casefold() != want.casefold():
            continue
        if kinds and not want and t not in kinds:
            continue
        if nl is None:
            return (w, p), seen
        if p["name"] and t in INTERACTIVE_TYPES:
            seen.append(p["name"])
        n, a = p["name"].casefold(), (p["aid"] or "").casefold()
        if n == nl:
            rank = 0
        elif a and a == nl:
            rank = 1
        elif nl and n.startswith(nl):
            rank = 2
        elif nl and nl in n:
            rank = 3
        else:
            continue
        key = (rank, not p["enabled"])
        if best_key is None or key < best_key:
            best, best_key = (w, p), key
        if key == (0, False):
            break
    return best, seen


def _locate(win: WinInfo, name: Optional[str], control_type: Optional[str], kinds: Optional[set[str]], backend: str):
    backends = ["uia", "win32"] if backend == "auto" else [backend]
    seen_all: list[str] = []
    last_err: Optional[EngineError] = None
    connected = False
    for b in backends:
        try:
            root = _connect(win, b)
        except EngineError as exc:
            if exc.code == "elevation_required":
                raise
            last_err = exc
            continue
        connected = True
        found, seen = _find_control(root, name, control_type, kinds)
        if found:
            return found[0], found[1], b
        seen_all += seen
    if not connected and last_err:
        raise last_err
    label = f"'{name}'" if name else "an input field"
    close = difflib.get_close_matches(name or "", list(dict.fromkeys(seen_all)), n=8, cutoff=0.3) if name else []
    raise EngineError(
        "control_not_found",
        f"No visible control {label}" + (f" of type {control_type}" if control_type else "") + f" in '{win.title}'.",
        {"closest_names": close, "visible_names": list(dict.fromkeys(seen_all))[:25], "hint": "Run ui_tree on this window to see exact names."},
    )


def click_control(window_title: str, name: str, control_type: Optional[str] = None, backend: str = "auto") -> dict[str, Any]:
    """Invoke/click a real control by name (or AutomationId) and optional role."""
    if not name:
        raise EngineError("bad_request", "click needs a control name")
    win = find_window(window_title)
    w, p, b = _locate(win, name, control_type, None, backend)
    safety.check()
    methods: list[str]
    if b == "uia":
        t = p["type"]
        methods = ["invoke", "select", "click_input"] if t in ("ListItem", "TabItem", "RadioButton", "TreeItem", "MenuItem") else (
            ["toggle", "invoke", "click_input"] if t == "CheckBox" else ["invoke", "click_input"]
        )
    else:
        methods = ["click_input"]
    errors: list[str] = []
    for m in methods:
        safety.check()
        try:
            if m == "click_input":
                focus_window(win, strict=False)
            getattr(w, m)()
            return {"clicked": p["name"] or p["aid"], "control_type": p["type"], "method": m, "backend": b, "window": win.title}
        except PausedError:
            raise
        except Exception as exc:
            errors.append(f"{m}: {type(exc).__name__}")
    raise EngineError("click_failed", f"Found '{p['name']}' but every click method failed ({', '.join(errors)}).")


def _ensure_foreground(win: WinInfo) -> None:
    if user32.GetForegroundWindow() != win.hwnd:
        raise EngineError(
            "focus_lost",
            f"'{win.title}' is not the foreground window; refusing to send keystrokes to the wrong app.",
            {"active_window": active_window_title()},
        )


def type_into(
    window_title: str,
    control_name: Optional[str],
    text: str,
    press_enter: bool = False,
    clear: bool = False,
    backend: str = "auto",
) -> dict[str, Any]:
    """Focus an Edit/Document/ComboBox by name, paste ``text`` via clipboard (Ctrl+V), optional Enter."""
    win = find_window(window_title)
    w, p, b = _locate(win, control_name, None, {"Edit", "Document", "ComboBox"}, backend)
    focus_window(win, strict=True)
    safety.check()
    try:
        w.set_focus()
        if b == "uia" and _safe(lambda: w.has_keyboard_focus(), True) is False:
            w.click_input()
    except PausedError:
        raise
    except Exception:
        w.click_input()
    _ensure_foreground(win)
    safety.check()
    if clear:
        send_keys("^a{BACKSPACE}")
    pyperclip.copy(text)
    send_keys("^v")
    if press_enter:
        send_keys("{ENTER}")
    return {"typed_chars": len(text), "control": p["name"] or p["aid"] or p["type"], "pressed_enter": press_enter, "window": win.title}


_MODS = {"ctrl": "^", "control": "^", "alt": "%", "shift": "+"}
_SPECIAL = {
    "enter": "{ENTER}", "return": "{ENTER}", "tab": "{TAB}", "esc": "{ESC}", "escape": "{ESC}", "space": "{SPACE}",
    "backspace": "{BACKSPACE}", "delete": "{DELETE}", "del": "{DELETE}", "up": "{UP}", "down": "{DOWN}",
    "left": "{LEFT}", "right": "{RIGHT}", "home": "{HOME}", "end": "{END}", "pageup": "{PGUP}", "pagedown": "{PGDN}",
    **{f"f{i}": f"{{F{i}}}" for i in range(1, 13)},
}


def normalize_keys(keys: str) -> str:
    """Accept pywinauto syntax (^f, ^s, %{TAB}) or friendly 'ctrl+shift+s' / 'alt+tab' / 'enter'."""
    k = keys.strip()
    if k.lower() in _SPECIAL:
        return _SPECIAL[k.lower()]
    if re.fullmatch(r"[A-Za-z0-9_]+(\+[A-Za-z0-9_]+)+", k):
        parts = [x.lower() for x in k.split("+")]
        mods, win_key, key = "", False, ""
        for part in parts[:-1]:
            if part in _MODS:
                mods += _MODS[part]
            elif part in ("win", "windows", "meta"):
                win_key = True
            else:
                return keys
        last = parts[-1]
        key = _SPECIAL.get(last, last if len(last) == 1 else "")
        if not key:
            return keys
        body = mods + key
        return "{VK_LWIN down}" + body + "{VK_LWIN up}" if win_key else body
    return keys


def send_hotkey(keys: str, window: Optional[str] = None) -> dict[str, Any]:
    """Send a keyboard shortcut, optionally after focusing ``window``."""
    if not keys:
        raise EngineError("bad_request", "hotkey needs keys, e.g. '^f', '^s', '%{TAB}' or 'ctrl+s'")
    win = None
    if window:
        win = find_window(window)
        if uipi_blocked(win.pid):
            raise _elevation_error(win)
        focus_window(win, strict=True)
    safety.check()
    seq = normalize_keys(keys)
    try:
        send_keys(seq, with_spaces=True)
    except Exception as exc:
        raise EngineError("bad_keys", f"Invalid key sequence '{keys}': {exc}")
    return {"sent": seq, "window": win.title if win else active_window_title()}


def send_message(window_title: str, text: str, control_name: Optional[str] = "Type a message", backend: str = "auto") -> dict[str, Any]:
    """Type a message into a chat box and press Enter (gated by confirmation by default)."""
    return type_into(window_title, control_name, text, press_enter=True, backend=backend)


# =========================================================================== #
# TIER 3 - screenshot + raw input (explicit use only)
# =========================================================================== #
def _pyautogui():
    import pyautogui

    pyautogui.FAILSAFE = True  # slam the mouse into a screen corner to abort
    pyautogui.PAUSE = 0.05
    return pyautogui


def _guard_pg(fn):
    pg = _pyautogui()
    try:
        return fn(pg)
    except pg.FailSafeException:
        safety.pause("PyAutoGUI fail-safe triggered (mouse in screen corner)")
        raise PausedError(safety.pause_reason)


def _window_rect(hwnd: int) -> tuple[int, int, int, int]:
    r = wintypes.RECT()
    if dwmapi.DwmGetWindowAttribute(hwnd, 9, ctypes.byref(r), ctypes.sizeof(r)) != 0:  # extended frame bounds
        user32.GetWindowRect(hwnd, ctypes.byref(r))
    return r.left, r.top, r.right, r.bottom


def screenshot(window: Optional[str] = None, include_base64: bool = False, max_width: int = 0) -> dict[str, Any]:
    """Capture a window (or the active window). Returns a PNG path and, optionally, base64."""
    from PIL import ImageGrab

    safety.check()
    if window:
        win = find_window(window)
        focus_window(win, strict=False)
        hwnd, title = win.hwnd, win.title
    else:
        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            raise EngineError("no_active_window", "There is no active window to capture.")
        title = _window_title(hwnd)
    left, top, right, bottom = _window_rect(hwnd)
    if right - left < 2 or bottom - top < 2:
        raise EngineError("capture_failed", f"Window '{title}' has no visible area (minimized?).")
    img = ImageGrab.grab(bbox=(left, top, right, bottom), all_screens=True)
    full_size = img.size
    scale = 1.0
    if max_width and img.width > max_width:
        scale = max_width / img.width
        img = img.resize((max_width, int(img.height * scale)))
    SCREENSHOT_DIR.mkdir(exist_ok=True)
    path = SCREENSHOT_DIR / f"shot_{time.strftime('%Y%m%d_%H%M%S')}_{int(time.time() * 1000) % 1000:03d}.png"
    img.save(path)
    for old in sorted(SCREENSHOT_DIR.glob("shot_*.png"))[:-50]:
        _safe(old.unlink)
    result: dict[str, Any] = {
        "window": title,
        "path": str(path),
        "window_rect": {"left": left, "top": top, "right": right, "bottom": bottom},
        "image_size": list(img.size),
        "scale": scale,
        "note": "Image pixel (px,py) -> screen (left + px/scale, top + py/scale). raw_click accepts window-relative x,y when 'window' is given.",
        "full_size": list(full_size),
    }
    if include_base64:
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        result["base64"] = base64.b64encode(buf.getvalue()).decode("ascii")
    return result


def _abs_point(x: float, y: float, window: Optional[str]) -> tuple[int, int]:
    if window:
        win = find_window(window)
        left, top, _r, _b = _window_rect(win.hwnd)
        return int(left + x), int(top + y)
    return int(x), int(y)


def raw_click(x: float, y: float, button: str = "left", clicks: int = 1, window: Optional[str] = None) -> dict[str, Any]:
    if button not in ("left", "right", "middle"):
        raise EngineError("bad_request", "button must be left, right or middle")
    ax, ay = _abs_point(x, y, window)
    safety.check()
    if window:
        focus_window(window, strict=False)
    _guard_pg(lambda pg: pg.click(ax, ay, clicks=max(1, int(clicks)), button=button))
    return {"clicked": [ax, ay], "button": button, "clicks": clicks}


def raw_drag(x1: float, y1: float, x2: float, y2: float, duration: float = 0.4, button: str = "left", window: Optional[str] = None) -> dict[str, Any]:
    ax1, ay1 = _abs_point(x1, y1, window)
    ax2, ay2 = _abs_point(x2, y2, window)
    safety.check()

    def do(pg: Any) -> None:
        pg.moveTo(ax1, ay1, duration=0.1)
        pg.mouseDown(button=button)
        try:
            pg.moveTo(ax2, ay2, duration=max(0.05, float(duration)))
        finally:
            pg.mouseUp(button=button)

    _guard_pg(do)
    return {"dragged": [[ax1, ay1], [ax2, ay2]], "button": button}


def raw_type(text: str, paste: bool = True, interval: float = 0.02) -> dict[str, Any]:
    """Type into whatever has focus. paste=True (default) uses the clipboard (Unicode-safe)."""
    safety.check()
    if paste:
        pyperclip.copy(text)
        _guard_pg(lambda pg: pg.hotkey("ctrl", "v"))
    else:
        _guard_pg(lambda pg: pg.write(text, interval=interval))
    return {"typed_chars": len(text), "method": "paste" if paste else "keystrokes"}
