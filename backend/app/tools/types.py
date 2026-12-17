from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from app.safety.types import RiskLevel


@dataclass
class ToolValidationResult:
    ok: bool
    value: dict[str, Any] | None = None
    error: str | None = None


@dataclass
class ToolContext:
    task_id: str
    step_id: str
    is_aborted: Callable[[], bool]
    runtime_mode: str = "preview"
    emit_progress: Callable[[str, int | None], None] | None = None
    dry_run: bool = False


@dataclass
class ToolExecutionOutcome:
    ok: bool
    verified: bool
    verification_note: str
    output: dict[str, Any] | None = None
    error: str | None = None
    requires_user_input: dict[str, Any] | None = None
    requires_user_handoff: dict[str, Any] | None = None
    explanation_card: dict[str, Any] | None = None


@dataclass
class ToolDefinition:
    name: str
    description: str
    risk_level: RiskLevel
    parameter_schema: dict[str, Any]
    validate_input: Callable[[Any], ToolValidationResult]
    validate_output: Callable[[Any], ToolValidationResult]
    execute: Callable[[dict[str, Any], ToolContext], Awaitable[ToolExecutionOutcome]]
