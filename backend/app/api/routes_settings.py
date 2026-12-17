from __future__ import annotations

from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.api.auth import require_http_auth

router = APIRouter(prefix="/api/settings", dependencies=[Depends(require_http_auth)])


class UpdateSettingsRequest(BaseModel):
    shortcut: str | None = Field(default=None, min_length=3, max_length=64)
    autostart: bool | None = None
    alwaysOnTop: bool | None = None
    backgroundPaused: bool | None = None
    theme: Literal["light", "dark"] | None = None
    aiProvider: Literal["gemini", "openai", "anthropic", "mock"] | None = None
    aiModel: str | None = Field(default=None, min_length=1, max_length=120)
    cloudAiConsentAccepted: bool | None = None
    tokenBudget: int | None = Field(default=None, ge=0)
    inputMode: Literal["text", "voice"] | None = None
    voiceOutputEnabled: bool | None = None
    micPermissionGranted: bool | None = None
    voiceProvider: Literal["local", "gemini", "mock"] | None = None
    sttLanguage: str | None = Field(default=None, min_length=2, max_length=20)
    speechRate: float | None = Field(default=None, ge=0.5, le=2.0)
    noiseSuppressionEnabled: bool | None = None
    wakeWordEnabled: bool | None = None
    wakeWordPhrase: str | None = Field(default=None, min_length=3, max_length=40)


@router.get("")
async def get_settings(request: Request) -> dict:
    store = request.app.state.store
    return {"settings": store.get_settings()}


@router.patch("")
async def update_settings(request: Request, body: UpdateSettingsRequest) -> dict:
    store = request.app.state.store
    registry = request.app.state.llm_registry
    patch = body.model_dump(exclude_none=True)

    if "aiProvider" in patch:
        provider = registry.get(patch["aiProvider"])
        if not provider:
            raise HTTPException(status_code=400, detail="Unsupported AI provider.")
        if "aiModel" not in patch:
            patch["aiModel"] = provider.info.default_model

    if patch.get("micPermissionGranted") is False:
        patch["wakeWordEnabled"] = False
    elif patch.get("wakeWordEnabled") is True:
        current = store.get_settings()
        mic_ok = patch.get("micPermissionGranted", current.get("micPermissionGranted", False))
        if not mic_ok:
            patch["wakeWordEnabled"] = False

    if "wakeWordPhrase" in patch:
        patch["wakeWordPhrase"] = patch["wakeWordPhrase"].strip().lower()

    updated = store.update_settings(patch)
    return {"settings": updated}
