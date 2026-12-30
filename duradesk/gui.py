"""DuraDesk minimalist command bar (tkinter)."""
from __future__ import annotations

import json
import os
import threading
import tkinter as tk
import tkinter.font as tkfont
import urllib.error
import urllib.request
from typing import Any, Callable, Optional

import server
from safety import safety

BG, CARD, LINE = "#fbfbfd", "#ffffff", "#e5e5ea"
INK, MUTED, ACCENT = "#1d1d1f", "#86868b", "#0071e3"
FONT, FONT_SEMI, MONO = "Segoe UI", "Segoe UI Semibold", "Cascadia Mono"
PLACEHOLDER = 'Type a command…  e.g.  open whatsapp   ·   ui WhatsApp   ·   click "Send" in WhatsApp'

PILLS = {
    "READY": ("#e6f4ea", "#1e8e3e"),
    "RUNNING": ("#e8f0fe", "#1a73e8"),
    "PAUSED BY USER": ("#fce8e6", "#d93025"),
}
STATUS_FG = {"ok": "#1e8e3e", "drafted": "#b06000", "paused": "#d93025", "error": "#d93025"}


class FlatButton(tk.Label):
    def __init__(self, master: tk.Misc, text: str, command: Callable[[], None], bg: str, fg: str, hover: str, border: Optional[str] = None) -> None:
        super().__init__(master, text=text, bg=bg, fg=fg, font=(FONT_SEMI, 9), padx=16, pady=6, cursor="hand2")
        if border:
            self.config(highlightthickness=1, highlightbackground=border, highlightcolor=border)
        self._bg, self._hover = bg, hover
        self.bind("<Button-1>", lambda _e: command())
        self.bind("<Enter>", lambda _e: self.config(bg=self._hover))
        self.bind("<Leave>", lambda _e: self.config(bg=self._bg))


class Pill(tk.Canvas):
    def __init__(self, master: tk.Misc) -> None:
        super().__init__(master, height=24, highlightthickness=0, bd=0, bg=BG)
        self._font = tkfont.Font(family=FONT_SEMI, size=8)
        self._current = ""

    def set(self, label: str) -> None:
        if label == self._current:
            return
        self._current = label
        bg, fg = PILLS[label]
        w, h = self._font.measure(label) + 38, 24
        self.delete("all")
        self.config(width=w)
        self.create_oval(0, 0, h, h, fill=bg, outline=bg)
        self.create_oval(w - h, 0, w, h, fill=bg, outline=bg)
        self.create_rectangle(h / 2, 0, w - h / 2, h, fill=bg, outline=bg)
        self.create_oval(11, h / 2 - 3, 17, h / 2 + 3, fill=fg, outline=fg)
        self.create_text(24, h / 2, text=label, anchor="w", font=self._font, fill=fg)


class DuraDeskApp:
    def __init__(self, http_server: Any = None) -> None:
        self.http_server = http_server
        self.root = tk.Tk()
        self.root.title("DuraDesk")
        self.root.geometry("560x600")
        self.root.minsize(460, 460)
        self.root.configure(bg=BG)
        self.topmost = True
        self.root.attributes("-topmost", True)
        self._seen_version = -1
        self._history: list[str] = []
        self._hist_idx = 0
        self._placeholder_on = False
        self._build()
        self.root.protocol("WM_DELETE_WINDOW", self._close)
        self._tick()

    # ----- layout --------------------------------------------------------- #
    def _divider(self) -> None:
        tk.Frame(self.root, height=1, bg=LINE).pack(fill="x")

    def _build(self) -> None:
        head = tk.Frame(self.root, bg=BG)
        head.pack(fill="x", padx=20, pady=(16, 12))
        titles = tk.Frame(head, bg=BG)
        titles.pack(side="left")
        tk.Label(titles, text="DuraDesk", bg=BG, fg=INK, font=(FONT_SEMI, 14)).pack(anchor="w")
        self.sub = tk.Label(titles, text=f"Local controller · {server.HOST}:{server.PORT}", bg=BG, fg=MUTED, font=(FONT, 9))
        self.sub.pack(anchor="w")
        right = tk.Frame(head, bg=BG)
        right.pack(side="right")
        self.pill = Pill(right)
        self.pill.pack(side="top", anchor="e")
        self.pin = tk.Label(right, text="", bg=BG, fg=MUTED, font=(FONT, 8), cursor="hand2")
        self.pin.pack(side="top", anchor="e", pady=(6, 0))
        self.pin.bind("<Button-1>", lambda _e: self._toggle_pin())
        self._refresh_pin()
        self._divider()

        box = tk.Frame(self.root, bg=BG)
        box.pack(fill="x", padx=20, pady=(14, 8))
        field = tk.Frame(box, bg=CARD, highlightthickness=1, highlightbackground="#d2d2d7", highlightcolor=ACCENT)
        field.pack(fill="x")
        self.entry = tk.Entry(field, bd=0, relief="flat", bg=CARD, fg=INK, insertbackground=INK, font=(FONT, 11))
        self.entry.pack(fill="x", padx=12, pady=10)
        self.entry.bind("<Return>", self._submit)
        self.entry.bind("<Up>", lambda _e: self._recall(-1))
        self.entry.bind("<Down>", lambda _e: self._recall(1))
        self.entry.bind("<FocusIn>", self._clear_placeholder)
        self.entry.bind("<FocusOut>", lambda _e: self._show_placeholder())
        self._show_placeholder()

        row = tk.Frame(box, bg=BG)
        row.pack(fill="x", pady=(10, 0))
        FlatButton(row, "STOP", self._stop, "#ff3b30", "#ffffff", "#d62d23").pack(side="left")
        FlatButton(row, "Resume", self._resume, CARD, INK, "#f2f2f7", border="#d2d2d7").pack(side="left", padx=(8, 0))
        tk.Label(row, text="Kill switch: Ctrl+Shift+Esc / F12", bg=BG, fg=MUTED, font=(FONT, 8)).pack(side="right")

        tk.Label(self.root, text="LAST 20 COMMANDS", bg=BG, fg=MUTED, font=(FONT_SEMI, 8)).pack(anchor="w", padx=20, pady=(10, 6))
        self._divider()
        wrap = tk.Frame(self.root, bg=CARD)
        wrap.pack(fill="both", expand=True)
        sb = tk.Scrollbar(wrap, orient="vertical", relief="flat", bd=0)
        self.log = tk.Text(
            wrap, wrap="word", bd=0, highlightthickness=0, bg=CARD, fg=INK, padx=20, pady=12,
            font=(MONO, 9), state="disabled", cursor="arrow", yscrollcommand=sb.set, spacing1=1,
        )
        sb.config(command=self.log.yview)
        sb.pack(side="right", fill="y")
        self.log.pack(side="left", fill="both", expand=True)
        self.log.tag_configure("meta", foreground=MUTED, font=(FONT, 8))
        self.log.tag_configure("badge", font=(FONT_SEMI, 8))
        self.log.tag_configure("cmd", foreground=INK, font=(MONO, 9, "bold"))
        self.log.tag_configure("out", foreground="#515154", font=(MONO, 9), lmargin1=10, lmargin2=10)
        self.log.tag_configure("empty", foreground=MUTED, font=(FONT, 10))
        for st, colour in STATUS_FG.items():
            self.log.tag_configure(st, foreground=colour)

    # ----- placeholder / history ------------------------------------------ #
    def _show_placeholder(self) -> None:
        if not self.entry.get():
            self._placeholder_on = True
            self.entry.insert(0, PLACEHOLDER)
            self.entry.config(fg=MUTED)

    def _clear_placeholder(self, _e: Any = None) -> None:
        if self._placeholder_on:
            self.entry.delete(0, "end")
            self.entry.config(fg=INK)
            self._placeholder_on = False

    def _recall(self, step: int) -> None:
        if not self._history:
            return
        self._hist_idx = max(0, min(len(self._history), self._hist_idx + step))
        self.entry.delete(0, "end")
        if self._hist_idx < len(self._history):
            self.entry.insert(0, self._history[self._hist_idx])

    # ----- actions -------------------------------------------------------- #
    def _toggle_pin(self) -> None:
        self.topmost = not self.topmost
        self.root.attributes("-topmost", self.topmost)
        self._refresh_pin()

    def _refresh_pin(self) -> None:
        self.pin.config(text=("● Always on top" if self.topmost else "○ Always on top"), fg=ACCENT if self.topmost else MUTED)

    def _stop(self) -> None:
        safety.pause("Stopped by user (STOP button)")

    def _resume(self) -> None:
        safety.resume()

    def _submit(self, _e: Any = None) -> None:
        if self._placeholder_on:
            return
        cmd = self.entry.get().strip()
        if not cmd:
            return
        self.entry.delete(0, "end")
        self._history.append(cmd)
        self._hist_idx = len(self._history)
        threading.Thread(target=self._send, args=(cmd,), daemon=True).start()

    def _send(self, cmd: str) -> None:
        """Goes through the real HTTP API so manual tests behave exactly like Dura's calls."""
        headers = {"Content-Type": "application/json", "X-DuraDesk-Source": "manual"}
        if os.environ.get("DURADESK_TOKEN"):
            headers["X-DuraDesk-Token"] = os.environ["DURADESK_TOKEN"]
        req = urllib.request.Request(
            f"http://{server.HOST}:{server.PORT}/command", data=json.dumps({"command": cmd}).encode(), headers=headers, method="POST"
        )
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            opener.open(req, timeout=330).read()
        except urllib.error.HTTPError as exc:
            server.state.add("manual", cmd, "error", f"HTTP {exc.code}: {exc.read().decode(errors='replace')[:300]}")
        except Exception as exc:
            server.state.add("manual", cmd, "error", f"Could not reach local server: {exc}")

    def _close(self) -> None:
        if self.http_server is not None:
            self.http_server.should_exit = True
        safety.stop()
        self.root.destroy()

    # ----- rendering ------------------------------------------------------ #
    def _tick(self) -> None:
        if safety.paused:
            self.pill.set("PAUSED BY USER")
            self.sub.config(text=safety.pause_reason or "Paused", fg="#d93025")
        elif safety.running:
            self.pill.set("RUNNING")
            self.sub.config(text=f"Running: {safety.current_action}", fg=ACCENT)
        else:
            self.pill.set("READY")
            self.sub.config(text=f"Local controller · {server.HOST}:{server.PORT}", fg=MUTED)
        if server.state.version != self._seen_version:
            self._seen_version = server.state.version
            self._render(server.state.snapshot())
        self.root.after(250, self._tick)

    def _render(self, entries: list[dict[str, Any]]) -> None:
        self.log.config(state="normal")
        self.log.delete("1.0", "end")
        if not entries:
            self.log.insert("end", "No commands yet. Type one above, or let Dura call the API.", "empty")
        for e in entries:
            self.log.insert("end", e["status"].upper(), ("badge", e["status"]))
            self.log.insert("end", f"   {e['time']} · {e['source']}\n", "meta")
            self.log.insert("end", e["command"] + "\n", "cmd")
            out = e["output"].strip()
            if out:
                lines = out.splitlines()
                shown = "\n".join(lines[:14]) + (f"\n… (+{len(lines) - 14} more lines)" if len(lines) > 14 else "")
                self.log.insert("end", (shown[:900] + "…" if len(shown) > 900 else shown) + "\n", "out")
            self.log.insert("end", "\n")
        self.log.config(state="disabled")
        self.log.yview_moveto(0)

    def run(self) -> None:
        self.root.mainloop()


def run(http_server: Any = None) -> None:
    DuraDeskApp(http_server).run()
