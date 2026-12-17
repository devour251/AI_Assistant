from __future__ import annotations

import os
import time
from fastapi import APIRouter, Depends, Request

from app.api.auth import require_http_auth

router = APIRouter()


@router.get("/health", dependencies=[Depends(require_http_auth)])
async def health_check(request: Request) -> dict:
    started_at: float = request.app.state.started_at
    store = request.app.state.store
    settings = store.get_settings()
    return {
        "status": "paused" if settings.get("backgroundPaused") else "ok",
        "service": "universal-ai-assistant-backend",
        "version": "0.7.0",
        "phase": 7,
        "pid": os.getpid(),
        "uptimeSeconds": round(time.monotonic() - started_at, 2),
        "backgroundPaused": bool(settings.get("backgroundPaused", False)),
    }
