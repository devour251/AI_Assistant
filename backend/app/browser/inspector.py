from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any

from app.browser.types import (
    BrowserElementDescriptor,
    PageInspectionSnapshot,
    SecurityBlockerSignal,
)

INSPECT_FRAME_SCRIPT = """
(startCounter) => {
  let counter = startCounter;
  const results = [];

  const isElementVisible = (el) => {
    if (el.closest('[hidden], [aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const getTextByIds = (root, idsAttr) => {
    if (!idsAttr) return '';
    return idsAttr
      .trim()
      .split(/\\s+/)
      .map((id) => root.getElementById(id)?.textContent?.trim() || '')
      .filter(Boolean)
      .join(' ');
  };

  const resolveLabel = (el, root) => {
    const ariaLabel = el.getAttribute('aria-label')?.trim();
    if (ariaLabel) return ariaLabel;
    const labelledBy = getTextByIds(root, el.getAttribute('aria-labelledby'));
    if (labelledBy) return labelledBy;
    const id = el.getAttribute('id');
    if (id) {
      const explicitLabel = root.querySelector('label[for="' + CSS.escape(id) + '"]');
      if (explicitLabel?.textContent?.trim()) return explicitLabel.textContent.trim();
    }
    const parentLabel = el.closest('label');
    if (parentLabel?.textContent?.trim()) return parentLabel.textContent.trim();
    const fieldset = el.closest('fieldset');
    const legend = fieldset?.querySelector('legend')?.textContent?.trim();
    const ownText = el.textContent?.trim() || el.placeholder || el.getAttribute('title') || '';
    if (legend && ownText) return legend + ': ' + ownText;
    if (ownText) return ownText;
    return el.getAttribute('name') || el.getAttribute('id') || el.tagName.toLowerCase();
  };

  const collectFromRoot = (root, inShadowDom) => {
    const selector = 'input, select, textarea, button, a[href], [role="combobox"], [role="button"], [role="checkbox"], [role="radio"]';
    for (const el of Array.from(root.querySelectorAll(selector))) {
      const tagName = el.tagName.toLowerCase();
      const inputType = (el.getAttribute('type') || '').toLowerCase();
      if (tagName === 'input' && inputType === 'hidden') continue;
      counter += 1;
      const elementId = 'el-' + counter;
      el.setAttribute('data-ua-el-id', elementId);
      const role = el.getAttribute('role')?.toLowerCase() || null;
      const visible = isElementVisible(el);
      const disabled = el.disabled === true || el.getAttribute('aria-disabled') === 'true';
      const required = el.required === true || el.getAttribute('aria-required') === 'true';
      let category = 'field';
      let controlType = inputType || tagName;
      if (tagName === 'a') { category = 'link'; controlType = 'link'; }
      else if (role === 'combobox' || tagName === 'select') { category = 'dropdown'; controlType = tagName === 'select' ? 'select' : 'custom-select'; }
      else if (tagName === 'button' || role === 'button' || (tagName === 'input' && ['submit', 'button', 'reset'].includes(inputType))) { category = 'button'; controlType = inputType || 'button'; }
      else if (inputType === 'checkbox' || role === 'checkbox') { category = 'checkbox'; controlType = 'checkbox'; }
      else if (inputType === 'radio' || role === 'radio') { category = 'radio'; controlType = 'radio'; }
      else if (tagName === 'textarea') { category = 'field'; controlType = 'textarea'; }

      let options = null;
      let selectedText = null;
      if (tagName === 'select') {
        options = Array.from(el.options).map((o) => ({ value: o.value, label: o.text.trim(), selected: o.selected }));
        selectedText = el.selectedOptions?.[0]?.text?.trim() || null;
      } else if (role === 'combobox') {
        const controlsId = el.getAttribute('aria-controls');
        const listbox = controlsId ? root.getElementById(controlsId) : null;
        if (listbox) {
          options = Array.from(listbox.querySelectorAll('[role="option"]')).map((opt) => ({
            value: opt.getAttribute('data-value') || opt.textContent?.trim() || '',
            label: opt.textContent?.trim() || '',
            selected: opt.getAttribute('aria-selected') === 'true',
          }));
        }
        selectedText = el.textContent?.trim() || null;
      }

      const rawVal = 'value' in el && typeof el.value === 'string' ? el.value : null;
      const isSecret = inputType === 'password' || /otp|pin|cvv|passcode/i.test(el.getAttribute('name') || '');
      const currentValue = (category === 'checkbox' || category === 'radio') ? null : (isSecret && rawVal ? '[masked]' : rawVal);

      results.push({
        elementId,
        category,
        tagName,
        controlType,
        label: resolveLabel(el, root),
        placeholder: el.getAttribute('placeholder') || null,
        name: el.getAttribute('name') || null,
        id: el.getAttribute('id') || null,
        ariaLabel: el.getAttribute('aria-label') || null,
        ariaDescription: getTextByIds(root, el.getAttribute('aria-describedby')) || null,
        role,
        required,
        disabled,
        visible,
        pattern: el.getAttribute('pattern') || null,
        maxLength: typeof el.maxLength === 'number' && el.maxLength > 0 ? el.maxLength : null,
        checked: (category === 'checkbox' || category === 'radio') ? el.checked === true : null,
        selectedText,
        currentValue,
        validationMessage: el.validationMessage || null,
        options,
        href: tagName === 'a' ? el.href : null,
        inShadowDom,
      });
    }
    for (const host of Array.from(root.querySelectorAll('*'))) {
      if (host.shadowRoot) collectFromRoot(host.shadowRoot, true);
    }
  };

  collectFromRoot(document, false);
  const headings = Array.from(document.querySelectorAll('h1, h2, h3')).map((h) => h.textContent?.trim() || '').filter(Boolean).slice(0, 12);
  const validationAlerts = Array.from(document.querySelectorAll('[role="alert"], .error-banner.visible, .validation-error')).map((a) => a.textContent?.trim() || '').filter(Boolean).slice(0, 8);
  return { headings, validationAlerts, elements: results, pageTextSample: (document.body?.innerText || '').slice(0, 4000) };
}
"""


def detect_security_blockers(
    elements: list[BrowserElementDescriptor], text_sample: str
) -> list[SecurityBlockerSignal]:
    blockers: list[SecurityBlockerSignal] = []
    lower = text_sample.lower()
    controls = [e for e in elements if e.category != "link"]

    if any(e.control_type == "password" for e in controls):
        blockers.append(
            SecurityBlockerSignal(
                kind="password",
                reason="Password input detected. User must enter credentials manually.",
            )
        )
    if any(
        re.search(
            r"\b(captcha|otp|one-time\s+password|verification\s+code)\b",
            f"{e.label} {e.name or ''} {e.placeholder or ''}",
            re.IGNORECASE,
        )
        for e in controls
    ) or re.search(
        r"\b(verify you are human|complete the captcha|type characters shown|enter otp|one-time password)\b",
        lower,
    ):
        blockers.append(
            SecurityBlockerSignal(
                kind="captcha",
                reason="CAPTCHA or OTP verification checkpoint detected. Manual human completion required.",
            )
        )
    if any(
        re.search(r"\b(card\s*number|cvv|expiry|upi\s*pin)\b", f"{e.label} {e.name or ''}", re.IGNORECASE)
        for e in controls
    ):
        blockers.append(
            SecurityBlockerSignal(
                kind="payment",
                reason="Payment field detected. Assistant will not automate payment details.",
            )
        )
    return blockers


async def inspect_page_tree(page: Any) -> tuple[PageInspectionSnapshot, dict[str, BrowserElementDescriptor]]:
    all_elements: list[BrowserElementDescriptor] = []
    headings: list[str] = []
    validation_alerts: list[str] = []
    targets: dict[str, BrowserElementDescriptor] = {}
    combined_text = ""
    counter_offset = 0

    for frame in page.frames:
        try:
            frame_url = frame.url or page.url
            if frame_url == "about:blank":
                continue
            raw = await frame.evaluate(INSPECT_FRAME_SCRIPT, counter_offset)
            raw_els = raw.get("elements", [])
            counter_offset += len(raw_els)
            for h in raw.get("headings", []):
                if h not in headings:
                    headings.append(h)
            for a in raw.get("validationAlerts", []):
                if a not in validation_alerts:
                    validation_alerts.append(a)
            combined_text += "\n" + raw.get("pageTextSample", "")
            for item in raw_els:
                desc = BrowserElementDescriptor(
                    element_id=item["elementId"],
                    category=item["category"],
                    tag_name=item["tagName"],
                    control_type=item["controlType"],
                    label=item["label"],
                    required=bool(item.get("required", False)),
                    disabled=bool(item.get("disabled", False)),
                    visible=bool(item.get("visible", True)),
                    frame_url=frame_url,
                    in_shadow_dom=bool(item.get("inShadowDom", False)),
                    placeholder=item.get("placeholder"),
                    name=item.get("name"),
                    id=item.get("id"),
                    aria_label=item.get("ariaLabel"),
                    aria_description=item.get("ariaDescription"),
                    role=item.get("role"),
                    pattern=item.get("pattern"),
                    max_length=item.get("maxLength"),
                    checked=item.get("checked"),
                    selected_text=item.get("selectedText"),
                    current_value=item.get("currentValue"),
                    validation_message=item.get("validationMessage"),
                    options=item.get("options"),
                    href=item.get("href"),
                )
                all_elements.append(desc)
                targets[desc.element_id] = desc
        except Exception:
            continue

    accessibility_summary: str | None = None
    try:
        a11y = getattr(page, "accessibility", None)
        if a11y is not None:
            ax = await a11y.snapshot(interesting_only=True)
            if ax:
                accessibility_summary = json.dumps(ax)[:1200]
    except Exception:
        pass

    fields = [e for e in all_elements if e.category in ("field", "dropdown", "checkbox", "radio")]
    buttons = [e for e in all_elements if e.category == "button"]
    links = [e for e in all_elements if e.category == "link"]
    blockers = detect_security_blockers(all_elements, combined_text)

    title = page.url
    try:
        t = await page.title()
        if t:
            title = t
    except Exception:
        pass

    snapshot = PageInspectionSnapshot(
        url=page.url,
        title=title,
        headings=headings[:12],
        validation_alerts=validation_alerts,
        blockers=blockers,
        elements=all_elements,
        fields=fields,
        buttons=buttons,
        links=links,
        counts={
            "totalElements": len(all_elements),
            "fields": sum(1 for e in all_elements if e.category == "field"),
            "buttons": len(buttons),
            "links": len(links),
            "dropdowns": sum(1 for e in all_elements if e.category == "dropdown"),
            "checkboxes": sum(1 for e in all_elements if e.category == "checkbox"),
            "radios": sum(1 for e in all_elements if e.category == "radio"),
        },
        accessibility_summary=accessibility_summary,
        inspected_at=datetime.now(timezone.utc).isoformat(),
    )
    return snapshot, targets
