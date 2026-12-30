"""Offline WhatsApp test. Simulates UIA only and never opens a live conversation."""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "duradesk"))
import whatsapp
from safety import SafetyController
from dura_actions import drafts, EngineError


def control(kind, label, aid=""):
    return (SimpleNamespace(value=""), {"type": kind, "name": label, "aid": aid})


class Messaging(unittest.TestCase):
    def setUp(self):
        drafts.clear()
        self.window = SimpleNamespace(hwnd=42, pid=4)
        self.request = SimpleNamespace(text="Alex", params={})
        self.search = control("Edit", "Search or start new chat")
        self.person = control("ListItem", "Alex")
        self.header = control("Header", "Alex", "ChatHeader")
        self.editor = control("Edit", "Type a message")
        self.send = control("Button", "Send")
        self.rows = [self.search, self.person, self.header, self.editor, self.send]
        self.clicks = []
        def activate(window, element, props, **kwargs):
            self.clicks.append(props["name"])
            if props["name"] == "Send":
                self.rows.append(control("Text", self.editor[0].value, "OutgoingMessage1"))
                self.editor[0].value = ""
        mocks = patch.multiple(whatsapp, observe=lambda req: (self.window, self.rows),
                               activate=activate, field_value=lambda c: c.value,
                               fill=lambda win, c, value, **kw: setattr(c, "value", value))
        mocks.start()
        self.addCleanup(mocks.stop)
        sleep = patch("whatsapp.time.sleep")
        sleep.start()
        self.addCleanup(sleep.stop)

    def compose(self):
        self.request.text = "I'm coming."
        self.request.params = {"recipient": "Alex"}
        draft = whatsapp.draft(self.request)
        self.request.params = {"draftId": draft["draftId"]}

    def test_contact_and_confirmation(self):
        self.assertTrue(whatsapp.select_contact(self.request)["verified"])
        self.compose()
        self.assertNotIn("Send", self.clicks)
        self.assertTrue(whatsapp.send(self.request)["verified"])
        with self.assertRaises(EngineError):
            whatsapp.send(self.request)
        self.assertEqual(self.clicks.count("Send"), 1)

    def test_duplicate_contact(self):
        self.rows.append(control("ListItem", "Alex"))
        with self.assertRaisesRegex(EngineError, "More than one"):
            whatsapp.select_contact(self.request)
        self.assertFalse(self.clicks)

    def test_changed_recipient(self):
        self.compose()
        self.header[1]["name"] = "John"
        with self.assertRaises(EngineError):
            whatsapp.send(self.request)
        self.assertFalse(self.clicks)

    def test_changed_text(self):
        self.compose()
        self.editor[0].value = "Changed"
        with self.assertRaises(EngineError):
            whatsapp.send(self.request)
        self.assertFalse(self.clicks)

    def test_physical_takeover(self):
        controller = SafetyController()
        controller.session = True
        controller._on_move(100, 100)
        controller._last_injected = True
        controller._on_move(300, 300)
        self.assertFalse(controller.paused)
        controller._last_injected = False
        controller._on_move(500, 500)
        self.assertTrue(controller.paused)

    def test_f12(self):
        controller = SafetyController()
        controller._on_kill_hotkey()
        self.assertTrue(controller.paused)


if __name__ == "__main__":
    unittest.main()
