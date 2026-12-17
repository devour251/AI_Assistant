from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from typing import Any


@dataclass
class WakeWordMatchResult:
    detected: bool
    phraseConfigured: str
    commandText: str
    exactWakeOnly: bool

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def normalize_speech_text(value: str) -> str:
    cleaned = re.sub(r"[^\w\s]", " ", (value or "").lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def is_valid_wake_word_phrase(phrase: str) -> bool:
    cleaned = normalize_speech_text(phrase)
    return 3 <= len(cleaned) <= 40


def extract_wake_word_command(
    transcript: str, configured_phrase: str = "hey assistant"
) -> WakeWordMatchResult:
    norm_phrase = normalize_speech_text(configured_phrase or "hey assistant")
    norm_transcript = normalize_speech_text(transcript)

    if not norm_phrase or not norm_transcript:
        return WakeWordMatchResult(
            detected=False,
            phraseConfigured=norm_phrase or "hey assistant",
            commandText="",
            exactWakeOnly=False,
        )

    tokens = norm_phrase.split(" ")
    parts: list[str] = []
    for idx, tok in enumerate(tokens):
        escaped = re.escape(tok)
        if idx == 0 and tok == "hey":
            parts.append("(?:hey|hay)")
        else:
            parts.append(f"{escaped}s?")

    joined = r"\s+".join(parts)
    pattern = re.compile(rf"(?:^|\s){joined}(?:\s+(.*))?$", re.IGNORECASE)
    match = pattern.search(norm_transcript)
    if not match:
        return WakeWordMatchResult(
            detected=False,
            phraseConfigured=norm_phrase,
            commandText="",
            exactWakeOnly=False,
        )

    trailing = (match.group(1) or "").strip()
    return WakeWordMatchResult(
        detected=True,
        phraseConfigured=norm_phrase,
        commandText=trailing,
        exactWakeOnly=(len(trailing) == 0),
    )
