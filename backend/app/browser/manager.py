from __future__ import annotations

import asyncio
import os
import re
import sys
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlparse

from app.browser.inspector import inspect_page_tree
from app.browser.types import (
    BrowserElementDescriptor,
    BrowserSessionStatus,
    PageInspectionSnapshot,
)
from app.safety.policy import validate_safe_url
from app.safety.untrusted import detect_prompt_injection_signals, wrap_untrusted_content

SANDBOX_CHROME_PATH = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell"


@dataclass
class BrowserActionResult:
    ok: bool
    verified: bool
    verification_note: str
    data: dict[str, Any] | None = None
    error: str | None = None
    requires_user_handoff: dict[str, str] | None = None


class BrowserManager:
    def __init__(self) -> None:
        self._playwright: Any = None
        self._browser: Any = None
        self._context: Any = None
        self._page: Any = None
        self._runtime: str = "chromium"
        self._last_snapshot: PageInspectionSnapshot | None = None
        self._targets: dict[str, BrowserElementDescriptor] = {}
        self._listeners: list[Callable[[BrowserSessionStatus], None]] = []

    def on_status_change(self, fn: Callable[[BrowserSessionStatus], None]) -> Callable[[], None]:
        self._listeners.append(fn)

        def remove() -> None:
            if fn in self._listeners:
                self._listeners.remove(fn)

        return remove

    def _emit_status(self) -> None:
        status = self.get_status()
        for listener in list(self._listeners):
            listener(status)

    def get_status(self) -> BrowserSessionStatus:
        is_open = bool(self._browser and self._page and not self._page.is_closed())
        return BrowserSessionStatus(
            open=is_open,
            url=self._page.url if is_open else None,
            title=self._last_snapshot.title if self._last_snapshot else None,
            runtime=self._runtime,
            last_snapshot=self._last_snapshot,
        )

    async def _ensure_page(self) -> Any:
        if self._page and not self._page.is_closed():
            return self._page

        try:
            from playwright.async_api import async_playwright  # type: ignore
        except ImportError as exc:
            raise RuntimeError(
                "Playwright is not installed in this Python environment. Install playwright to enable browser control."
            ) from exc

        self._playwright = await async_playwright().start()
        custom_exe = os.getenv("PLAYWRIGHT_EXECUTABLE_PATH", "").strip()
        headless = os.getenv("PLAYWRIGHT_HEADLESS") == "1" or sys.platform != "win32"

        if custom_exe:
            self._browser = await self._playwright.chromium.launch(
                executable_path=custom_exe,
                headless=headless,
                args=["--no-sandbox", "--disable-dev-shm-usage"],
            )
            self._runtime = "chromium"
        elif sys.platform == "win32":
            try:
                self._browser = await self._playwright.chromium.launch(
                    channel="msedge", headless=headless
                )
                self._runtime = "msedge"
            except Exception:
                self._browser = await self._playwright.chromium.launch(headless=headless)
                self._runtime = "chromium"
        elif os.path.exists(SANDBOX_CHROME_PATH):
            self._browser = await self._playwright.chromium.launch(
                executable_path=SANDBOX_CHROME_PATH,
                headless=True,
                args=["--no-sandbox", "--disable-dev-shm-usage"],
            )
            self._runtime = "chromium"
        else:
            self._browser = await self._playwright.chromium.launch(
                headless=True,
                args=["--no-sandbox", "--disable-dev-shm-usage"],
            )
            self._runtime = "chromium"

        self._context = await self._browser.new_context(viewport={"width": 1280, "height": 800})
        self._page = await self._context.new_page()
        self._page.on("dialog", lambda d: asyncio.create_task(d.dismiss()))
        return self._page

    async def _refresh_inspection(self) -> PageInspectionSnapshot:
        if not self._page or self._page.is_closed():
            raise RuntimeError("Browser window is not open.")
        snapshot, targets = await inspect_page_tree(self._page)
        self._last_snapshot = snapshot
        self._targets = targets
        self._emit_status()
        return snapshot

    async def navigate_to(self, raw_url: str) -> BrowserActionResult:
        check = validate_safe_url(raw_url)
        if not check["valid"]:
            return BrowserActionResult(
                ok=False,
                error=check.get("reason") or "Invalid or unsafe URL.",
                verified=False,
                verification_note="URL failed safety validation.",
            )

        target_url = check["normalized"]
        try:
            page = await self._ensure_page()
            response = await page.goto(target_url, wait_until="domcontentloaded", timeout=12000)
            final_url = page.url
            redirect_check = validate_safe_url(final_url)
            if not redirect_check["valid"]:
                await page.goto("about:blank")
                return BrowserActionResult(
                    ok=False,
                    error=f"Blocked unsafe redirect target: {redirect_check.get('reason')}",
                    verified=False,
                    verification_note="Redirect target rejected by URL safety guard.",
                )

            http_status = response.status if response else 200
            if http_status >= 400:
                return BrowserActionResult(
                    ok=False,
                    error=f"Page failed to load (HTTP status {http_status} for {final_url}).",
                    verified=False,
                    verification_note=f"Received HTTP {http_status} error response.",
                )

            snapshot = await self._refresh_inspection()
            parsed = urlparse(final_url)
            return BrowserActionResult(
                ok=True,
                data={
                    "opened": True,
                    "url": final_url,
                    "domain": parsed.hostname or "",
                    "title": snapshot.title,
                    "status": http_status,
                    "blockers": [b.to_dict() for b in snapshot.blockers],
                    "mode": f"playwright-{self._runtime}",
                },
                verified=True,
                verification_note=f"Opened '{snapshot.title}' ({final_url}) and verified HTTP {http_status}.",
                requires_user_handoff=(
                    {"reason": snapshot.blockers[0].reason, "kind": snapshot.blockers[0].kind}
                    if snapshot.blockers
                    else None
                ),
            )
        except Exception as exc:
            try:
                old_page = self._page
                if self._context:
                    self._page = await self._context.new_page()
                    self._page.on("dialog", lambda d: asyncio.create_task(d.dismiss()))
                if old_page and not old_page.is_closed():
                    await old_page.close()
            except Exception:
                pass
            return BrowserActionResult(
                ok=False,
                error=f"Could not load {target_url}: {exc}",
                verified=False,
                verification_note="Page navigation failed or timed out.",
            )

    async def inspect_current_page(self) -> BrowserActionResult:
        if not self._page or self._page.is_closed():
            return BrowserActionResult(
                ok=False,
                error="No browser page is open yet. Open a URL first.",
                verified=False,
                verification_note="Browser not open.",
            )
        try:
            snapshot = await self._refresh_inspection()
            return BrowserActionResult(
                ok=True,
                data=snapshot.to_dict(),
                verified=True,
                verification_note=(
                    f"Inspected '{snapshot.title}': {snapshot.counts['fields']} fields, "
                    f"{snapshot.counts['dropdowns']} dropdowns, {snapshot.counts['buttons']} buttons, "
                    f"{snapshot.counts['links']} links."
                ),
                requires_user_handoff=(
                    {"reason": snapshot.blockers[0].reason, "kind": snapshot.blockers[0].kind}
                    if snapshot.blockers
                    else None
                ),
            )
        except Exception as exc:
            return BrowserActionResult(
                ok=False,
                error=str(exc),
                verified=False,
                verification_note="Page inspection failed.",
            )

    async def read_page_content(self) -> BrowserActionResult:
        if not self._page or self._page.is_closed():
            return BrowserActionResult(
                ok=False,
                error="No browser page is open yet. Open a URL first.",
                verified=False,
                verification_note="Browser not open.",
            )
        try:
            raw_text = (await self._page.evaluate("() => (document.body?.innerText || '').trim()")) or ""
            title = (await self._page.title()) or self._page.url
            url = self._page.url
            signals = detect_prompt_injection_signals(raw_text)
            wrapped = wrap_untrusted_content(url, raw_text)
            return BrowserActionResult(
                ok=True,
                data={
                    "url": url,
                    "title": title,
                    "wrappedContent": wrapped,
                    "injectionSignals": signals,
                    "textLength": len(raw_text),
                },
                verified=True,
                verification_note=f"Read {len(raw_text)} characters from '{title}' as untrusted external content.",
            )
        except Exception as exc:
            return BrowserActionResult(
                ok=False,
                error=str(exc),
                verified=False,
                verification_note="Content read failed.",
            )

    async def _resolve_locator(
        self,
        element_id: str | None = None,
        selector: str | None = None,
        label: str | None = None,
        text: str | None = None,
    ) -> tuple[Any, Any, BrowserElementDescriptor | None] | str:
        if not self._page or self._page.is_closed():
            return "No browser page is open yet."

        if element_id and element_id not in self._targets:
            await self._refresh_inspection()

        if element_id:
            target = self._targets.get(element_id)
            if not target:
                return f"Element '{element_id}' was not found on the current page."
            frame = next((f for f in self._page.frames if f.url == target.frame_url), self._page.main_frame)
            loc = frame.locator(f'[data-ua-el-id="{element_id}"]').first
            if await loc.count() == 0:
                return f"Element '{element_id}' ({target.label}) is no longer present in the DOM."
            return loc, frame, target

        frames = [self._page.main_frame, *[f for f in self._page.frames if f != self._page.main_frame]]
        if selector:
            for frame in frames:
                loc = frame.locator(selector).first
                if await loc.count() > 0:
                    return loc, frame, None
            return f"Selector '{selector}' did not match any element on the page."

        if label:
            for frame in frames:
                loc = frame.get_by_label(label, exact=False).first
                if await loc.count() > 0:
                    return loc, frame, None
            return f"Field with label '{label}' was not found on the page."

        if text:
            for frame in frames:
                for kind in (
                    frame.get_by_role("button", name=text, exact=False).first,
                    frame.get_by_role("link", name=text, exact=False).first,
                    frame.get_by_text(text, exact=False).first,
                ):
                    if await kind.count() > 0:
                        return kind, frame, None
            return f"Clickable element '{text}' was not found on the page."

        return "Must specify elementId, selector, label, or text."

    async def click_element(
        self, element_id: str | None = None, selector: str | None = None, text: str | None = None
    ) -> BrowserActionResult:
        resolved = await self._resolve_locator(element_id=element_id, selector=selector, text=text)
        if isinstance(resolved, str):
            return BrowserActionResult(ok=False, error=resolved, verified=False, verification_note="Target element missing.")
        loc, _frame, target = resolved
        label = (target.label if target else None) or text or selector or element_id or "element"
        if (target and target.disabled) or await loc.is_disabled():
            return BrowserActionResult(
                ok=False, error=f"Cannot click disabled element '{label}'.", verified=False, verification_note="Element is disabled."
            )
        if target and re.search(r"\b(captcha|otp)\b", f"{target.label} {target.id or ''}", re.IGNORECASE):
            return BrowserActionResult(
                ok=False,
                error="Blocked clicking CAPTCHA/OTP control. User must complete this manually.",
                verified=False,
                verification_note="Protected security checkpoint.",
                requires_user_handoff={"reason": "CAPTCHA/OTP checkpoint requires human action.", "kind": "captcha"},
            )
        before_url = self._page.url
        try:
            await loc.click(timeout=5000)
            try:
                await self._page.wait_for_load_state("domcontentloaded", timeout=3000)
            except Exception:
                pass
            await asyncio.sleep(0.08)
            snapshot = await self._refresh_inspection()
            navigated = snapshot.url != before_url
            return BrowserActionResult(
                ok=True,
                data={
                    "clickedLabel": label,
                    "beforeUrl": before_url,
                    "afterUrl": snapshot.url,
                    "navigated": navigated,
                    "validationAlerts": snapshot.validation_alerts,
                },
                verified=True,
                verification_note=(
                    f"Clicked '{label}' and verified navigation to {snapshot.url}."
                    if navigated
                    else f"Clicked '{label}' and re-read page state."
                ),
            )
        except Exception as exc:
            return BrowserActionResult(ok=False, error=str(exc), verified=False, verification_note="Click failed.")

    async def fill_form_field(
        self,
        value: str,
        element_id: str | None = None,
        selector: str | None = None,
        label: str | None = None,
    ) -> BrowserActionResult:
        resolved = await self._resolve_locator(element_id=element_id, selector=selector, label=label)
        if isinstance(resolved, str):
            return BrowserActionResult(ok=False, error=resolved, verified=False, verification_note="Target field missing.")
        loc, _frame, initial_target = resolved
        target = initial_target
        if target is None:
            ua_id = await loc.get_attribute("data-ua-el-id")
            if ua_id:
                target = self._targets.get(ua_id)
        field_label = (target.label if target else None) or label or selector or element_id or "field"
        control_type = (target.control_type if target else None) or (await loc.get_attribute("type")) or "text"
        dom_meta = f"{field_label} {target.name if target else ''} {target.id if target else ''} {target.placeholder if target else ''}"

        if control_type == "password" or re.search(
            r"(?:password|passcode|captcha|cvv|\botp\b|\bpin\b|2fa|totp|verification[\s_-]*code|card[\s_-]*number|credit[\s_-]*card|debit[\s_-]*card|card[\s_-]*expir)",
            dom_meta,
            re.IGNORECASE,
        ):
            return BrowserActionResult(
                ok=False,
                error=f"Refused to auto-fill sensitive security/payment field '{field_label}'. User must enter this manually.",
                verified=False,
                verification_note="Blocked filling password/OTP/CAPTCHA/payment field.",
                requires_user_handoff={
                    "reason": f"Sensitive field '{field_label}' requires manual user entry.",
                    "kind": "password" if control_type == "password" else "captcha",
                },
            )

        if (target and not target.visible) or not await loc.is_visible():
            return BrowserActionResult(
                ok=False, error=f"Field '{field_label}' is hidden and cannot be interacted with safely.", verified=False, verification_note="Hidden field refused."
            )
        if (target and target.disabled) or await loc.is_disabled():
            return BrowserActionResult(
                ok=False, error=f"Field '{field_label}' is disabled/read-only.", verified=False, verification_note="Disabled field."
            )

        try:
            if control_type == "checkbox":
                want = value.strip().lower() in ("true", "1", "yes", "check", "checked")
                await (loc.check(timeout=5000) if want else loc.uncheck(timeout=5000))
                actual = await loc.is_checked()
                await self._refresh_inspection()
                if actual != want:
                    return BrowserActionResult(ok=False, error=f"Checkbox verification failed for '{field_label}'.", verified=False, verification_note="Mismatch.")
                return BrowserActionResult(
                    ok=True,
                    data={"fieldLabel": field_label, "verifiedValue": "checked" if actual else "unchecked", "controlType": control_type},
                    verified=True,
                    verification_note=f"Verified checkbox '{field_label}'.",
                )
            if control_type == "radio":
                await loc.check(timeout=5000)
                actual = await loc.is_checked()
                await self._refresh_inspection()
                if not actual:
                    return BrowserActionResult(ok=False, error=f"Radio verification failed for '{field_label}'.", verified=False, verification_note="Mismatch.")
                return BrowserActionResult(
                    ok=True,
                    data={"fieldLabel": field_label, "verifiedValue": "selected", "controlType": control_type},
                    verified=True,
                    verification_note=f"Verified radio '{field_label}'.",
                )
            await loc.fill(value, timeout=5000)
            actual_val = await loc.input_value()
            await self._refresh_inspection()
            if actual_val != value:
                return BrowserActionResult(
                    ok=False,
                    error=f"Value verification failed for '{field_label}': expected '{value}', got '{actual_val}'.",
                    verified=False,
                    verification_note="Post-fill value check mismatch.",
                )
            return BrowserActionResult(
                ok=True,
                data={"fieldLabel": field_label, "verifiedValue": actual_val, "controlType": control_type},
                verified=True,
                verification_note=f"Entered value into '{field_label}' and re-read field to verify match.",
            )
        except Exception as exc:
            return BrowserActionResult(ok=False, error=str(exc), verified=False, verification_note="Field input error.")

    async def select_dropdown_option(
        self,
        option: str,
        element_id: str | None = None,
        selector: str | None = None,
        label: str | None = None,
    ) -> BrowserActionResult:
        resolved = await self._resolve_locator(element_id=element_id, selector=selector, label=label)
        if isinstance(resolved, str):
            return BrowserActionResult(ok=False, error=resolved, verified=False, verification_note="Target dropdown missing.")
        loc, frame, target = resolved
        dropdown_label = (target.label if target else None) or label or selector or element_id or "dropdown"
        tag_name = await loc.evaluate("(el) => el.tagName.toLowerCase()")
        role = await loc.get_attribute("role")

        try:
            if tag_name == "select":
                matched = await loc.evaluate(
                    """(el, desired) => {
                      const lower = desired.trim().toLowerCase();
                      const opt = Array.from(el.options).find((o) =>
                        o.value.toLowerCase() === lower ||
                        o.text.trim().toLowerCase() === lower ||
                        o.text.trim().toLowerCase().includes(lower)
                      );
                      return opt ? { value: opt.value, label: opt.text.trim() } : null;
                    }""",
                    option,
                )
                if not matched:
                    return BrowserActionResult(
                        ok=False,
                        error=f"Option '{option}' was not found in dropdown '{dropdown_label}'.",
                        verified=False,
                        verification_note="Option not found.",
                    )
                await loc.select_option(matched["value"], timeout=5000)
                actual = await loc.evaluate("(el) => ({ value: el.value, label: el.selectedOptions?.[0]?.text?.trim() || '' })")
                await self._refresh_inspection()
                if actual["value"] != matched["value"]:
                    return BrowserActionResult(ok=False, error="Dropdown verification failed.", verified=False, verification_note="Mismatch.")
                return BrowserActionResult(
                    ok=True,
                    data={"dropdownLabel": dropdown_label, "selectedLabel": actual["label"], "selectedValue": actual["value"]},
                    verified=True,
                    verification_note=f"Selected '{actual['label']}' in '{dropdown_label}' and verified state.",
                )

            if role == "combobox":
                controls_id = await loc.get_attribute("aria-controls")
                await loc.click(timeout=5000)
                listbox = frame.locator(f"#{controls_id}") if controls_id else frame.locator('[role="listbox"]').first
                opt_loc = listbox.locator('[role="option"]').filter(has_text=option).first
                if await opt_loc.count() == 0:
                    return BrowserActionResult(
                        ok=False,
                        error=f"Custom dropdown option '{option}' was not found in '{dropdown_label}'.",
                        verified=False,
                        verification_note="Custom option missing.",
                    )
                opt_val = (await opt_loc.get_attribute("data-value")) or option
                opt_lbl = ((await opt_loc.text_content()) or option).strip()
                await opt_loc.click(timeout=5000)
                actual_text = ((await loc.text_content()) or "").strip()
                await self._refresh_inspection()
                if opt_lbl.lower() not in actual_text.lower():
                    return BrowserActionResult(ok=False, error="Custom dropdown verification failed.", verified=False, verification_note="Mismatch.")
                return BrowserActionResult(
                    ok=True,
                    data={"dropdownLabel": dropdown_label, "selectedLabel": actual_text, "selectedValue": opt_val},
                    verified=True,
                    verification_note=f"Selected '{actual_text}' in custom dropdown '{dropdown_label}' and verified.",
                )

            return BrowserActionResult(
                ok=False,
                error=f"Element '{dropdown_label}' is not a <select> or accessible combobox.",
                verified=False,
                verification_note="Unsupported dropdown element type.",
            )
        except Exception as exc:
            return BrowserActionResult(ok=False, error=str(exc), verified=False, verification_note="Dropdown selection error.")

    async def attach_file_to_input(
        self,
        file_path: str,
        file_name: str,
        element_id: str | None = None,
        selector: str | None = None,
        label: str | None = None,
    ) -> BrowserActionResult:
        if not Path(file_path).exists():
            return BrowserActionResult(
                ok=False,
                error=f'Selected document "{file_name}" is missing from the document vault.',
                verified=False,
                verification_note="Confined file missing.",
            )
        resolved = await self._resolve_locator(element_id=element_id, selector=selector, label=label)
        if isinstance(resolved, str):
            return BrowserActionResult(ok=False, error=resolved, verified=False, verification_note="Target file input missing.")
        loc, _frame, target = resolved
        field_label = (target.label if target else None) or label or selector or element_id or "file upload"
        control_type = (target.control_type if target else None) or (await loc.get_attribute("type")) or ""
        if control_type.lower() != "file":
            return BrowserActionResult(
                ok=False,
                error=f"Element '{field_label}' is not a file upload input.",
                verified=False,
                verification_note="Target is not input[type=file].",
            )
        try:
            await loc.set_input_files(file_path)
            attached_name = await loc.evaluate("(el) => (el.files && el.files.length > 0 ? el.files[0].name : '')")
            await self._refresh_inspection()
            if not attached_name:
                return BrowserActionResult(
                    ok=False,
                    error=f'Browser did not retain attached file "{file_name}".',
                    verified=False,
                    verification_note="File input check failed.",
                )
            return BrowserActionResult(
                ok=True,
                data={"fieldLabel": field_label, "fileName": file_name, "attached": True},
                verified=True,
                verification_note=f'Attached "{file_name}" to \'{field_label}\' and verified.',
            )
        except Exception as exc:
            return BrowserActionResult(ok=False, error=str(exc), verified=False, verification_note="File attachment error.")

    async def close_browser(self) -> None:
        self._last_snapshot = None
        self._targets.clear()
        try:
            if self._page and not self._page.is_closed():
                await self._page.close()
        except Exception:
            pass
        self._page = None
        try:
            if self._context:
                await self._context.close()
        except Exception:
            pass
        self._context = None
        try:
            if self._browser:
                await self._browser.close()
        except Exception:
            pass
        self._browser = None
        try:
            if self._playwright:
                await self._playwright.stop()
        except Exception:
            pass
        self._playwright = None
        self._emit_status()
