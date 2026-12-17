from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any


@dataclass
class FieldExplanationResult:
    term: str
    explanation: str
    is_unfamiliar: bool
    format_rule: str | None = None
    example: str | None = None


_GLOSSARY = [
    {
        "pattern": re.compile(r"\bapaar\b", re.IGNORECASE),
        "term": "APAAR ID",
        "explanation": 'Your 12-digit "One Nation, One Student ID" number issued through your school/college or DigiLocker for academic records.',
        "format_rule": "Must be exactly 12 digits (numbers only, no spaces).",
        "example": "123456789012",
    },
    {
        "pattern": re.compile(r"\bdomicile\b", re.IGNORECASE),
        "term": "Domicile Status",
        "explanation": "Indicates whether your permanent home residence is inside this state (usually for 5 or more years) or in another state.",
        "format_rule": None,
        "example": 'Select "State Resident" if your family permanently lives in the same state.',
    },
    {
        "pattern": re.compile(r"\bifsc\b", re.IGNORECASE),
        "term": "Bank IFSC Code",
        "explanation": "An 11-character routing code printed on your bank passbook or cheque book that identifies your exact bank and branch for transfers.",
        "format_rule": "11 characters: 4 letters (bank), the digit 0, then 6 branch letters/digits.",
        "example": "SBIN0001234",
    },
    {
        "pattern": re.compile(r"\bbonafide\b", re.IGNORECASE),
        "term": "Bonafide Certificate Reference",
        "explanation": "The reference number printed on the official enrollment letter issued by your college office confirming you are a current student.",
        "format_rule": None,
        "example": "BON-2026-104 (leave blank if your college has not issued one yet)",
    },
    {
        "pattern": re.compile(r"\bboarding\s*zone\b", re.IGNORECASE),
        "term": "Boarding Zone",
        "explanation": "The campus gate or bus stop area nearest to your hostel or home where you usually get on the bus.",
        "format_rule": None,
        "example": "Zone B - East Hostel",
    },
    {
        "pattern": re.compile(r"\bincome\s*bracket\b", re.IGNORECASE),
        "term": "Annual Family Income Bracket",
        "explanation": "The total combined yearly income range of your parents or guardians, used to determine scholarship eligibility.",
        "format_rule": None,
        "example": "Below 2.5 Lakh",
    },
]


def describe_pattern_rule(field: dict[str, Any]) -> str | None:
    parts: list[str] = []
    control_type = str(field.get("controlType") or "")
    pattern = field.get("pattern")
    max_length = field.get("maxLength")
    aria_desc = field.get("ariaDescription")
    placeholder = field.get("placeholder")

    if control_type == "date":
        parts.append("Enter a calendar date in YYYY-MM-DD format (for example, 2004-08-15).")
    elif control_type == "email":
        parts.append("Enter a valid email address with @ and a domain (for example, name@college.edu).")

    if isinstance(pattern, str) and pattern:
        if pattern == "[0-9]{10}":
            parts.append("Must be exactly 10 digits with no spaces or country code (e.g., 9876543210).")
        elif pattern == "[0-9]{12}":
            parts.append("Must be exactly 12 numeric digits with no spaces.")
        elif re.search(r"A-Za-z.*4.*0.*6", pattern, re.IGNORECASE):
            parts.append("11 characters: 4 letters, the digit 0, then 6 letters or numbers (e.g., SBIN0001234).")
        else:
            suffix = f" ({placeholder})" if placeholder else ""
            parts.append(f"Must follow the required pattern{suffix}.")
    elif isinstance(max_length, int) and 0 < max_length <= 40:
        parts.append(f"Maximum length: {max_length} characters.")

    if isinstance(aria_desc, str) and aria_desc.strip():
        parts.append(aria_desc.strip())

    return " ".join(parts) if parts else None


def explain_form_field_descriptor(field: dict[str, Any]) -> FieldExplanationResult:
    raw_label = str(field.get("label") or "")
    clean_label = re.sub(r"\s*\*\s*$", "", raw_label).strip()
    format_rule = describe_pattern_rule(field)
    aria_desc = str(field.get("ariaDescription") or "")

    for entry in _GLOSSARY:
        if entry["pattern"].search(f"{clean_label} {aria_desc}"):
            return FieldExplanationResult(
                term=clean_label or entry["term"],
                explanation=entry["explanation"],
                format_rule=entry["format_rule"] or format_rule,
                example=entry["example"],
                is_unfamiliar=True,
            )

    req_note = "This field is required before moving forward." if field.get("required") else "This field is optional."
    options = field.get("options") or []
    opt_labels = [str(o.get("label", "")) for o in options if isinstance(o, dict) and o.get("value") != ""]
    opt_note = f" Available choices: {', '.join(opt_labels)}." if opt_labels else ""

    return FieldExplanationResult(
        term=clean_label or "Form Field",
        explanation=f"{clean_label} asks for your information on this form. {req_note}{opt_note}",
        format_rule=format_rule,
        example=field.get("placeholder") or None,
        is_unfamiliar=False,
    )
