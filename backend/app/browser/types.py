from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class BrowserElementDescriptor:
    element_id: str
    category: str
    tag_name: str
    control_type: str
    label: str
    required: bool = False
    disabled: bool = False
    visible: bool = True
    frame_url: str = ""
    in_shadow_dom: bool = False
    placeholder: str | None = None
    name: str | None = None
    id: str | None = None
    aria_label: str | None = None
    aria_description: str | None = None
    role: str | None = None
    pattern: str | None = None
    max_length: int | None = None
    checked: bool | None = None
    selected_text: str | None = None
    current_value: str | None = None
    validation_message: str | None = None
    options: list[dict[str, Any]] | None = None
    href: str | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "elementId": self.element_id,
            "category": self.category,
            "tagName": self.tag_name,
            "controlType": self.control_type,
            "label": self.label,
            "required": self.required,
            "disabled": self.disabled,
            "visible": self.visible,
            "frameUrl": self.frame_url,
            "inShadowDom": self.in_shadow_dom,
        }
        if self.placeholder is not None:
            payload["placeholder"] = self.placeholder
        if self.name is not None:
            payload["name"] = self.name
        if self.id is not None:
            payload["id"] = self.id
        if self.aria_label is not None:
            payload["ariaLabel"] = self.aria_label
        if self.aria_description is not None:
            payload["ariaDescription"] = self.aria_description
        if self.role is not None:
            payload["role"] = self.role
        if self.pattern is not None:
            payload["pattern"] = self.pattern
        if self.max_length is not None:
            payload["maxLength"] = self.max_length
        if self.checked is not None:
            payload["checked"] = self.checked
        if self.selected_text is not None:
            payload["selectedText"] = self.selected_text
        if self.current_value is not None:
            payload["currentValue"] = self.current_value
        if self.validation_message is not None:
            payload["validationMessage"] = self.validation_message
        if self.options is not None:
            payload["options"] = self.options
        if self.href is not None:
            payload["href"] = self.href
        return payload


@dataclass
class SecurityBlockerSignal:
    kind: str
    reason: str

    def to_dict(self) -> dict[str, str]:
        return {"kind": self.kind, "reason": self.reason}


@dataclass
class PageInspectionSnapshot:
    url: str
    title: str
    headings: list[str] = field(default_factory=list)
    validation_alerts: list[str] = field(default_factory=list)
    blockers: list[SecurityBlockerSignal] = field(default_factory=list)
    elements: list[BrowserElementDescriptor] = field(default_factory=list)
    fields: list[BrowserElementDescriptor] = field(default_factory=list)
    buttons: list[BrowserElementDescriptor] = field(default_factory=list)
    links: list[BrowserElementDescriptor] = field(default_factory=list)
    counts: dict[str, int] = field(default_factory=dict)
    accessibility_summary: str | None = None
    inspected_at: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "url": self.url,
            "title": self.title,
            "headings": self.headings,
            "validationAlerts": self.validation_alerts,
            "blockers": [b.to_dict() for b in self.blockers],
            "elements": [e.to_dict() for e in self.elements],
            "fields": [f.to_dict() for f in self.fields],
            "buttons": [b.to_dict() for b in self.buttons],
            "links": [l.to_dict() for l in self.links],
            "counts": self.counts,
            "accessibilitySummary": self.accessibility_summary,
            "inspectedAt": self.inspected_at,
        }


@dataclass
class BrowserSessionStatus:
    open: bool
    url: str | None
    title: str | None
    runtime: str
    last_snapshot: PageInspectionSnapshot | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "open": self.open,
            "url": self.url,
            "title": self.title,
            "runtime": self.runtime,
            "lastSnapshot": self.last_snapshot.to_dict() if self.last_snapshot else None,
        }
