from __future__ import annotations

import os
from datetime import datetime, timezone
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.api.auth import verify_ws_auth

router = APIRouter()


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    ok, code, reason = verify_ws_auth(websocket)
    if not ok:
        await websocket.close(code=code, reason=reason)
        return

    await websocket.accept()
    store = websocket.app.state.store
    ws_clients = getattr(websocket.app.state, "ws_clients", None)
    if ws_clients is not None:
        ws_clients.add(websocket)

    current_settings = store.get_settings()
    orchestrator = getattr(websocket.app.state, "orchestrator", None)
    active_task = orchestrator.get_current_task() if orchestrator else None

    await websocket.send_json(
        {
            "type": "task.state",
            "payload": {
                "state": "PAUSED"
                if current_settings.get("backgroundPaused")
                else (active_task.phase if active_task else "IDLE"),
                "pid": os.getpid(),
                "timestamp": datetime.now(timezone.utc).isoformat(),
            },
        }
    )
    if active_task:
        await websocket.send_json({"type": "task.updated", "payload": {"task": active_task.to_dict()}})

    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type")
            if msg_type == "ping":
                await websocket.send_json(
                    {
                        "type": "pong",
                        "payload": {
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                            "echo": data.get("payload"),
                        },
                    }
                )
            elif msg_type == "background.pause":
                paused = bool(data.get("payload", {}).get("paused", False))
                updated = store.update_settings({"backgroundPaused": paused})
                await websocket.send_json(
                    {
                        "type": "task.state",
                        "payload": {
                            "state": "PAUSED" if updated.get("backgroundPaused") else "IDLE",
                            "backgroundPaused": updated.get("backgroundPaused"),
                        },
                    }
                )
            elif msg_type == "stop" and orchestrator:
                task_id = (data.get("payload") or {}).get("taskId")
                _stopped, task = orchestrator.stop_task(task_id)
                await websocket.send_json(
                    {
                        "type": "task.updated",
                        "payload": {"task": task.to_dict() if task else None},
                    }
                )
            else:
                await websocket.send_json(
                    {
                        "type": "error",
                        "payload": {
                            "code": "unsupported_event",
                            "message": f"Unsupported WebSocket message type: {msg_type}",
                        },
                    }
                )
    except WebSocketDisconnect:
        return
    finally:
        if ws_clients is not None:
            ws_clients.discard(websocket)
