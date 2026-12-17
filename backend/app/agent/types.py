from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal

from app.safety.types import RiskLevel

AgentPhase = Literal[
    "IDLE",
    "OBSERVING",
    "UNDERSTANDING",
    "PLANNING",
    "AWAITING_PERMISSION",
    "WAITING_FOR_USER",
    "EXECUTING",
    "VERIFYING",
    "AWAITING_SUBMISSION_APPROVAL",
    "COMPLETED",
    "FAILED",
    "CANCELLED",
]

TaskStepStatus = Literal[
    "pending",
    "awaiting_permission",
    "waiting_for_user",
    "running",
    "completed",
    "denied",
    "failed",
    "cancelled",
]


@dataclass
class PlannedStep:
    id: str
    title: str
    tool_name: str
    args: dict[str, Any]
    rationale: str
    risk_level: RiskLevel
    status: TaskStepStatus = "pending"
    attempts: int = 0
    permission_prompt: str | None = None
    output: dict[str, Any] | None = None
    verification_note: str | None = None
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "toolName": self.tool_name,
            "args": self.args,
            "rationale": self.rationale,
            "riskLevel": self.risk_level,
            "status": self.status,
            "attempts": self.attempts,
            "permissionPrompt": self.permission_prompt,
            "output": self.output,
            "verificationNote": self.verification_note,
            "error": self.error,
        }


@dataclass
class TaskRecord:
    id: str
    instruction: str
    goal: str
    phase: AgentPhase
    progress_percent: int
    status_message: str
    provider_id: str
    model_id: str
    steps: list[PlannedStep] = field(default_factory=list)
    current_step_id: str | None = None
    pending_permission: dict[str, Any] | None = None
    pending_question: dict[str, Any] | None = None
    explanations: list[dict[str, Any]] = field(default_factory=list)
    user_answers: dict[str, str] = field(default_factory=dict)
    filled_fields: list[dict[str, Any]] = field(default_factory=list)
    document_checklist: list[dict[str, Any]] = field(default_factory=list)
    application_review: dict[str, Any] | None = None
    untrusted_source: str | None = None
    injection_signals_detected: list[str] = field(default_factory=list)
    error: str | None = None
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updated_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "instruction": self.instruction,
            "goal": self.goal,
            "phase": self.phase,
            "progressPercent": self.progress_percent,
            "statusMessage": self.status_message,
            "steps": [s.to_dict() for s in self.steps],
            "currentStepId": self.current_step_id,
            "pendingPermission": self.pending_permission,
            "pendingQuestion": self.pending_question,
            "explanations": self.explanations,
            "userAnswers": self.user_answers,
            "filledFields": self.filled_fields,
            "documentChecklist": self.document_checklist,
            "applicationReview": self.application_review,
            "untrustedSource": self.untrusted_source,
            "injectionSignalsDetected": self.injection_signals_detected,
            "providerId": self.provider_id,
            "modelId": self.model_id,
            "error": self.error,
            "createdAt": self.created_at,
            "updatedAt": self.updated_at,
        }
