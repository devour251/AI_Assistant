from __future__ import annotations

import re
from typing import Any


PORTAL_TEMPLATES: dict[str, list[dict[str, Any]]] = {
    "student-bus-pass": [
        {
            "id": "student_id_card",
            "portalId": "student-bus-pass",
            "name": "College / Student ID Card",
            "required": True,
            "explanation": "A clear scan or photo of your valid college identity card showing your full name and institution.",
            "acceptedFormats": ["pdf", "jpg", "jpeg", "png"],
            "maxSizeBytes": 2 * 1024 * 1024,
            "maxSizeLabel": "2 MB",
        },
        {
            "id": "passport_photo",
            "portalId": "student-bus-pass",
            "name": "Passport-Size Photograph",
            "required": False,
            "explanation": "A recent front-facing photo against a light background.",
            "acceptedFormats": ["jpg", "jpeg", "png"],
            "maxSizeBytes": 1 * 1024 * 1024,
            "maxSizeLabel": "1 MB",
        },
    ],
    "merit-scholarship": [
        {
            "id": "bonafide_certificate",
            "portalId": "merit-scholarship",
            "name": "Bonafide Student Certificate",
            "required": True,
            "explanation": "An official certificate from your college confirming active enrollment.",
            "acceptedFormats": ["pdf", "jpg", "jpeg", "png"],
            "maxSizeBytes": 2 * 1024 * 1024,
            "maxSizeLabel": "2 MB",
        },
        {
            "id": "income_certificate",
            "portalId": "merit-scholarship",
            "name": "Family Annual Income Certificate",
            "required": True,
            "explanation": "A government-issued certificate verifying annual household income.",
            "acceptedFormats": ["pdf", "jpg", "jpeg", "png"],
            "maxSizeBytes": 2 * 1024 * 1024,
            "maxSizeLabel": "2 MB",
        },
    ],
    "city-library": [
        {
            "id": "address_id_proof",
            "portalId": "city-library",
            "name": "Identity & Address Proof",
            "required": False,
            "explanation": "Optional photo ID or student card confirming residential address.",
            "acceptedFormats": ["pdf", "jpg", "jpeg", "png", "txt"],
            "maxSizeBytes": 2 * 1024 * 1024,
            "maxSizeLabel": "2 MB",
        }
    ],
}


def format_bytes_label(n: int) -> str:
    if n >= 1024 * 1024:
        mb = n / (1024 * 1024)
        return f"{int(mb) if mb.is_integer() else round(mb, 1)} MB"
    return f"{max(1, round(n / 1024))} KB"


def validate_document_against_requirement(doc: dict[str, Any], req: dict[str, Any]) -> tuple[bool, str | None]:
    if not doc.get("accepted"):
        return False, doc.get("validationError") or "Selected file failed safety checks."
    ext = str(doc.get("extension") or "").lower()
    allowed = [str(f).lower() for f in req.get("acceptedFormats", [])]
    if ext not in allowed:
        fmt_list = ", ".join(f".{f}" for f in allowed)
        return False, f'"{doc.get("originalName")}" (.{ext}) is not allowed for {req.get("name")}. Accepted: {fmt_list}.'
    size_bytes = int(doc.get("sizeBytes") or 0)
    if size_bytes <= 0:
        return False, f'"{doc.get("originalName")}" is empty (0 bytes).'
    max_bytes = int(req.get("maxSizeBytes") or (2 * 1024 * 1024))
    if size_bytes > max_bytes:
        return False, f'"{doc.get("originalName")}" ({format_bytes_label(size_bytes)}) exceeds {format_bytes_label(max_bytes)}.'
    return True, None


def build_document_checklist(
    portal_id: str | None = None,
    fields: list[dict[str, Any]] | None = None,
    selected_documents: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    raw_pid = portal_id or "general"
    pid = "city-library" if raw_pid == "library-membership" else raw_pid
    items = [{**tpl, "status": "missing"} for tpl in PORTAL_TEMPLATES.get(pid, [])]

    for ff in fields or []:
        if ff.get("controlType") == "file" and ff.get("visible") and not ff.get("disabled"):
            label = re.sub(r"\s*\*\s*$", "", str(ff.get("label") or "Supporting Document")).strip()
            max_bytes = int(ff.get("maxBytes") or (2 * 1024 * 1024))
            first_word = label.lower().split()[0] if label.split() else ""
            existing = next(
                (
                    it
                    for it in items
                    if first_word and (first_word in it["name"].lower() or it["name"].lower().split()[0] in label.lower())
                ),
                None,
            )
            if existing is not None:
                existing["elementId"] = ff.get("elementId")
                existing["maxSizeBytes"] = max_bytes
                existing["maxSizeLabel"] = format_bytes_label(max_bytes)
                if ff.get("required"):
                    existing["required"] = True
            else:
                req_id = f"dom_{re.sub(r'[^a-zA-Z0-9]+', '_', str(ff.get('name') or label)).lower()}"
                items.append(
                    {
                        "id": req_id,
                        "portalId": pid,
                        "name": label,
                        "required": bool(ff.get("required")),
                        "explanation": f'Upload "{label}" in supported format.',
                        "acceptedFormats": ["pdf", "jpg", "jpeg", "png"],
                        "maxSizeBytes": max_bytes,
                        "maxSizeLabel": format_bytes_label(max_bytes),
                        "elementId": ff.get("elementId"),
                        "status": "missing",
                    }
                )

    docs = selected_documents or []
    for req in items:
        matched = next((d for d in docs if d.get("requirementId") == req["id"]), None)
        if not matched:
            continue
        ok, err = validate_document_against_requirement(matched, req)
        req["selectedDocumentId"] = matched["id"]
        req["selectedFileName"] = matched["originalName"]
        if ok:
            req["status"] = "verified"
        else:
            req["status"] = "invalid"
            req["validationMessage"] = err
    return items


def list_all_portal_requirements() -> dict[str, list[dict[str, Any]]]:
    return {
        pid: build_document_checklist(pid)
        for pid in PORTAL_TEMPLATES
    }
