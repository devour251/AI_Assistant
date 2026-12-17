from __future__ import annotations

from pathlib import Path
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def _make_client(tmp_path: Path) -> tuple[TestClient, str]:
    token = "test-session-token-123456"
    settings = Settings(
        host="127.0.0.1",
        port=8765,
        auth_token=token,
        allowed_origins=("http://localhost:3000", "tauri://localhost"),
        data_dir=tmp_path,
        db_path=tmp_path / "test.db",
        parent_pid=None,
    )
    app = create_app(settings)
    return TestClient(app), token


def test_health_requires_token(tmp_path: Path) -> None:
    client, token = _make_client(tmp_path)
    assert client.get("/health").status_code == 401
    assert client.get("/health", headers={"Authorization": "Bearer wrong"}).status_code == 401
    ok = client.get("/health", headers={"Authorization": f"Bearer {token}"})
    assert ok.status_code == 200
    assert ok.json()["status"] == "ok"


def test_origin_rejected_for_unknown_site(tmp_path: Path) -> None:
    client, token = _make_client(tmp_path)
    res = client.get(
        "/health",
        headers={
            "Authorization": f"Bearer {token}",
            "Origin": "https://evil.example.com",
        },
    )
    assert res.status_code == 403


def test_websocket_auth_and_ping(tmp_path: Path) -> None:
    client, token = _make_client(tmp_path)
    with client.websocket_connect(f"/ws?token={token}") as ws:
        initial = ws.receive_json()
        assert initial["type"] == "task.state"
        ws.send_json({"type": "ping", "payload": "hello"})
        pong = ws.receive_json()
        assert pong["type"] == "pong"
        assert pong["payload"]["echo"] == "hello"


def test_chat_history_persistence(tmp_path: Path) -> None:
    client, token = _make_client(tmp_path)
    headers = {"Authorization": f"Bearer {token}", "Origin": "http://localhost:3000"}
    post_res = client.post("/api/chat/messages", json={"content": "Hello assistant"}, headers=headers)
    assert post_res.status_code == 200
    list_res = client.get("/api/chat/messages", headers=headers)
    assert list_res.status_code == 200
    messages = list_res.json()["messages"]
    assert len(messages) == 2
    assert messages[0]["role"] == "user"
    assert messages[1]["role"] == "assistant"
