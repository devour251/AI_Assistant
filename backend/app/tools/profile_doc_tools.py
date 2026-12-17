from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.profile.vault import is_forbidden_profile_secret
from app.tools.types import ToolContext, ToolDefinition, ToolExecutionOutcome, ToolValidationResult

if TYPE_CHECKING:
    from app.browser.manager import BrowserManager
    from app.documents.vault import RestrictedDocumentVault
    from app.profile.vault import EncryptedProfileVault


def _as_dict(raw: Any) -> dict[str, Any] | None:
    return raw if isinstance(raw, dict) else None


def create_profile_doc_tools(
    profile_vault: EncryptedProfileVault | None = None,
    document_vault: RestrictedDocumentVault | None = None,
    browser_manager: BrowserManager | None = None,
) -> list[ToolDefinition]:
    tools: list[ToolDefinition] = []

    if profile_vault is not None:
        def val_read_in(raw: Any) -> ToolValidationResult:
            obj = _as_dict(raw if raw is not None else {})
            if obj is None:
                return ToolValidationResult(ok=False, error="read_user_profile expects an object.")
            labels = obj.get("labelsPreview")
            clean_labels = (
                [x.strip()[:80] for x in labels if isinstance(x, str) and x.strip()]
                if isinstance(labels, list)
                else None
            )
            if clean_labels and any(is_forbidden_profile_secret(l) for l in clean_labels):
                return ToolValidationResult(ok=False, error="Blocked reading secret/password/OTP fields.")
            purpose = obj.get("purpose")
            return ToolValidationResult(
                ok=True,
                value={
                    "purpose": purpose.strip()[:240] if isinstance(purpose, str) else None,
                    "labelsPreview": clean_labels,
                },
            )

        def val_read_out(raw: Any) -> ToolValidationResult:
            obj = _as_dict(raw)
            if (
                obj is None
                or not isinstance(obj.get("retrieved"), bool)
                or not isinstance(obj.get("fieldCount"), int)
                or not isinstance(obj.get("labels"), list)
                or not isinstance(obj.get("facts"), dict)
            ):
                return ToolValidationResult(ok=False, error="Invalid read_user_profile output payload.")
            return ToolValidationResult(ok=True, value=obj)

        async def exec_read_profile(_args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
            if not profile_vault.has_saved_fields():
                return ToolExecutionOutcome(
                    ok=True,
                    output={"retrieved": True, "fieldCount": 0, "labels": [], "facts": {}},
                    verified=True,
                    verification_note="User profile is currently empty.",
                )
            facts = profile_vault.export_approved_task_facts()
            labels = [f["label"] for f in facts.values()]
            return ToolExecutionOutcome(
                ok=True,
                output={"retrieved": True, "fieldCount": len(facts), "labels": labels, "facts": facts},
                verified=True,
                verification_note=f"Loaded {len(facts)} approved field(s) from encrypted profile.",
            )

        tools.append(
            ToolDefinition(
                name="read_user_profile",
                description="Retrieve approved non-secret fields from encrypted user profile after permission.",
                risk_level="sensitive",
                parameter_schema={"type": "object", "properties": {"purpose": {"type": "string"}, "labelsPreview": {"type": "array"}}},
                validate_input=val_read_in,
                validate_output=val_read_out,
                execute=exec_read_profile,
            )
        )

    if document_vault is not None:
        def val_ocr_in(raw: Any) -> ToolValidationResult:
            obj = _as_dict(raw)
            if obj is None or not isinstance(obj.get("documentId"), str) or not obj["documentId"].strip():
                return ToolValidationResult(ok=False, error="extract_document_info requires documentId.")
            return ToolValidationResult(
                ok=True,
                value={
                    "documentId": obj["documentId"].strip()[:120],
                    "fileName": obj["fileName"].strip()[:120] if isinstance(obj.get("fileName"), str) else None,
                },
            )

        def val_ocr_out(raw: Any) -> ToolValidationResult:
            obj = _as_dict(raw)
            if obj is None or not isinstance(obj.get("extracted"), bool) or not isinstance(obj.get("extractedFields"), dict):
                return ToolValidationResult(ok=False, error="Invalid extract_document_info output.")
            return ToolValidationResult(ok=True, value=obj)

        async def exec_ocr(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
            res = document_vault.extract_text_ocr(args["documentId"])
            doc = document_vault.get_document(args["documentId"])
            if not res.get("ok") or not doc:
                return ToolExecutionOutcome(
                    ok=False,
                    error=str(res.get("error") or res.get("summary") or "OCR failed."),
                    verified=False,
                    verification_note=str(res.get("summary") or "OCR failed."),
                )
            return ToolExecutionOutcome(
                ok=True,
                output={
                    "extracted": True,
                    "documentId": doc["id"],
                    "fileName": doc["originalName"],
                    "engine": res["engine"],
                    "summary": res["summary"],
                    "extractedFields": res["extractedFields"],
                },
                verified=True,
                verification_note=res["summary"],
            )

        def val_attach_in(raw: Any) -> ToolValidationResult:
            obj = _as_dict(raw)
            if obj is None or not isinstance(obj.get("documentId"), str) or not obj["documentId"].strip():
                return ToolValidationResult(ok=False, error="attach_selected_document requires documentId.")
            eid = obj.get("elementId")
            sel = obj.get("selector")
            lbl = obj.get("label")
            if not (isinstance(eid, str) and eid.strip()) and not (isinstance(sel, str) and sel.strip()) and not (isinstance(lbl, str) and lbl.strip()):
                return ToolValidationResult(ok=False, error="attach_selected_document requires elementId, selector, or label.")
            return ToolValidationResult(
                ok=True,
                value={
                    "documentId": obj["documentId"].strip()[:120],
                    "fileName": obj["fileName"].strip()[:120] if isinstance(obj.get("fileName"), str) else None,
                    "elementId": eid.strip() if isinstance(eid, str) else None,
                    "selector": sel.strip() if isinstance(sel, str) else None,
                    "label": lbl.strip() if isinstance(lbl, str) else None,
                },
            )

        def val_attach_out(raw: Any) -> ToolValidationResult:
            obj = _as_dict(raw)
            if obj is None or not isinstance(obj.get("attached"), bool) or not isinstance(obj.get("fileName"), str):
                return ToolValidationResult(ok=False, error="Invalid attach_selected_document output.")
            return ToolValidationResult(ok=True, value=obj)

        async def exec_attach(args: dict[str, Any], _ctx: ToolContext) -> ToolExecutionOutcome:
            if browser_manager is None:
                return ToolExecutionOutcome(ok=False, error="Browser manager unavailable.", verified=False, verification_note="No browser manager.")
            doc = document_vault.get_document(args["documentId"])
            confined = document_vault.get_confined_file_path(args["documentId"])
            if not doc or not confined:
                return ToolExecutionOutcome(ok=False, error="Selected document missing from vault.", verified=False, verification_note="Missing file.")
            res = await browser_manager.attach_file_to_input(
                file_path=str(confined),
                file_name=doc["originalName"],
                element_id=args.get("elementId"),
                selector=args.get("selector"),
                label=args.get("label"),
            )
            if not res.ok or not res.data:
                return ToolExecutionOutcome(ok=False, error=res.error or "Attach failed.", verified=False, verification_note=res.verification_note)
            return ToolExecutionOutcome(
                ok=True,
                output={"attached": True, "documentId": doc["id"], "fileName": doc["originalName"], "fieldLabel": res.data["fieldLabel"]},
                verified=True,
                verification_note=res.verification_note,
            )

        tools.append(
            ToolDefinition(
                name="extract_document_info",
                description="Extract safe profile fields from selected document after explicit permission.",
                risk_level="sensitive",
                parameter_schema={"type": "object", "properties": {"documentId": {"type": "string"}, "fileName": {"type": "string"}}, "required": ["documentId"]},
                validate_input=val_ocr_in,
                validate_output=val_ocr_out,
                execute=exec_ocr,
            )
        )
        tools.append(
            ToolDefinition(
                name="attach_selected_document",
                description="Attach validated user-selected file to a webpage upload input.",
                risk_level="write",
                parameter_schema={"type": "object", "properties": {"documentId": {"type": "string"}, "elementId": {"type": "string"}, "label": {"type": "string"}}, "required": ["documentId"]},
                validate_input=val_attach_in,
                validate_output=val_attach_out,
                execute=exec_attach,
            )
        )

    return tools
