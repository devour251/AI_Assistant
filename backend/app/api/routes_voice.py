from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.api.auth import require_http_auth
from app.voice.types import SttRequest, TtsRequest, VoiceEngineError
from app.voice.wake_word import extract_wake_word_command

router = APIRouter(prefix="/api/voice", dependencies=[Depends(require_http_auth)])


class TranscribeRequest(BaseModel):
    audioBase64: str | None = None
    mimeType: str = "audio/wav"
    clientTranscript: str | None = None
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    language: str = "en-US"
    simulatedScenario: str | None = None
    providerId: str | None = None


class SpeakRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2500)
    language: str = "en-US"
    speechRate: float = Field(default=1.0, ge=0.5, le=2.0)
    voice: str | None = None
    providerId: str | None = None


@router.get("/providers")
async def list_voice_providers(request: Request) -> dict:
    registry = request.app.state.voice_registry
    return {"providers": registry.list_info()}


@router.post("/transcribe")
async def transcribe_voice(request: Request, body: TranscribeRequest) -> JSONResponse:
    store = request.app.state.store
    registry = request.app.state.voice_registry
    settings = store.get_settings()

    if settings.get("backgroundPaused"):
        return JSONResponse(
            status_code=409,
            content={
                "error": {
                    "code": "background_paused",
                    "message": "Background assistant is paused. Resume it before using voice input.",
                }
            },
        )

    if not settings.get("micPermissionGranted"):
        return JSONResponse(
            status_code=403,
            content={
                "error": {
                    "code": "mic_permission_required",
                    "message": "Microphone access is turned off. Grant microphone permission in Voice Settings or the mic bar before speaking.",
                }
            },
        )

    chosen_id = body.providerId or settings.get("voiceProvider", "local")
    engine = registry.get(chosen_id) or registry.get("local")
    try:
        result = engine.transcribe(
            SttRequest(
                audioBase64=body.audioBase64,
                mimeType=body.mimeType,
                clientTranscript=body.clientTranscript,
                confidence=body.confidence,
                language=body.language or settings.get("sttLanguage", "en-US"),
                noiseSuppressionEnabled=bool(settings.get("noiseSuppressionEnabled", True)),
                simulatedScenario=body.simulatedScenario,
            )
        )
        return JSONResponse(status_code=200, content={"result": result.to_dict()})
    except VoiceEngineError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": {
                    "code": exc.code,
                    "message": exc.message,
                    "retryable": exc.retryable,
                }
            },
        )


@router.post("/speak")
async def speak_text(request: Request, body: SpeakRequest) -> JSONResponse:
    store = request.app.state.store
    registry = request.app.state.voice_registry
    settings = store.get_settings()
    chosen_id = body.providerId or settings.get("voiceProvider", "local")
    engine = registry.get(chosen_id) or registry.get("local")

    try:
        result = engine.synthesize(
            TtsRequest(
                text=body.text,
                language=body.language or settings.get("sttLanguage", "en-US"),
                speechRate=body.speechRate or float(settings.get("speechRate", 1.0)),
                voice=body.voice,
            )
        )
        return JSONResponse(status_code=200, content={"result": result.to_dict()})
    except VoiceEngineError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": {
                    "code": exc.code,
                    "message": exc.message,
                    "retryable": exc.retryable,
                }
            },
        )


class WakeWordEvaluateRequest(BaseModel):
    transcript: str = ""


@router.post("/wake-word/evaluate")
async def evaluate_wake_word(request: Request, body: WakeWordEvaluateRequest) -> JSONResponse:
    store = request.app.state.store
    settings = store.get_settings()

    if settings.get("backgroundPaused"):
        return JSONResponse(
            status_code=409,
            content={
                "error": {
                    "code": "background_paused",
                    "message": "Background assistant is paused. Wake word detection is paused.",
                }
            },
        )
    if not settings.get("micPermissionGranted") or not settings.get("wakeWordEnabled"):
        return JSONResponse(
            status_code=403,
            content={
                "error": {
                    "code": "wake_word_disabled",
                    "message": "Wake-word activation is turned off or microphone permission is not granted.",
                }
            },
        )

    match = extract_wake_word_command(
        body.transcript,
        settings.get("wakeWordPhrase", "hey assistant"),
    )
    return JSONResponse(status_code=200, content={"result": match.to_dict()})

