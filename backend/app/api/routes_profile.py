from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.api.auth import require_http_auth
from app.documents.requirements import PORTAL_TEMPLATES, build_document_checklist
from app.documents.vault import DocumentValidationError
from app.profile.vault import ProfileValidationError

router = APIRouter()


class ProfileUpsertBody(BaseModel):
    fields: list[dict]
    source: str = "manual"


class ProfileFieldBody(BaseModel):
    key: str
    value: str = ""
    label: str | None = None
    category: str | None = None
    sensitive: bool | None = None


class DocumentSelectBody(BaseModel):
    fileName: str
    contentBase64: str
    mimeType: str | None = None
    requirementId: str | None = None
    maxSizeBytes: int | None = None
    acceptedFormats: list[str] | None = None


class DocumentOcrBody(BaseModel):
    permissionGranted: bool = False


@router.get("/api/profile", dependencies=[Depends(require_http_auth)])
async def get_profile(request: Request, reveal: bool = Query(default=False)) -> dict:
    vault = request.app.state.profile_vault
    return {"profile": vault.get_summary(reveal_sensitive=reveal)}


@router.put("/api/profile", dependencies=[Depends(require_http_auth)])
async def put_profile(request: Request, body: ProfileUpsertBody):
    vault = request.app.state.profile_vault
    try:
        src = "task_confirmed" if body.source == "task_confirmed" else "manual"
        return {"profile": vault.upsert_fields(body.fields, source=src)}
    except ProfileValidationError as exc:
        return JSONResponse(status_code=exc.status_code, content={"error": {"code": "profile_validation_error", "message": str(exc)}})


@router.patch("/api/profile/field", dependencies=[Depends(require_http_auth)])
async def patch_profile_field(request: Request, body: ProfileFieldBody):
    vault = request.app.state.profile_vault
    try:
        entry = body.model_dump(exclude_none=True)
        return {"profile": vault.upsert_fields([entry], source="manual")}
    except ProfileValidationError as exc:
        return JSONResponse(status_code=exc.status_code, content={"error": {"code": "profile_validation_error", "message": str(exc)}})


@router.delete("/api/profile/field/{key}", dependencies=[Depends(require_http_auth)])
async def delete_profile_field(request: Request, key: str):
    vault = request.app.state.profile_vault
    try:
        ok = vault.delete_field(key)
        if not ok:
            return JSONResponse(status_code=404, content={"error": {"code": "not_found", "message": f"Profile field '{key}' not found."}})
        return {"deleted": True, "profile": vault.get_summary(reveal_sensitive=False)}
    except ProfileValidationError as exc:
        return JSONResponse(status_code=exc.status_code, content={"error": {"code": "profile_validation_error", "message": str(exc)}})


@router.delete("/api/profile", dependencies=[Depends(require_http_auth)])
async def clear_profile(request: Request) -> dict:
    vault = request.app.state.profile_vault
    vault.clear_all()
    return {"cleared": True, "profile": vault.get_summary(reveal_sensitive=False)}


@router.get("/api/documents", dependencies=[Depends(require_http_auth)])
async def list_documents(request: Request) -> dict:
    doc_vault = request.app.state.document_vault
    docs = doc_vault.list_documents()
    reqs = {pid: build_document_checklist(pid, selected_documents=docs) for pid in PORTAL_TEMPLATES}
    return {"documents": docs, "requirementsByPortal": reqs}


@router.get("/api/documents/requirements", dependencies=[Depends(require_http_auth)])
async def get_document_requirements(request: Request, portalId: str = Query(default="")) -> dict:
    doc_vault = request.app.state.document_vault
    docs = doc_vault.list_documents()
    if portalId.strip():
        return {"portalId": portalId.strip(), "requirements": build_document_checklist(portalId.strip(), selected_documents=docs)}
    reqs = {pid: build_document_checklist(pid, selected_documents=docs) for pid in PORTAL_TEMPLATES}
    return {"requirementsByPortal": reqs}


@router.post("/api/documents/select", dependencies=[Depends(require_http_auth)])
async def select_document(request: Request, body: DocumentSelectBody):
    doc_vault = request.app.state.document_vault
    try:
        doc = doc_vault.select_document(
            file_name=body.fileName,
            content_base64=body.contentBase64,
            mime_type=body.mimeType,
            requirement_id=body.requirementId,
            max_size_bytes=body.maxSizeBytes,
            accepted_formats=body.acceptedFormats,
        )
        return {"document": doc, "documents": doc_vault.list_documents()}
    except DocumentValidationError as exc:
        return JSONResponse(status_code=exc.status_code, content={"error": {"code": "document_validation_error", "message": str(exc)}})


@router.post("/api/documents/{doc_id}/ocr", dependencies=[Depends(require_http_auth)])
async def ocr_document(request: Request, doc_id: str, body: DocumentOcrBody):
    if body.permissionGranted is not True:
        return JSONResponse(status_code=403, content={"error": {"code": "permission_required", "message": "Explicit user permission is required before running OCR."}})
    doc_vault = request.app.state.document_vault
    doc = doc_vault.get_document(doc_id)
    if not doc:
        return JSONResponse(status_code=404, content={"error": {"code": "not_found", "message": "Document not found."}})
    ocr_res = doc_vault.extract_text_ocr(doc_id)
    updated = doc_vault.get_document(doc_id) or doc
    return {"document": updated, "ocrResult": ocr_res}


@router.delete("/api/documents/{doc_id}", dependencies=[Depends(require_http_auth)])
async def delete_document(request: Request, doc_id: str):
    doc_vault = request.app.state.document_vault
    if not doc_vault.delete_document(doc_id):
        return JSONResponse(status_code=404, content={"error": {"code": "not_found", "message": "Document not found."}})
    return {"deleted": True, "documents": doc_vault.list_documents()}
