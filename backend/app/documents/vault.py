from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ALLOWED_EXTENSIONS = {"pdf", "jpg", "jpeg", "png", "txt"}
MAX_VAULT_FILE_BYTES = 5 * 1024 * 1024
EXT_MIME = {
    "pdf": "application/pdf",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "txt": "text/plain",
}


class DocumentValidationError(ValueError):
    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


def _sanitize_basename(raw_name: str) -> str:
    base = Path(raw_name.strip()).name
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", base)
    if not cleaned or cleaned in (".", ".."):
        raise DocumentValidationError("Invalid file name.")
    return cleaned[:120]


def _check_magic_bytes(ext: str, buf: bytes) -> bool:
    if ext == "png":
        return len(buf) >= 8 and buf[:4] == b"\x89PNG"
    if ext in ("jpg", "jpeg"):
        return len(buf) >= 3 and buf[:3] == b"\xff\xd8\xff"
    if ext == "pdf":
        return buf[:5] == b"%PDF-"
    if ext == "txt":
        return b"\x00" not in buf
    return False


class RestrictedDocumentVault:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir).resolve()
        self.docs_dir = (self.data_dir / "vault_docs_py").resolve()
        self.index_path = self.data_dir / "documents_vault_py.json"

    def _ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.docs_dir.mkdir(parents=True, exist_ok=True)

    def _resolve_confined(self, safe_name: str) -> Path:
        clean = _sanitize_basename(safe_name)
        self._ensure_dirs()
        real_docs_dir = self.docs_dir.resolve()
        candidate = real_docs_dir / clean
        if candidate.is_symlink():
            raise DocumentValidationError("Blocked symbolic link escape outside document vault.", 403)
        resolved = candidate.resolve()
        if not str(resolved).startswith(str(real_docs_dir) + os.sep):
            raise DocumentValidationError("Blocked path traversal attempt outside document vault.", 403)
        return resolved

    def _read_index(self) -> dict[str, Any]:
        if self.index_path.exists():
            try:
                parsed = json.loads(self.index_path.read_text(encoding="utf-8"))
                if isinstance(parsed, dict) and isinstance(parsed.get("documents"), list):
                    return parsed
            except Exception:
                pass
        return {"version": 1, "documents": []}

    def _write_index(self, payload: dict[str, Any]) -> None:
        self._ensure_dirs()
        tmp_path = self.data_dir / f"{self.index_path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp"
        tmp_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        try:
            os.chmod(tmp_path, 0o600)
        except OSError:
            pass
        os.replace(tmp_path, self.index_path)

    def select_document(
        self,
        file_name: str,
        content_base64: str,
        mime_type: str | None = None,
        requirement_id: str | None = None,
        max_size_bytes: int | None = None,
        accepted_formats: list[str] | None = None,
    ) -> dict[str, Any]:
        clean_orig = _sanitize_basename(file_name)
        ext = Path(clean_orig).suffix.lstrip(".").lower()
        if not ext or ext not in ALLOWED_EXTENSIONS:
            raise DocumentValidationError(f'Unsupported file format ".{ext or "unknown"}". Allowed: .pdf, .jpg, .jpeg, .png, .txt.')
        if accepted_formats:
            allowed_norm = [f.lower() for f in accepted_formats]
            if ext not in allowed_norm:
                raise DocumentValidationError(f'File "{clean_orig}" (.{ext}) is not accepted for this requirement.')
        if not content_base64 or not content_base64.strip():
            raise DocumentValidationError("File content cannot be empty.")

        b64 = re.sub(r"^data:[^;]+;base64,", "", content_base64.strip())
        try:
            buf = base64.b64decode(b64, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise DocumentValidationError("Invalid base64-encoded file content.") from exc
        if len(buf) == 0:
            raise DocumentValidationError("Selected file is empty (0 bytes).")
        cap = min(MAX_VAULT_FILE_BYTES, max_size_bytes) if (max_size_bytes and max_size_bytes > 0) else MAX_VAULT_FILE_BYTES
        if len(buf) > cap:
            raise DocumentValidationError(f'File "{clean_orig}" exceeds maximum size ({cap} bytes).')
        if not _check_magic_bytes(ext, buf):
            raise DocumentValidationError(f'File "{clean_orig}" failed signature validation for .{ext.upper()}.')

        self._ensure_dirs()
        doc_id = str(uuid.uuid4())
        safe_name = f"{doc_id}_{clean_orig}"
        confined = self._resolve_confined(safe_name)
        confined.write_bytes(buf)

        rec: dict[str, Any] = {
            "id": doc_id,
            "requirementId": requirement_id.strip() if isinstance(requirement_id, str) and requirement_id.strip() else None,
            "originalName": clean_orig,
            "safeFileName": safe_name,
            "extension": ext,
            "mimeType": EXT_MIME.get(ext) or mime_type or "application/octet-stream",
            "sizeBytes": len(buf),
            "sha256": hashlib.sha256(buf).hexdigest(),
            "accepted": True,
            "ocrStatus": "none",
            "uploadedAt": datetime.now(timezone.utc).isoformat(),
        }
        idx = self._read_index()
        if rec["requirementId"]:
            for old in idx["documents"]:
                if old.get("requirementId") == rec["requirementId"]:
                    try:
                        p = self._resolve_confined(old["safeFileName"])
                        if p.exists():
                            p.unlink()
                    except Exception:
                        pass
            idx["documents"] = [d for d in idx["documents"] if d.get("requirementId") != rec["requirementId"]]
        idx["documents"].append(rec)
        self._write_index(idx)
        return rec

    def get_document(self, doc_id: str) -> dict[str, Any] | None:
        return next((d for d in self._read_index()["documents"] if d.get("id") == doc_id), None)

    def get_confined_file_path(self, doc_id: str) -> Path | None:
        rec = self.get_document(doc_id)
        if not rec:
            return None
        resolved = self._resolve_confined(rec["safeFileName"])
        return resolved if resolved.exists() else None

    def extract_text_ocr(self, doc_id: str) -> dict[str, Any]:
        from app.profile.vault import is_forbidden_profile_secret

        doc = self.get_document(doc_id)
        confined = self.get_confined_file_path(doc_id)
        if not doc or not confined:
            return {"ok": False, "engine": "unavailable", "extractedFields": {}, "summary": "Document missing.", "error": "Document missing."}
        ext = doc.get("extension", "")
        if ext not in ("txt", "pdf"):
            return {
                "ok": False,
                "engine": "unavailable",
                "extractedFields": {},
                "summary": "Offline OCR supports .txt and text-layer .pdf; image OCR requires Gemini AI.",
                "error": "Gemini AI required for image OCR.",
            }
        raw_text = confined.read_bytes().decode("latin-1", errors="ignore")
        patterns = [
            ("fullName", "Full Name", r"(?:full\s*name|student\s*name|applicant\s*name|name)\s*[:=-]\s*([^\n\r,;]{2,80})"),
            ("collegeName", "College / Institution", r"(?:college|institution|university|institute)\s*[:=-]\s*([^\n\r]{2,90})"),
            ("courseName", "Course / Program", r"(?:course|program|degree|branch)\s*[:=-]\s*([^\n\r]{2,80})"),
            ("dob", "Date of Birth", r"(?:date\s*of\s*birth|dob)\s*[:=-]\s*(\d{4}-\d{2}-\d{2})"),
            ("email", "Email Address", r"([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})"),
            ("phone", "Phone Number", r"(?:phone|mobile|contact)\s*[:=-]\s*(\d{10})\b"),
            ("apaarId", "APAAR ID (12-digit)", r"(?:apaar(?:\s*id)?)\s*[:=-]\s*(\d{12})\b"),
            ("ifscCode", "Bank IFSC Code", r"\b([A-Z]{4}0[A-Z0-9]{6})\b"),
            ("address", "Residential Address", r"(?:address|residential\s*address)\s*[:=-]\s*([^\n\r]{4,140})"),
        ]
        extracted: dict[str, dict[str, str]] = {}
        for key, label, pat in patterns:
            m = re.search(pat, raw_text, re.IGNORECASE)
            if m and not is_forbidden_profile_secret(key) and not is_forbidden_profile_secret(label):
                val = m.group(1).strip()[:200]
                if val:
                    extracted[key] = {"label": label, "value": val}

        idx = self._read_index()
        for item in idx["documents"]:
            if item.get("id") == doc_id:
                item["ocrStatus"] = "completed"
                item["ocrExtractedFields"] = extracted
                item["ocrSummary"] = f'Extracted {len(extracted)} safe field(s) from "{doc["originalName"]}".'
        self._write_index(idx)
        return {
            "ok": True,
            "engine": "local-text-parser",
            "extractedFields": extracted,
            "summary": f'Extracted {len(extracted)} safe field(s) from "{doc["originalName"]}". Review before saving.',
        }

    def list_documents(self) -> list[dict[str, Any]]:
        return list(self._read_index()["documents"])

    def delete_document(self, doc_id: str) -> bool:
        idx = self._read_index()
        target = next((d for d in idx["documents"] if d.get("id") == doc_id), None)
        if not target:
            return False
        try:
            p = self._resolve_confined(target["safeFileName"])
            if p.exists():
                p.unlink()
        except Exception:
            pass
        idx["documents"] = [d for d in idx["documents"] if d.get("id") != doc_id]
        self._write_index(idx)
        return True
