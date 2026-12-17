from __future__ import annotations

import logging
import re

_REDACT_PATTERNS = (
    re.compile(r"(Bearer\s+)[A-Za-z0-9\-._~+/=]+", re.IGNORECASE),
    re.compile(r"([?&]token=)[^&\s]+", re.IGNORECASE),
    re.compile(r"\b(?:AIza[0-9A-Za-z\-_]{20,}|sk-[0-9A-Za-z]{16,})\b"),
)


def redact_secrets(text: str) -> str:
    masked = text
    for pattern in _REDACT_PATTERNS:
        if pattern.groups >= 1:
            masked = pattern.sub(r"\1[REDACTED]", masked)
        else:
            masked = pattern.sub("[REDACTED]", masked)
    return masked


class RedactingFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact_secrets(record.msg)
        if record.args:
            record.args = tuple(
                redact_secrets(arg) if isinstance(arg, str) else arg
                for arg in record.args
            )
        return True


def configure_logging() -> logging.Logger:
    logger = logging.getLogger("assistant")
    if not logger.handlers:
        handler = logging.StreamHandler()
        formatter = logging.Formatter(
            "%(asctime)s [%(levelname)s] %(name)s: %(message)s"
        )
        handler.setFormatter(formatter)
        handler.addFilter(RedactingFilter())
        logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    return logger
