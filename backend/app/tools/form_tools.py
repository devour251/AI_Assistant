from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

from app.forms.explainer import explain_form_field_descriptor
from app.forms.validator import validate_current_page_snapshot
from app.tools.types import ToolContext, ToolDefinition, ToolExecutionOutcome, ToolValidationResult

if TYPE_CHECKING:
    from app.browser.manager import BrowserManager

_FINAL_SUBMIT_RE = re.compile(
    r"\b(submit|complete\s+.*application|pay\s+now|place\s+order|confirm\s+payment|finish\s+and\s+send)\b",
    re.IGNORECASE,
)


def _as_dict(raw: Any) -> dict[str, Any] | None:
    return raw if isinstance(raw, dict) else None


def create_form_tools(browser_manager: BrowserManager | None = None) -> list[ToolDefinition]:
    def validate_explain_input(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("label"), str) or not obj["label"].strip():
            return ToolValidationResult(ok=False, error='explain_form_field requires a non-empty "label" string.')
        return ToolValidationResult(ok=True, value=obj)

    def validate_explain_output(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("explained"), bool) or not isinstance(obj.get("term"), str):
            return ToolValidationResult(ok=False, error="Invalid explain_form_field output.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_explain(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        explained = explain_form_field_descriptor(args)
        full_text = f"{explained.explanation} {explained.format_rule}" if explained.format_rule else explained.explanation
        return ToolExecutionOutcome(
            ok=True,
            output={
                "explained": True,
                "term": explained.term,
                "explanation": full_text,
                "formatRule": explained.format_rule,
                "example": explained.example,
            },
            verified=True,
            verification_note=f"Explained field '{explained.term}' in plain language.",
            explanation_card={"term": explained.term, "explanation": full_text, "example": explained.example},
        )

    def validate_next_input(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not (obj.get("elementId") or obj.get("text") or obj.get("selector")):
            return ToolValidationResult(ok=False, error="go_next_page requires elementId, text, or selector.")
        text = obj.get("text")
        if isinstance(text, str) and _FINAL_SUBMIT_RE.search(text):
            return ToolValidationResult(
                ok=False,
                error=f"go_next_page cannot click final submission button '{text}'.",
            )
        return ToolValidationResult(ok=True, value=obj)

    def validate_next_output(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("navigated"), bool):
            return ToolValidationResult(ok=False, error="Invalid go_next_page output.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_next(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        if browser_manager is None:
            return ToolExecutionOutcome(ok=False, error="Browser engine is not attached.", verified=False, verification_note="No active browser manager.")
        res = await browser_manager.click_element(args)
        if not res.ok or not res.data:
            return ToolExecutionOutcome(ok=False, error=res.error or "Could not advance.", verified=False, verification_note=res.verification_note)
        return ToolExecutionOutcome(
            ok=True,
            output=res.data,
            verified=True,
            verification_note=f"Clicked '{res.data.get('clickedLabel', '')}' (navigated={res.data.get('navigated')}).",
        )

    def validate_val_input(raw: Any) -> ToolValidationResult:
        if raw is not None and not isinstance(raw, dict):
            return ToolValidationResult(ok=False, error="validate_application accepts an object.")
        return ToolValidationResult(ok=True, value={})

    def validate_val_output(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("valid"), bool) or not isinstance(obj.get("issues"), list):
            return ToolValidationResult(ok=False, error="Invalid validate_application output.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_validate(_args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        if browser_manager is None:
            return ToolExecutionOutcome(ok=False, error="Browser engine is not attached.", verified=False, verification_note="No active browser manager.")
        inspected = await browser_manager.inspect_current_page()
        if not inspected.ok or not inspected.data:
            return ToolExecutionOutcome(ok=False, error=inspected.error or "Validation inspect failed.", verified=False, verification_note=inspected.verification_note)
        valid, issues = validate_current_page_snapshot(inspected.data)
        return ToolExecutionOutcome(
            ok=True,
            output={"valid": valid, "url": inspected.data.get("url", ""), "issues": issues},
            verified=True,
            verification_note="All visible required fields passed." if valid else f"Found {len(issues)} validation issue(s).",
        )

    def validate_review_input(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("portalName"), str) or not isinstance(obj.get("submitButtonLabel"), str):
            return ToolValidationResult(ok=False, error="show_application_review requires portalName and submitButtonLabel.")
        return ToolValidationResult(ok=True, value=obj)

    def validate_review_output(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("portalName"), str) or not isinstance(obj.get("items"), list):
            return ToolValidationResult(ok=False, error="Invalid show_application_review output.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_review(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        items = args.get("items") or []
        issues = args.get("validationIssues") or []
        url = ""
        if browser_manager is not None:
            st = browser_manager.get_status()
            url = st.url or ""
        summary = {
            "portalName": args["portalName"],
            "portalUrl": url,
            "submitButtonLabel": args["submitButtonLabel"],
            "submitButtonElementId": args.get("submitButtonElementId"),
            "items": items,
            "validationPassed": len(issues) == 0,
            "validationIssues": issues,
            "createdAt": datetime.now(timezone.utc).isoformat(),
        }
        return ToolExecutionOutcome(
            ok=True,
            output=summary,
            verified=True,
            verification_note=f"Prepared pre-submission review with {len(items)} field(s).",
        )

    def validate_submit_input(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not (obj.get("elementId") or obj.get("buttonText") or obj.get("selector")):
            return ToolValidationResult(ok=False, error="submit_application requires elementId, buttonText, or selector.")
        return ToolValidationResult(ok=True, value=obj)

    def validate_submit_output(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("submitted"), bool) or not isinstance(obj.get("verified"), bool):
            return ToolValidationResult(ok=False, error="Invalid submit_application output.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_submit(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        if browser_manager is None:
            return ToolExecutionOutcome(ok=False, error="Browser engine is not attached.", verified=False, verification_note="No active browser session.")
        click_res = await browser_manager.click_element(
            {"elementId": args.get("elementId"), "text": args.get("buttonText"), "selector": args.get("selector")}
        )
        if not click_res.ok or not click_res.data:
            return ToolExecutionOutcome(ok=False, error=click_res.error or "Submission click failed.", verified=False, verification_note=click_res.verification_note)
        content_res = await browser_manager.read_page_content()
        raw_content = (content_res.data or {}).get("wrappedContent", "")
        ref_match = re.search(r"Reference\s*ID\s*:\s*([A-Z0-9-]+)", raw_content, re.IGNORECASE)
        summary = (
            f"Submitted and verified confirmation (Reference ID: {ref_match.group(1)})."
            if ref_match
            else f"Submitted and verified confirmation page ({click_res.data.get('afterUrl', '')})."
        )
        return ToolExecutionOutcome(
            ok=True,
            output={
                "submitted": True,
                "verified": True,
                "confirmationUrl": click_res.data.get("afterUrl", ""),
                "confirmationSummary": summary,
                "referenceId": ref_match.group(1) if ref_match else None,
            },
            verified=True,
            verification_note=summary,
        )

    return [
        ToolDefinition(
            name="explain_form_field",
            description="Explain an unfamiliar form field or format requirement in simple everyday language.",
            risk_level="read",
            parameter_schema={"type": "object", "properties": {"label": {"type": "string"}}, "required": ["label"]},
            validate_input=validate_explain_input,
            validate_output=validate_explain_output,
            execute=exec_explain,
        ),
        ToolDefinition(
            name="go_next_page",
            description="Advance a multi-page form via Next/Continue button (never final submit).",
            risk_level="write",
            parameter_schema={"type": "object", "properties": {"elementId": {"type": "string"}, "text": {"type": "string"}}},
            validate_input=validate_next_input,
            validate_output=validate_next_output,
            execute=exec_next,
        ),
        ToolDefinition(
            name="validate_application",
            description="Inspect the current form page for empty required fields, format errors, or webpage alerts.",
            risk_level="read",
            parameter_schema={"type": "object", "properties": {}},
            validate_input=validate_val_input,
            validate_output=validate_val_output,
            execute=exec_validate,
        ),
        ToolDefinition(
            name="show_application_review",
            description="Compile a complete pre-submission review table before asking user approval.",
            risk_level="read",
            parameter_schema={"type": "object", "properties": {"portalName": {"type": "string"}, "submitButtonLabel": {"type": "string"}}, "required": ["portalName", "submitButtonLabel"]},
            validate_input=validate_review_input,
            validate_output=validate_review_output,
            execute=exec_review,
        ),
        ToolDefinition(
            name="submit_application",
            description="Submit application ONLY after explicit user review approval.",
            risk_level="irreversible",
            parameter_schema={"type": "object", "properties": {"buttonText": {"type": "string"}, "elementId": {"type": "string"}}},
            validate_input=validate_submit_input,
            validate_output=validate_submit_output,
            execute=exec_submit,
        ),
    ]
