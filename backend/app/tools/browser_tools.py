from __future__ import annotations

from typing import Any

from app.browser.manager import BrowserManager
from app.safety.policy import validate_safe_url
from app.tools.types import ToolContext, ToolDefinition, ToolExecutionOutcome, ToolValidationResult


def _as_dict(raw: Any) -> dict[str, Any] | None:
    return raw if isinstance(raw, dict) else None


def create_browser_tools(browser_manager: BrowserManager) -> list[ToolDefinition]:
    def validate_navigate_in(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("url"), str):
            return ToolValidationResult(ok=False, error='navigate_url requires a string "url" parameter.')
        check = validate_safe_url(obj["url"])
        if not check["valid"]:
            return ToolValidationResult(ok=False, error=check.get("reason") or "Invalid URL.")
        reason = obj.get("reason")
        return ToolValidationResult(
            ok=True,
            value={
                "url": check["normalized"],
                "reason": reason.strip()[:240] if isinstance(reason, str) else None,
            },
        )

    def validate_navigate_out(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if (
            obj is None
            or not isinstance(obj.get("opened"), bool)
            or not isinstance(obj.get("url"), str)
            or not isinstance(obj.get("domain"), str)
            or not isinstance(obj.get("title"), str)
        ):
            return ToolValidationResult(ok=False, error="Invalid navigate_url output payload.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_navigate(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        res = await browser_manager.navigate_to(args["url"])
        if not res.ok or not res.data:
            return ToolExecutionOutcome(
                ok=False, error=res.error or "Failed to navigate.", verified=False, verification_note=res.verification_note
            )
        return ToolExecutionOutcome(
            ok=True,
            output=res.data,
            verified=res.verified,
            verification_note=res.verification_note,
            requires_user_handoff=res.requires_user_handoff,
        )

    navigate_url_tool = ToolDefinition(
        name="navigate_url",
        description="Navigate the controlled browser to a user-approved http/https website URL and verify page load.",
        risk_level="write",
        parameter_schema={
            "type": "object",
            "properties": {
                "url": {"type": "string"},
                "reason": {"type": "string"},
            },
            "required": ["url"],
        },
        validate_input=validate_navigate_in,
        validate_output=validate_navigate_out,
        execute=exec_navigate,
    )

    def validate_empty_in(raw: Any) -> ToolValidationResult:
        if raw is not None and not isinstance(raw, dict):
            return ToolValidationResult(ok=False, error="Expected an object argument.")
        return ToolValidationResult(ok=True, value={})

    def validate_inspect_out(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("url"), str) or not isinstance(obj.get("counts"), dict):
            return ToolValidationResult(ok=False, error="Invalid inspect_current_page output payload.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_inspect(_args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        res = await browser_manager.inspect_current_page()
        if not res.ok or not res.data:
            return ToolExecutionOutcome(
                ok=False, error=res.error or "Inspection failed.", verified=False, verification_note=res.verification_note
            )
        return ToolExecutionOutcome(
            ok=True,
            output=res.data,
            verified=res.verified,
            verification_note=res.verification_note,
            requires_user_handoff=res.requires_user_handoff,
        )

    inspect_current_page_tool = ToolDefinition(
        name="inspect_current_page",
        description="Inspect the current webpage DOM and accessibility structure.",
        risk_level="read",
        parameter_schema={"type": "object", "properties": {}},
        validate_input=validate_empty_in,
        validate_output=validate_inspect_out,
        execute=exec_inspect,
    )

    def validate_read_out(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("url"), str) or not isinstance(obj.get("wrappedContent"), str):
            return ToolValidationResult(ok=False, error="Invalid read_page_content output payload.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_read(_args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        res = await browser_manager.read_page_content()
        if not res.ok or not res.data:
            return ToolExecutionOutcome(
                ok=False, error=res.error or "Read failed.", verified=False, verification_note=res.verification_note
            )
        return ToolExecutionOutcome(
            ok=True, output=res.data, verified=res.verified, verification_note=res.verification_note
        )

    read_page_content_tool = ToolDefinition(
        name="read_page_content",
        description="Read visible text from the current webpage wrapped safely as untrusted external data.",
        risk_level="read",
        parameter_schema={"type": "object", "properties": {}},
        validate_input=validate_empty_in,
        validate_output=validate_read_out,
        execute=exec_read,
    )

    def validate_fields_out(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("url"), str) or not isinstance(obj.get("fields"), list):
            return ToolValidationResult(ok=False, error="Invalid identify_form_fields output payload.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_fields(_args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        res = await browser_manager.inspect_current_page()
        if not res.ok or not res.data:
            return ToolExecutionOutcome(
                ok=False, error=res.error or "Could not identify form fields.", verified=False, verification_note=res.verification_note
            )
        fields = res.data.get("fields", [])
        return ToolExecutionOutcome(
            ok=True,
            output={"url": res.data["url"], "fieldCount": len(fields), "fields": fields},
            verified=True,
            verification_note=f"Identified {len(fields)} form controls across page and frames.",
            requires_user_handoff=res.requires_user_handoff,
        )

    identify_form_fields_tool = ToolDefinition(
        name="identify_form_fields",
        description="Identify form inputs, dropdowns, checkboxes, and radio buttons with accessibility metadata.",
        risk_level="read",
        parameter_schema={"type": "object", "properties": {}},
        validate_input=validate_empty_in,
        validate_output=validate_fields_out,
        execute=exec_fields,
    )

    def validate_click_in(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None:
            return ToolValidationResult(ok=False, error="click_element requires an argument object.")
        eid = obj.get("elementId").strip() if isinstance(obj.get("elementId"), str) else None
        sel = obj.get("selector").strip() if isinstance(obj.get("selector"), str) else None
        txt = obj.get("text").strip() if isinstance(obj.get("text"), str) else None
        if not eid and not sel and not txt:
            return ToolValidationResult(ok=False, error="click_element requires elementId, text, or selector.")
        return ToolValidationResult(ok=True, value={"elementId": eid, "selector": sel, "text": txt})

    def validate_click_out(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("clickedLabel"), str) or not isinstance(obj.get("navigated"), bool):
            return ToolValidationResult(ok=False, error="Invalid click_element output payload.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_click(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        res = await browser_manager.click_element(
            element_id=args.get("elementId"), selector=args.get("selector"), text=args.get("text")
        )
        if not res.ok or not res.data:
            return ToolExecutionOutcome(
                ok=False,
                error=res.error or "Click failed.",
                verified=False,
                verification_note=res.verification_note,
                requires_user_handoff=res.requires_user_handoff,
            )
        return ToolExecutionOutcome(ok=True, output=res.data, verified=res.verified, verification_note=res.verification_note)

    click_element_tool = ToolDefinition(
        name="click_element",
        description="Click a button or link and verify the resulting page state.",
        risk_level="write",
        parameter_schema={
            "type": "object",
            "properties": {
                "elementId": {"type": "string"},
                "selector": {"type": "string"},
                "text": {"type": "string"},
            },
        },
        validate_input=validate_click_in,
        validate_output=validate_click_out,
        execute=exec_click,
    )

    def validate_fill_in(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("value"), str):
            return ToolValidationResult(ok=False, error='fill_form_field requires a string "value" parameter.')
        eid = obj.get("elementId").strip() if isinstance(obj.get("elementId"), str) else None
        lbl = obj.get("label").strip() if isinstance(obj.get("label"), str) else None
        sel = obj.get("selector").strip() if isinstance(obj.get("selector"), str) else None
        if not eid and not lbl and not sel:
            return ToolValidationResult(ok=False, error="fill_form_field requires elementId, label, or selector.")
        return ToolValidationResult(ok=True, value={"elementId": eid, "label": lbl, "selector": sel, "value": obj["value"]})

    def validate_fill_out(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("fieldLabel"), str) or not isinstance(obj.get("verifiedValue"), str):
            return ToolValidationResult(ok=False, error="Invalid fill_form_field output payload.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_fill(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        res = await browser_manager.fill_form_field(
            value=args["value"],
            element_id=args.get("elementId"),
            selector=args.get("selector"),
            label=args.get("label"),
        )
        if not res.ok or not res.data:
            return ToolExecutionOutcome(
                ok=False,
                error=res.error or "Fill failed.",
                verified=False,
                verification_note=res.verification_note,
                requires_user_handoff=res.requires_user_handoff,
            )
        return ToolExecutionOutcome(ok=True, output=res.data, verified=res.verified, verification_note=res.verification_note)

    fill_form_field_tool = ToolDefinition(
        name="fill_form_field",
        description="Enter text into a visible, non-sensitive form field and re-read the value to verify success.",
        risk_level="write",
        parameter_schema={
            "type": "object",
            "properties": {
                "elementId": {"type": "string"},
                "label": {"type": "string"},
                "selector": {"type": "string"},
                "value": {"type": "string"},
            },
            "required": ["value"],
        },
        validate_input=validate_fill_in,
        validate_output=validate_fill_out,
        execute=exec_fill,
    )

    def validate_select_in(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("option"), str) or not obj["option"].strip():
            return ToolValidationResult(ok=False, error='select_dropdown_option requires a non-empty "option".')
        eid = obj.get("elementId").strip() if isinstance(obj.get("elementId"), str) else None
        lbl = obj.get("label").strip() if isinstance(obj.get("label"), str) else None
        sel = obj.get("selector").strip() if isinstance(obj.get("selector"), str) else None
        if not eid and not lbl and not sel:
            return ToolValidationResult(ok=False, error="select_dropdown_option requires elementId, label, or selector.")
        return ToolValidationResult(ok=True, value={"elementId": eid, "label": lbl, "selector": sel, "option": obj["option"].strip()})

    def validate_select_out(raw: Any) -> ToolValidationResult:
        obj = _as_dict(raw)
        if obj is None or not isinstance(obj.get("dropdownLabel"), str) or not isinstance(obj.get("selectedLabel"), str):
            return ToolValidationResult(ok=False, error="Invalid select_dropdown_option output payload.")
        return ToolValidationResult(ok=True, value=obj)

    async def exec_select(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
        res = await browser_manager.select_dropdown_option(
            option=args["option"],
            element_id=args.get("elementId"),
            selector=args.get("selector"),
            label=args.get("label"),
        )
        if not res.ok or not res.data:
            return ToolExecutionOutcome(
                ok=False, error=res.error or "Dropdown selection failed.", verified=False, verification_note=res.verification_note
            )
        return ToolExecutionOutcome(ok=True, output=res.data, verified=res.verified, verification_note=res.verification_note)

    select_dropdown_option_tool = ToolDefinition(
        name="select_dropdown_option",
        description="Select an option in a native or accessible custom dropdown and verify selected state.",
        risk_level="write",
        parameter_schema={
            "type": "object",
            "properties": {
                "elementId": {"type": "string"},
                "label": {"type": "string"},
                "selector": {"type": "string"},
                "option": {"type": "string"},
            },
            "required": ["option"],
        },
        validate_input=validate_select_in,
        validate_output=validate_select_out,
        execute=exec_select,
    )

    return [
        navigate_url_tool,
        inspect_current_page_tool,
        read_page_content_tool,
        identify_form_fields_tool,
        click_element_tool,
        fill_form_field_tool,
        select_dropdown_option_tool,
    ]
