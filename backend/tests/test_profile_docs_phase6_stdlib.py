import asyncio
import base64
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.agent.orchestrator import AgentOrchestrator  # noqa: E402
from app.browser.manager import BrowserActionResult, BrowserSessionStatus  # noqa: E402
from app.documents.requirements import build_document_checklist  # noqa: E402
from app.documents.vault import DocumentValidationError, RestrictedDocumentVault  # noqa: E402
from app.profile.vault import EncryptedProfileVault, ProfileValidationError  # noqa: E402
from app.safety.policy import SafetyPolicyEngine  # noqa: E402
from app.tools.builtin import create_default_tool_registry  # noqa: E402


class _FakePhase6Browser:
    def __init__(self) -> None:
        self._url = "http://127.0.0.1:3000/sample-portal/library.html"
        self._values: dict[str, str] = {}
        self._snapshot = {
            "url": self._url,
            "title": "City Library Membership Demo",
            "headings": ["City Public Library Membership Registration"],
            "validationAlerts": [],
            "blockers": [],
            "fields": [
                {
                    "elementId": "f_name",
                    "category": "field",
                    "tagName": "input",
                    "controlType": "text",
                    "label": "Reader Full Name *",
                    "required": True,
                    "disabled": False,
                    "visible": True,
                    "currentValue": "",
                },
                {
                    "elementId": "f_phone",
                    "category": "field",
                    "tagName": "input",
                    "controlType": "tel",
                    "label": "Mobile Number *",
                    "required": True,
                    "disabled": False,
                    "visible": True,
                    "pattern": "[0-9]{10}",
                    "maxLength": 10,
                    "currentValue": "",
                },
                {
                    "elementId": "f_proof",
                    "category": "field",
                    "tagName": "input",
                    "controlType": "file",
                    "label": "Identity & Address Proof",
                    "name": "addressProofFile",
                    "required": False,
                    "disabled": False,
                    "visible": True,
                    "accept": ".pdf,.jpg,.jpeg,.png,.txt",
                    "maxBytes": 2 * 1024 * 1024,
                    "currentValue": "",
                },
            ],
            "buttons": [
                {"elementId": "btn_submit", "label": "Submit Membership Request", "category": "button"}
            ],
            "links": [],
            "counts": {"totalElements": 4, "fields": 3, "buttons": 1, "links": 0, "dropdowns": 0, "checkboxes": 0, "radios": 0},
        }

    def get_status(self) -> BrowserSessionStatus:
        return BrowserSessionStatus(
            open=True,
            url=self._url,
            title=self._snapshot["title"],
            runtime="chromium",
            last_snapshot=self._snapshot,
        )

    async def navigate_to(self, url: str) -> BrowserActionResult:
        self._url = url
        return BrowserActionResult(
            ok=True,
            verified=True,
            verification_note=f"Opened {url}",
            data={"opened": True, "url": url, "domain": "127.0.0.1", "title": self._snapshot["title"], "status": 200, "blockers": [], "mode": "fake"},
        )

    async def inspect_current_page(self) -> BrowserActionResult:
        return BrowserActionResult(ok=True, verified=True, verification_note="Inspected", data=self._snapshot)

    async def identify_form_fields(self) -> BrowserActionResult:
        return BrowserActionResult(ok=True, verified=True, verification_note="Fields", data={"url": self._url, "totalCount": 3, "fields": self._snapshot["fields"]})

    async def read_page_content(self) -> BrowserActionResult:
        return BrowserActionResult(ok=True, verified=True, verification_note="Read", data={"url": self._url, "title": self._snapshot["title"], "wrappedContent": "<untrusted>Library form</untrusted>", "injectionSignals": []})

    async def fill_form_field(
        self,
        value: str,
        element_id: str | None = None,
        selector: str | None = None,
        label: str | None = None,
    ) -> BrowserActionResult:
        eid = element_id or ""
        self._values[eid] = str(value)
        for f in self._snapshot["fields"]:
            if f["elementId"] == eid or (label and f["label"] == label):
                f["currentValue"] = str(value)
                eid = f["elementId"]
                break
        return BrowserActionResult(ok=True, verified=True, verification_note=f"Filled {eid}", data={"elementId": eid, "fieldLabel": label or eid, "verifiedValue": str(value), "matches": True})

    async def attach_file_to_input(
        self,
        file_path: str,
        file_name: str | None = None,
        element_id: str | None = None,
        selector: str | None = None,
        label: str | None = None,
    ) -> BrowserActionResult:
        eid = element_id or "f_proof"
        name = file_name or Path(file_path).name
        self._values[eid] = name
        for f in self._snapshot["fields"]:
            if f["elementId"] == eid:
                f["currentValue"] = name
                break
        return BrowserActionResult(
            ok=True,
            verified=True,
            verification_note=f"Attached {name}",
            data={"elementId": eid, "fileName": name, "fieldLabel": label or eid},
        )

    async def click_element(self, _args: dict) -> BrowserActionResult:
        return BrowserActionResult(ok=True, verified=True, verification_note="Submitted", data={"navigated": True, "afterUrl": self._url})


class Phase6ProfileDocsTests(unittest.TestCase):
    def test_encrypted_profile_vault_crud_and_secret_blocking(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            vault = EncryptedProfileVault(Path(tmp))
            for secret_key in ("password", "otp", "pin", "cvv", "apiKey"):
                with self.assertRaises(ProfileValidationError):
                    vault.upsert_fields([{"key": secret_key, "value": "secret-123"}])

            summary = vault.upsert_fields(
                [
                    {"key": "fullName", "value": "Aarav Sharma"},
                    {"key": "phone", "value": "9876543210"},
                    {"key": "dob", "value": "2004-08-15"},
                ]
            )
            self.assertEqual(summary["fieldCount"], 3)
            self.assertEqual(summary["sensitiveEncryptedCount"], 2)

            raw_text = vault.vault_path.read_text(encoding="utf-8")
            self.assertIn("hmac-sha256-ctr", raw_text)
            self.assertNotIn("9876543210", raw_text)
            self.assertNotIn("2004-08-15", raw_text)

            masked = vault.get_summary(reveal_sensitive=False)
            phone_masked = next(f for f in masked["fields"] if f["key"] == "phone")
            self.assertNotIn("value", phone_masked)

            revealed = vault.get_summary(reveal_sensitive=True)
            phone_plain = next(f for f in revealed["fields"] if f["key"] == "phone")
            self.assertEqual(phone_plain["value"], "9876543210")

            self.assertTrue(vault.delete_field("dob"))
            self.assertEqual(vault.get_summary()["fieldCount"], 2)
            vault.clear_all()
            self.assertEqual(vault.get_summary()["fieldCount"], 0)

    def test_restricted_document_vault_and_offline_ocr(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dv = RestrictedDocumentVault(Path(tmp))
            with self.assertRaises(DocumentValidationError):
                dv.select_document("virus.exe", base64.b64encode(b"MZ123").decode())
            with self.assertRaises(DocumentValidationError):
                dv.select_document("fake.png", base64.b64encode(b"not-png").decode())

            txt_content = b"Student Name: Priya Menon\nCollege: ABC College\nAPAAR ID: 112233445566\nIFSC: SBIN0001234\n"
            rec = dv.select_document(
                "../../evil/bonafide.txt",
                base64.b64encode(txt_content).decode(),
                requirement_id="address_id_proof",
            )
            confined = dv.get_confined_file_path(rec["id"])
            self.assertIsNotNone(confined)
            self.assertTrue(str(confined).startswith(str(dv.docs_dir)))

            ocr = dv.extract_text_ocr(rec["id"])
            self.assertTrue(ocr["ok"])
            self.assertEqual(ocr["extractedFields"]["fullName"]["value"], "Priya Menon")
            self.assertEqual(ocr["extractedFields"]["apaarId"]["value"], "112233445566")

            checklist = build_document_checklist("city-library", selected_documents=dv.list_documents())
            self.assertEqual(checklist[0]["status"], "verified")

    def test_orchestrator_asks_profile_permission_and_attaches_document(self) -> None:
        async def scenario() -> None:
            with tempfile.TemporaryDirectory() as tmp:
                pv = EncryptedProfileVault(Path(tmp))
                pv.upsert_fields(
                    [
                        {"key": "fullName", "value": "Aarav Sharma"},
                        {"key": "phone", "value": "9876543210"},
                    ]
                )
                dv = RestrictedDocumentVault(Path(tmp))
                dv.select_document(
                    "library_proof.txt",
                    base64.b64encode(b"Full Name: Aarav Sharma\n").decode(),
                    requirement_id="address_id_proof",
                )
                bm = _FakePhase6Browser()
                reg = create_default_tool_registry(bm, pv, dv)  # type: ignore[arg-type]
                orch = AgentOrchestrator(
                    tool_registry=reg,
                    policy_engine=SafetyPolicyEngine(),
                    browser_manager=bm,
                    profile_vault=pv,
                    document_vault=dv,
                )
                task = await orch.start_task(
                    "Apply for city library membership",
                    "mock",
                    "mock-1",
                    step_delay_s=0.001,
                )
                saw_profile_prompt = False
                for _ in range(30):
                    cur = orch.get_current_task()
                    assert cur is not None
                    if cur.phase == "AWAITING_PERMISSION" and cur.pending_permission:
                        if cur.pending_permission.get("toolName") == "read_user_profile":
                            saw_profile_prompt = True
                            self.assertNotIn("9876543210", cur.pending_permission.get("prompt", ""))
                        orch.approve_permission(cur.id, cur.pending_permission["stepId"], True)
                    elif cur.phase in ("AWAITING_SUBMISSION_APPROVAL", "COMPLETED", "FAILED", "CANCELLED"):
                        break
                    await asyncio.sleep(0.01)

                final_task = orch.get_current_task()
                assert final_task is not None
                self.assertTrue(saw_profile_prompt)
                self.assertEqual(final_task.phase, "AWAITING_SUBMISSION_APPROVAL")
                self.assertTrue(
                    any(item.get("source") == "user_profile" for item in final_task.filled_fields)
                )
                self.assertTrue(
                    any(
                        item.get("controlType") == "file" and item.get("value") == "library_proof.txt"
                        for item in final_task.filled_fields
                    )
                )

        asyncio.run(scenario())


if __name__ == "__main__":
    unittest.main()
