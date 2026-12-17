from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from app.forms.explainer import describe_pattern_rule


@dataclass
class FieldValidationResult:
    valid: bool
    normalized_value: str
    error_message: str | None = None


def _match_option(options: list[dict[str, str]], raw_input: str) -> dict[str, str] | None:
    lower = raw_input.strip().lower()
    if not lower:
        return None
    for o in options:
        if o.get("value", "") != "" and (
            o.get("value", "").lower() == lower or o.get("label", "").strip().lower() == lower
        ):
            return o
    for o in options:
        if o.get("value", "") != "" and lower in o.get("label", "").strip().lower():
            return o
    return None


def validate_value_for_field(field: dict[str, Any], raw_answer: str) -> FieldValidationResult:
    trimmed = raw_answer.strip()
    control_type = str(field.get("controlType") or "")
    label = re.sub(r"\s*\*\s*$", "", str(field.get("label") or "Field")).strip()
    required = bool(field.get("required"))

    if control_type == "checkbox":
        lower = trimmed.lower()
        if lower in ("yes", "true", "1", "agree", "confirm", "checked", "check", "ok"):
            return FieldValidationResult(valid=True, normalized_value="true")
        if lower in ("no", "false", "0", "uncheck"):
            if required:
                return FieldValidationResult(
                    valid=False,
                    normalized_value=trimmed,
                    error_message=f'"{label}" is required to continue. Reply "Yes" to confirm.',
                )
            return FieldValidationResult(valid=True, normalized_value="false")
        return FieldValidationResult(
            valid=False,
            normalized_value=trimmed,
            error_message='Please reply "Yes" to confirm this checkbox or "No" to decline.',
        )

    if control_type == "radio":
        return FieldValidationResult(valid=True, normalized_value=trimmed)

    if not trimmed:
        if required:
            return FieldValidationResult(valid=False, normalized_value="", error_message=f'"{label}" cannot be empty.')
        return FieldValidationResult(valid=True, normalized_value="")

    options = field.get("options") or []
    if options:
        matched = _match_option(options, trimmed)
        if not matched:
            valid_labels = ", ".join(o.get("label", "") for o in options if o.get("value", "") != "")
            return FieldValidationResult(
                valid=False,
                normalized_value=trimmed,
                error_message=f'"{trimmed}" does not match any option for "{label}". Please choose one of: {valid_labels}.',
            )
        return FieldValidationResult(valid=True, normalized_value=matched.get("label", trimmed))

    if control_type == "email" and not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", trimmed):
        return FieldValidationResult(
            valid=False,
            normalized_value=trimmed,
            error_message="Please enter a valid email address (for example, name@college.edu).",
        )

    if control_type == "date" and not re.match(r"^\d{4}-\d{2}-\d{2}$", trimmed):
        return FieldValidationResult(
            valid=False,
            normalized_value=trimmed,
            error_message="Please enter the date in YYYY-MM-DD format (for example, 2004-08-15).",
        )

    max_len = field.get("maxLength")
    if isinstance(max_len, int) and max_len > 0 and len(trimmed) > max_len:
        return FieldValidationResult(
            valid=False,
            normalized_value=trimmed,
            error_message=f"Input is too long ({len(trimmed)} characters; maximum allowed is {max_len}).",
        )

    pattern = field.get("pattern")
    if isinstance(pattern, str) and pattern:
        try:
            if not re.match(rf"^(?:{pattern})$", trimmed):
                hint = describe_pattern_rule(field) or f"Value does not match required format ({field.get('placeholder') or pattern})."
                return FieldValidationResult(valid=False, normalized_value=trimmed, error_message=hint)
        except re.error:
            pass

    return FieldValidationResult(valid=True, normalized_value=trimmed)


def validate_current_page_snapshot(snapshot: dict[str, Any]) -> tuple[bool, list[str]]:
    issues: list[str] = []
    for alert in snapshot.get("validationAlerts") or []:
        if isinstance(alert, str) and alert.strip():
            issues.append(alert.strip())

    for f in snapshot.get("fields") or []:
        if not isinstance(f, dict) or not f.get("visible") or f.get("disabled"):
            continue
        label = re.sub(r"\s*\*\s*$", "", str(f.get("label") or "Field")).strip()
        val_msg = f.get("validationMessage")
        if isinstance(val_msg, str) and val_msg.strip():
            issues.append(f"{label}: {val_msg.strip()}")
        if f.get("required"):
            ct = f.get("controlType")
            cat = f.get("category")
            if ct == "checkbox" and not f.get("checked"):
                issues.append(f"{label} must be confirmed.")
            elif cat == "dropdown" and not f.get("currentValue") and (
                not f.get("selectedText") or re.search(r"choose|select", str(f.get("selectedText")), re.IGNORECASE)
            ):
                issues.append(f"Please select an option for {label}.")
            elif ct not in ("checkbox", "radio") and cat != "dropdown" and not str(f.get("currentValue") or "").strip():
                issues.append(f"{label} is required.")

    deduped = list(dict.fromkeys(issues))
    return (len(deduped) == 0, deduped)
