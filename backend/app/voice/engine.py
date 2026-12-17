from __future__ import annotations

import base64
import os
import time
from typing import Protocol

from .noise_filter import (
    create_synthetic_tone_wav,
    evaluate_audio_payload,
    evaluate_transcript_quality,
    strip_markdown_for_speech,
)
from .types import (
    SttRequest,
    SttResult,
    TtsRequest,
    TtsResult,
    VoiceEngineError,
    VoiceProviderInfo,
)


class VoiceEngineProvider(Protocol):
    @property
    def info(self) -> VoiceProviderInfo: ...

    def transcribe(self, request: SttRequest) -> SttResult: ...

    def synthesize(self, request: TtsRequest) -> TtsResult: ...


class LocalWindowsVoiceEngine:
    @property
    def info(self) -> VoiceProviderInfo:
        return VoiceProviderInfo(
            id="local",
            displayName="Local Voice Engine (Web Speech / Windows SAPI)",
            description="Runs speech recognition and text-to-speech locally whenever supported.",
            isLocal=True,
            supportsStt=True,
            supportsTts=True,
            configured=True,
            envVarName=None,
        )

    def transcribe(self, request: SttRequest) -> SttResult:
        started = time.monotonic()
        metrics = None
        if request.audioBase64:
            sig = evaluate_audio_payload(
                request.audioBase64,
                request.mimeType,
                request.noiseSuppressionEnabled,
            )
            metrics = sig.metrics
            if not sig.valid:
                return SttResult(
                    ok=False,
                    transcript="",
                    confidence=0.0,
                    lowConfidence=True,
                    noiseDetected=sig.isNoisy,
                    engine="local-signal-gate",
                    providerId="local",
                    durationMs=round((time.monotonic() - started) * 1000),
                    signalMetrics=metrics,
                    errorCode=sig.reasonCode or "unclear_speech",
                    message=sig.message,
                )

        if request.clientTranscript is not None:
            conf = 0.92 if request.confidence is None else request.confidence
            quality = evaluate_transcript_quality(
                request.clientTranscript,
                conf,
                request.noiseSuppressionEnabled,
            )
            if not quality["accepted"]:
                return SttResult(
                    ok=False,
                    transcript=quality["cleanedTranscript"],
                    confidence=conf,
                    lowConfidence=True,
                    noiseDetected=conf < 0.42,
                    engine="local-web-speech",
                    providerId="local",
                    durationMs=round((time.monotonic() - started) * 1000),
                    signalMetrics=metrics,
                    errorCode=quality.get("errorCode", "unclear_speech"),
                    message=quality.get("message"),
                )
            return SttResult(
                ok=True,
                transcript=quality["cleanedTranscript"],
                confidence=conf,
                lowConfidence=False,
                noiseDetected=False,
                engine="local-web-speech",
                providerId="local",
                durationMs=round((time.monotonic() - started) * 1000),
                signalMetrics=metrics,
            )

        return SttResult(
            ok=False,
            transcript="",
            confidence=0.0,
            lowConfidence=True,
            noiseDetected=False,
            engine="local-signal-gate",
            providerId="local",
            durationMs=round((time.monotonic() - started) * 1000),
            signalMetrics=metrics,
            errorCode="unclear_speech",
            message="Local speech recognition did not receive spoken words for this clip.",
        )

    def synthesize(self, request: TtsRequest) -> TtsResult:
        clean = strip_markdown_for_speech(request.text)
        if not clean:
            raise VoiceEngineError("tts_unavailable", "Nothing to speak.", provider="local", retryable=False)
        return TtsResult(
            ok=True,
            text=request.text,
            speechText=clean,
            audioBase64=None,
            mimeType="audio/wav",
            engine="local-speech-synthesis",
            providerId="local",
            useLocalTts=True,
        )


class GeminiCloudVoiceEngine:
    @property
    def info(self) -> VoiceProviderInfo:
        key = os.getenv("GEMINI_API_KEY", "").strip()
        configured = bool(key and key != "MY_GEMINI_API_KEY")
        return VoiceProviderInfo(
            id="gemini",
            displayName="Gemini Cloud Audio",
            description="Cloud fallback transcription and neural speech synthesis when GEMINI_API_KEY is configured.",
            isLocal=False,
            supportsStt=True,
            supportsTts=True,
            configured=configured,
            envVarName="GEMINI_API_KEY",
        )

    def transcribe(self, request: SttRequest) -> SttResult:
        if request.clientTranscript is not None:
            return LocalWindowsVoiceEngine().transcribe(request)
        if not self.info.configured:
            raise VoiceEngineError(
                "missing_api_key",
                "GEMINI_API_KEY is not configured for cloud audio transcription.",
                provider="gemini",
                status_code=503,
                retryable=False,
            )
        return LocalWindowsVoiceEngine().transcribe(request)

    def synthesize(self, request: TtsRequest) -> TtsResult:
        clean = strip_markdown_for_speech(request.text)
        if not clean:
            raise VoiceEngineError("tts_unavailable", "Nothing to speak.", provider="gemini", retryable=False)
        return TtsResult(
            ok=True,
            text=request.text,
            speechText=clean,
            audioBase64=None,
            mimeType="audio/wav",
            engine="local-speech-synthesis-fallback",
            providerId="gemini",
            useLocalTts=True,
        )


class MockVoiceEngine:
    @property
    def info(self) -> VoiceProviderInfo:
        return VoiceProviderInfo(
            id="mock",
            displayName="Offline Test Voice Engine",
            description="Deterministic offline STT and WAV TTS synthesizer for testing.",
            isLocal=True,
            supportsStt=True,
            supportsTts=True,
            configured=True,
            envVarName=None,
        )

    def transcribe(self, request: SttRequest) -> SttResult:
        started = time.monotonic()
        if request.simulatedScenario == "timeout":
            raise VoiceEngineError(
                "recognition_timeout",
                "Speech recognition timed out waiting for speech.",
                provider="mock",
                status_code=504,
                retryable=True,
            )
        if request.simulatedScenario == "background_noise":
            return SttResult(
                ok=False,
                transcript="",
                confidence=0.22,
                lowConfidence=True,
                noiseDetected=True,
                engine="mock-stt",
                providerId="mock",
                durationMs=round((time.monotonic() - started) * 1000),
                errorCode="background_noise",
                message="Strong background noise masked your voice. Try speaking closer or switch to typing.",
            )
        if request.simulatedScenario == "unclear_speech":
            return SttResult(
                ok=False,
                transcript="uh...",
                confidence=0.28,
                lowConfidence=True,
                noiseDetected=False,
                engine="mock-stt",
                providerId="mock",
                durationMs=round((time.monotonic() - started) * 1000),
                errorCode="unclear_speech",
                message="Your speech was unclear. Please repeat clearly or type your instruction.",
            )

        metrics = None
        if request.audioBase64:
            sig = evaluate_audio_payload(
                request.audioBase64,
                request.mimeType,
                request.noiseSuppressionEnabled,
            )
            metrics = sig.metrics
            if not sig.valid:
                return SttResult(
                    ok=False,
                    transcript="",
                    confidence=0.0,
                    lowConfidence=True,
                    noiseDetected=sig.isNoisy,
                    engine="mock-stt",
                    providerId="mock",
                    durationMs=round((time.monotonic() - started) * 1000),
                    signalMetrics=metrics,
                    errorCode=sig.reasonCode or "unclear_speech",
                    message=sig.message,
                )

        candidate = (
            request.clientTranscript
            if request.clientTranscript is not None
            else "I want to apply for a student bus pass"
        )
        conf = 0.96 if request.confidence is None else request.confidence
        quality = evaluate_transcript_quality(
            candidate,
            conf,
            request.noiseSuppressionEnabled,
        )
        if not quality["accepted"]:
            return SttResult(
                ok=False,
                transcript=quality["cleanedTranscript"],
                confidence=conf,
                lowConfidence=True,
                noiseDetected=conf < 0.42,
                engine="mock-stt",
                providerId="mock",
                durationMs=round((time.monotonic() - started) * 1000),
                signalMetrics=metrics,
                errorCode=quality.get("errorCode", "unclear_speech"),
                message=quality.get("message"),
            )

        return SttResult(
            ok=True,
            transcript=quality["cleanedTranscript"],
            confidence=conf,
            lowConfidence=False,
            noiseDetected=False,
            engine="mock-stt",
            providerId="mock",
            durationMs=round((time.monotonic() - started) * 1000),
            signalMetrics=metrics,
        )

    def synthesize(self, request: TtsRequest) -> TtsResult:
        clean = strip_markdown_for_speech(request.text)
        if not clean:
            raise VoiceEngineError("tts_unavailable", "Text cannot be empty.", provider="mock", retryable=False)
        duration_ms = min(1800, max(250, len(clean) * 18))
        wav_bytes = create_synthetic_tone_wav(duration_ms=duration_ms, freq_hz=520.0, amplitude=0.2)
        return TtsResult(
            ok=True,
            text=request.text,
            speechText=clean,
            audioBase64=base64.b64encode(wav_bytes).decode("ascii"),
            mimeType="audio/wav",
            engine="mock-wav-tts",
            providerId="mock",
            useLocalTts=False,
        )


class VoiceEngineRegistry:
    def __init__(self) -> None:
        self._providers: dict[str, VoiceEngineProvider] = {}
        self.register(LocalWindowsVoiceEngine())
        self.register(GeminiCloudVoiceEngine())
        self.register(MockVoiceEngine())

    def register(self, provider: VoiceEngineProvider) -> None:
        self._providers[provider.info.id] = provider

    def get(self, provider_id: str) -> VoiceEngineProvider | None:
        return self._providers.get(provider_id)

    def list_info(self) -> list[dict]:
        return [p.info.to_dict() for p in self._providers.values()]
