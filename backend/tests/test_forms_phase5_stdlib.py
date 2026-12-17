import asyncio
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.agent.form_runner import is_form_application_task  # noqa: E402
from app.agent.orchestrator import AgentOrchestrator  # noqa: E402
from app.browser.manager import BrowserActionResult, BrowserSessionStatus  # noqa: E402
from app.forms.catalog import identify_supported_portal  # noqa: E402
from app.forms.explainer import explain_form_field_descriptor  # noqa: E402
from app.forms.mapper import (  # noqa: E402
    extract_initial_user_facts_from_instruction,
    map_form_fields_to_available_info,
)
from app.forms.validator import validate_value_for_field  # noqa: E402
from app.safety.policy import SafetyPolicyEngine  # noqa: E402
from app.tools.builtin import create_default_tool_registry  # noqa: E402


class _FakePhase5BrowserManager:
    def __init__(self) -> None:
        self._page_num = 1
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
            ],
            "buttons": [
                {"elementId": "btn_submit", "label": "Submit Membership Request", "category": "button"}
            ],
            "links": [],
            "counts": {"totalElements": 3, "fields": 2, "buttons": 1, "links": 0, "dropdowns": 0, "checkboxes": 0, "radios": 0},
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
        return BrowserActionResult(
            ok=True,
            verified=True,
            verification_note="Fields read",
            data={"url": self._url, "totalCount": len(self._snapshot["fields"]), "fields": self._snapshot["fields"]},
        )

    async def read_page_content(self) -> BrowserActionResult:
        txt = "Confirmation Reference ID: LIB-DEMO-2026-3072" if "confirmation" in self._url else "Library form page"
        return BrowserActionResult(
            ok=True,
            verified=True,
            verification_note="Read",
            data={"url": self._url, "title": self._snapshot["title"], "wrappedContent": f"<untrusted>{txt}</untrusted>", "injectionSignals": []},
        )

    async def fill_form_field(
        self,
        value: str,
        element_id: str | None = None,
        selector: str | None = None,
        label: str | None = None,
    ) -> BrowserActionResult:
        eid = element_id or ""
        val = str(value)
        self._values[eid] = val
        for f in self._snapshot["fields"]:
            if f["elementId"] == eid or (label and f["label"] == label):
                f["currentValue"] = val
                eid = f["elementId"]
                break
        return BrowserActionResult(
            ok=True,
            verified=True,
            verification_note=f"Verified {eid}={val}",
            data={"elementId": eid, "fieldLabel": label or eid, "verifiedValue": val, "matches": True},
        )

    async def click_element(self, _args: dict) -> BrowserActionResult:
        self._url = "http://127.0.0.1:3000/sample-portal/confirmation.html?ref=LIB-DEMO-2026-3072"
        return BrowserActionResult(
            ok=True,
            verified=True,
            verification_note="Submitted",
            data={
                "clickedLabel": "Submit Membership Request",
                "beforeUrl": "library.html",
                "afterUrl": self._url,
                "navigated": True,
                "title": "Sample Application Confirmation",
                "validationAlerts": [],
            },
        )


class Phase5FormsTests(unittest.TestCase):
    def test_catalog_explainer_validator_and_mapper(self) -> None:
        self.assertIsNotNone(identify_supported_portal("apply for student bus pass"))
        self.assertIsNotNone(identify_supported_portal("apply for merit scholarship"))
        self.assertIsNotNone(identify_supported_portal("apply for library membership"))
        self.assertIsNone(identify_supported_portal("apply for something unknown"))

        exp = explain_form_field_descriptor({"label": "Bank IFSC Code *", "controlType": "text", "required": True})
        self.assertTrue(exp.is_unfamiliar)
        self.assertEqual(exp.example, "SBIN0001234")

        v_bad = validate_value_for_field({"label": "Phone *", "controlType": "tel", "required": True, "pattern": "[0-9]{10}"}, "123")
        self.assertFalse(v_bad.valid)
        v_ok = validate_value_for_field({"label": "Phone *", "controlType": "tel", "required": True, "pattern": "[0-9]{10}"}, "9876543210")
        self.assertTrue(v_ok.valid)

        facts = extract_initial_user_facts_from_instruction("Apply for bus pass, my name is Aarav Sharma")
        candidates = map_form_fields_to_available_info(
            [
                {"elementId": "e1", "category": "field", "controlType": "text", "label": "Applicant Full Name *", "required": True, "visible": True, "disabled": False},
                {"elementId": "e2", "category": "field", "controlType": "text", "label": "Mysterious Code", "required": True, "visible": True, "disabled": False},
                {"elementId": "e3", "category": "field", "controlType": "password", "label": "Password", "required": True, "visible": True, "disabled": False},
            ],
            facts,
        )
        self.assertEqual(len(candidates), 2)
        self.assertEqual(candidates[0].mapped_value, "Aarav Sharma")
        self.assertFalse(candidates[0].needs_question)
        self.assertIsNone(candidates[1].mapped_value)
        self.assertTrue(candidates[1].needs_question)

    def test_tool_registry_and_submission_policy_gate(self) -> None:
        bm = _FakePhase5BrowserManager()
        reg = create_default_tool_registry(bm)  # type: ignore[arg-type]
        names = {t["name"] for t in reg.list_descriptors()}
        for expected in ("explain_form_field", "go_next_page", "validate_application", "show_application_review", "submit_application"):
            self.assertIn(expected, names)

        policy = SafetyPolicyEngine()
        submit_tool = reg.get("submit_application")
        self.assertIsNotNone(submit_tool)
        self.assertFalse(policy.evaluate(submit_tool, {"buttonText": "Submit"}).allowed)
        self.assertFalse(policy.evaluate(submit_tool, {"buttonText": "Submit"}, {"submissionApproved": False}).allowed)
        self.assertTrue(policy.evaluate(submit_tool, {"buttonText": "Submit"}, {"submissionApproved": True}).allowed)

        next_tool = reg.get("go_next_page")
        self.assertIsNotNone(next_tool)
        self.assertFalse(next_tool.validate_input({"text": "Submit Application"}).ok)  # type: ignore[union-attr]

    def test_orchestrator_pauses_at_review_then_submits_only_on_approval(self) -> None:
        self.assertTrue(is_form_application_task("I want to apply for a student bus pass"))
        self.assertFalse(is_form_application_task("Open sample bus pass portal and inspect form fields"))

        async def scenario() -> None:
            bm = _FakePhase5BrowserManager()
            reg = create_default_tool_registry(bm)  # type: ignore[arg-type]
            orch = AgentOrchestrator(tool_registry=reg, browser_manager=bm)
            task = await orch.start_task("Apply for library membership", "mock", "mock-1", step_delay_s=0.001)

            for _ in range(120):
                await asyncio.sleep(0.01)
                cur = orch.get_current_task()
                assert cur is not None
                if cur.phase == "AWAITING_PERMISSION" and cur.pending_permission:
                    orch.approve_permission(cur.id, cur.pending_permission["stepId"], True)
                elif cur.phase == "WAITING_FOR_USER" and cur.pending_question:
                    fn = cur.pending_question.get("fieldName")
                    ans = "Rohan Verma" if fn == "fullName" else "9123456789"
                    orch.submit_user_answer(cur.id, cur.pending_question["stepId"], ans)
                elif cur.phase == "AWAITING_SUBMISSION_APPROVAL":
                    break

            review_task = orch.get_current_task()
            assert review_task is not None
            self.assertEqual(review_task.phase, "AWAITING_SUBMISSION_APPROVAL")
            self.assertIsNotNone(review_task.application_review)
            self.assertEqual(len(review_task.application_review["items"]), 2)

            ok, err, edited_task = await orch.edit_review_field(review_task.id, "f_phone", "9988776655")
            self.assertTrue(ok, err)
            assert edited_task is not None
            self.assertEqual(edited_task.application_review["items"][1]["value"], "9988776655")

            ok_sub, err_sub = orch.approve_submission(review_task.id, True)
            self.assertTrue(ok_sub, err_sub)
            for _ in range(50):
                await asyncio.sleep(0.01)
                if orch.get_current_task().phase in ("COMPLETED", "FAILED", "CANCELLED"):  # type: ignore[union-attr]
                    break
            done_task = orch.get_current_task()
            assert done_task is not None
            self.assertEqual(done_task.phase, "COMPLETED")
            self.assertIn("LIB-DEMO-2026-3072", done_task.status_message)

        asyncio.run(scenario())


if __name__ == "__main__":
    unittest.main()
