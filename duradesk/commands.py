"""Plain-text command parser used by POST /command and the GUI input bar.

Examples
    open whatsapp                      focus WhatsApp            close Notepad
    windows                            ui WhatsApp [--text]      wait Calculator
    click "Send" in WhatsApp [as Button]
    type "Hello" into "Message" in WhatsApp [enter] [--clear]
    send "Hello" to WhatsApp [--control "Type a message"]       (drafted until confirmed)
    hotkey ctrl+f [in Notepad]         shell Get-Date            clipboard [get|set TEXT]
    screenshot [Window] [--base64]     click_xy 400 300 [right] [double]
    drag 100 100 300 300               rawtype some text         delete C:\\tmp\\x.txt
    confirm [draft_id]                 pause                     resume
Append ``--yes`` to any command to skip the confirmation gate.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Optional

_TOKEN = re.compile(r'"([^"]*)"|\'([^\']*)\'|(\S+)')


class CommandParseError(ValueError):
    pass


@dataclass
class ParsedCommand:
    action: str
    target: Optional[str] = None
    text: Optional[str] = None
    params: dict[str, Any] = field(default_factory=dict)
    auto_confirm: bool = False


def _tokens(s: str) -> list[str]:
    out: list[str] = []
    for m in _TOKEN.finditer(s):
        out.append(next(g for g in m.groups() if g is not None))
    return out


def _unquote(s: str) -> str:
    s = s.strip()
    if len(s) >= 2 and s[0] == s[-1] and s[0] in "\"'":
        return s[1:-1]
    return s


def _pop_flag(tokens: list[str], *names: str) -> bool:
    for i, t in enumerate(tokens):
        if t.lower() in names:
            del tokens[i]
            return True
    return False


def _pop_option(tokens: list[str], name: str) -> Optional[str]:
    for i, t in enumerate(tokens):
        if t.lower() == name and i + 1 < len(tokens):
            val = tokens[i + 1]
            del tokens[i : i + 2]
            return val
    return None


def _idx(tokens: list[str], word: str, start: int = 0) -> int:
    for i in range(start, len(tokens)):
        if tokens[i].lower() == word:
            return i
    return -1


def parse_command(command: str) -> ParsedCommand:
    s = (command or "").strip()
    if not s:
        raise CommandParseError("Empty command")
    auto = False
    if re.search(r"\s--yes$", s, re.I):
        auto, s = True, s[:-6].rstrip()
    verb, _, rest = s.partition(" ")
    verb, rest = verb.lower(), rest.strip()

    def need(value: str, usage: str) -> str:
        if not value:
            raise CommandParseError(f"Usage: {usage}")
        return value

    if verb in ("open", "launch", "start", "run"):
        return ParsedCommand("launch", target=_unquote(need(rest, "open <app name | exe | uri:>")), auto_confirm=auto)
    if verb == "focus":
        return ParsedCommand("focus", target=_unquote(need(rest, "focus <window>")), auto_confirm=auto)
    if verb == "close":
        return ParsedCommand("close", target=_unquote(need(rest, "close <window>")), auto_confirm=auto)
    if verb == "wait":
        return ParsedCommand("wait_window", target=_unquote(need(rest, "wait <window>")), auto_confirm=auto)
    if verb in ("windows", "list"):
        return ParsedCommand("list_windows", auto_confirm=auto)
    if verb in ("ui", "tree"):
        toks = _tokens(rest)
        text = _pop_flag(toks, "--text")
        return ParsedCommand("ui_tree", target=need(" ".join(toks), "ui <window> [--text]"), params={"include_text": text}, auto_confirm=auto)
    if verb in ("shell", "ps", "powershell"):
        return ParsedCommand("shell", text=need(rest, "shell <PowerShell command>"), auto_confirm=auto)
    if verb == "clipboard":
        if not rest or rest.lower() == "get":
            return ParsedCommand("clipboard_get", auto_confirm=auto)
        if rest.lower().startswith("set "):
            return ParsedCommand("clipboard_set", text=_unquote(rest[4:]), auto_confirm=auto)
        raise CommandParseError("Usage: clipboard [get | set <text>]")
    if verb == "click":
        toks = _tokens(rest)
        if len(toks) == 2 and all(re.fullmatch(r"-?\d+", t) for t in toks):
            return ParsedCommand("raw_click", params={"x": int(toks[0]), "y": int(toks[1])}, auto_confirm=auto)
        usage = 'click "<control>" in <window> [as <ControlType>]'
        if len(toks) < 3 or toks[1].lower() != "in":
            raise CommandParseError("Usage: " + usage)
        ctype = None
        if len(toks) >= 5 and toks[-2].lower() == "as":
            ctype = toks[-1]
            toks = toks[:-2]
        return ParsedCommand("click", target=" ".join(toks[2:]), text=toks[0], params={"control_type": ctype} if ctype else {}, auto_confirm=auto)
    if verb == "type":
        toks = _tokens(rest)
        usage = 'type "<text>" [into "<control>"] in <window> [enter] [--clear]'
        enter = False
        if toks and toks[-1].lower() in ("enter", "--enter"):
            enter, toks = True, toks[:-1]
        clear = _pop_flag(toks, "--clear")
        i_in_first = _idx(toks, "in", 1)
        i_into = _idx(toks, "into", 1)
        if i_in_first < 0:
            raise CommandParseError("Usage: " + usage)
        if 0 < i_into < i_in_first:
            text = " ".join(toks[:i_into])
            control = " ".join(toks[i_into + 1 : i_in_first])
        else:
            text, control = " ".join(toks[:i_in_first]), ""
        window = " ".join(toks[i_in_first + 1 :])
        if not window:
            raise CommandParseError("Usage: " + usage)
        params: dict[str, Any] = {"press_enter": enter, "clear": clear}
        if control:
            params["control"] = control
        return ParsedCommand("type", target=window, text=text, params=params, auto_confirm=auto)
    if verb in ("send", "message"):
        toks = _tokens(rest)
        control = _pop_option(toks, "--control")
        i_to = _idx(toks, "to", 1)
        if i_to < 0 or i_to == len(toks) - 1:
            raise CommandParseError('Usage: send "<message>" to <window> [--control "<chat box name>"]')
        params = {"control": control} if control else {}
        return ParsedCommand("send_message", target=" ".join(toks[i_to + 1 :]), text=" ".join(toks[:i_to]), params=params, auto_confirm=auto)
    if verb in ("hotkey", "keys", "key"):
        toks = _tokens(rest)
        i_in = _idx(toks, "in", 1)
        window = " ".join(toks[i_in + 1 :]) if i_in > 0 else None
        keys = " ".join(toks[:i_in]) if i_in > 0 else " ".join(toks)
        return ParsedCommand("hotkey", target=window, text=need(keys, "hotkey <keys> [in <window>]"), auto_confirm=auto)
    if verb in ("screenshot", "shot"):
        toks = _tokens(rest)
        b64 = _pop_flag(toks, "--base64")
        return ParsedCommand("screenshot", target=" ".join(toks) or None, params={"include_base64": b64}, auto_confirm=auto)
    if verb in ("click_xy", "rawclick", "clickxy"):
        toks = _tokens(rest)
        if len(toks) < 2 or not all(re.fullmatch(r"-?\d+", t) for t in toks[:2]):
            raise CommandParseError("Usage: click_xy <x> <y> [right|middle] [double]")
        flags = [t.lower() for t in toks[2:]]
        btn = "right" if "right" in flags else "middle" if "middle" in flags else "left"
        return ParsedCommand("raw_click", params={"x": int(toks[0]), "y": int(toks[1]), "button": btn, "clicks": 2 if "double" in flags else 1}, auto_confirm=auto)
    if verb == "drag":
        toks = _tokens(rest)
        if len(toks) != 4 or not all(re.fullmatch(r"-?\d+", t) for t in toks):
            raise CommandParseError("Usage: drag <x1> <y1> <x2> <y2>")
        x1, y1, x2, y2 = map(int, toks)
        return ParsedCommand("raw_drag", params={"x1": x1, "y1": y1, "x2": x2, "y2": y2}, auto_confirm=auto)
    if verb == "rawtype":
        return ParsedCommand("raw_type", text=_unquote(need(rest, "rawtype <text>")), auto_confirm=auto)
    if verb in ("delete", "rm"):
        return ParsedCommand("delete_file", target=_unquote(need(rest, "delete <path>")), auto_confirm=auto)
    if verb == "confirm":
        return ParsedCommand("confirm", target=rest or None)
    if verb in ("pause", "stop"):
        return ParsedCommand("pause")
    if verb == "resume":
        return ParsedCommand("resume")
    raise CommandParseError(
        f"Unknown command '{verb}'. Try: open, focus, close, windows, ui, click, type, send, hotkey, shell, "
        "clipboard, screenshot, click_xy, drag, rawtype, delete, confirm, pause, resume"
    )
