from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Literal

ValueProvenance = Literal["user_profile", "user_message", "user_answer", "missing", "ambiguous"]
ReviewProvenance = Literal["user_profile", "user_message", "user_answer", "verified_dom"]


@dataclass
class ProvidedUserFact:
    value: str
    source: Literal["user_profile", "user_message", "user_answer"]


@dataclass
class FieldMappingCandidate:
    element_id: str
    label: str
    control_type: str
    category: str
    required: bool
    canonical_key: str
    confidence: float
    source: ValueProvenance
    needs_explanation: bool
    needs_question: bool
    question_text: str
    mapped_value: str | None = None
    format_hint: str | None = None
    options: list[str] | None = None

    def to_dict(self) -> dict:
        return {
            "elementId": self.element_id,
            "label": self.label,
            "controlType": self.control_type,
            "category": self.category,
            "required": self.required,
            "canonicalKey": self.canonical_key,
            "confidence": self.confidence,
            "mappedValue": self.mapped_value,
            "source": self.source,
            "needsExplanation": self.needs_explanation,
            "needsQuestion": self.needs_question,
            "questionText": self.question_text,
            "formatHint": self.format_hint,
            "options": self.options,
        }


@dataclass
class ReviewFieldItem:
    id: str
    element_id: str
    label: str
    control_type: str
    value: str
    source: ReviewProvenance
    page_url: str
    page_title: str
    verified: bool = True
    editable_live: bool = False

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "elementId": self.element_id,
            "label": self.label,
            "controlType": self.control_type,
            "value": self.value,
            "source": self.source,
            "pageUrl": self.page_url,
            "pageTitle": self.page_title,
            "verified": self.verified,
            "editableLive": self.editable_live,
        }


@dataclass
class ApplicationReviewSummary:
    portal_name: str
    portal_url: str
    submit_button_label: str
    items: list[ReviewFieldItem] = field(default_factory=list)
    validation_passed: bool = True
    validation_issues: list[str] = field(default_factory=list)
    submit_button_element_id: str | None = None
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_dict(self) -> dict:
        return {
            "portalName": self.portal_name,
            "portalUrl": self.portal_url,
            "submitButtonLabel": self.submit_button_label,
            "submitButtonElementId": self.submit_button_element_id,
            "items": [i.to_dict() for i in self.items],
            "validationPassed": self.validation_passed,
            "validationIssues": self.validation_issues,
            "createdAt": self.created_at,
        }


@dataclass
class SupportedPortalEntry:
    id: str
    name: str
    description: str
    path: str
    aliases: list[str]
