from __future__ import annotations

import re
from typing import Any

_SECRET_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(Bearer\s+)[A-Za-z0-9\-._~+/=]{8,}", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"([?&](?:token|key|api_key)=)[^&\s]+", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"\b(?:AIza[0-9A-Za-z\-_]{20,}|sk-(?:proj-|ant-)?[0-9A-Za-z\-_]{16,})\b"), "[REDACTED_KEY]"),
)

_SENSITIVE_FIELD_RE = re.compile(
    r"(dob|date\s*of\s*birth|phone|mobile|address|apaar|ifsc|income|aadhaar|pan|passport|ssn|account\s*number|card\s*number|credit\s*card|debit\s*card|cvv|otp|pin|password|passcode|secret|token|key)",
    re.IGNORECASE,
)


def redact_sensitive_text(text: str) -> str:
    out = text
    for pattern, repl in _SECRET_PATTERNS:
        out = pattern.sub(repl, out)
    return out


def sanitize_args_preview(args: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    hint = f"{args.get('label', '')} {args.get('fieldName', '')} {args.get('key', '')} {args.get('selector', '')}"
    sensitive_target = bool(_SENSITIVE_FIELD_RE.search(hint))

    for k, v in args.items():
        if k == "value" and sensitive_target and isinstance(v, str):
            out[k] = "[REDACTED]"
        elif _SENSITIVE_FIELD_RE.search(k) and isinstance(v, str) and k not in ("label", "fieldName"):
            out[k] = "[REDACTED]"
        elif isinstance(v, str):
            out[k] = redact_sensitive_text(v)
        else:
            out[k] = v
    return out
