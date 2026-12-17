from __future__ import annotations

import subprocess
import sys
import webbrowser
from typing import TYPE_CHECKING, Any
from urllib.parse import urlparse

from app.safety.policy import validate_allowed_app, validate_safe_url
from app.tools.browser_tools import create_browser_tools
from app.tools.form_tools import create_form_tools
from app.tools.profile_doc_tools import create_profile_doc_tools
from app.tools.registry import ToolRegistry
from app.tools.types import ToolContext, ToolDefinition, ToolExecutionOutcome, ToolValidationResult

if TYPE_CHECKING:
    from app.browser.manager import BrowserManager
    from app.documents.vault import RestrictedDocumentVault
    from app.profile.vault import EncryptedProfileVault


def _as_dict(raw: Any) -> dict[str, Any] | None:
    return raw if isinstance(raw, dict) else None


def _validate_open_browser_input(raw: Any) -> ToolValidationResult:
    obj = _as_dict(raw)
    if obj is None or not isinstance(obj.get("url"), str):
        return ToolValidationResult(ok=False, error='open_browser requires a string "url" parameter.')
    check = validate_safe_url(obj["url"])
    if not check["valid"]:
        return ToolValidationResult(ok=False, error=check.get("reason") or "Invalid URL.")
    purpose = obj.get("purpose")
    return ToolValidationResult(
        ok=True,
        value={
            "url": check["normalized"],
            "purpose": purpose.strip()[:240] if isinstance(purpose, str) else None,
        },
    )


def _validate_open_browser_output(raw: Any) -> ToolValidationResult:
    obj = _as_dict(raw)
    if (
        obj is None
        or not isinstance(obj.get("opened"), bool)
        or not isinstance(obj.get("url"), str)
        or not isinstance(obj.get("domain"), str)
        or not isinstance(obj.get("mode"), str)
    ):
        return ToolValidationResult(ok=False, error="Invalid open_browser output payload.")
    return ToolValidationResult(
        ok=True,
        value={
            "opened": obj["opened"],
            "url": obj["url"],
            "domain": obj["domain"],
            "mode": obj["mode"],
        },
    )


def create_open_browser_tool(browser_manager: BrowserManager | None = None) -> ToolDefinition:
    async def exec_open_browser(args: dict[str, Any], ctx: ToolContext) -> ToolExecutionOutcome:
        if browser_manager is not None and not ctx.dry_run:
            res = await browser_manager.navigate_to(args["url"])
            if not res.ok or not res.data:
                return ToolExecutionOutcome(
                    ok=False,
                    error=res.error or "Failed to open browser URL.",
                    verified=False,
                    verification_note=res.verification_note,
                )
            return ToolExecutionOutcome(
                ok=True,
                output={
                    "opened": res.data["opened"],
                    "url": res.data["url"],
                    "domain": res.data["domain"],
                    "mode": res.data["mode"],
                },
                verified=res.verified,
                verification_note=res.verification_note,
                requires_user_handoff=res.requires_user_handoff,
            )

        parsed = urlparse(args["url"])
        domain = parsed.hostname or ""
        mode = "controlled-launch-ready"
        if sys.platform == "win32" and ctx.runtime_mode == "windows-tauri" and not ctx.dry_run:
            opened = webbrowser.open(args["url"], new=2)
            mode = "windows-default-browser" if opened else "controlled-launch-ready"
        return ToolExecutionOutcome(
            ok=True,
            output={"opened": True, "url": args["url"], "domain": domain, "mode": mode},
            verified=True,
            verification_note=f"Verified safe target domain '{domain}' and prepared browser launch.",
        )

    return ToolDefinition(
        name="open_browser",
        description="Open an approved http/https website URL in a browser after receiving user permission.",
        risk_level="write",
        parameter_schema={
            "type": "object",
            "properties": {
                "url": {"type": "string", "description": "The full http:// or https:// website URL to open."},
                "purpose": {"type": "string", "description": "Short plain-language reason for opening the site."},
            },
            "required": ["url"],
        },
        validate_input=_validate_open_browser_input,
        validate_output=_validate_open_browser_output,
        execute=exec_open_browser,
    )


open_browser_tool = create_open_browser_tool()


def _validate_open_app_input(raw: Any) -> ToolValidationResult:
    obj = _as_dict(raw)
    if obj is None or not isinstance(obj.get("appName"), str):
        return ToolValidationResult(ok=False, error='open_application requires a string "appName" parameter.')
    check = validate_allowed_app(obj["appName"])
    if not check["valid"]:
        return ToolValidationResult(ok=False, error=check.get("reason") or "Application not allowed.")
    reason = obj.get("reason")
    return ToolValidationResult(
        ok=True,
        value={
            "appName": check["key"],
            "reason": reason.strip()[:240] if isinstance(reason, str) else None,
        },
    )


def _validate_open_app_output(raw: Any) -> ToolValidationResult:
    obj = _as_dict(raw)
    if (
        obj is None
        or not isinstance(obj.get("launched"), bool)
        or not isinstance(obj.get("application"), str)
        or not isinstance(obj.get("executable"), str)
        or not isinstance(obj.get("mode"), str)
    ):
        return ToolValidationResult(ok=False, error="Invalid open_application output payload.")
    return ToolValidationResult(
        ok=True,
        value={
            "launched": obj["launched"],
            "application": obj["application"],
            "executable": obj["executable"],
            "mode": obj["mode"],
        },
    )


async def _exec_open_application(args: dict[str, Any], ctx: ToolContext) -> ToolExecutionOutcome:
    check = validate_allowed_app(args["appName"])
    if not check["valid"]:
        return ToolExecutionOutcome(
            ok=False,
            error=check.get("reason") or "Application not on allow-list.",
            verified=False,
            verification_note="Allow-list verification failed.",
        )
    mode = "allowlisted-command"
    if sys.platform == "win32" and ctx.runtime_mode == "windows-tauri" and not ctx.dry_run:
        subprocess.Popen([check["windowsExe"]], shell=False)
        mode = "windows-process-launched"
    return ToolExecutionOutcome(
        ok=True,
        output={
            "launched": True,
            "application": check["label"],
            "executable": check["windowsExe"],
            "mode": mode,
        },
        verified=True,
        verification_note=f"Verified '{check['label']}' ({check['windowsExe']}) against desktop allow-list.",
    )


open_application_tool = ToolDefinition(
    name="open_application",
    description="Launch an allow-listed Windows desktop application (notepad, calculator, explorer, edge, chrome, paint) with user permission.",
    risk_level="write",
    parameter_schema={
        "type": "object",
        "properties": {
            "appName": {
                "type": "string",
                "description": "Allow-listed application name: notepad, calculator, explorer, edge, chrome, or paint.",
            },
            "reason": {"type": "string", "description": "Short explanation of why the app is needed."},
        },
        "required": ["appName"],
    },
    validate_input=_validate_open_app_input,
    validate_output=_validate_open_app_output,
    execute=_exec_open_application,
)


def _validate_ask_user_input(raw: Any) -> ToolValidationResult:
    obj = _as_dict(raw)
    if obj is None or not isinstance(obj.get("question"), str) or not obj["question"].strip():
        return ToolValidationResult(ok=False, error='ask_user requires a non-empty "question" string.')
    question = obj["question"].strip()[:600]
    field_name = obj.get("fieldName")
    raw_options = obj.get("options")
    options = (
        [opt.strip() for opt in raw_options if isinstance(opt, str) and opt.strip()][:6]
        if isinstance(raw_options, list)
        else None
    )
    return ToolValidationResult(
        ok=True,
        value={
            "question": question,
            "fieldName": field_name.strip()[:80] if isinstance(field_name, str) else None,
            "options": options,
        },
    )


def _validate_ask_user_output(raw: Any) -> ToolValidationResult:
    obj = _as_dict(raw)
    if obj is None or not isinstance(obj.get("asked"), bool) or not isinstance(obj.get("question"), str):
        return ToolValidationResult(ok=False, error="Invalid ask_user output payload.")
    return ToolValidationResult(
        ok=True,
        value={
            "asked": obj["asked"],
            "question": obj["question"],
            "fieldName": obj.get("fieldName") if isinstance(obj.get("fieldName"), str) else None,
            "options": obj.get("options") if isinstance(obj.get("options"), list) else None,
        },
    )


async def _exec_ask_user(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
    payload = {
        "question": args["question"],
        "fieldName": args.get("fieldName"),
        "options": args.get("options"),
    }
    return ToolExecutionOutcome(
        ok=True,
        output={"asked": True, **payload},
        verified=True,
        verification_note="Question queued for user response.",
        requires_user_input=payload,
    )


ask_user_tool = ToolDefinition(
    name="ask_user",
    description="Pause the task and ask the user a clear follow-up question when required information is missing.",
    risk_level="read",
    parameter_schema={
        "type": "object",
        "properties": {
            "question": {"type": "string", "description": "Clear plain-language question for the user."},
            "fieldName": {"type": "string", "description": "Optional field label being collected."},
            "options": {"type": "array", "items": {"type": "string"}, "description": "Optional quick-choice buttons."},
        },
        "required": ["question"],
    },
    validate_input=_validate_ask_user_input,
    validate_output=_validate_ask_user_output,
    execute=_exec_ask_user,
)


def _validate_explain_input(raw: Any) -> ToolValidationResult:
    obj = _as_dict(raw)
    if (
        obj is None
        or not isinstance(obj.get("term"), str)
        or not obj["term"].strip()
        or not isinstance(obj.get("explanation"), str)
        or not obj["explanation"].strip()
    ):
        return ToolValidationResult(
            ok=False, error='explain_information requires non-empty "term" and "explanation" strings.'
        )
    example = obj.get("example")
    return ToolValidationResult(
        ok=True,
        value={
            "term": obj["term"].strip()[:120],
            "explanation": obj["explanation"].strip()[:1200],
            "example": example.strip()[:300] if isinstance(example, str) else None,
        },
    )


def _validate_explain_output(raw: Any) -> ToolValidationResult:
    obj = _as_dict(raw)
    if (
        obj is None
        or not isinstance(obj.get("explained"), bool)
        or not isinstance(obj.get("term"), str)
        or not isinstance(obj.get("explanation"), str)
    ):
        return ToolValidationResult(ok=False, error="Invalid explain_information output payload.")
    return ToolValidationResult(
        ok=True,
        value={
            "explained": obj["explained"],
            "term": obj["term"],
            "explanation": obj["explanation"],
            "example": obj.get("example") if isinstance(obj.get("example"), str) else None,
        },
    )


async def _exec_explain_information(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
    card = {
        "term": args["term"],
        "explanation": args["explanation"],
        "example": args.get("example"),
    }
    return ToolExecutionOutcome(
        ok=True,
        output={"explained": True, **card},
        verified=True,
        verification_note=f"Delivered plain-language explanation for '{args['term']}'.",
        explanation_card=card,
    )


explain_information_tool = ToolDefinition(
    name="explain_information",
    description="Explain an unfamiliar technical term, document requirement, or form field in simple everyday language.",
    risk_level="read",
    parameter_schema={
        "type": "object",
        "properties": {
            "term": {"type": "string", "description": "The unfamiliar term or requirement."},
            "explanation": {"type": "string", "description": "Simple beginner-friendly explanation."},
            "example": {"type": "string", "description": "Optional concrete example."},
        },
        "required": ["term", "explanation"],
    },
    validate_input=_validate_explain_input,
    validate_output=_validate_explain_output,
    execute=_exec_explain_information,
)


def _validate_report_status_input(raw: Any) -> ToolValidationResult:
    obj = _as_dict(raw)
    if obj is None or not isinstance(obj.get("summary"), str) or not obj["summary"].strip():
        return ToolValidationResult(ok=False, error='report_task_status requires a non-empty "summary".')
    pct_raw = obj.get("progressPercent")
    if isinstance(pct_raw, bool) or not isinstance(pct_raw, (int, float)):
        return ToolValidationResult(ok=False, error="progressPercent must be a number between 0 and 100.")
    if pct_raw < 0 or pct_raw > 100:
        return ToolValidationResult(ok=False, error="progressPercent must be a number between 0 and 100.")
    return ToolValidationResult(
        ok=True,
        value={"summary": obj["summary"].strip()[:500], "progressPercent": round(pct_raw)},
    )


def _validate_report_status_output(raw: Any) -> ToolValidationResult:
    obj = _as_dict(raw)
    if (
        obj is None
        or not isinstance(obj.get("reported"), bool)
        or not isinstance(obj.get("summary"), str)
        or isinstance(obj.get("progressPercent"), bool)
        or not isinstance(obj.get("progressPercent"), (int, float))
    ):
        return ToolValidationResult(ok=False, error="Invalid report_task_status output payload.")
    return ToolValidationResult(
        ok=True,
        value={
            "reported": obj["reported"],
            "summary": obj["summary"],
            "progressPercent": int(obj["progressPercent"]),
        },
    )


async def _exec_report_task_status(args: dict[str, Any], ctx: ToolContext) -> ToolExecutionOutcome:
    if ctx.emit_progress:
        ctx.emit_progress(args["summary"], args["progressPercent"])
    return ToolExecutionOutcome(
        ok=True,
        output={
            "reported": True,
            "summary": args["summary"],
            "progressPercent": args["progressPercent"],
        },
        verified=True,
        verification_note=f"Progress reported ({args['progressPercent']}%).",
    )


report_task_status_tool = ToolDefinition(
    name="report_task_status",
    description="Report structured progress and next guidance clearly to the user.",
    risk_level="read",
    parameter_schema={
        "type": "object",
        "properties": {
            "summary": {"type": "string", "description": "Short status update in plain English."},
            "progressPercent": {"type": "number", "description": "Completion percentage from 0 to 100."},
        },
        "required": ["summary", "progressPercent"],
    },
    validate_input=_validate_report_status_input,
    validate_output=_validate_report_status_output,
    execute=_exec_report_task_status,
)


def create_default_tool_registry(
    browser_manager: BrowserManager | None = None,
    profile_vault: EncryptedProfileVault | None = None,
    document_vault: RestrictedDocumentVault | None = None,
) -> ToolRegistry:
    registry = ToolRegistry()
    registry.register(create_open_browser_tool(browser_manager))
    if browser_manager is not None:
        for tool in create_browser_tools(browser_manager):
            registry.register(tool)
        for tool in create_form_tools(browser_manager):
            registry.register(tool)
    for tool in create_profile_doc_tools(profile_vault, document_vault, browser_manager):
        registry.register(tool)
    registry.register(open_application_tool)
    registry.register(ask_user_tool)
    registry.register(explain_information_tool)
    registry.register(report_task_status_tool)
    return registry
