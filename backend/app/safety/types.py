from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Literal

RiskLevel = Literal["read", "write", "sensitive", "irreversible"]
AuditDecision = Literal["allowed", "approved", "denied", "blocked"]


@dataclass
class PolicyDecision:
    allowed: bool
    requires_permission: bool
    reason: str
    permission_prompt: str | None = None


@dataclass
class AuditLogEntry:
    id: str
    task_id: str
    step_id: str
    tool_name: str
    risk_level: RiskLevel
    decision: AuditDecision
    summary: str
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_dict(self) -> dict[str, str]:
        return {
            "id": self.id,
            "taskId": self.task_id,
            "stepId": self.step_id,
            "toolName": self.tool_name,
            "riskLevel": self.risk_level,
            "decision": self.decision,
            "summary": self.summary,
            "createdAt": self.created_at,
        }
