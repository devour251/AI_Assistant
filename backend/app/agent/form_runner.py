from __future__ import annotations

import re
import uuid
from typing import Any

from app.agent.types import PlannedStep, TaskRecord
from app.documents.requirements import build_document_checklist
from app.forms.catalog import SUPPORTED_PORTALS, identify_supported_portal
from app.forms.mapper import (
    extract_initial_user_facts_from_instruction,
    group_inspectable_fields,
    map_form_fields_to_available_info,
)
from app.forms.validator import validate_value_for_field
from app.tools.types import ToolContext, ToolExecutionOutcome

_FINAL_SUBMIT_RE = re.compile(
    r"\b(submit|complete\s+.*application|pay\s+now|place\s+order|confirm\s+payment|finish\s+and\s+send)\b",
    re.IGNORECASE,
)
_NEXT_PAGE_RE = re.compile(r"\b(next|continue|proceed|step\s*2)\b", re.IGNORECASE)


def is_form_application_task(instruction: str) -> bool:
    lower = instruction.strip().lower()
    if not lower:
        return False
    if "sample portal" in lower or "sample bus pass" in lower or "inspect form" in lower:
        return False
    if re.search(r"\binspect\b", lower) and not re.search(r"\b(apply|fill|submit|register)\b", lower):
        return False
    return bool(
        re.search(
            r"\b(apply\s+for|fill(\s+out)?(\s+the)?\s+form|bus\s*pass|scholarship|library\s*(card|membership)?|submit\s+application|form\s+application|register\s+for\s+library)\b",
            lower,
        )
    )


def _upsert_filled_field(task: TaskRecord, item: dict[str, Any]) -> None:
    for idx, existing in enumerate(task.filled_fields):
        if existing.get("id") == item.get("id") or (
            existing.get("pageUrl") == item.get("pageUrl") and existing.get("elementId") == item.get("elementId")
        ):
            task.filled_fields[idx] = item
            return
    task.filled_fields.append(item)


async def run_dynamic_form_application(
    task: TaskRecord,
    control: Any,
    orchestrator: Any,
    local_portal_base_url: str,
    profile_seed: dict[str, str] | None = None,
) -> None:
    user_facts = extract_initial_user_facts_from_instruction(task.instruction, profile_seed)
    orchestrator._emit_phase(task, "OBSERVING", "Understanding your application request...")
    task.progress_percent = 10

    def make_step(title: str, tool_name: str, args: dict[str, Any], rationale: str) -> PlannedStep:
        tool = orchestrator._tool_registry.get(tool_name)
        return PlannedStep(
            id=str(uuid.uuid4()),
            title=title,
            tool_name=tool_name,
            args=args,
            rationale=rationale,
            risk_level=tool.risk_level if tool else "write",
        )

    async def run_tracked(
        step: PlannedStep,
        policy_context: dict[str, Any] | None = None,
    ) -> ToolExecutionOutcome:
        task.steps.append(step)
        task.current_step_id = step.id
        orchestrator._emit_task(task)

        tool = orchestrator._tool_registry.get(step.tool_name)
        decision = orchestrator._policy_engine.evaluate(tool, step.args, policy_context)
        if not decision.allowed:
            step.status = "failed"
            step.error = decision.reason
            step.verification_note = "Blocked by deterministic SafetyPolicyEngine."
            orchestrator._record_audit(task.id, step.id, step.tool_name, step.risk_level, "blocked", decision.reason)
            orchestrator._emit_task(task)
            return ToolExecutionOutcome(ok=False, error=decision.reason, verified=False, verification_note=decision.reason)

        if decision.requires_permission:
            prompt = decision.permission_prompt or f"Allow {step.tool_name}?"
            step.status = "awaiting_permission"
            step.permission_prompt = prompt
            approved = await orchestrator._request_step_permission(task, control, step, prompt)
            if not approved:
                step.status = "denied"
                step.verification_note = "Declined by user."
                orchestrator._record_audit(task.id, step.id, step.tool_name, step.risk_level, "denied", prompt)
                orchestrator._emit_task(task)
                return ToolExecutionOutcome(ok=False, error=f"User declined permission for {step.title}.", verified=False, verification_note="Declined by user.")
            orchestrator._record_audit(task.id, step.id, step.tool_name, step.risk_level, "approved", prompt)
        else:
            orchestrator._record_audit(task.id, step.id, step.tool_name, step.risk_level, "allowed", decision.reason)

        step.status = "running"
        step.attempts += 1
        orchestrator._emit_phase(task, "EXECUTING", f"Running: {step.title}")

        outcome = await orchestrator._tool_registry.execute(
            step.tool_name,
            step.args,
            ToolContext(
                task_id=task.id,
                step_id=step.id,
                is_aborted=lambda: control.aborted,
                runtime_mode=orchestrator._runtime_mode,
                emit_progress=lambda summary, pct=None: orchestrator._emit_progress(task, summary, pct),
                dry_run=orchestrator._dry_run,
            ),
        )
        if outcome.ok:
            step.status = "completed"
            step.output = outcome.output
            step.verification_note = outcome.verification_note
            if outcome.explanation_card:
                orchestrator._add_explanation(task, step.id, outcome.explanation_card)
            orchestrator._emit_phase(task, "VERIFYING", outcome.verification_note)
        else:
            step.status = "failed"
            step.error = outcome.error or "Tool execution failed."
            step.verification_note = outcome.verification_note
            orchestrator._emit_task(task)
        return outcome

    portal = identify_supported_portal(task.instruction, local_portal_base_url)
    if portal is None:
        pick_step = make_step(
            "Identify target application portal",
            "ask_user",
            {"question": "Which application would you like me to help you fill out?", "fieldName": "portalChoice"},
            "Ask user instead of guessing.",
        )
        task.steps.push(pick_step) if hasattr(task.steps, "push") else task.steps.append(pick_step)
        chosen = await orchestrator._ask_step_question(
            task,
            control,
            pick_step,
            "Which application would you like me to help you fill out?",
            "portalChoice",
            [p.name for p in SUPPORTED_PORTALS],
        )
        pick_step.status = "completed"
        pick_step.output = {"answer": chosen}
        portal = identify_supported_portal(chosen, local_portal_base_url)
        if portal is None:
            raise RuntimeError(f"Could not identify supported portal from '{chosen}'.")

    task.goal = f"Fill {portal.portal_name} safely with review before submission"
    doc_vault = getattr(orchestrator, "_document_vault", None)
    prof_vault = getattr(orchestrator, "_profile_vault", None)
    task.document_checklist = build_document_checklist(
        portal.portal_id,
        selected_documents=doc_vault.list_documents() if doc_vault else [],
    )
    task.progress_percent = 18
    orchestrator._emit_phase(task, "PLANNING", f"Identified target portal: {portal.portal_name}. Opening after permission...")

    open_res = await run_tracked(
        make_step(
            f"Open {portal.portal_name}",
            "open_browser",
            {"url": portal.url, "purpose": f"Open {portal.portal_name}"},
            "Requires explicit permission before launching browser.",
        )
    )
    if not open_res.ok:
        raise RuntimeError(open_res.error or "Could not open portal.")

    submitted_ok = False
    final_msg = ""
    profile_requested = False

    for page_loop in range(1, 7):
        inspect_res = await run_tracked(
            make_step(f"Inspect form page {page_loop}", "inspect_current_page", {}, "Inspect form layout.")
        )
        if not inspect_res.ok:
            raise RuntimeError(inspect_res.error or "Inspection failed.")
        if inspect_res.requires_user_handoff:
            handoff_step = make_step(
                "Wait for manual security verification",
                "ask_user",
                {"question": inspect_res.requires_user_handoff["reason"], "fieldName": "handoff"},
                "Never bypass passwords/CAPTCHA.",
            )
            task.steps.append(handoff_step)
            await orchestrator._ask_step_question(
                task,
                control,
                handoff_step,
                f"{inspect_res.requires_user_handoff['reason']} Please complete it manually.",
                "handoff",
                ["Completed in browser"],
            )
            handoff_step.status = "completed"
            inspect_res = await run_tracked(
                make_step(f"Re-inspect page {page_loop}", "inspect_current_page", {}, "Verify after handoff.")
            )

        await run_tracked(make_step(f"Read page {page_loop} instructions safely", "read_page_content", {}, "Quarantine untrusted page text."))
        fields_res = await run_tracked(make_step(f"Identify page {page_loop} form fields", "identify_form_fields", {}, "Detect inputs & constraints."))
        if not fields_res.ok:
            raise RuntimeError(fields_res.error or "Field identification failed.")

        raw_fields = (fields_res.output or {}).get("fields") or []
        snap = inspect_res.output or {}
        page_url = snap.get("url") or portal.url
        page_title = snap.get("title") or portal.portal_name

        task.document_checklist = build_document_checklist(
            portal.portal_id,
            fields=raw_fields,
            selected_documents=doc_vault.list_documents() if doc_vault else [],
        )
        orchestrator._emit_task(task)

        from app.forms.types import ProvidedUserFact

        if (
            not profile_requested
            and prof_vault is not None
            and prof_vault.has_saved_fields()
            and orchestrator._tool_registry.get("read_user_profile") is not None
        ):
            profile_requested = True
            labels = prof_vault.describe_stored_labels()
            prof_res = await run_tracked(
                make_step(
                    "Request permission to reuse saved profile details",
                    "read_user_profile",
                    {"purpose": f"Reuse saved profile details for {portal.portal_name}", "labelsPreview": labels},
                    "Always ask explicit permission before retrieving stored user profile data.",
                )
            )
            if prof_res.ok and isinstance((prof_res.output or {}).get("facts"), dict):
                for k, fact in (prof_res.output or {})["facts"].items():
                    if isinstance(fact, dict) and isinstance(fact.get("value"), str) and fact["value"].strip():
                        if k not in user_facts:
                            user_facts[k] = ProvidedUserFact(value=fact["value"].strip(), source="user_profile")

        units = group_inspectable_fields(raw_fields)
        candidates = map_form_fields_to_available_info(raw_fields, user_facts)

        answered_page: dict[str, tuple[str, str]] = {}

        for cand in candidates:
            unit = next((u for u in units if u["representative"].get("elementId") == cand.element_id), None)
            desc = unit["representative"] if unit else None
            if not desc:
                continue
            if cand.needs_explanation or cand.format_hint:
                await run_tracked(
                    make_step(
                        f'Explain "{cand.label}"',
                        "explain_form_field",
                        {
                            "label": desc.get("label", cand.label),
                            "controlType": desc.get("controlType", "text"),
                            "required": desc.get("required", False),
                            "pattern": desc.get("pattern"),
                            "maxLength": desc.get("maxLength"),
                            "ariaDescription": desc.get("ariaDescription"),
                            "placeholder": desc.get("placeholder"),
                            "options": desc.get("options"),
                        },
                        "Explain unfamiliar fields clearly.",
                    )
                )

            if not cand.needs_question and cand.mapped_value is not None:
                check = validate_value_for_field(desc, cand.mapped_value)
                if check.valid:
                    src = cand.source if cand.source in ("user_profile", "user_message", "user_answer") else "user_profile"
                    answered_page[cand.element_id] = (check.normalized_value, src)
                    continue

            prompt = f"{cand.question_text} ({cand.format_hint})" if (cand.format_hint and cand.format_hint not in cand.question_text) else cand.question_text
            resolved_val: str | None = None
            for _attempt in range(5):
                ask_step = make_step(f'Ask for "{cand.label}"', "ask_user", {"question": prompt, "fieldName": cand.canonical_key}, "Never guess values.")
                task.steps.append(ask_step)
                ans = await orchestrator._ask_step_question(task, control, ask_step, prompt, cand.canonical_key, cand.options)
                if not desc.get("required") and ans.strip().lower() == "skip":
                    ask_step.status = "completed"
                    ask_step.output = {"answer": "Skipped (optional)"}
                    resolved_val = ""
                    break
                val_res = validate_value_for_field(desc, ans)
                if val_res.valid:
                    ask_step.status = "completed"
                    ask_step.output = {"answer": val_res.normalized_value}
                    resolved_val = val_res.normalized_value
                    break
                ask_step.status = "failed"
                ask_step.error = val_res.error_message
                prompt = f'{val_res.error_message or "Invalid format."} Please enter a valid value for "{cand.label}":'

            if resolved_val is None:
                raise RuntimeError(f'Could not get valid answer for "{cand.label}".')
            if resolved_val != "":
                user_facts[cand.canonical_key] = ProvidedUserFact(value=resolved_val, source="user_answer")
                task.user_answers[cand.canonical_key] = resolved_val
                answered_page[cand.element_id] = (resolved_val, "user_answer")

        fill_cands = [c for c in candidates if c.element_id in answered_page]
        file_matches = [
            req
            for req in task.document_checklist
            if req.get("elementId")
            and req.get("status") == "verified"
            and req.get("selectedDocumentId")
            and req.get("selectedFileName")
            and any(rf.get("elementId") == req["elementId"] and rf.get("controlType") == "file" for rf in raw_fields)
        ]
        total_fill = len(fill_cands) + len(file_matches)
        if total_fill > 0:
            summary_labels = ", ".join(
                [c.label for c in fill_cands]
                + [f"{d['name']} ({d['selectedFileName']})" for d in file_matches]
            )
            gate_step = make_step(
                f"Approve filling {total_fill} field(s) on {page_title}",
                "fill_form_field",
                {"label": f"{total_fill} verified fields ({summary_labels})", "value": "[User-verified values]"},
                "Obtain permission before filling.",
            )
            task.steps.append(gate_step)
            gate_prompt = f'Allow assistant to enter your {total_fill} confirmed answer(s) into "{page_title}" ({summary_labels})?'
            gate_step.status = "awaiting_permission"
            gate_step.permission_prompt = gate_prompt
            approved = await orchestrator._request_step_permission(task, control, gate_step, gate_prompt)
            if not approved:
                gate_step.status = "denied"
                orchestrator._record_audit(task.id, gate_step.id, "fill_form_field", "write", "denied", gate_prompt)
                raise RuntimeError("User declined permission to fill webpage fields.")
            gate_step.status = "completed"
            orchestrator._record_audit(task.id, gate_step.id, "fill_form_field", "write", "approved", gate_prompt)

            for cand in fill_cands:
                val, src = answered_page[cand.element_id]
                unit = next((u for u in units if u["representative"].get("elementId") == cand.element_id), None)
                desc = unit["representative"] if unit else None
                if not desc:
                    continue
                review_val = val
                if desc.get("category") == "dropdown":
                    res = await run_tracked(
                        make_step(f'Select "{cand.label}"', "select_dropdown_option", {"elementId": cand.element_id, "label": cand.label, "option": val}, "Select option and verify."),
                        {"pageFillApproved": True},
                    )
                    if res.ok and isinstance((res.output or {}).get("selectedText"), str):
                        review_val = res.output["selectedText"]  # type: ignore[index]
                elif desc.get("controlType") == "radio" and unit and unit.get("radioGroupElements"):
                    radios = unit["radioGroupElements"]
                    target_r = next(
                        (r for r in radios if str(r.get("label", "")).strip().lower() == val.strip().lower() or str(r.get("currentValue", "")).strip().lower() == val.strip().lower()),
                        radios[0],
                    )
                    res = await run_tracked(
                        make_step(f'Select "{cand.label}"', "fill_form_field", {"elementId": target_r["elementId"], "label": cand.label, "value": "true"}, "Select radio option."),
                        {"pageFillApproved": True},
                    )
                    review_val = str(target_r.get("label", val))
                else:
                    res = await run_tracked(
                        make_step(f'Fill "{cand.label}"', "fill_form_field", {"elementId": cand.element_id, "label": cand.label, "value": val}, "Fill field and verify."),
                        {"pageFillApproved": True},
                    )
                    if desc.get("controlType") == "checkbox":
                        review_val = "Confirmed (Yes)" if val == "true" else "No"
                    elif res.ok and isinstance((res.output or {}).get("verifiedValue"), str):
                        review_val = res.output["verifiedValue"]  # type: ignore[index]
                if not res.ok:
                    raise RuntimeError(res.error or f'Failed to fill "{cand.label}".')
                _upsert_filled_field(
                    task,
                    {
                        "id": f"page{page_loop}-{cand.element_id}",
                        "elementId": cand.element_id,
                        "label": cand.label,
                        "controlType": cand.control_type,
                        "value": review_val,
                        "source": src,
                        "pageUrl": page_url,
                        "pageTitle": page_title,
                        "verified": True,
                        "editableLive": False,
                    },
                )

            for doc_req in file_matches:
                if orchestrator._tool_registry.get("attach_selected_document") is None:
                    continue
                att_res = await run_tracked(
                    make_step(
                        f'Attach "{doc_req["selectedFileName"]}"',
                        "attach_selected_document",
                        {
                            "documentId": doc_req["selectedDocumentId"],
                            "fileName": doc_req["selectedFileName"],
                            "elementId": doc_req["elementId"],
                            "label": doc_req["name"],
                        },
                        "Attach selected verified document.",
                    ),
                    {"pageFillApproved": True},
                )
                if not att_res.ok:
                    raise RuntimeError(att_res.error or f'Failed to attach "{doc_req["selectedFileName"]}".')
                _upsert_filled_field(
                    task,
                    {
                        "id": f"page{page_loop}-{doc_req['elementId']}",
                        "elementId": doc_req["elementId"],
                        "label": doc_req["name"],
                        "controlType": "file",
                        "value": doc_req["selectedFileName"],
                        "source": "user_profile",
                        "pageUrl": page_url,
                        "pageTitle": page_title,
                        "verified": True,
                        "editableLive": False,
                    },
                )

        buttons = snap.get("buttons") or []
        next_btn = next((b for b in buttons if _NEXT_PAGE_RE.search(str(b.get("label", ""))) and not _FINAL_SUBMIT_RE.search(str(b.get("label", "")))), None)
        submit_btn = next((b for b in buttons if _FINAL_SUBMIT_RE.search(str(b.get("label", "")))), None)

        val_out = await run_tracked(make_step(f"Validate {page_title}", "validate_application", {}, "Validate current page fields."))
        val_issues = list((val_out.output or {}).get("issues") or [])

        if next_btn:
            next_res = await run_tracked(
                make_step(
                    f'Advance via "{next_btn["label"]}"',
                    "go_next_page",
                    {"elementId": next_btn.get("elementId"), "text": next_btn.get("label")},
                    "Move to next page of form.",
                )
            )
            if not next_res.ok:
                raise RuntimeError(next_res.error or "Could not advance page.")
            if not (next_res.output or {}).get("navigated"):
                continue
            task.progress_percent = min(82, task.progress_percent + 20)
            continue

        current_ids = {str(f.get("elementId", "")) for f in raw_fields}
        for item in task.filled_fields:
            item["editableLive"] = item.get("elementId") in current_ids

        submit_label = str(submit_btn.get("label")) if submit_btn else "Submit Application"
        rev_res = await run_tracked(
            make_step(
                "Prepare complete pre-submission review",
                "show_application_review",
                {
                    "portalName": portal.portal_name,
                    "submitButtonLabel": submit_label,
                    "submitButtonElementId": submit_btn.get("elementId") if submit_btn else None,
                    "items": task.filled_fields,
                    "validationIssues": val_issues,
                },
                "Show pre-submission review before allowing submit.",
            )
        )
        if not rev_res.ok or not rev_res.output:
            raise RuntimeError(rev_res.error or "Could not build pre-submission review.")

        task.application_review = rev_res.output
        task.progress_percent = 92
        orchestrator._emit_phase(
            task,
            "AWAITING_SUBMISSION_APPROVAL",
            'Review every entered field below. Click "Approve & Submit Application" only when ready.',
        )

        approved_submit = await orchestrator._wait_for_submission_approval(control)
        if not approved_submit:
            task.current_step_id = None
            orchestrator._emit_phase(task, "CANCELLED", "Submission declined by user after review. Application was NOT submitted.")
            return

        sub_args = (
            {"elementId": submit_btn["elementId"], "buttonText": submit_label}
            if submit_btn and submit_btn.get("elementId")
            else {"buttonText": submit_label}
        )
        sub_res = await run_tracked(
            make_step(f'Submit via "{submit_label}"', "submit_application", sub_args, "Execute user-approved submission."),
            {"submissionApproved": True},
        )
        if not sub_res.ok:
            raise RuntimeError(sub_res.error or "Submission failed.")
        submitted_ok = True
        final_msg = str((sub_res.output or {}).get("confirmationSummary") or f"Submitted {portal.portal_name}.")
        break

    if not submitted_ok:
        raise RuntimeError("Form workflow ended before reaching final submission confirmation.")

    await run_tracked(
        make_step("Report verified application submission", "report_task_status", {"summary": final_msg, "progressPercent": 100}, "Report verified completion.")
    )
    task.current_step_id = None
    task.progress_percent = 100
    orchestrator._emit_phase(task, "COMPLETED", final_msg)
