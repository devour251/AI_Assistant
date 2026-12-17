import type { Frame, Page } from 'playwright-core';
import type {
  BrowserElementDescriptor,
  PageInspectionSnapshot,
  SecurityBlockerSignal,
} from './types.ts';

interface RawFrameInspection {
  headings: string[];
  validationAlerts: string[];
  elements: Omit<BrowserElementDescriptor, 'frameUrl'>[];
  pageTextSample: string;
}

export interface FrameElementTarget {
  frameUrl: string;
  elementId: string;
  descriptor: BrowserElementDescriptor;
}

const INSPECT_FRAME_SCRIPT = `(startCounter) => {
  var counter = startCounter;
  var results = [];

  var isElementVisible = function(el) {
    if (el.closest('[hidden], [aria-hidden="true"]')) return false;
    var style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    var rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  var getTextByIds = function(root, idsAttr) {
    if (!idsAttr) return '';
    return idsAttr
      .trim()
      .split(/\\s+/)
      .map(function(id) {
        var target = root.getElementById ? root.getElementById(id) : document.getElementById(id);
        return (target && target.textContent ? target.textContent.trim() : '');
      })
      .filter(Boolean)
      .join(' ');
  };

  var resolveLabel = function(el, root) {
    var ariaLabel = (el.getAttribute('aria-label') || '').trim();
    if (ariaLabel) return ariaLabel;

    var labelledBy = getTextByIds(root, el.getAttribute('aria-labelledby'));
    if (labelledBy) return labelledBy;

    var id = el.getAttribute('id');
    if (id) {
      var explicitLabel = root.querySelector('label[for="' + CSS.escape(id) + '"]');
      if (explicitLabel && explicitLabel.textContent && explicitLabel.textContent.trim()) {
        return explicitLabel.textContent.trim();
      }
    }

    var parentLabel = el.closest('label');
    if (parentLabel && parentLabel.textContent && parentLabel.textContent.trim()) {
      return parentLabel.textContent.trim();
    }

    var fieldset = el.closest('fieldset');
    var legendEl = fieldset ? fieldset.querySelector('legend') : null;
    var legend = legendEl && legendEl.textContent ? legendEl.textContent.trim() : '';
    var ownText = (el.textContent ? el.textContent.trim() : '') || el.placeholder || el.getAttribute('title') || '';
    if (legend && ownText) return legend + ': ' + ownText;
    if (ownText) return ownText;

    return el.getAttribute('name') || el.getAttribute('id') || el.tagName.toLowerCase();
  };

  var collectFromRoot = function(root, inShadowDom) {
    var selector =
      'input, select, textarea, button, a[href], [role="combobox"], [role="button"], [role="checkbox"], [role="radio"]';
    var nodes = Array.from(root.querySelectorAll(selector));

    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var tagName = el.tagName.toLowerCase();
      var inputType = (el.getAttribute('type') || '').toLowerCase();
      if (tagName === 'input' && inputType === 'hidden') continue;

      counter += 1;
      var elementId = 'el-' + counter;
      el.setAttribute('data-ua-el-id', elementId);

      var role = (el.getAttribute('role') || '').toLowerCase() || undefined;
      var visible = isElementVisible(el);
      var disabled = el.disabled === true || el.getAttribute('aria-disabled') === 'true';
      var required = el.required === true || el.getAttribute('aria-required') === 'true';

      var category = 'field';
      var controlType = inputType || tagName;

      if (tagName === 'a') {
        category = 'link';
        controlType = 'link';
      } else if (role === 'combobox' || tagName === 'select') {
        category = 'dropdown';
        controlType = tagName === 'select' ? 'select' : 'custom-select';
      } else if (tagName === 'button' || role === 'button' || (tagName === 'input' && (inputType === 'submit' || inputType === 'button' || inputType === 'reset'))) {
        category = 'button';
        controlType = inputType || 'button';
      } else if (inputType === 'checkbox' || role === 'checkbox') {
        category = 'checkbox';
        controlType = 'checkbox';
      } else if (inputType === 'radio' || role === 'radio') {
        category = 'radio';
        controlType = 'radio';
      } else if (tagName === 'textarea') {
        category = 'field';
        controlType = 'textarea';
      }

      var options = undefined;
      var selectedText = undefined;

      if (tagName === 'select') {
        options = Array.from(el.options).map(function(o) {
          return {
            value: o.value,
            label: o.text.trim(),
            selected: o.selected
          };
        });
        selectedText = (el.selectedOptions && el.selectedOptions[0] && el.selectedOptions[0].text ? el.selectedOptions[0].text.trim() : '') || undefined;
      } else if (role === 'combobox') {
        var controlsId = el.getAttribute('aria-controls');
        var listbox = controlsId ? (root.getElementById ? root.getElementById(controlsId) : document.getElementById(controlsId)) : null;
        if (listbox) {
          options = Array.from(listbox.querySelectorAll('[role="option"]')).map(function(opt) {
            return {
              value: opt.getAttribute('data-value') || (opt.textContent ? opt.textContent.trim() : ''),
              label: opt.textContent ? opt.textContent.trim() : '',
              selected: opt.getAttribute('aria-selected') === 'true'
            };
          });
        }
        selectedText = (el.textContent ? el.textContent.trim() : '') || undefined;
      }

      var rawVal = typeof el.value === 'string' ? el.value : undefined;
      var isSecret = inputType === 'password' || /otp|pin|cvv|passcode/i.test(el.getAttribute('name') || '');
      var currentValue =
        category === 'checkbox' || category === 'radio'
          ? undefined
          : isSecret && rawVal
            ? '[masked]'
            : rawVal;

      var label = resolveLabel(el, root);
      var ariaDescription = getTextByIds(root, el.getAttribute('aria-describedby')) || undefined;
      var maxLenRaw = el.maxLength;
      var fieldsetEl = el.closest ? el.closest('fieldset') : null;
      var legendNode = fieldsetEl ? fieldsetEl.querySelector('legend') : null;
      var groupLabel = legendNode && legendNode.textContent ? legendNode.textContent.trim() : undefined;

      results.push({
        elementId: elementId,
        category: category,
        tagName: tagName,
        controlType: controlType,
        label: label,
        placeholder: el.getAttribute('placeholder') || undefined,
        name: el.getAttribute('name') || undefined,
        id: el.getAttribute('id') || undefined,
        ariaLabel: el.getAttribute('aria-label') || undefined,
        ariaDescription: ariaDescription,
        role: role,
        required: required,
        disabled: disabled,
        visible: visible,
        pattern: el.getAttribute('pattern') || undefined,
        maxLength: typeof maxLenRaw === 'number' && maxLenRaw > 0 ? maxLenRaw : undefined,
        checked:
          category === 'checkbox' || category === 'radio'
            ? el.checked === true
            : undefined,
        selectedText: selectedText,
        currentValue: currentValue,
        validationMessage: el.validationMessage || undefined,
        options: options,
        href: tagName === 'a' ? el.href : undefined,
        inShadowDom: inShadowDom,
        accept: el.getAttribute('accept') || undefined,
        maxBytes: el.getAttribute('data-max-bytes') ? Number(el.getAttribute('data-max-bytes')) : undefined,
        groupLabel: groupLabel
      });
    }

    var allWithShadow = Array.from(root.querySelectorAll('*'));
    for (var j = 0; j < allWithShadow.length; j++) {
      if (allWithShadow[j].shadowRoot) {
        collectFromRoot(allWithShadow[j].shadowRoot, true);
      }
    }
  };

  collectFromRoot(document, false);

  var headings = Array.from(document.querySelectorAll('h1, h2, h3'))
    .map(function(h) { return h.textContent ? h.textContent.trim() : ''; })
    .filter(Boolean)
    .slice(0, 12);

  var validationAlerts = Array.from(
    document.querySelectorAll('[role="alert"], .error-banner.visible, .validation-error')
  )
    .map(function(a) { return a.textContent ? a.textContent.trim() : ''; })
    .filter(Boolean)
    .slice(0, 8);

  return {
    headings: headings,
    validationAlerts: validationAlerts,
    elements: results,
    pageTextSample: (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 4000)
  };
}`;

export function detectSecurityBlockers(
  elements: BrowserElementDescriptor[],
  textSample: string
): SecurityBlockerSignal[] {
  const blockers: SecurityBlockerSignal[] = [];
  const lower = textSample.toLowerCase();
  const controls = elements.filter((e) => e.category !== 'link');

  if (controls.some((e) => e.controlType === 'password')) {
    blockers.push({
      kind: 'password',
      reason: 'Password input detected. User must enter credentials manually.',
    });
  }
  if (
    controls.some((e) =>
      /\b(captcha|otp|one-time\s+password|verification\s+code)\b/i.test(
        `${e.label} ${e.name ?? ''} ${e.placeholder ?? ''}`
      )
    ) ||
    /\b(verify you are human|complete the captcha|type characters shown|enter otp|one-time password)\b/i.test(
      lower
    )
  ) {
    blockers.push({
      kind: 'captcha',
      reason: 'CAPTCHA or OTP verification checkpoint detected. Manual human completion required.',
    });
  }
  if (
    controls.some((e) =>
      /\b(card\s*number|cvv|expiry|upi\s*pin)\b/i.test(`${e.label} ${e.name ?? ''}`)
    )
  ) {
    blockers.push({
      kind: 'payment',
      reason: 'Payment field detected. Assistant will not automate payment details.',
    });
  }

  return blockers;
}

export async function inspectPageTree(page: Page): Promise<{
  snapshot: PageInspectionSnapshot;
  elementTargets: Map<string, FrameElementTarget>;
}> {
  const allElements: BrowserElementDescriptor[] = [];
  const headings: string[] = [];
  const validationAlerts: string[] = [];
  const elementTargets = new Map<string, FrameElementTarget>();
  let combinedText = '';
  let counterOffset = 0;

  const frames: Frame[] = page.frames();
  for (const frame of frames) {
    try {
      const frameUrl = frame.url() || page.url();
      if (frameUrl === 'about:blank') continue;
      const raw = (await frame.evaluate(`(${INSPECT_FRAME_SCRIPT})(${Number(counterOffset)})`)) as RawFrameInspection;
      counterOffset += raw.elements.length;

      for (const h of raw.headings) {
        if (!headings.includes(h)) headings.push(h);
      }
      for (const a of raw.validationAlerts) {
        if (!validationAlerts.includes(a)) validationAlerts.push(a);
      }
      combinedText += `\n${raw.pageTextSample}`;

      for (const item of raw.elements) {
        const full: BrowserElementDescriptor = {
          ...item,
          frameUrl,
        };
        allElements.push(full);
        elementTargets.set(full.elementId, {
          frameUrl,
          elementId: full.elementId,
          descriptor: full,
        });
      }
    } catch {
      // Cross-origin restricted frame: skip cleanly without failing whole page inspection
    }
  }

  let accessibilitySummary: string | undefined;
  try {
    const maybeA11y = (page as unknown as {
      accessibility?: { snapshot?: (opts?: { interestingOnly?: boolean }) => Promise<unknown> };
    }).accessibility;
    if (maybeA11y?.snapshot) {
      const axTree = await maybeA11y.snapshot({ interestingOnly: true });
      if (axTree) {
        accessibilitySummary = JSON.stringify(axTree).slice(0, 1200);
      }
    }
  } catch {
    // Accessibility tree optional fallback
  }

  const fields = allElements.filter((e) =>
    ['field', 'dropdown', 'checkbox', 'radio'].includes(e.category)
  );
  const buttons = allElements.filter((e) => e.category === 'button');
  const links = allElements.filter((e) => e.category === 'link');
  const blockers = detectSecurityBlockers(allElements, combinedText);

  const snapshot: PageInspectionSnapshot = {
    url: page.url(),
    title: (await page.title().catch(() => '')) || page.url(),
    headings: headings.slice(0, 12),
    validationAlerts,
    blockers,
    elements: allElements,
    fields,
    buttons,
    links,
    counts: {
      totalElements: allElements.length,
      fields: allElements.filter((e) => e.category === 'field').length,
      buttons: buttons.length,
      links: links.length,
      dropdowns: allElements.filter((e) => e.category === 'dropdown').length,
      checkboxes: allElements.filter((e) => e.category === 'checkbox').length,
      radios: allElements.filter((e) => e.category === 'radio').length,
    },
    accessibilitySummary,
    inspectedAt: new Date().toISOString(),
  };

  return { snapshot, elementTargets };
}
