from __future__ import annotations

import asyncio
import uuid
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

from app.agent.form_runner import is_form_application_task, run_dynamic_form_application
from app.agent.planner import TaskPlanner
from app.agent.types import PlannedStep, TaskRecord
from app.forms.validator import validate_value_for_field
from app.safety.policy import SafetyPolicyEngine
from app.safety.redaction import redact_sensitive_text, sanitize_args_preview
from app.safety.types import AuditLogEntry
from app.tools.registry import ToolRegistry
from app.tools.types import ToolContext


class _TaskRuntimeControl:
    def __init__(self) -> None:
        self.aborted = False
        self.permission_future: asyncio.Future[bool] | None = None
        self.question_future: asyncio.Future[str] | None = None
        self.submission_future: asyncio.Future[bool] | None = None
        self.background_task: asyncio.Task[None] | None = None


class AgentOrchestrator:
    def __init__(
        self,
        tool_registry: ToolRegistry,
        policy_engine: SafetyPolicyEngine | None = None,
        planner: TaskPlanner | None = None,
        on_broadcast: Callable[[dict[str, Any]], None] | None = None,
        runtime_mode: str = "preview",
        dry_run: bool = False,
        browser_manager: Any | None = None,
        profile_vault: Any | None = None,
        document_vault: Any | None = None,
    ) -> None:
        self._tool_registry = tool_registry
        self._browser_manager = browser_manager
        self._profile_vault = profile_vault
        self._document_vault = document_vault
        self._policy_engine = policy_engine or SafetyPolicyEngine()
        self._planner = planner or TaskPlanner()
        self._on_broadcast = on_broadcast
        self._runtime_mode = runtime_mode
        self._dry_run = dry_run
        self._current_task: TaskRecord | None = None
        self._audit_logs: list[AuditLogEntry] = []
        self._controls: dict[str, _TaskRuntimeControl] = {}

    def get_current_task(self) -> TaskRecord | None:
        return self._current_task

    def get_audit_logs(self) -> list[AuditLogEntry]:
        return self._audit_logs[-100:]

    def _emit(self, event_type: str, payload: dict[str, Any]) -> None:
        if self._on_broadcast:
            self._on_broadcast({"type": event_type, "payload": payload})

    def _emit_task(self, task: TaskRecord) -> None:
        task.updated_at = datetime.now(timezone.utc).isoformat()
        self._emit("task.updated", {"task": task.to_dict()})

    def _emit_phase(self, task: TaskRecord, phase: str, message: str) -> None:
        safe_message = redact_sensitive_text(message)
        task.phase = phase  # type: ignore[assignment]
        task.status_message = safe_message
        task.updated_at = datetime.now(timezone.utc).isoformat()
        self._emit(
            "agent.phase",
            {
                "taskId": task.id,
                "phase": phase,
                "message": safe_message,
                "progressPercent": task.progress_percent,
            },
        )
        self._emit_task(task)

    def _record_audit(
        self,
        task_id: str,
        step_id: str,
        tool_name: str,
        risk_level: str,
        decision: str,
        summary: str,
    ) -> None:
        entry = AuditLogEntry(
            id=str(uuid.uuid4()),
            task_id=task_id,
            step_id=step_id,
            tool_name=tool_name,
            risk_level=risk_level,  # type: ignore[arg-type]
            decision=decision,  # type: ignore[arg-type]
            summary=redact_sensitive_text(summary),
        )
        self._audit_logs.append(entry)
        self._emit("audit.logged", entry.to_dict())

    async def start_task(
        self,
        instruction: str,
        provider_id: str,
        model_id: str,
        untrusted_context: dict[str, str] | None = None,
        step_delay_s: float = 0.01,
        local_portal_base_url: str = "http://127.0.0.1:3000/sample-portal",
        profile_seed: dict[str, str] | None = None,
    ) -> TaskRecord:
        if self._current_task and self._current_task.id in self._controls:
            self.stop_task(self._current_task.id, "Replaced by a new task.")

        task = TaskRecord(
            id=str(uuid.uuid4()),
            instruction=instruction.strip(),
            goal="Analyzing instruction...",
            phase="OBSERVING",
            progress_percent=5,
            status_message="Observing context and checking safety rules...",
            provider_id=provider_id,
            model_id=model_id,
            untrusted_source=untrusted_context.get("source") if untrusted_context else None,
        )
        control = _TaskRuntimeControl()
        self._current_task = task
        self._controls[task.id] = control
        self._emit_task(task)
        control.background_task = asyncio.create_task(
            self._run_lifecycle(task, control, untrusted_context, step_delay_s, local_portal_base_url, profile_seed)
        )
        return task

    def _emit_progress(self, task: TaskRecord, summary: str, pct: int | None = None) -> None:
        task.status_message = summary
        if pct is not None:
            task.progress_percent = max(task.progress_percent, min(100, pct))
        self._emit_task(task)

    def _add_explanation(self, task: TaskRecord, step_id: str, card_data: dict[str, Any]) -> None:
        card = {
            "id": str(uuid.uuid4()),
            "stepId": step_id,
            **card_data,
            "createdAt": datetime.now(timezone.utc).isoformat(),
        }
        task.explanations.append(card)
        self._emit_task(task)
        self._emit("explanation.card", {"taskId": task.id, "card": card})

    async def _request_step_permission(
        self, task: TaskRecord, control: _TaskRuntimeControl, step: PlannedStep, prompt: str
    ) -> bool:
        task.pending_permission = {
            "taskId": task.id,
            "stepId": step.id,
            "toolName": step.tool_name,
            "riskLevel": step.risk_level,
            "prompt": prompt,
            "argsPreview": sanitize_args_preview(step.args),
        }
        self._emit_phase(task, "AWAITING_PERMISSION", prompt)
        self._emit("approval.request", task.pending_permission)
        loop = asyncio.get_running_loop()
        control.permission_future = loop.create_future()
        approved = await control.permission_future
        control.permission_future = None
        task.pending_permission = None
        self._emit_task(task)
        return approved

    async def _ask_step_question(
        self,
        task: TaskRecord,
        control: _TaskRuntimeControl,
        step: PlannedStep,
        question: str,
        field_name: str | None,
        options: list[str] | None,
    ) -> str:
        step.status = "waiting_for_user"
        task.pending_question = {
            "taskId": task.id,
            "stepId": step.id,
            "question": question,
            "fieldName": field_name,
            "options": options,
        }
        self._emit_phase(task, "WAITING_FOR_USER", question)
        self._emit("ask_user", task.pending_question)
        loop = asyncio.get_running_loop()
        control.question_future = loop.create_future()
        answer = await control.question_future
        control.question_future = None
        task.pending_question = None
        self._emit_task(task)
        return answer

    async def _wait_for_submission_approval(self, control: _TaskRuntimeControl) -> bool:
        loop = asyncio.get_running_loop()
        control.submission_future = loop.create_future()
        approved = await control.submission_future
        control.submission_future = None
        return approved

    async def _run_lifecycle(
        self,
        task: TaskRecord,
        control: _TaskRuntimeControl,
        untrusted_context: dict[str, str] | None,
        step_delay_s: float,
        local_portal_base_url: str,
        profile_seed: dict[str, str] | None = None,
    ) -> None:
        try:
            if (
                self._tool_registry.get("identify_form_fields") is not None
                and self._tool_registry.get("show_application_review") is not None
                and is_form_application_task(task.instruction)
            ):
                await run_dynamic_form_application(
                    task, control, self, local_portal_base_url, profile_seed
                )
                self._record_audit(
                    task.id,
                    "task-outcome",
                    "task.outcome",
                    "read",
                    "denied" if task.phase == "CANCELLED" else "allowed",
                    f"Task ended in phase {task.phase}: {task.goal}",
                )
                return

            self._emit_phase(task, "OBSERVING", "Observing request context and scanning untrusted data...")
            await asyncio.sleep(step_delay_s)
            if control.aborted:
                raise asyncio.CancelledError()

            task.progress_percent = 15
            self._emit_phase(task, "UNDERSTANDING", "Understanding your goal and safety boundaries...")
            await asyncio.sleep(step_delay_s)
            if control.aborted:
                raise asyncio.CancelledError()

            task.progress_percent = 25
            self._emit_phase(task, "PLANNING", "Creating a structured step-by-step plan...")
            plan = await self._planner.create_plan(
                instruction=task.instruction,
                provider_id=task.provider_id,
                model_id=task.model_id,
                registry=self._tool_registry,
                untrusted_context=untrusted_context,
                local_portal_base_url=local_portal_base_url,
            )
            if control.aborted:
                raise asyncio.CancelledError()

            task.goal = plan.goal
            task.injection_signals_detected = plan.injection_signals_detected
            task.steps = [
                PlannedStep(
                    id=str(uuid.uuid4()),
                    title=s.title,
                    tool_name=s.tool_name,
                    args=s.args,
                    rationale=s.rationale,
                    risk_level=(self._tool_registry.get(s.tool_name).risk_level if self._tool_registry.get(s.tool_name) else "sensitive"),  # type: ignore[arg-type]
                )
                for s in plan.steps
            ]
            self._emit_task(task)

            total_steps = max(1, len(task.steps))
            for idx, step in enumerate(task.steps):
                if control.aborted:
                    raise asyncio.CancelledError()

                task.current_step_id = step.id
                base_pct = 25 + round((idx / total_steps) * 70)
                done_pct = 25 + round(((idx + 1) / total_steps) * 70)

                tool = self._tool_registry.get(step.tool_name)
                decision = self._policy_engine.evaluate(tool, step.args)

                if not decision.allowed:
                    step.status = "failed"
                    step.error = decision.reason
                    step.verification_note = "Blocked by deterministic SafetyPolicyEngine."
                    self._record_audit(task.id, step.id, step.tool_name, step.risk_level, "blocked", decision.reason)
                    task.error = decision.reason
                    task.current_step_id = None
                    self._emit_phase(task, "FAILED", f"Blocked unsafe action: {decision.reason}")
                    return

                if decision.requires_permission:
                    prompt = decision.permission_prompt or f"Allow {step.tool_name}?"
                    step.status = "awaiting_permission"
                    step.permission_prompt = prompt
                    task.pending_permission = {
                        "taskId": task.id,
                        "stepId": step.id,
                        "toolName": step.tool_name,
                        "riskLevel": step.risk_level,
                        "prompt": prompt,
                        "argsPreview": sanitize_args_preview(step.args),
                    }
                    task.progress_percent = base_pct
                    self._emit_phase(task, "AWAITING_PERMISSION", prompt)
                    self._emit("approval.request", task.pending_permission)

                    loop = asyncio.get_running_loop()
                    control.permission_future = loop.create_future()
                    approved = await control.permission_future
                    control.permission_future = None
                    task.pending_permission = None

                    if control.aborted:
                        raise asyncio.CancelledError()

                    if not approved:
                        step.status = "denied"
                        step.verification_note = "User declined permission for this step."
                        self._record_audit(task.id, step.id, step.tool_name, step.risk_level, "denied", prompt)
                        self._emit_phase(task, "VERIFYING", f'Skipped "{step.title}" because you declined permission.')
                        continue

                    self._record_audit(task.id, step.id, step.tool_name, step.risk_level, "approved", prompt)
                else:
                    self._record_audit(task.id, step.id, step.tool_name, step.risk_level, "allowed", decision.reason)

                step.status = "running"
                task.progress_percent = base_pct
                self._emit_phase(task, "EXECUTING", f"Running: {step.title}")

                outcome = await self._execute_step(task, step, control)
                if not outcome.ok and not control.aborted and step.attempts < 2:
                    self._emit_phase(task, "EXECUTING", f'Recovering and retrying "{step.title}"...')
                    outcome = await self._execute_step(task, step, control)

                if control.aborted:
                    raise asyncio.CancelledError()

                if not outcome.ok:
                    step.status = "failed"
                    step.error = redact_sensitive_text(outcome.error or "Tool execution failed.")
                    step.verification_note = redact_sensitive_text(outcome.verification_note)
                    task.error = step.error
                    task.current_step_id = None
                    self._record_audit(
                        task.id,
                        "task-outcome",
                        "task.outcome",
                        "read",
                        "blocked",
                        f'Task failed at step "{step.title}": {step.error}',
                    )
                    self._emit_phase(task, "FAILED", f"Error recovery stopped task: {step.error}")
                    return

                handoff_or_question = outcome.requires_user_input or (
                    {
                        "question": f"{outcome.requires_user_handoff['reason']} Please complete it manually in the browser, then reply to continue.",
                        "fieldName": f"handoff_{outcome.requires_user_handoff.get('kind', 'manual')}",
                        "options": ["Completed in browser"],
                    }
                    if outcome.requires_user_handoff
                    else None
                )

                if handoff_or_question:
                    step.status = "waiting_for_user"
                    task.pending_question = {
                        "taskId": task.id,
                        "stepId": step.id,
                        "question": handoff_or_question["question"],
                        "fieldName": handoff_or_question.get("fieldName"),
                        "options": handoff_or_question.get("options"),
                    }
                    self._emit_phase(task, "WAITING_FOR_USER", handoff_or_question["question"])
                    self._emit("ask_user", task.pending_question)

                    loop = asyncio.get_running_loop()
                    control.question_future = loop.create_future()
                    answer = await control.question_future
                    control.question_future = None
                    task.pending_question = None

                    if control.aborted:
                        raise asyncio.CancelledError()

                    key = handoff_or_question.get("fieldName") or step.id
                    task.user_answers[str(key)] = answer
                    step.output = {**(outcome.output or {}), "answer": answer}
                else:
                    step.output = outcome.output

                if isinstance(outcome.output, dict):
                    sigs = outcome.output.get("injectionSignals")
                    if isinstance(sigs, list):
                        for sig in sigs:
                            if isinstance(sig, str) and sig not in task.injection_signals_detected:
                                task.injection_signals_detected.append(sig)

                if outcome.explanation_card:
                    card = {
                        "id": str(uuid.uuid4()),
                        "stepId": step.id,
                        **outcome.explanation_card,
                        "createdAt": datetime.now(timezone.utc).isoformat(),
                    }
                    task.explanations.append(card)
                    self._emit("explanation.card", {"taskId": task.id, "card": card})

                step.status = "completed"
                step.verification_note = outcome.verification_note
                task.progress_percent = max(task.progress_percent, done_pct)
                self._emit_phase(task, "VERIFYING", outcome.verification_note)
                await asyncio.sleep(step_delay_s)

            task.current_step_id = None
            task.progress_percent = 100
            self._record_audit(task.id, "task-outcome", "task.outcome", "read", "allowed", f"Completed task: {task.goal}")
            self._emit_phase(task, "COMPLETED", f"Completed: {task.goal}")
        except asyncio.CancelledError:
            self._mark_cancelled(task, "Stopped by user.")
        except Exception as exc:
            task.error = redact_sensitive_text(str(exc) or "Unexpected orchestration failure.")
            task.current_step_id = None
            task.pending_permission = None
            task.pending_question = None
            self._record_audit(task.id, "task-outcome", "task.outcome", "read", "blocked", f"Task failed: {task.error}")
            self._emit_phase(task, "FAILED", task.error)
        finally:
            self._controls.pop(task.id, None)

    async def _execute_step(
        self, task: TaskRecord, step: PlannedStep, control: _TaskRuntimeControl
    ):
        step.attempts += 1

        def on_progress(summary: str, pct: int | None) -> None:
            task.status_message = summary
            if pct is not None:
                task.progress_percent = max(task.progress_percent, min(100, pct))
            self._emit_task(task)

        return await self._tool_registry.execute(
            step.tool_name,
            step.args,
            ToolContext(
                task_id=task.id,
                step_id=step.id,
                is_aborted=lambda: control.aborted,
                runtime_mode=self._runtime_mode,
                emit_progress=on_progress,
                dry_run=self._dry_run,
            ),
        )

    def approve_permission(self, task_id: str, step_id: str, approved: bool) -> tuple[bool, str | None]:
        task = self._current_task
        control = self._controls.get(task_id)
        if not task or task.id != task_id or not control or not control.permission_future:
            return False, "No matching permission request is awaiting approval."
        if not task.pending_permission or task.pending_permission.get("stepId") != step_id:
            return False, "Permission step mismatch."
        if not control.permission_future.done():
            control.permission_future.set_result(approved)
        return True, None

    def submit_user_answer(self, task_id: str, step_id: str, answer: str) -> tuple[bool, str | None]:
        trimmed = answer.strip()
        if not trimmed:
            return False, "Answer cannot be empty."
        task = self._current_task
        control = self._controls.get(task_id)
        if not task or task.id != task_id or not control or not control.question_future:
            return False, "No matching follow-up question is waiting for an answer."
        if not task.pending_question or task.pending_question.get("stepId") != step_id:
            return False, "Question step mismatch."
        if not control.question_future.done():
            control.question_future.set_result(trimmed)
        return True, None

    def approve_submission(self, task_id: str, approved: bool) -> tuple[bool, str | None]:
        task = self._current_task
        control = self._controls.get(task_id)
        if (
            not task
            or task.id != task_id
            or task.phase != "AWAITING_SUBMISSION_APPROVAL"
            or not control
            or not control.submission_future
        ):
            return False, "No application review is awaiting submission approval."
        self._record_audit(
            task.id,
            task.current_step_id or "review-gate",
            "submit_application",
            "irreversible",
            "approved" if approved else "denied",
            "User explicitly approved final submission after review." if approved else "User cancelled submission during review.",
        )
        if not control.submission_future.done():
            control.submission_future.set_result(approved)
        return True, None

    async def edit_review_field(self, task_id: str, field_id: str, new_value: str) -> tuple[bool, str | None, TaskRecord | None]:
        task = self._current_task
        if not task or task.id != task_id or task.phase != "AWAITING_SUBMISSION_APPROVAL" or not task.application_review:
            return False, "Fields can only be edited during pre-submission review.", task
        items = task.application_review.get("items") or []
        item = next((i for i in items if i.get("id") == field_id or i.get("elementId") == field_id), None)
        if item is None:
            return False, "Field not found in pre-submission review.", task
        trimmed = new_value.strip()
        if not trimmed:
            return False, "Updated field value cannot be empty.", task

        if self._browser_manager is not None:
            status = self._browser_manager.get_status()
            snap = status.last_snapshot
            fields = (snap.get("fields") if isinstance(snap, dict) else getattr(snap, "fields", None)) or []
            desc = next((f for f in fields if (f.get("elementId") if isinstance(f, dict) else getattr(f, "elementId", None)) == item.get("elementId")), None)
            if desc is not None:
                desc_dict = desc if isinstance(desc, dict) else desc.to_dict()
                val_res = validate_value_for_field(desc_dict, trimmed)
                if not val_res.valid:
                    return False, val_res.error_message or "Invalid value.", task
                tname = "select_dropdown_option" if desc_dict.get("category") == "dropdown" else "fill_form_field"
                targs = (
                    {"elementId": item["elementId"], "label": item["label"], "option": val_res.normalized_value}
                    if tname == "select_dropdown_option"
                    else {"elementId": item["elementId"], "label": item["label"], "value": val_res.normalized_value}
                )
                outcome = await self._tool_registry.execute(
                    tname,
                    targs,
                    ToolContext(task_id=task.id, step_id=f"edit-{item['elementId']}", is_aborted=lambda: False, runtime_mode=self._runtime_mode),
                )
                if not outcome.ok:
                    return False, outcome.error or "Could not update webpage field.", task
                item["value"] = val_res.normalized_value
                item["source"] = "user_answer"
                item["verified"] = True
                self._emit_task(task)
                return True, None, task

        if not item.get("editableLive"):
            return False, f'Field "{item.get("label")}" was filled on a previous page.', task
        item["value"] = trimmed
        item["source"] = "user_answer"
        self._emit_task(task)
        return True, None, task

    def stop_task(self, task_id: str | None = None, reason: str = "Stopped by user.") -> tuple[bool, TaskRecord | None]:
        task = self._current_task if (not task_id or (self._current_task and self._current_task.id == task_id)) else None
        if not task:
            return False, self._current_task

        control = self._controls.get(task.id)
        if control:
            control.aborted = True
            if control.permission_future and not control.permission_future.done():
                control.permission_future.cancel()
            if control.question_future and not control.question_future.done():
                control.question_future.cancel()
            if control.submission_future and not control.submission_future.done():
                control.submission_future.cancel()
            if control.background_task and not control.background_task.done():
                control.background_task.cancel()

        if task.phase not in ("COMPLETED", "FAILED", "CANCELLED"):
            self._mark_cancelled(task, reason)
            return True, task
        return False, task

    def _mark_cancelled(self, task: TaskRecord, reason: str) -> None:
        safe_reason = redact_sensitive_text(reason)
        for step in task.steps:
            if step.status in ("pending", "awaiting_permission", "waiting_for_user", "running"):
                step.status = "cancelled"
                step.verification_note = safe_reason
        task.current_step_id = None
        task.pending_permission = None
        task.pending_question = None
        self._record_audit(task.id, "task-outcome", "task.outcome", "read", "denied", f"Task cancelled: {safe_reason}")
        self._emit_phase(task, "CANCELLED", safe_reason)
