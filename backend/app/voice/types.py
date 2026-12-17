from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Literal

VoiceProviderId = Literal["local", "gemini", "mock"]


@dataclass
class VoiceProviderInfo:
    id: VoiceProviderId
    displayName: str
    description: str
    isLocal: bool
    supportsStt: bool
    supportsTts: bool
    configured: bool
    envVarName: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class AudioSignalMetrics:
    durationMs: int
    rms: float
    peak: float
    snrDb: float
    clippedRatio: float
    sampleRate: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class AudioSignalEvaluation:
    valid: bool
    isSilent: bool
    isNoisy: bool
    isClipped: bool
    metrics: AudioSignalMetrics | None = None
    reasonCode: str | None = None
    message: str | None = None


@dataclass
class SttRequest:
    audioBase64: str | None = None
    mimeType: str = "audio/wav"
    clientTranscript: str | None = None
    confidence: float | None = None
    language: str = "en-US"
    noiseSuppressionEnabled: bool = True
    simulatedScenario: str | None = None


@dataclass
class SttResult:
    ok: bool
    transcript: str
    confidence: float
    lowConfidence: bool
    noiseDetected: bool
    engine: str
    providerId: VoiceProviderId
    durationMs: int
    signalMetrics: AudioSignalMetrics | None = None
    errorCode: str | None = None
    message: str | None = None

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        return data


@dataclass
class TtsRequest:
    text: str
    language: str = "en-US"
    speechRate: float = 1.0
    voice: str | None = None


@dataclass
class TtsResult:
    ok: bool
    text: str
    speechText: str
    audioBase64: str | None
    mimeType: str
    engine: str
    providerId: VoiceProviderId
    useLocalTts: bool
    errorCode: str | None = None
    message: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class VoiceEngineError(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        provider: VoiceProviderId = "local",
        status_code: int = 400,
        retryable: bool = True,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.provider = provider
        self.status_code = status_code
        self.retryable = retryable
