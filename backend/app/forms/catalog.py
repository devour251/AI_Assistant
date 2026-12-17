from __future__ import annotations

import re
from dataclasses import dataclass

from app.forms.types import SupportedPortalEntry
from app.safety.policy import validate_safe_url

SUPPORTED_PORTALS: list[SupportedPortalEntry] = [
    SupportedPortalEntry(
        id="student-bus-pass",
        name="Student Bus Pass Portal (Demo)",
        description="2-step local Student Bus Pass application portal.",
        path="/index.html",
        aliases=["bus pass", "student pass", "transport pass", "bus application", "transit pass"],
    ),
    SupportedPortalEntry(
        id="merit-scholarship",
        name="Student Merit Scholarship Portal (Demo)",
        description="2-step scholarship portal with APAAR ID, domicile status, and IFSC verification.",
        path="/scholarship.html",
        aliases=["scholarship", "merit grant", "financial aid", "tuition aid", "stipend"],
    ),
    SupportedPortalEntry(
        id="library-membership",
        name="City Public Library Membership Portal (Demo)",
        description="Single-page library card registration form with custom branch selector.",
        path="/library.html",
        aliases=["library", "library card", "library membership", "book pass", "reader card"],
    ),
]


@dataclass
class ResolvedPortalTarget:
    portal_id: str
    portal_name: str
    url: str
    matched_by: str


def identify_supported_portal(
    instruction: str,
    local_portal_base_url: str = "http://127.0.0.1:3000/sample-portal",
) -> ResolvedPortalTarget | None:
    trimmed = instruction.strip()
    url_match = re.search(r"https?://[^\s\"'<>]+", trimmed, re.IGNORECASE)
    if url_match:
        check = validate_safe_url(url_match.group(0))
        if check["valid"]:
            return ResolvedPortalTarget(
                portal_id="custom-url",
                portal_name=f"Requested Portal ({check['domain']})",
                url=check["normalized"],
                matched_by="explicit_url",
            )

    lower = trimmed.lower()
    base = local_portal_base_url.rstrip("/")
    for portal in SUPPORTED_PORTALS:
        if any(alias in lower for alias in portal.aliases):
            return ResolvedPortalTarget(
                portal_id=portal.id,
                portal_name=portal.name,
                url=f"{base}{portal.path}",
                matched_by="catalog",
            )
    return None
