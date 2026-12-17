from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlparse

from app.safety.types import PolicyDecision

ALLOWED_APPLICATIONS: dict[str, dict[str, str]] = {
    "notepad": {"label": "Notepad", "windowsExe": "notepad.exe"},
    "calculator": {"label": "Calculator", "windowsExe": "calc.exe"},
    "explorer": {"label": "File Explorer", "windowsExe": "explorer.exe"},
    "edge": {"label": "Microsoft Edge", "windowsExe": "msedge.exe"},
    "chrome": {"label": "Google Chrome", "windowsExe": "chrome.exe"},
    "paint": {"label": "Paint", "windowsExe": "mspaint.exe"},
}

ALIAS_MAP: dict[str, str] = {
    "calc": "calculator",
    "file explorer": "explorer",
    "microsoft edge": "edge",
    "google chrome": "chrome",
    "mspaint": "paint",
}

BLOCKED_COMMANDS_RE = re.compile(
    r"(powershell|cmd\.exe|\bcmd\b|bash|\bsh\b|wscript|cscript|mshta|regedit|rundll32|[;&|`$><])",
    re.IGNORECASE,
)


_IRREVERSIBLE_CLICK_RE = re.compile(
    r"\b(pay\s*now|confirm\s*payment|make\s*payment|checkout|place\s*order|complete\s*purchase|transfer\s*funds|submit\s*(?:application|form|order)|complete\s+sample\s+application|submit\s+scholarship|submit\s+membership)\b",
    re.IGNORECASE,
)


def _is_private_or_metadata_ip(hostname: str) -> bool:
    raw = hostname.lower().strip("[]")
    lower = raw[7:] if raw.startswith("::ffff:") else raw
    if (
        lower in ("169.254.169.254", "metadata.google.internal", "metadata.azure.internal", "0.0.0.0", "::")
        or re.match(r"^169\.254\.", lower)
        or re.match(r"^fe80:", lower, re.IGNORECASE)
        or re.match(r"^f[cd][0-9a-f]{2}:", lower, re.IGNORECASE)
    ):
        return True
    if re.match(r"^10\.", lower) or re.match(r"^192\.168\.", lower):
        return True
    if re.match(r"^172\.(1[6-9]|2\d|3[0-1])\.", lower):
        return True
    if re.match(r"^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.", lower):
        return True
    if re.match(r"^(?:\d+|0x[0-9a-f]+)$", lower, re.IGNORECASE):
        return True
    return False


def validate_safe_url(raw_url: str) -> dict[str, Any]:
    trimmed = raw_url.strip()
    if not trimmed:
        return {"valid": False, "reason": "URL cannot be empty."}
    try:
        parsed = urlparse(trimmed)
    except Exception:
        return {"valid": False, "reason": f"Invalid URL format: '{trimmed}'."}

    scheme = (parsed.scheme or "").lower()
    if scheme not in ("http", "https"):
        return {
            "valid": False,
            "reason": f"Blocked unsafe URL scheme '{scheme}:'. Only http: and https: are permitted.",
        }
    if parsed.username or parsed.password:
        return {"valid": False, "reason": "Blocked URL containing embedded credentials."}
    hostname = parsed.hostname or ""
    if not hostname:
        return {"valid": False, "reason": f"Invalid URL format: '{trimmed}'."}
    if _is_private_or_metadata_ip(hostname):
        return {
            "valid": False,
            "reason": f"Blocked internal/metadata address '{hostname}'.",
        }
    return {"valid": True, "normalized": trimmed, "domain": hostname}


def validate_allowed_app(app_name: str) -> dict[str, Any]:
    trimmed = app_name.strip().lower()
    if not trimmed or BLOCKED_COMMANDS_RE.search(trimmed):
        return {
            "valid": False,
            "reason": f"Blocked unsafe or restricted application request '{app_name}'. Only allow-listed desktop apps may be opened.",
        }
    key = ALIAS_MAP.get(trimmed, trimmed)
    entry = ALLOWED_APPLICATIONS.get(key)
    if not entry:
        allowed_list = ", ".join(ALLOWED_APPLICATIONS.keys())
        return {
            "valid": False,
            "reason": f"Application '{app_name}' is not on the approved allow-list ({allowed_list}).",
        }
    return {
        "valid": True,
        "key": key,
        "label": entry["label"],
        "windowsExe": entry["windowsExe"],
    }


class SafetyPolicyEngine:
    def evaluate(
        self,
        tool: Any | None,
        args: dict[str, Any],
        context: dict[str, Any] | None = None,
    ) -> PolicyDecision:
        ctx = context or {}
        if tool is None:
            return PolicyDecision(
                allowed=False,
                requires_permission=False,
                reason="Blocked unregistered tool call. Only allow-listed tools can run.",
            )

        if tool.name == "submit_application":
            if ctx.get("submissionApproved") is not True:
                return PolicyDecision(
                    allowed=False,
                    requires_permission=False,
                    reason="Blocked automatic submission: final application submission requires explicit user review and approval.",
                )
            return PolicyDecision(
                allowed=True,
                requires_permission=False,
                reason="User explicitly approved final submission from pre-submission review.",
            )

        if tool.name in ("open_browser", "navigate_url"):
            check = validate_safe_url(str(args.get("url", "")))
            if not check["valid"]:
                return PolicyDecision(allowed=False, requires_permission=False, reason=check["reason"])
            return PolicyDecision(
                allowed=True,
                requires_permission=True,
                reason=f"Browser navigation to '{check['domain']}' requires user confirmation.",
                permission_prompt=f"Allow assistant to open {check['normalized']} in the browser?",
            )

        if tool.name == "open_application":
            check = validate_allowed_app(str(args.get("appName", "")))
            if not check["valid"]:
                return PolicyDecision(allowed=False, requires_permission=False, reason=check["reason"])
            return PolicyDecision(
                allowed=True,
                requires_permission=True,
                reason=f"Launching '{check['label']}' requires user confirmation.",
                permission_prompt=f"Allow assistant to open {check['label']} ({check['windowsExe']})?",
            )

        if tool.name == "fill_form_field":
            target = str(args.get("label") or args.get("elementId") or args.get("selector") or "field")
            if ctx.get("pageFillApproved") is True:
                return PolicyDecision(
                    allowed=True,
                    requires_permission=False,
                    reason=f"User approved page fill including '{target}'.",
                )
            return PolicyDecision(
                allowed=True,
                requires_permission=True,
                reason=f"Entering text into '{target}' requires user confirmation.",
                permission_prompt=f'Allow assistant to enter text into "{target}" on the webpage?',
            )

        if tool.name == "select_dropdown_option":
            target = str(args.get("label") or args.get("elementId") or args.get("selector") or "dropdown")
            option = str(args.get("option") or "")
            if ctx.get("pageFillApproved") is True:
                return PolicyDecision(
                    allowed=True,
                    requires_permission=False,
                    reason=f"User approved page fill selection '{option}' in '{target}'.",
                )
            return PolicyDecision(
                allowed=True,
                requires_permission=True,
                reason=f"Selecting dropdown option '{option}' requires user confirmation.",
                permission_prompt=f'Allow assistant to select "{option}" in "{target}"?',
            )

        if tool.name in ("click_element", "go_next_page"):
            target = str(args.get("text") or args.get("elementId") or args.get("selector") or "element")
            if (
                tool.name == "click_element"
                and _IRREVERSIBLE_CLICK_RE.search(f"{args.get('text', '')} {args.get('selector', '')}")
                and ctx.get("submissionApproved") is not True
            ):
                return PolicyDecision(
                    allowed=False,
                    requires_permission=False,
                    reason="Blocked automatic payment or final submission via click_element: requires explicit Pre-Submission Review & Approval.",
                )
            return PolicyDecision(
                allowed=True,
                requires_permission=True,
                reason=f"Clicking '{target}' requires user confirmation.",
                permission_prompt=f'Allow assistant to click "{target}" on the webpage?',
            )

        if tool.name == "read_user_profile":
            raw_labels = args.get("labelsPreview")
            labels = [x for x in raw_labels if isinstance(x, str) and x.strip()] if isinstance(raw_labels, list) else []
            labels_text = ", ".join(labels) if labels else "saved profile details"
            return PolicyDecision(
                allowed=True,
                requires_permission=True,
                reason="Retrieving or reusing stored user profile information requires explicit user permission.",
                permission_prompt=f"Allow assistant to retrieve and reuse your saved profile details ({labels_text}) to fill this form?",
            )

        if tool.name == "extract_document_info":
            file_name = str(args.get("fileName") or args.get("documentId") or "selected document")
            return PolicyDecision(
                allowed=True,
                requires_permission=True,
                reason="Extracting information from a selected document via OCR requires explicit user permission.",
                permission_prompt=f'Allow assistant to inspect and extract details from selected document "{file_name}" using OCR?',
            )

        if tool.name == "attach_selected_document":
            target = str(args.get("label") or args.get("elementId") or args.get("selector") or "upload field")
            file_name = str(args.get("fileName") or args.get("documentId") or "selected file")
            if ctx.get("pageFillApproved") is True:
                return PolicyDecision(
                    allowed=True,
                    requires_permission=False,
                    reason=f"User approved attaching '{file_name}' to '{target}'.",
                )
            return PolicyDecision(
                allowed=True,
                requires_permission=True,
                reason=f"Attaching selected document '{file_name}' requires user confirmation.",
                permission_prompt=f'Allow assistant to attach "{file_name}" to "{target}" on the webpage?',
            )

        if tool.risk_level == "read":
            return PolicyDecision(
                allowed=True,
                requires_permission=False,
                reason="Read/communication tool permitted without extra confirmation.",
            )

        return PolicyDecision(
            allowed=True,
            requires_permission=True,
            reason=f"Tool '{tool.name}' ({tool.risk_level}) requires explicit user permission.",
            permission_prompt=f"Allow assistant to run {tool.name}?",
        )
