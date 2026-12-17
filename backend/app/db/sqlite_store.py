from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


DEFAULT_SETTINGS: dict[str, Any] = {
    "shortcut": "CommandOrControl+Shift+Space",
    "autostart": False,
    "alwaysOnTop": True,
    "backgroundPaused": False,
    "theme": "light",
    "aiProvider": "gemini",
    "aiModel": "gemini-4-hydrogen",
    "cloudAiConsentAccepted": False,
    "tokenBudget": 250000,
    "inputMode": "text",
    "voiceOutputEnabled": False,
    "micPermissionGranted": False,
    "voiceProvider": "local",
    "sttLanguage": "en-US",
    "speechRate": 1.0,
    "noiseSuppressionEnabled": True,
    "wakeWordEnabled": False,
    "wakeWordPhrase": "hey assistant",
}

DEFAULT_USAGE: dict[str, int] = {
    "requests": 0,
    "inputTokens": 0,
    "outputTokens": 0,
}


class SQLiteStore:
    def __init__(self, db_path: Path) -> None:
        self._db_path = db_path
        self._lock = threading.Lock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self._db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS chat_messages (
                    id TEXT PRIMARY KEY,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    provider TEXT,
                    model TEXT,
                    created_at TEXT NOT NULL
                )
                """
            )
            # Ensure existing Phase 1 tables get new columns cleanly
            cols = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(chat_messages)").fetchall()
            }
            if "provider" not in cols:
                conn.execute("ALTER TABLE chat_messages ADD COLUMN provider TEXT")
            if "model" not in cols:
                conn.execute("ALTER TABLE chat_messages ADD COLUMN model TEXT")

            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS app_settings (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL
                )
                """
            )
            for k, v in DEFAULT_SETTINGS.items():
                conn.execute(
                    "INSERT OR IGNORE INTO app_settings (key, value_json) VALUES (?, ?)",
                    (k, json.dumps(v)),
                )
            for k, v in DEFAULT_USAGE.items():
                conn.execute(
                    "INSERT OR IGNORE INTO app_settings (key, value_json) VALUES (?, ?)",
                    (f"usage_{k}", json.dumps(v)),
                )
            conn.commit()

    def list_messages(self, limit: int = 200) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT id, role, content, provider, model, created_at FROM chat_messages ORDER BY created_at ASC LIMIT ?",
                (limit,),
            ).fetchall()
            return [
                {
                    "id": row["id"],
                    "role": row["role"],
                    "content": row["content"],
                    "provider": row["provider"],
                    "model": row["model"],
                    "createdAt": row["created_at"],
                }
                for row in rows
            ]

    def add_message(
        self,
        role: str,
        content: str,
        provider: str | None = None,
        model: str | None = None,
    ) -> dict[str, Any]:
        msg_id = str(uuid.uuid4())
        created_at = datetime.now(timezone.utc).isoformat()
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO chat_messages (id, role, content, provider, model, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (msg_id, role, content, provider, model, created_at),
            )
            conn.commit()
        return {
            "id": msg_id,
            "role": role,
            "content": content,
            "provider": provider,
            "model": model,
            "createdAt": created_at,
        }

    def clear_messages(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM chat_messages")
            conn.commit()

    def get_settings(self) -> dict[str, Any]:
        result = dict(DEFAULT_SETTINGS)
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT key, value_json FROM app_settings").fetchall()
            for row in rows:
                if row["key"] in result:
                    result[row["key"]] = json.loads(row["value_json"])
        return result

    def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        allowed = {k: v for k, v in patch.items() if k in DEFAULT_SETTINGS and v is not None}
        with self._lock, self._connect() as conn:
            for key, value in allowed.items():
                conn.execute(
                    """
                    INSERT INTO app_settings (key, value_json) VALUES (?, ?)
                    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
                    """,
                    (key, json.dumps(value)),
                )
            conn.commit()
        return self.get_settings()

    def get_usage(self) -> dict[str, int]:
        usage = dict(DEFAULT_USAGE)
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT key, value_json FROM app_settings WHERE key LIKE 'usage_%'"
            ).fetchall()
            for row in rows:
                short_key = row["key"].removeprefix("usage_")
                if short_key in usage:
                    usage[short_key] = int(json.loads(row["value_json"]))
        return usage

    def record_usage(self, input_tokens: int, output_tokens: int) -> dict[str, int]:
        with self._lock, self._connect() as conn:
            current = {}
            rows = conn.execute(
                "SELECT key, value_json FROM app_settings WHERE key LIKE 'usage_%'"
            ).fetchall()
            for row in rows:
                current[row["key"]] = int(json.loads(row["value_json"]))

            next_vals = {
                "usage_requests": current.get("usage_requests", 0) + 1,
                "usage_inputTokens": current.get("usage_inputTokens", 0) + max(0, input_tokens),
                "usage_outputTokens": current.get("usage_outputTokens", 0) + max(0, output_tokens),
            }
            for k, v in next_vals.items():
                conn.execute(
                    """
                    INSERT INTO app_settings (key, value_json) VALUES (?, ?)
                    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
                    """,
                    (k, json.dumps(v)),
                )
            conn.commit()
        return self.get_usage()

    def reset_usage(self) -> dict[str, int]:
        with self._lock, self._connect() as conn:
            for k, v in DEFAULT_USAGE.items():
                conn.execute(
                    """
                    INSERT INTO app_settings (key, value_json) VALUES (?, ?)
                    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
                    """,
                    (f"usage_{k}", json.dumps(v)),
                )
            conn.commit()
        return self.get_usage()
