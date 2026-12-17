from __future__ import annotations

import secrets
from fastapi import HTTPException, Request, WebSocket, status


def validate_origin(origin: str | None, allowed_origins: tuple[str, ...]) -> bool:
    if origin is None:
        # Non-browser native clients (Tauri sidecar probe, test harness) send no Origin header
        return True
    return origin in allowed_origins


def verify_token(provided: str | None, expected: str) -> bool:
    if not provided:
        return False
    return secrets.compare_digest(provided, expected)


def require_http_auth(request: Request) -> None:
    settings = request.app.state.settings
    origin = request.headers.get("origin")
    if not validate_origin(origin, settings.allowed_origins):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Origin is not permitted to access the local assistant service.",
        )

    auth_header = request.headers.get("authorization", "")
    token = ""
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()

    if not verify_token(token, settings.auth_token):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid local session token.",
        )


def verify_ws_auth(websocket: WebSocket) -> tuple[bool, int, str]:
    settings = websocket.app.state.settings
    origin = websocket.headers.get("origin")
    if not validate_origin(origin, settings.allowed_origins):
        return False, 1008, "Origin rejected"

    token = websocket.query_params.get("token")
    if not token:
        auth_header = websocket.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()

    if not verify_token(token, settings.auth_token):
        return False, 1008, "Unauthorized session token"

    return True, 1000, "ok"
