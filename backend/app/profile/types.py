from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any


@dataclass
class ProfileFieldDefinition:
    key: str
    label: str
    category: str
    sensitive: bool
    placeholder: str
    helpText: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class PublicProfileField:
    key: str
    label: str
    category: str
    sensitive: bool
    encrypted: bool
    maskedValue: str
    source: str
    updatedAt: str
    value: str | None = None

    def to_dict(self) -> dict[str, Any]:
        data: dict[str, Any] = {
            "key": self.key,
            "label": self.label,
            "category": self.category,
            "sensitive": self.sensitive,
            "encrypted": self.encrypted,
            "maskedValue": self.maskedValue,
            "source": self.source,
            "updatedAt": self.updatedAt,
        }
        if self.value is not None:
            data["value"] = self.value
        return data
