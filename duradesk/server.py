"""DuraDesk local HTTP API (FastAPI + uvicorn) bound strictly to 127.0.0.1:8765.

* No CORS middleware at all. Requests carrying a browser ``Origin`` header or a foreign
  ``Host`` header are rejected (blocks drive-by web pages and DNS rebinding).
* Optional shared secret: set env DURADESK_TOKEN and send header ``X-DuraDesk-Token``.
* All automation runs on ONE dedicated engine thread (COM-safe, serialized). The HTTP
  handler stays responsive, so the kill switch returns ``status: "paused"`` immediately.
"""
from __future__ import annotations

import sys

sys.coinit_flags = getattr(sys, "coinit_flags", 2)  # type: ignore[attr-defined]

import logging
import os
import threading
import time
import traceback
import uuid
from collections import OrderedDict, deque
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from typing import Any, Callable, Optional

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

import engine
from commands import CommandParseError, parse_command
from engine import EngineError
from safety import PausedError, confirmation_reason, safety

HOST = "127.0.0.1"
PORT = 8765
VERSION = "1.0.0"
log = logging.getLogger("duradesk")


# --------------------------------------------------------------------------- #
# Shared state (history shown in the GUI)
# --------------------------------------------------------------------------- #
class AppState:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.history: deque[dict[str, Any]] = deque(maxlen=20)
        self.drafts: "OrderedDict[str, dict[str, Any]]" = OrderedDict()
        self.version = 0

    def add(self, source: str, command: str, status: str, output: str) -> None:
        with self._lock:
            self.history.appendleft(
                {"time": time.strftime("%H:%M:%S"), "source": source, "command": command, "status": status, "output": output[:4000]}
            )
            self.version += 1

    def snapshot(self) -> list[dict[str, Any]]:
        with self._lock:
            return list(self.history)

    def store_draft(self, payload: dict[str, Any]) -> str:
        with self._lock:
            did = uuid.uuid4().hex[:8]
            self.drafts[did] = payload
            while len(self.drafts) > 20:
                self.drafts.popitem(last=False)
            return did

    def pop_draft(self, draft_id: Optional[str]) -> Optional[dict[str, Any]]:
        with self._lock:
            if not self.drafts:
                return None
            if draft_id:
                return self.drafts.pop(draft_id, None)
            return self.drafts.popitem(last=True)[1]


state = AppState()
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="duradesk-engine")


class ExecuteRequest(BaseModel):
    action: str
    target: Optional[str] = None
    text: Optional[str] = None
    params: dict[str, Any] = Field(default_factory=dict)
    auto_confirm: bool = False


class CommandRequest(BaseModel):
    command: str
    auto_confirm: bool = False


class PauseRequest(BaseModel):
    reason: Optional[str] = None


def _resp(status: str, result: Any = None, error: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    return {"status": status, "result": result, "error": error}


def _err(code: str, message: str, details: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    return {"code": code, "message": message, "details": details or {}}


# --------------------------------------------------------------------------- #
# Action handlers: (ExecuteRequest) -> JSON-able result
# --------------------------------------------------------------------------- #
def _need(value: Any, what: str) -> Any:
    if value is None or (isinstance(value, str) and not value.strip()):
        raise EngineError("bad_request", f"Missing required field: {what}")
    return value


def _num(r: ExecuteRequest, key: str) -> float:
    try:
        return float(_need(r.params.get(key), f"params.{key}"))
    except (TypeError, ValueError):
        raise EngineError("bad_request", f"params.{key} must be a number")


def _h_launch(r: ExecuteRequest) -> Any:
    return engine.launch(_need(r.target or r.text, "target"), wait=bool(r.params.get("wait", True)), timeout=float(r.params.get("timeout", 15)))


def _whatsapp_draft(r: ExecuteRequest) -> Any:
    import re
    from urllib.parse import quote
    phone, message = r.target or "", r.text or ""
    if not re.fullmatch(r"[1-9][0-9]{6,14}", phone) or not message.strip() or len(message) > 1500:
        raise engine.EngineError("bad_request", "Provide an international phone number and a short message.")
    engine.launch(f"whatsapp://send?phone={phone}&text={quote(message, safe='')}", wait=False)
    return "Requested a WhatsApp draft. Verify the chat and press Send in WhatsApp."


def _h_shell(r: ExecuteRequest) -> Any:
    return engine.run_powershell(_need(r.text or r.target, "text (PowerShell command)"), timeout=float(r.params.get("timeout", 30)))


def _h_ui_tree(r: ExecuteRequest) -> Any:
    return engine.ui_tree(
        _need(r.target, "target (window title)"),
        max_items=int(r.params.get("max_items", 150)),
        include_text=bool(r.params.get("include_text", False)),
        backend=str(r.params.get("backend", "auto")),
    )


def _h_click(r: ExecuteRequest) -> Any:
    return engine.click_control(
        _need(r.target, "target (window title)"),
        _need(r.text or r.params.get("name"), "text (control name)"),
        r.params.get("control_type"),
        backend=str(r.params.get("backend", "auto")),
    )


def _h_type(r: ExecuteRequest) -> Any:
    if r.text is None:
        raise EngineError("bad_request", "Missing required field: text")
    return engine.type_into(
        _need(r.target, "target (window title)"),
        r.params.get("control") or r.params.get("control_name"),
        r.text,
        press_enter=bool(r.params.get("press_enter", False)),
        clear=bool(r.params.get("clear", False)),
        backend=str(r.params.get("backend", "auto")),
    )


def _h_send_message(r: ExecuteRequest) -> Any:
    if r.text is None:
        raise EngineError("bad_request", "Missing required field: text")
    return engine.send_message(
        _need(r.target, "target (window title)"),
        r.text,
        r.params.get("control", r.params.get("control_name", "Type a message")),
        backend=str(r.params.get("backend", "auto")),
    )


def _h_raw_click(r: ExecuteRequest) -> Any:
    return engine.raw_click(
        _num(r, "x"), _num(r, "y"), str(r.params.get("button", "left")), int(r.params.get("clicks", 1)), r.params.get("window") or r.target
    )


def _h_raw_drag(r: ExecuteRequest) -> Any:
    return engine.raw_drag(
        _num(r, "x1"), _num(r, "y1"), _num(r, "x2"), _num(r, "y2"),
        float(r.params.get("duration", 0.4)), str(r.params.get("button", "left")), r.params.get("window") or r.target,
    )


HANDLERS: dict[str, Callable[[ExecuteRequest], Any]] = {
    # Tier 1
    "launch": _h_launch,
    "whatsapp_draft": _whatsapp_draft,
    "shell": _h_shell,
    "clipboard_get": lambda r: engine.get_clipboard(),
    "clipboard_set": lambda r: engine.set_clipboard(_need(r.text, "text")),
    "desktop_check": lambda r: {"visible_windows": len(engine.list_windows())},
    "list_windows": lambda r: engine.list_windows(),
    "focus": lambda r: engine.focus_window(_need(r.target, "target (window title)")),
    "close": lambda r: engine.close_window(_need(r.target, "target (window title)")),
    "wait_window": lambda r: engine.wait_window(_need(r.target, "target (window title)"), float(r.params.get("timeout", 15))),
    "delete_file": lambda r: engine.delete_file(_need(r.target or r.text, "target (path)"), bool(r.params.get("permanent", False))),
    # Tier 2
    "ui_tree": _h_ui_tree,
    "click": _h_click,
    "type": _h_type,
    "hotkey": lambda r: engine.send_hotkey(_need(r.text or r.params.get("keys"), "text (keys)"), r.target),
    "send_message": _h_send_message,
    # Tier 3 (explicit only)
    "screenshot": lambda r: engine.screenshot(r.target, bool(r.params.get("include_base64", r.params.get("base64", False))), int(r.params.get("max_width", 0))),
    "raw_click": _h_raw_click,
    "raw_drag": _h_raw_drag,
    "raw_type": lambda r: engine.raw_type(_need(r.text, "text"), bool(r.params.get("paste", True)), float(r.params.get("interval", 0.02))),
}

ALIASES = {
    "open": "launch", "start": "launch", "run": "shell", "powershell": "shell", "ps": "shell",
    "windows": "list_windows", "list": "list_windows", "ui": "ui_tree", "tree": "ui_tree",
    "click_control": "click", "type_into": "type", "send_hotkey": "hotkey", "keys": "hotkey",
    "clipboard": "clipboard_get", "get_clipboard": "clipboard_get", "set_clipboard": "clipboard_set",
    "wait": "wait_window", "shot": "screenshot", "click_xy": "raw_click", "drag": "raw_drag",
    "rawtype": "raw_type", "send": "send_message", "delete": "delete_file",
}


def _guarded(action: str, handler: Callable[[ExecuteRequest], Any], req: ExecuteRequest) -> Any:
    """Runs on the engine thread."""
    with safety.running_action(action):
        return handler(req)


def _run_on_engine(action: str, handler: Callable[[ExecuteRequest], Any], req: ExecuteRequest, cap: float = 300.0) -> Any:
    fut = _executor.submit(_guarded, action, handler, req)
    deadline = time.monotonic() + cap
    while True:
        try:
            return fut.result(timeout=0.1)
        except FutureTimeout:
            if safety.paused:  # kill switch: answer immediately, worker unwinds at next check()
                raise PausedError(safety.pause_reason)
            if time.monotonic() > deadline:
                raise EngineError("timeout", f"Action '{action}' exceeded {cap:g}s")


def run_action(req: ExecuteRequest) -> dict[str, Any]:
    action = req.action.strip().lower()
    action = ALIASES.get(action, action)

    if action == "pause":
        safety.pause(req.text or "Paused via API")
        return _resp("paused", {"paused": True, "reason": safety.pause_reason})
    if action == "resume" and not os.environ.get("DURA_MANAGED"):
        safety.resume()
        return _resp("ok", {"paused": False})
    if action == "confirm" and not os.environ.get("DURA_MANAGED"):
        draft = state.pop_draft(req.target)
        if not draft:
            return _resp("error", error=_err("no_draft", "No pending drafted action to confirm."))
        req = ExecuteRequest(**{**draft, "auto_confirm": True})
        action = ALIASES.get(req.action.strip().lower(), req.action.strip().lower())

    if safety.paused:
        return _resp("paused", error=_err("paused", f"Execution is paused: {safety.pause_reason}. POST /resume (or press Resume in the GUI)."))
    handler = HANDLERS.get(action)
    if handler is None:
        return _resp("error", error=_err("unknown_action", f"Unknown action '{req.action}'.", {"actions": sorted(HANDLERS) + ["confirm", "pause", "resume"]}))

    if os.environ.get("DURA_MANAGED") and req.auto_confirm:
        return _resp("error", error=_err("confirmation_required", "Use Dura's confirmation dialog."))
    if not req.auto_confirm:
        reason = confirmation_reason(action, req.target, req.text, req.params)
        if reason:
            draft = {"action": action, "target": req.target, "text": req.text, "params": req.params}
            did = state.store_draft(draft)
            return _resp(
                "drafted",
                {
                    "draft_id": did,
                    "requires_confirm": True,
                    "reason": reason,
                    "draft": draft,
                    "next": "Show this draft to the user. After approval, repeat the request with auto_confirm=true, "
                    f"or POST /execute {{\"action\":\"confirm\",\"target\":\"{did}\"}}.",
                },
            )
    try:
        return _resp("ok", _run_on_engine(action, handler, req))
    except PausedError as exc:
        return _resp("paused", error=_err("paused", f"Aborted: {exc.reason}"))
    except EngineError as exc:
        return _resp("error", error=exc.to_dict())
    except Exception as exc:  # never crash the server on a bad window/control
        log.error("Unhandled error in %s:\n%s", action, traceback.format_exc())
        return _resp("error", error=_err("internal_error", f"{type(exc).__name__}: {exc}"))


def _summarize(resp: dict[str, Any]) -> str:
    import json

    if resp["status"] == "ok":
        res = resp["result"]
        if isinstance(res, dict):
            if "tree" in res:
                return res["tree"]
            if "stdout" in res:
                return (res["stdout"] or "").strip() + (f"\n[stderr] {res['stderr'].strip()}" if res.get("stderr", "").strip() else "") + f"\n[exit {res.get('exit_code')}]"
        return res if isinstance(res, str) else json.dumps(res, ensure_ascii=False, default=str)
    if resp["status"] == "drafted":
        r = resp["result"]
        return f"Needs confirmation ({r['reason']}). Type: confirm {r['draft_id']}"
    err = resp.get("error") or {}
    return f"{err.get('code', '')}: {err.get('message', '')}".strip(": ")


def _record(source: str, label: str, resp: dict[str, Any]) -> None:
    state.add(source, label, resp["status"], _summarize(resp))


def _source(request: Request) -> str:
    return request.headers.get("x-duradesk-source", "dura")[:20]


# --------------------------------------------------------------------------- #
# FastAPI app
# --------------------------------------------------------------------------- #
app = FastAPI(title="DuraDesk", version=VERSION, docs_url=None, redoc_url=None, openapi_url=None)
_ALLOWED_HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}", "127.0.0.1", "localhost"}


@app.middleware("http")
async def local_only_guard(request: Request, call_next):
    if request.headers.get("host", "").lower() not in _ALLOWED_HOSTS:
        return JSONResponse(_resp("error", error=_err("forbidden_host", "Only 127.0.0.1 / localhost is allowed.")), status_code=403)
    if request.headers.get("origin"):
        return JSONResponse(_resp("error", error=_err("forbidden_origin", "Browser cross-origin requests are not allowed.")), status_code=403)
    token = os.environ.get("DURADESK_TOKEN")
    if token and request.headers.get("x-duradesk-token") != token:
        return JSONResponse(_resp("error", error=_err("unauthorized", "Missing or invalid X-DuraDesk-Token header.")), status_code=401)
    return await call_next(request)


@app.get("/health")
def health() -> dict[str, Any]:
    st = safety.status()
    return {
        "status": "ok",
        "version": VERSION,
        "paused": st["paused"],
        "pause_reason": st["pause_reason"],
        "running": st["running"],
        "current_action": st["current_action"],
        "active_window": None if os.environ.get("DURA_MANAGED") else engine.active_window_title(),
        "dura_protocol": 2 if os.environ.get("DURA_MANAGED") else 1,
        "elevated": engine.is_admin(),
        "safety": st["listeners"],
        "listeners_ready": len(safety._listeners) == 2 and all(x.is_alive() for x in safety._listeners),
    }


@app.get("/windows")
def windows() -> dict[str, Any]:
    try:
        return _resp("ok", engine.list_windows())
    except Exception as exc:
        return _resp("error", error=_err("internal_error", f"{type(exc).__name__}: {exc}"))


@app.post("/execute")
def execute(req: ExecuteRequest, request: Request) -> dict[str, Any]:
    resp = run_action(req)
    if os.environ.get("DURA_MANAGED") or _source(request).lower() == "dura":
        return resp
    if req.action.strip().lower() == "whatsapp_draft":
        state.add(_source(request), "WhatsApp draft", resp["status"], "Review in WhatsApp" if resp["status"] == "ok" else "Draft unavailable")
        return resp
    label = " ".join(x for x in (req.action, req.target or "", (req.text or "")[:80]) if x)
    _record(_source(request), label, resp)
    return resp


@app.post("/command")
def command(req: CommandRequest, request: Request) -> dict[str, Any]:
    try:
        parsed = parse_command(req.command)
    except CommandParseError as exc:
        resp = _resp("error", error=_err("bad_command", str(exc)))
        _record(_source(request), req.command, resp)
        return resp
    resp = run_action(
        ExecuteRequest(
            action=parsed.action, target=parsed.target, text=parsed.text, params=parsed.params,
            auto_confirm=parsed.auto_confirm or req.auto_confirm,
        )
    )
    _record(_source(request), req.command, resp)
    return resp


@app.post("/pause")
def pause(body: Optional[PauseRequest] = None) -> dict[str, Any]:
    safety.pause((body.reason if body and body.reason else None) or "Paused via API")
    return _resp("paused", {"paused": True, "reason": safety.pause_reason})


@app.post("/resume")
def resume() -> dict[str, Any]:
    safety.resume()
    return _resp("ok", {"paused": False})


# --------------------------------------------------------------------------- #
# Thread helpers
# --------------------------------------------------------------------------- #
def start_in_thread() -> tuple[uvicorn.Server, threading.Thread]:
    config = uvicorn.Config(app, host=HOST, port=PORT, log_level="warning", access_log=False, log_config=None)
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, name="duradesk-http", daemon=True)
    thread.start()
    return server, thread


def wait_started(server: uvicorn.Server, thread: threading.Thread, timeout: float = 10.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if server.started:
            return True
        if not thread.is_alive():
            return False
        thread.join(0.05)
    return server.started


if __name__ == "__main__":  # headless mode: python server.py
    safety.start()
    uvicorn.run(app, host=HOST, port=PORT, log_level="info")

