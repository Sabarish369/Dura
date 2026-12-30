"""DuraDesk safety layer: kill switch, physical-takeover detection, confirmation gate.

* Global kill switch:  Ctrl+Shift+Esc  or  F12  -> abort running work and set PAUSED.
* Physical takeover:   while an automated action is running, a *physical* (non-injected)
                       mouse click or mouse movement beyond a threshold pauses everything.
                       Injected input (pywinauto / pyautogui / SendInput) is ignored by
                       checking the LLMHF_INJECTED flag of the low-level mouse hook.
* Confirmation gate:   shell (destructive patterns), delete_file and send_message are
                       "drafted" instead of executed unless auto_confirm=true is passed.

Python threads cannot be force-killed, so aborting is cooperative: engine code calls
``safety.check()`` between steps and running child processes are killed immediately.
"""
from __future__ import annotations

import math
import os
import re
import subprocess
import threading
import time
from contextlib import contextmanager
from typing import Any, Iterator, Optional

CREATE_NO_WINDOW = 0x08000000
LLMHF_INJECTED = 0x01
LLMHF_LOWER_IL_INJECTED = 0x02


class PausedError(Exception):
    """Raised inside engine code when the kill switch / takeover paused execution."""

    def __init__(self, reason: str = "Paused by user") -> None:
        super().__init__(reason)
        self.reason = reason


def kill_process_tree(proc: subprocess.Popen) -> None:
    """Kill a child process and everything it spawned."""
    try:
        if proc.poll() is None:
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                capture_output=True,
                creationflags=CREATE_NO_WINDOW,
                timeout=5,
            )
    except Exception:
        pass
    try:
        proc.kill()
    except Exception:
        pass


# --------------------------------------------------------------------------- #
# Confirmation gate
# --------------------------------------------------------------------------- #
ALWAYS_CONFIRM: dict[str, str] = {
    "delete_file": "Deleting files is destructive",
    "send_message": "Sending a message is an external, irreversible action",
}

_SHELL_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(p, re.I), why)
    for p, why in [
        (r"\bremove-item\b", "Remove-Item"),
        (r"(^|[\s;|&(])(rm|rmdir|rd|del|erase)(\s|$)", "file deletion"),
        (r"\bformat(-volume)?\b", "format"),
        (r"\bclear-(disk|recyclebin|eventlog)\b", "Clear-*"),
        (r"\b(stop|restart)-computer\b", "power control"),
        (r"\bshutdown(\.exe)?\b", "shutdown"),
        (r"\b(taskkill|stop-process)\b", "process kill"),
        (r"\bset-executionpolicy\b", "execution policy change"),
        (r"\breg(\.exe)?\s+(delete|add|import)\b", "registry write"),
        (r"\b(new|set|remove)-itemproperty\b", "registry/property write"),
        (r"\b(iex|invoke-expression)\b", "dynamic code execution"),
        (r"\binvoke-(webrequest|restmethod)\b|(^|\s)(curl|wget|iwr|irm)(\.exe)?\s", "network download/upload"),
        (r"\bstart-process\b.*-verb\s+runas", "elevation request"),
        (r"\bsend-mailmessage\b", "sends email"),
        (r"\b(diskpart|bcdedit|cipher\s+/w)\b", "disk/boot tooling"),
        (r"\bnet\s+(user|localgroup)\b", "account change"),
        (r"\b(move-item|set-content|out-file|rename-item)\b", "overwrites/moves files"),
    ]
]


def confirmation_reason(action: str, target: Optional[str], text: Optional[str], params: dict[str, Any]) -> Optional[str]:
    """Return a human-readable reason if this request must be drafted first, else None."""
    if params.get("requires_confirm") is True:
        return "Caller flagged this request with requires_confirm=true"
    if action in ALWAYS_CONFIRM:
        return ALWAYS_CONFIRM[action]
    if action == "shell":
        cmd = text or target or ""
        for pattern, why in _SHELL_PATTERNS:
            if pattern.search(cmd):
                return f"Shell command matches a destructive/external pattern ({why})"
    return None


# --------------------------------------------------------------------------- #
# Controller
# --------------------------------------------------------------------------- #
class SafetyController:
    def __init__(self) -> None:
        self.mouse_threshold_px = float(os.environ.get("DURADESK_TAKEOVER_PX", "30"))
        self._lock = threading.RLock()
        self._paused = threading.Event()
        self.pause_reason = ""
        self.paused_at: Optional[float] = None
        self.running = False
        self.session = False
        self.current_action: Optional[str] = None
        self._procs: set[subprocess.Popen] = set()
        self._phys_dist = 0.0
        self._last_pos: Optional[tuple[int, int]] = None
        self._last_injected = False
        self._listeners: list[Any] = []
        self._started = False
        self.listener_status: dict[str, str] = {}

    # ----- state ---------------------------------------------------------- #
    @property
    def paused(self) -> bool:
        return self._paused.is_set()

    def pause(self, reason: str = "Paused by user") -> None:
        """Set the PAUSED flag and immediately kill any running child process."""
        with self._lock:
            self.pause_reason = reason
            self.paused_at = time.time()
            self._paused.set()
            procs = list(self._procs)
        for p in procs:
            kill_process_tree(p)

    def resume(self) -> None:
        with self._lock:
            self._paused.clear()
            self.pause_reason = ""
            self.paused_at = None
            self._phys_dist = 0.0

    def check(self) -> None:
        """Call between steps of any automated action. Raises PausedError when paused."""
        if self._paused.is_set():
            raise PausedError(self.pause_reason or "Paused by user")

    def status(self) -> dict[str, Any]:
        return {
            "paused": self.paused,
            "pause_reason": self.pause_reason,
            "running": self.running,
            "current_action": self.current_action,
            "listeners": dict(self.listener_status),
        }

    # ----- running actions ------------------------------------------------ #
    @contextmanager
    def running_action(self, name: str) -> Iterator[None]:
        self.check()
        with self._lock:
            self._phys_dist = 0.0
            self.current_action = name
            self.running = True
        try:
            yield
        finally:
            with self._lock:
                self.running = False
                self.current_action = None

    def register_process(self, proc: subprocess.Popen) -> None:
        with self._lock:
            self._procs.add(proc)
        if self.paused:  # paused between check() and Popen
            kill_process_tree(proc)

    def unregister_process(self, proc: subprocess.Popen) -> None:
        with self._lock:
            self._procs.discard(proc)

    # ----- listeners ------------------------------------------------------ #
    def start(self) -> None:
        """Start global hotkey + mouse listeners (idempotent, never raises)."""
        if self._started:
            return
        self._started = True
        try:
            from pynput import keyboard

            hk = keyboard.GlobalHotKeys(
                {
                    "<ctrl>+<shift>+<esc>": self._on_kill_hotkey,
                    "<f12>": self._on_kill_hotkey,
                }
            )
            hk.daemon = True
            hk.start()
            self._listeners.append(hk)
            self.listener_status["kill_switch"] = "active (Ctrl+Shift+Esc / F12)"
        except Exception as exc:  # pragma: no cover
            self.listener_status["kill_switch"] = f"unavailable: {exc}"
        try:
            from pynput import mouse

            ml = mouse.Listener(
                on_move=self._on_move,
                on_click=self._on_click,
                win32_event_filter=self._mouse_filter,
            )
            ml.daemon = True
            ml.start()
            self._listeners.append(ml)
            self.listener_status["takeover"] = f"active (threshold {self.mouse_threshold_px:.0f}px)"
        except Exception as exc:  # pragma: no cover
            self.listener_status["takeover"] = f"unavailable: {exc}"

    def stop(self) -> None:
        for lst in self._listeners:
            try:
                lst.stop()
            except Exception:
                pass
        self._listeners.clear()
        self._started = False

    def _on_kill_hotkey(self) -> None:
        self.pause("Kill switch hotkey pressed")

    def _mouse_filter(self, msg: int, data: Any) -> bool:
        # Runs on the hook thread right before on_move/on_click for the same event.
        try:
            self._last_injected = bool(int(data.flags) & (LLMHF_INJECTED | LLMHF_LOWER_IL_INJECTED))
        except Exception:
            self._last_injected = False
        return True

    def _on_move(self, x: int, y: int) -> None:
        last = self._last_pos
        self._last_pos = (x, y)
        if not (self.running or self.session) or self.paused or self._last_injected or last is None:
            return
        self._phys_dist += math.hypot(x - last[0], y - last[1])
        if self._phys_dist > self.mouse_threshold_px:
            self.pause("Physical takeover: user moved the mouse")

    def _on_click(self, x: int, y: int, button: Any, pressed: bool) -> None:
        if pressed and (self.running or self.session) and not self.paused and not self._last_injected:
            self.pause("Physical takeover: user clicked the mouse")


safety = SafetyController()
