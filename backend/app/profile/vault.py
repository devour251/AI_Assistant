from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.profile.types import ProfileFieldDefinition, PublicProfileField

PROFILE_FIELD_CATALOG: list[ProfileFieldDefinition] = [
    ProfileFieldDefinition("fullName", "Full Name", "identity", False, "e.g., Aarav Sharma", "Legal full name as printed on your official ID."),
    ProfileFieldDefinition("dob", "Date of Birth", "identity", True, "YYYY-MM-DD", "Encrypted at rest."),
    ProfileFieldDefinition("email", "Email Address", "contact", False, "e.g., name@college.edu", "Primary email address."),
    ProfileFieldDefinition("phone", "Phone Number", "contact", True, "10-digit mobile number", "Encrypted at rest."),
    ProfileFieldDefinition("address", "Residential Address", "contact", True, "House/Hostel, street, city", "Encrypted at rest."),
    ProfileFieldDefinition("collegeName", "College / Institution", "academic", False, "e.g., ABC College", "College or university name."),
    ProfileFieldDefinition("courseName", "Course / Program", "academic", False, "e.g., B.Sc Computer Science", "Enrolled degree or program."),
    ProfileFieldDefinition("apaarId", "APAAR ID (12-digit)", "academic", True, "12-digit academic ID", "Encrypted at rest."),
    ProfileFieldDefinition("domicileStatus", "Domicile Status", "identity", False, "e.g., State Resident", "State eligibility category."),
    ProfileFieldDefinition("incomeBracket", "Annual Family Income Bracket", "financial", True, "e.g., Below 2.5 Lakhs", "Encrypted at rest."),
    ProfileFieldDefinition("accountHolderName", "Bank Account Holder Name", "financial", False, "Name on bank passbook", "Account holder name."),
    ProfileFieldDefinition("ifscCode", "Bank IFSC Code", "financial", True, "e.g., SBIN0001234", "Encrypted at rest."),
]

_CATALOG_MAP = {item.key: item for item in PROFILE_FIELD_CATALOG}

_FORBIDDEN_SECRET_RE = re.compile(
    r"\b(password|passcode|passphrase|pin|otp|one[-_\s]?time|cvv|cvc|security[_\s]?answer|secret|api[_\s]?key|access[_\s]?token|refresh[_\s]?token|private[_\s]?key)\b",
    re.IGNORECASE,
)


class ProfileValidationError(ValueError):
    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


def is_forbidden_profile_secret(key_or_label: str) -> bool:
    camel_split = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", key_or_label)
    norm = re.sub(r"[_-]+", " ", camel_split).strip()
    return bool(_FORBIDDEN_SECRET_RE.search(norm) or _FORBIDDEN_SECRET_RE.search(key_or_label))


def mask_sensitive_value(value: str) -> str:
    trimmed = value.strip()
    if not trimmed:
        return ""
    if len(trimmed) <= 4:
        return "•" * len(trimmed)
    return ("•" * min(8, len(trimmed) - 4)) + trimmed[-4:]


def _derive_keystream(enc_key: bytes, nonce: bytes, length: int) -> bytes:
    blocks = bytearray()
    counter = 0
    while len(blocks) < length:
        blocks.extend(hashlib.sha256(enc_key + nonce + counter.to_bytes(4, "big")).digest())
        counter += 1
    return bytes(blocks[:length])


class EncryptedProfileVault:
    """Stdlib-only authenticated encrypted profile vault (HMAC-SHA256 + SHA256-CTR)."""

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir).resolve()
        self.vault_path = self.data_dir / "profile_vault_py.json"
        self.key_path = self.data_dir / ".profile_vault_py.key"
        self._cached_key: bytes | None = None

    def _ensure_dir(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)

    def _get_master_key(self) -> bytes:
        if self._cached_key is not None:
            return self._cached_key
        env_secret = os.environ.get("ASSISTANT_PROFILE_KEY", "").strip()
        if env_secret:
            self._cached_key = hashlib.sha256(env_secret.encode("utf-8")).digest()
            return self._cached_key
        self._ensure_dir()
        if self.key_path.exists():
            raw = self.key_path.read_text(encoding="utf-8").strip()
            if re.fullmatch(r"[0-9a-fA-F]{64}", raw):
                self._cached_key = bytes.fromhex(raw)
                return self._cached_key
        key = secrets.token_bytes(32)
        self.key_path.write_text(key.hex(), encoding="utf-8")
        try:
            os.chmod(self.key_path, 0o600)
        except OSError:
            pass
        self._cached_key = key
        return key

    def _encrypt(self, key_name: str, plaintext: str) -> dict[str, str]:
        master = self._get_master_key()
        enc_key = hashlib.sha256(b"enc:" + master).digest()
        mac_key = hashlib.sha256(b"mac:" + master).digest()
        nonce = secrets.token_bytes(16)
        pt_bytes = plaintext.encode("utf-8")
        ks = _derive_keystream(enc_key, nonce, len(pt_bytes))
        ct = bytes(a ^ b for a, b in zip(pt_bytes, ks))
        tag = hmac.new(mac_key, key_name.encode("utf-8") + nonce + ct, hashlib.sha256).digest()
        return {
            "alg": "hmac-sha256-ctr",
            "iv": base64.b64encode(nonce).decode("ascii"),
            "tag": base64.b64encode(tag).decode("ascii"),
            "ciphertext": base64.b64encode(ct).decode("ascii"),
        }

    def _decrypt(self, key_name: str, blob: dict[str, str]) -> str:
        master = self._get_master_key()
        enc_key = hashlib.sha256(b"enc:" + master).digest()
        mac_key = hashlib.sha256(b"mac:" + master).digest()
        nonce = base64.b64decode(blob["iv"])
        ct = base64.b64decode(blob["ciphertext"])
        expected_tag = hmac.new(mac_key, key_name.encode("utf-8") + nonce + ct, hashlib.sha256).digest()
        actual_tag = base64.b64decode(blob["tag"])
        if not hmac.compare_digest(expected_tag, actual_tag):
            raise ValueError("Profile record integrity check failed.")
        ks = _derive_keystream(enc_key, nonce, len(ct))
        pt = bytes(a ^ b for a, b in zip(ct, ks))
        return pt.decode("utf-8")

    def _read_vault(self) -> dict[str, Any]:
        if self.vault_path.exists():
            try:
                parsed = json.loads(self.vault_path.read_text(encoding="utf-8"))
                if isinstance(parsed, dict) and isinstance(parsed.get("records"), dict):
                    return parsed
            except Exception:
                pass
        return {"version": 1, "updatedAt": datetime.now(timezone.utc).isoformat(), "records": {}}

    def _write_vault(self, payload: dict[str, Any]) -> None:
        self._ensure_dir()
        tmp_path = self.data_dir / f"{self.vault_path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp"
        tmp_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        try:
            os.chmod(tmp_path, 0o600)
        except OSError:
            pass
        os.replace(tmp_path, self.vault_path)

    def _sanitize_key(self, raw_key: str) -> str:
        clean = re.sub(r"[^a-zA-Z0-9_]", "", str(raw_key).strip())
        if not clean or len(clean) > 64:
            raise ProfileValidationError("Profile field key must be 1 to 64 alphanumeric or underscore characters.")
        return clean

    def upsert_fields(self, entries: list[dict[str, Any]], source: str = "manual") -> dict[str, Any]:
        if not entries:
            raise ProfileValidationError("At least one profile field is required.")
        vault = self._read_vault()
        now = datetime.now(timezone.utc).isoformat()

        for entry in entries:
            key = self._sanitize_key(entry.get("key", ""))
            cat_def = _CATALOG_MAP.get(key)
            label = str(entry.get("label") or (cat_def.label if cat_def else key)).strip()[:80]
            if is_forbidden_profile_secret(key) or is_forbidden_profile_secret(label):
                raise ProfileValidationError(
                    f'Security policy prohibits storing passwords, OTPs, PINs, or secrets ("{label}") in the user profile.'
                )
            val = str(entry.get("value") or "").strip()
            if not val:
                vault["records"].pop(key, None)
                continue
            if len(val) > 400:
                raise ProfileValidationError(f'Value for "{label}" cannot exceed 400 characters.')
            category = str(entry.get("category") or (cat_def.category if cat_def else "custom"))
            sensitive = bool(entry["sensitive"]) if "sensitive" in entry and isinstance(entry["sensitive"], bool) else (cat_def.sensitive if cat_def else True)

            if sensitive:
                vault["records"][key] = {
                    "key": key,
                    "label": label,
                    "category": category,
                    "sensitive": True,
                    "encrypted": True,
                    "encryptedPayload": self._encrypt(key, val),
                    "source": source,
                    "updatedAt": now,
                }
            else:
                vault["records"][key] = {
                    "key": key,
                    "label": label,
                    "category": category,
                    "sensitive": False,
                    "encrypted": False,
                    "plainValue": val,
                    "source": source,
                    "updatedAt": now,
                }

        vault["updatedAt"] = now
        self._write_vault(vault)
        return self.get_summary(reveal_sensitive=False)

    def delete_field(self, key: str) -> bool:
        clean = self._sanitize_key(key)
        vault = self._read_vault()
        if clean not in vault["records"]:
            return False
        del vault["records"][clean]
        vault["updatedAt"] = datetime.now(timezone.utc).isoformat()
        self._write_vault(vault)
        return True

    def clear_all(self) -> None:
        self._write_vault({"version": 1, "updatedAt": datetime.now(timezone.utc).isoformat(), "records": {}})

    def get_summary(self, reveal_sensitive: bool = False) -> dict[str, Any]:
        vault = self._read_vault()
        fields: list[PublicProfileField] = []
        sensitive_count = 0
        for rec in vault["records"].values():
            if is_forbidden_profile_secret(rec["key"]) or is_forbidden_profile_secret(rec["label"]):
                continue
            if rec.get("sensitive") and rec.get("encrypted"):
                sensitive_count += 1
            try:
                val = self._decrypt(rec["key"], rec["encryptedPayload"]) if rec.get("encrypted") else str(rec.get("plainValue") or "")
            except Exception:
                continue
            masked = mask_sensitive_value(val) if rec.get("sensitive") else val
            fields.append(
                PublicProfileField(
                    key=rec["key"],
                    label=rec["label"],
                    category=rec.get("category", "custom"),
                    sensitive=bool(rec.get("sensitive")),
                    encrypted=bool(rec.get("encrypted")),
                    maskedValue=masked,
                    value=val if (not rec.get("sensitive") or reveal_sensitive) else None,
                    source=rec.get("source", "manual"),
                    updatedAt=rec.get("updatedAt", ""),
                )
            )
        fields.sort(key=lambda f: f.label)
        return {
            "fieldCount": len(fields),
            "sensitiveEncryptedCount": sensitive_count,
            "encryptionAlgorithm": "HMAC-SHA256-CTR",
            "catalog": [c.to_dict() for c in PROFILE_FIELD_CATALOG],
            "fields": [f.to_dict() for f in fields],
        }

    def has_saved_fields(self) -> bool:
        return len(self._read_vault()["records"]) > 0

    def describe_stored_labels(self) -> list[str]:
        vault = self._read_vault()
        return [
            str(r["label"])
            for r in vault["records"].values()
            if not is_forbidden_profile_secret(str(r.get("key", "")))
            and not is_forbidden_profile_secret(str(r.get("label", "")))
        ]

    def export_approved_task_facts(self) -> dict[str, dict[str, Any]]:
        vault = self._read_vault()
        out: dict[str, dict[str, Any]] = {}
        for rec in vault["records"].values():
            if is_forbidden_profile_secret(rec["key"]) or is_forbidden_profile_secret(rec["label"]):
                continue
            try:
                val = self._decrypt(rec["key"], rec["encryptedPayload"]) if rec.get("encrypted") else str(rec.get("plainValue") or "")
            except Exception:
                continue
            if val.strip():
                out[rec["key"]] = {"key": rec["key"], "label": rec["label"], "value": val.strip(), "sensitive": bool(rec.get("sensitive"))}
        return out
