from __future__ import annotations

import base64
import io
import math
import re
import struct
import wave
from typing import Any

from .types import AudioSignalEvaluation, AudioSignalMetrics

_INAUDIBLE_PATTERNS = [
    re.compile(r"^\[?(inaudible|noise|background noise|static|silence|blank_audio|music)\]?$", re.IGNORECASE),
    re.compile(r"^(uh+|um+|hmm+|mm+|ah+|er+)$", re.IGNORECASE),
    re.compile(r"^[^a-zA-Z0-9\u0900-\u097F\u0C80-\u0CFF]+$"),
]


def create_synthetic_tone_wav(
    duration_ms: int = 450,
    freq_hz: float = 440.0,
    amplitude: float = 0.25,
    sample_rate: int = 16000,
) -> bytes:
    total_samples = max(160, round((duration_ms / 1000.0) * sample_rate))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for i in range(total_samples):
            env = min(1.0, i / 160.0, (total_samples - i) / 160.0)
            val = math.sin((2.0 * math.pi * freq_hz * i) / sample_rate) * amplitude * env
            int_sample = max(-32768, min(32767, round(val * 32767)))
            frames.extend(struct.pack("<h", int_sample))
        wf.writeframes(bytes(frames))
    return buf.getvalue()


def _parse_wav_samples(raw_bytes: bytes) -> tuple[int, list[float], int] | None:
    try:
        with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
            channels = max(1, wf.getnchannels())
            sampwidth = wf.getsampwidth()
            sample_rate = max(8000, wf.getframerate())
            nframes = wf.getnframes()
            if sampwidth != 2 or nframes <= 0:
                return None
            frames = wf.readframes(nframes)
    except Exception:
        return None

    total_ints = len(frames) // 2
    unpacked = struct.unpack(f"<{total_ints}h", frames[: total_ints * 2])
    samples: list[float] = []
    step = channels
    for i in range(0, len(unpacked) - (channels - 1), step):
        mono = sum(unpacked[i + ch] for ch in range(channels)) / (channels * 32768.0)
        samples.append(mono)
    duration_ms = round((len(samples) / sample_rate) * 1000)
    return sample_rate, samples, duration_ms


def analyze_wav_signal(
    raw_bytes: bytes, noise_suppression_enabled: bool = True
) -> AudioSignalEvaluation:
    parsed = _parse_wav_samples(raw_bytes)
    if not parsed:
        return AudioSignalEvaluation(
            valid=False,
            isSilent=False,
            isNoisy=False,
            isClipped=False,
            metrics=None,
            reasonCode="invalid_audio",
            message="WAV audio header was invalid or unsupported (expected 16-bit PCM).",
        )

    sample_rate, samples, duration_ms = parsed
    total = len(samples)
    sum_sq = 0.0
    diff_sum_sq = 0.0
    peak = 0.0
    clipped = 0

    for idx, s in enumerate(samples):
        a = abs(s)
        sum_sq += s * s
        if idx > 0:
            d = s - samples[idx - 1]
            diff_sum_sq += d * d
        if a > peak:
            peak = a
        if a >= 0.985:
            clipped += 1

    rms = math.sqrt(sum_sq / total)
    diff_rms = math.sqrt(diff_sum_sq / max(1, total - 1))
    hf_noise_ratio = (diff_rms / rms) if rms > 0.0001 else 0.0
    clipped_ratio = clipped / total

    frame_len = max(80, round(sample_rate * 0.02))
    frame_rms: list[float] = []
    for start in range(0, total, frame_len):
        end = min(total, start + frame_len)
        f_sum = sum(samples[j] * samples[j] for j in range(start, end))
        frame_rms.append(math.sqrt(f_sum / max(1, end - start)))

    sorted_frames = sorted(frame_rms)
    noise_floor = sorted_frames[max(0, int(len(sorted_frames) * 0.2))] or 0.0001
    active_level = sorted_frames[max(0, int(len(sorted_frames) * 0.85))] or rms
    snr_db = (
        20.0 * math.log10(max(active_level, 0.0001) / noise_floor)
        if noise_floor > 0.00001
        else 40.0
    )

    metrics = AudioSignalMetrics(
        durationMs=duration_ms,
        rms=round(rms, 4),
        peak=round(peak, 4),
        snrDb=round(snr_db, 2),
        clippedRatio=round(clipped_ratio, 4),
        sampleRate=sample_rate,
    )

    if duration_ms < 150 or rms < 0.008:
        return AudioSignalEvaluation(
            valid=False,
            isSilent=True,
            isNoisy=False,
            isClipped=False,
            metrics=metrics,
            reasonCode="no_speech",
            message="No clear speech was detected. Move closer to your microphone or type your message.",
        )

    is_clipped = clipped_ratio > 0.15
    is_noisy = noise_suppression_enabled and (
        is_clipped or (noise_floor > 0.06 and snr_db < 4.5 and hf_noise_ratio > 0.95)
    )
    if is_noisy:
        return AudioSignalEvaluation(
            valid=False,
            isSilent=False,
            isNoisy=True,
            isClipped=is_clipped,
            metrics=metrics,
            reasonCode="background_noise",
            message=(
                "Microphone input was distorted or too loud. Lower your mic gain and try again."
                if is_clipped
                else "Strong background noise masked your voice. Try moving to a quieter spot or typing instead."
            ),
        )

    return AudioSignalEvaluation(
        valid=True,
        isSilent=False,
        isNoisy=False,
        isClipped=False,
        metrics=metrics,
    )


def evaluate_audio_payload(
    audio_base64: str | None,
    mime_type: str = "audio/wav",
    noise_suppression_enabled: bool = True,
) -> AudioSignalEvaluation:
    if not audio_base64 or not audio_base64.strip():
        return AudioSignalEvaluation(
            valid=False,
            isSilent=True,
            isNoisy=False,
            isClipped=False,
            reasonCode="invalid_audio",
            message="Audio recording was empty. Hold the mic button and speak clearly.",
        )

    cleaned = audio_base64.split(",")[-1].strip()
    try:
        raw_bytes = base64.b64decode(cleaned, validate=True)
    except Exception:
        return AudioSignalEvaluation(
            valid=False,
            isSilent=False,
            isNoisy=False,
            isClipped=False,
            reasonCode="invalid_audio",
            message="Audio clip could not be decoded.",
        )

    if len(raw_bytes) < 64:
        return AudioSignalEvaluation(
            valid=False,
            isSilent=True,
            isNoisy=False,
            isClipped=False,
            reasonCode="no_speech",
            message="Recording was too short to hear. Hold Speak a little longer.",
        )

    if "wav" in mime_type or raw_bytes[:4] == b"RIFF":
        return analyze_wav_signal(raw_bytes, noise_suppression_enabled)

    return AudioSignalEvaluation(
        valid=True,
        isSilent=False,
        isNoisy=False,
        isClipped=False,
    )


def evaluate_transcript_quality(
    raw_transcript: str,
    confidence: float = 0.9,
    noise_suppression_enabled: bool = True,
) -> dict[str, Any]:
    cleaned = re.sub(r"\s+", " ", raw_transcript or "").strip()
    if not cleaned:
        return {
            "accepted": False,
            "cleanedTranscript": "",
            "lowConfidence": True,
            "errorCode": "no_speech",
            "message": "I could not catch what you said. Please try speaking again or type your message.",
        }

    stripped_for_pattern = cleaned.strip(".,!? ")
    for pattern in _INAUDIBLE_PATTERNS:
        if pattern.match(cleaned) or pattern.match(stripped_for_pattern):
            return {
                "accepted": False,
                "cleanedTranscript": cleaned,
                "lowConfidence": True,
                "errorCode": "unclear_speech",
                "message": "Your speech was unclear or sounded like background noise. Please try again.",
            }

    threshold = 0.42 if noise_suppression_enabled else 0.30
    if confidence < threshold:
        return {
            "accepted": False,
            "cleanedTranscript": cleaned,
            "lowConfidence": True,
            "errorCode": "unclear_speech",
            "message": "Background noise made your voice hard to understand. Please repeat clearly or switch to typing.",
        }

    return {
        "accepted": True,
        "cleanedTranscript": cleaned,
        "lowConfidence": False,
    }


def strip_markdown_for_speech(text: str) -> str:
    s = re.sub(r"```[\s\S]*?```", " Code snippet omitted. ", text or "")
    s = re.sub(r"`([^`]+)`", r"\1", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
    s = re.sub(r"[*_~>#]+", "", s)
    s = re.sub(r"\s+([!?,.;:])", r"\1", s)
    return re.sub(r"\s+", " ", s).strip()
