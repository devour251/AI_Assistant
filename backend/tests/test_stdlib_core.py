from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from app.core.logging import redact_secrets
from app.db.sqlite_store import SQLiteStore


class StdlibBackendTests(unittest.TestCase):
    def test_secret_redaction(self) -> None:
        raw = "Authorization: Bearer supersecret123 ?token=abc999 AIzaSyAbcdefghijklmnopqrstuv"
        masked = redact_secrets(raw)
        self.assertNotIn("supersecret123", masked)
        self.assertNotIn("abc999", masked)
        self.assertNotIn("AIzaSy", masked)

    def test_sqlite_chat_and_settings_roundtrip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = SQLiteStore(Path(tmp) / "assistant.db")
            self.assertEqual(store.list_messages(), [])

            u = store.add_message("user", "Open settings")
            a = store.add_message("assistant", "Settings ready")
            msgs = store.list_messages()
            self.assertEqual(len(msgs), 2)
            self.assertEqual(msgs[0]["id"], u["id"])
            self.assertEqual(msgs[1]["content"], a["content"])

            settings = store.get_settings()
            self.assertFalse(settings["autostart"])
            updated = store.update_settings({"shortcut": "Ctrl+Alt+A", "autostart": True})
            self.assertEqual(updated["shortcut"], "Ctrl+Alt+A")
            self.assertTrue(updated["autostart"])

            store.clear_messages()
            self.assertEqual(store.list_messages(), [])


if __name__ == "__main__":
    unittest.main()
