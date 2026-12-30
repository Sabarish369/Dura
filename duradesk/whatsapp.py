"""WhatsApp UIA workflow. All recipient and draft checks happen in the target window."""
import re
import time
import uuid
from pathlib import Path

import engine
from engine import EngineError
from safety import safety
from dura_actions import activate, drafts, field_value, fill, one, read_ui

SEARCH = re.compile(r"^(?:search(?: or start new chat| chats| contacts)?|searchbox)$", re.I)
EDITOR = re.compile(r"^(?:type a message(?:…|\.\.\.)?|write a message|message|inputbox|messageinput)$", re.I)
HEADER = re.compile(r"^(?:chatheader|conversationheader|chatname|conversationtitle|contactname|chat-title)$", re.I)


def norm(label):
    return " ".join(label.split()).casefold()


def find_field(rows, expression, description):
    return one(rows, lambda p: p["type"] in ("Edit", "Document") and
               (expression.fullmatch(p["name"]) or expression.fullmatch(p["aid"])), description)[0]


def observe(req):
    win = engine.find_window(req.target or "")
    name = Path(engine.process_name(win.pid)).stem.lower()
    if name not in ("whatsapp", "whatsapp.root"):
        raise EngineError("wrong_target_window", "The target is not WhatsApp Desktop.")
    win, rows = read_ui(req)
    engine._ensure_foreground(win)
    return win, rows


def conversation(rows):
    def is_title(p):
        return p["type"] in ("Text", "Header", "Button", "Group") and (
            HEADER.fullmatch(p["aid"]) or p["type"] == "Header" and not p["aid"])
    _, header = one(rows, is_title, "verified conversation header")
    if not header["name"] or header["name"].endswith("…"):
        raise EngineError("unverified_contact", "The chat name is unavailable.")
    return header["name"]


def candidates(rows, name):
    return [(c, p) for c, p in rows if p["type"] in ("ListItem", "DataItem", "Button") and
            (norm(p["name"]) == norm(name) or norm(p["name"]).startswith(norm(name) + ","))]


def select_contact(req):
    name = req.text.strip()
    if not name or len(name) > 100:
        raise EngineError("bad_request", "Specify a contact.")
    win, rows = observe(req)
    search = find_field(rows, SEARCH, "WhatsApp search field")
    fill(win, search, name, replace=True)
    deadline = time.monotonic() + 6
    same = 0
    while time.monotonic() < deadline:
        safety.check()
        time.sleep(.22)
        win, rows = observe(req)
        results = candidates(rows, name)
        if len(results) > 1:
            raise EngineError("ambiguous_contact", "More than one contact matches. Specify a full name or phone number.")
        if not results or any(p["type"] == "ProgressBar" for _, p in rows):
            same = 0
            continue
        same += 1
        if same >= 3:
            break
    else:
        raise EngineError("contact_not_found", "No unique WhatsApp contact was found. Specify the full name.")
    activate(win, *results[0])
    for _ in range(20):
        safety.check()
        time.sleep(.15)
        win, rows = observe(req)
        try:
            title = conversation(rows)
            if norm(title) == norm(name):
                find_field(rows, EDITOR, "message composer")
                return {"verified": True, "recipient": title}
        except EngineError as exc:
            if exc.code != "control_not_found":
                raise
    raise EngineError("unverified_contact", "WhatsApp did not display the requested chat. Nothing was sent.")


def current_chat(req):
    _, rows = observe(req)
    name = conversation(rows)
    find_field(rows, EDITOR, "message composer")
    # Only explicit incoming messages are eligible for a suggested reply.
    incoming = [p["name"] for _, p in rows if p["aid"].lower().startswith(("incomingmessage", "receivedmessage"))]
    return {"verified": True, "recipient": name, "incoming": incoming[-1] if incoming else None}


def draft(req):
    win, rows = observe(req)
    name = conversation(rows)
    if norm(name) != norm(req.params["recipient"]):
        raise EngineError("wrong_target_window", "The conversation changed.")
    editor = find_field(rows, EDITOR, "message composer")
    fill(win, editor, req.text)
    _, rows = observe(req)
    if conversation(rows) != name or field_value(find_field(rows, EDITOR, "message composer")) != req.text:
        raise EngineError("unverified_input", "The chat or draft changed. Check WhatsApp.")
    identifier = uuid.uuid4().hex
    drafts.clear()
    drafts[identifier] = (win.hwnd, win.pid, name, req.text, time.monotonic() + 120)
    return {"verified": True, "draftId": identifier, "recipient": name}


def send(req):
    # Consume before attempting a click. A timeout must never replay a send.
    item = drafts.pop(req.params.get("draftId"), None)
    if not item or time.monotonic() > item[4]:
        raise EngineError("expired_draft", "The draft expired. Review the conversation.")
    hwnd, pid, name, message, _ = item
    win, rows = observe(req)
    if (win.hwnd, win.pid, conversation(rows)) != (hwnd, pid, name):
        raise EngineError("wrong_target_window", "The chat changed. Nothing was sent.")
    editor = find_field(rows, EDITOR, "message composer")
    if field_value(editor) != message:
        raise EngineError("draft_changed", "The message changed. Nothing was sent.")
    button = one(rows, lambda p: p["type"] == "Button" and norm(p["name"]) in ("send", "send message"), "Send button")
    before = sum(1 for _, p in rows if p["aid"].lower().startswith(("sentmessage", "outgoingmessage"))
                 and p["name"] == message)
    activate(win, *button, allow_send=True)
    for _ in range(15):
        safety.check()
        time.sleep(.2)
        _, rows = observe(req)
        if conversation(rows) != name:
            break
        after = sum(1 for _, p in rows if p["aid"].lower().startswith(("sentmessage", "outgoingmessage"))
                    and p["name"] == message)
        if after > before and not field_value(find_field(rows, EDITOR, "message composer")).strip():
            return {"verified": True}
    raise EngineError("send_unverified", "Check WhatsApp for the outgoing message before retrying.")


def number(req):
    if not safety.session or not re.fullmatch("[1-9][0-9]{6,14}", req.target or ""):
        raise EngineError("bad_request", "Provide an international telephone number.")
    # The URI opens a chat only. Composer text and sending require a verified header.
    engine.launch("whatsapp://send?phone=" + req.target, wait=False)
    return {"requested": True}


ACTIONS = {"whatsapp_number": number, "whatsapp_find": select_contact, "whatsapp_current": current_chat,
           "whatsapp_compose": draft, "whatsapp_send": send}
