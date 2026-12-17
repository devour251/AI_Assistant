from __future__ import annotations

import re
from typing import Any

from app.forms.explainer import explain_form_field_descriptor
from app.forms.types import FieldMappingCandidate, ProvidedUserFact

_CANONICAL_RULES = [
    ("email", [r"\be-?mail\b"], "What email address should be entered on the form?"),
    ("dob", [r"\bdate\s*of\s*birth\b", r"\bdob\b", r"\bbirth\s*date\b"], "What is your date of birth (YYYY-MM-DD, e.g., 2004-08-15)?"),
    ("phone", [r"\bphone\b", r"\bmobile\b", r"\bcontact\s*number\b"], "What is your 10-digit phone or mobile number?"),
    ("apaarId", [r"\bapaar\b"], "What is your 12-digit APAAR ID?"),
    ("ifscCode", [r"\bifsc\b"], "What is your 11-character Bank IFSC Code (e.g., SBIN0001234)?"),
    ("accountHolderName", [r"\baccount\s*holder\b"], "What is the Bank Account Holder Name as shown on the passbook?"),
    ("domicileStatus", [r"\bdomicile\b"], "What is your Domicile Status?"),
    ("incomeBracket", [r"\bincome\b"], "Which Annual Family Income Bracket applies to your family?"),
    ("bonafideRef", [r"\bbonafide\b"], 'Do you have a Bonafide Certificate reference number? (Type it, or reply "Skip" if not applicable)'),
    ("busRoute", [r"\bbus\s*route\b", r"\bprimary\s*route\b"], "Which Primary Bus Route do you need?"),
    ("boardingZone", [r"\bboarding\s*zone\b"], "Which Boarding Zone will you use?"),
    ("libraryBranch", [r"\bhome\s*branch\b", r"\bpreferred\s*branch\b"], "Which library branch would you like as your home branch?"),
    ("passDuration", [r"\bpass\s*duration\b", r"\bduration\b"], "Which pass duration do you want?"),
    ("membershipTier", [r"\bmembership\s*plan\b", r"\bmembership\s*tier\b"], "Which membership plan would you like?"),
    ("address", [r"\baddress\b", r"\bresidential\b"], "What residential or hostel address should be entered?"),
    ("collegeName", [r"\bcollege\b", r"\binstitution\b", r"\buniversity\b", r"\bschool\b"], "What is your college or institution name?"),
    ("courseName", [r"\bcourse\b", r"\bstream\b", r"\bdegree\b", r"\bprogram\b", r"\bbranch\b"], "Which course or program are you studying?"),
    ("fullName", [r"\bfull\s*name\b", r"\bapplicant.*name\b", r"\bstudent.*name\b", r"\breader.*name\b", r"\bscholar.*name\b"], "What is your full name as printed on your official ID?"),
]


def extract_initial_user_facts_from_instruction(
    instruction: str, profile_seed: dict[str, str] | None = None
) -> dict[str, ProvidedUserFact]:
    facts: dict[str, ProvidedUserFact] = {}
    if isinstance(profile_seed, dict):
        for k, v in profile_seed.items():
            if isinstance(v, str) and v.strip():
                facts[k] = ProvidedUserFact(value=v.strip(), source="user_profile")

    name_match = re.search(r"(?:my\s+name\s+is|applicant\s+is)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})", instruction, re.IGNORECASE)
    if name_match:
        facts["fullName"] = ProvidedUserFact(value=name_match.group(1).strip(), source="user_message")

    email_match = re.search(r"\b([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b", instruction)
    if email_match:
        facts["email"] = ProvidedUserFact(value=email_match.group(1).strip(), source="user_message")

    college_match = re.search(r"(?:college\s+is|study(?:ing)?\s+at|from)\s+([A-Za-z0-9 .&'-]{3,60}?)(?=\s*(?:,|and\b|\.|for\b|$))", instruction, re.IGNORECASE)
    if college_match and not re.search(r"bus pass|scholarship|library", college_match.group(1), re.IGNORECASE):
        facts["collegeName"] = ProvidedUserFact(value=college_match.group(1).strip(), source="user_message")

    return facts


def infer_canonical_key(field: dict[str, Any]) -> tuple[str, float, str]:
    ct = str(field.get("controlType") or "")
    label = str(field.get("label") or "")
    name = str(field.get("name") or "")

    if ct == "checkbox":
        clean = re.sub(r"\s*\*\s*$", "", label).strip()
        safe = re.sub(r"[^a-zA-Z0-9]+", "_", name or clean).lower()
        return (f"confirm_{safe}", 0.95, f'Please confirm: "{clean}"')

    if ct == "radio":
        group_text = f"{label} {name}"
        for key, pats, question in _CANONICAL_RULES:
            if any(re.search(p, group_text, re.IGNORECASE) for p in pats):
                return (key, 0.9, question)
        clean_name = re.sub(r"[^a-zA-Z0-9]+", "_", name or label).lower()
        return (f"radio_{clean_name}", 0.8, f'Which option would you like for "{name or label}"?')

    if ct == "email":
        return ("email", 0.96, "What email address should be entered on the form?")

    desc_text = f"{label} {name} {field.get('placeholder') or ''} {field.get('ariaDescription') or ''}"
    for key, pats, question in _CANONICAL_RULES:
        if any(re.search(p, desc_text, re.IGNORECASE) for p in pats):
            strong = any(re.search(p, f"{label} {name}", re.IGNORECASE) for p in pats)
            return (key, 0.94 if strong else 0.72, question)

    fallback_label = re.sub(r"\s*\*\s*$", "", label).strip() or name or str(field.get("elementId") or "field")
    fallback_key = f"field_{re.sub(r'[^a-zA-Z0-9]+', '_', fallback_label).lower()}"
    return (fallback_key, 0.5, f'What value should I enter for "{fallback_label}"?')


def group_inspectable_fields(fields: list[dict[str, Any]]) -> list[dict[str, Any]]:
    units: list[dict[str, Any]] = []
    seen_radios: set[str] = set()
    for f in fields:
        if not f.get("visible") or f.get("disabled"):
            continue
        if f.get("controlType") == "file":
            continue
        sec_text = f"{f.get('label', '')} {f.get('name', '')} {f.get('id', '')} {f.get('placeholder', '')}"
        if f.get("controlType") == "password" or re.search(r"(?:password|passcode|captcha|cvv|\botp\b|\bpin\b)", sec_text, re.IGNORECASE):
            continue
        if f.get("controlType") == "radio":
            gname = str(f.get("name") or f.get("elementId") or "")
            if gname in seen_radios:
                continue
            seen_radios.add(gname)
            siblings = [
                s for s in fields
                if s.get("visible") and not s.get("disabled") and s.get("controlType") == "radio"
                and str(s.get("name") or s.get("elementId") or "") == gname
            ]
            key, _, _ = infer_canonical_key(f)
            units.append({"canonicalKey": key, "representative": f, "radioGroupElements": siblings})
            continue
        key, _, _ = infer_canonical_key(f)
        units.append({"canonicalKey": key, "representative": f})
    return units


def map_form_fields_to_available_info(
    fields: list[dict[str, Any]], user_facts: dict[str, ProvidedUserFact]
) -> list[FieldMappingCandidate]:
    units = group_inspectable_fields(fields)
    candidates: list[FieldMappingCandidate] = []
    for unit in units:
        f = unit["representative"]
        key, confidence, question = infer_canonical_key(f)
        explanation = explain_form_field_descriptor(f)
        clean_label = re.sub(r"\s*\*\s*$", "", str(f.get("label") or "")).strip()
        label_key = f"field_{re.sub(r'[^a-zA-Z0-9]+', '_', clean_label).lower()}"
        fact = user_facts.get(key) or user_facts.get(label_key)

        high_conf = confidence >= 0.75
        has_fact = bool(fact and fact.value != "")
        mapped_val = fact.value if (has_fact and high_conf and fact) else None
        source = fact.source if (has_fact and high_conf and fact) else ("ambiguous" if has_fact else "missing")

        options: list[str] | None = None
        if unit.get("radioGroupElements"):
            options = [re.sub(r"\s*\*\s*$", "", str(r.get("label") or "")).strip() for r in unit["radioGroupElements"]]
        elif f.get("options"):
            options = [str(o.get("label", "")) for o in f["options"] if o.get("value", "") != ""]
        elif f.get("controlType") == "checkbox":
            options = ["Yes, I confirm"]

        candidates.append(
            FieldMappingCandidate(
                element_id=str(f.get("elementId") or ""),
                label=clean_label,
                control_type=str(f.get("controlType") or "text"),
                category=str(f.get("category") or "field"),
                required=bool(f.get("required")),
                canonical_key=key,
                confidence=confidence,
                mapped_value=mapped_val,
                source=source,  # type: ignore[arg-type]
                needs_explanation=explanation.is_unfamiliar,
                needs_question=(mapped_val is None),
                question_text=question,
                format_hint=explanation.format_rule,
                options=options,
            )
        )
    return candidates
