from __future__ import annotations

import os
import secrets
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    host: str
    port: int
    auth_token: str
    allowed_origins: tuple[str, ...]
    data_dir: Path
    db_path: Path
    parent_pid: int | None


def load_settings() -> Settings:
    host = os.getenv("ASSISTANT_HOST", "127.0.0.1").strip() or "127.0.0.1"
    if host not in ("127.0.0.1", "localhost"):
        # Enforce local loopback only per NFR-1
        host = "127.0.0.1"

    port = int(os.getenv("ASSISTANT_PORT", "8765"))
    auth_token = os.getenv("ASSISTANT_AUTH_TOKEN", "").strip()
    if not auth_token:
        auth_token = secrets.token_hex(32)

    raw_origins = os.getenv(
        "ASSISTANT_ALLOWED_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000,tauri://localhost,http://tauri.localhost",
    )
    allowed_origins = tuple(o.strip() for o in raw_origins.split(",") if o.strip())

    default_data_dir = Path(os.getenv("LOCALAPPDATA", Path.home())) / "UniversalAIAssistant"
    data_dir = Path(os.getenv("ASSISTANT_DATA_DIR", str(default_data_dir)))
    data_dir.mkdir(parents=True, exist_ok=True)
    db_path = data_dir / "assistant.db"

    parent_pid_raw = os.getenv("ASSISTANT_PARENT_PID", "").strip()
    parent_pid = int(parent_pid_raw) if parent_pid_raw.isdigit() else None

    return Settings(
        host=host,
        port=port,
        auth_token=auth_token,
        allowed_origins=allowed_origins,
        data_dir=data_dir,
        db_path=db_path,
        parent_pid=parent_pid,
    )
