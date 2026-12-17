import type { BrowserManager } from '../browser/manager.ts';
import { validateSafeUrl } from '../safety/policy.ts';
import type { ToolDefinition } from './types.ts';

function asObject(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

export function createBrowserTools(browserManager: BrowserManager): ToolDefinition<any, any>[] {
  const navigateUrlTool: ToolDefinition<
    { url: string; reason?: string },
    {
      opened: boolean;
      url: string;
      domain: string;
      title: string;
      status: number;
      blockers: Array<{ kind: string; reason: string }>;
      mode: string;
    }
  > = {
    name: 'navigate_url',
    description:
      'Navigate the controlled browser to a user-approved http/https website URL and verify page load.',
    riskLevel: 'write',
    parameterSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The http:// or https:// website URL to open.' },
        reason: { type: 'string', description: 'Short plain-language reason for navigating.' },
      },
      required: ['url'],
    },
    validateInput(raw) {
      const obj = asObject(raw);
      if (!obj || typeof obj.url !== 'string') {
        return { ok: false, error: 'navigate_url requires a string "url" parameter.' };
      }
      const check = validateSafeUrl(obj.url);
      if (!check.valid || !check.normalized) {
        return { ok: false, error: check.reason || 'Invalid URL.' };
      }
      const reason = typeof obj.reason === 'string' ? obj.reason.trim().slice(0, 240) : undefined;
      return { ok: true, value: { url: urlOrCheck(check.normalized), reason } };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (
        !obj ||
        typeof obj.opened !== 'boolean' ||
        typeof obj.url !== 'string' ||
        typeof obj.domain !== 'string' ||
        typeof obj.title !== 'string'
      ) {
        return { ok: false, error: 'Invalid navigate_url output payload.' };
      }
      return {
        ok: true,
        value: {
          opened: obj.opened,
          url: obj.url,
          domain: obj.domain,
          title: obj.title,
          status: typeof obj.status === 'number' ? obj.status : 200,
          blockers: Array.isArray(obj.blockers)
            ? (obj.blockers as Array<{ kind: string; reason: string }>)
            : [],
          mode: typeof obj.mode === 'string' ? obj.mode : 'playwright',
        },
      };
    },
    async execute(input) {
      const res = await browserManager.navigateTo(input.url);
      if (!res.ok || !res.data) {
        return {
          ok: false,
          error: res.error || 'Failed to navigate browser.',
          verified: false,
          verificationNote: res.verificationNote,
        };
      }
      return {
        ok: true,
        output: {
          opened: res.data.opened,
          url: res.data.url,
          domain: res.data.domain,
          title: res.data.title,
          status: res.data.status,
          blockers: res.data.blockers,
          mode: res.data.mode,
        },
        verified: res.verified,
        verificationNote: res.verificationNote,
        requiresUserHandoff: res.requiresUserHandoff,
      };
    },
  };

  const inspectCurrentPageTool: ToolDefinition<
    Record<string, never>,
    {
      url: string;
      title: string;
      headings: string[];
      counts: Record<string, number>;
      buttons: Array<Record<string, unknown>>;
      links: Array<Record<string, unknown>>;
      blockers: Array<Record<string, unknown>>;
      validationAlerts: string[];
    }
  > = {
    name: 'inspect_current_page',
    description:
      'Inspect the current webpage DOM and accessibility structure (headings, buttons, links, form controls, and security checkpoints).',
    riskLevel: 'read',
    parameterSchema: {
      type: 'object',
      properties: {},
    },
    validateInput(raw) {
      if (raw !== undefined && raw !== null && typeof raw !== 'object') {
        return { ok: false, error: 'inspect_current_page accepts an object.' };
      }
      return { ok: true, value: {} };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (!obj || typeof obj.url !== 'string' || typeof obj.title !== 'string' || !asObject(obj.counts)) {
        return { ok: false, error: 'Invalid inspect_current_page output payload.' };
      }
      return {
        ok: true,
        value: obj as {
          url: string;
          title: string;
          headings: string[];
          counts: Record<string, number>;
          buttons: Array<Record<string, unknown>>;
          links: Array<Record<string, unknown>>;
          blockers: Array<Record<string, unknown>>;
          validationAlerts: string[];
        },
      };
    },
    async execute() {
      const res = await browserManager.inspectCurrentPage();
      if (!res.ok || !res.data) {
        return {
          ok: false,
          error: res.error || 'Page inspection failed.',
          verified: false,
          verificationNote: res.verificationNote,
        };
      }
      const s = res.data;
      return {
        ok: true,
        output: {
          url: s.url,
          title: s.title,
          headings: s.headings,
          counts: s.counts,
          buttons: s.buttons.map((b) => ({
            elementId: b.elementId,
            label: b.label,
            controlType: b.controlType,
            disabled: b.disabled,
            visible: b.visible,
          })),
          links: s.links.map((l) => ({
            elementId: l.elementId,
            label: l.label,
            href: l.href,
            visible: l.visible,
          })),
          blockers: s.blockers.map((b) => ({ kind: b.kind, reason: b.reason })),
          validationAlerts: s.validationAlerts,
        },
        verified: res.verified,
        verificationNote: res.verificationNote,
        requiresUserHandoff: res.requiresUserHandoff,
      };
    },
  };

  const readPageContentTool: ToolDefinition<
    Record<string, never>,
    { url: string; title: string; wrappedContent: string; injectionSignals: string[]; textLength: number }
  > = {
    name: 'read_page_content',
    description:
      'Read visible text from the current webpage wrapped safely as untrusted external data.',
    riskLevel: 'read',
    parameterSchema: {
      type: 'object',
      properties: {},
    },
    validateInput(raw) {
      if (raw !== undefined && raw !== null && typeof raw !== 'object') {
        return { ok: false, error: 'read_page_content accepts an object.' };
      }
      return { ok: true, value: {} };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (
        !obj ||
        typeof obj.url !== 'string' ||
        typeof obj.wrappedContent !== 'string' ||
        typeof obj.textLength !== 'number'
      ) {
        return { ok: false, error: 'Invalid read_page_content output payload.' };
      }
      return {
        ok: true,
        value: {
          url: obj.url,
          title: typeof obj.title === 'string' ? obj.title : obj.url,
          wrappedContent: obj.wrappedContent,
          injectionSignals: Array.isArray(obj.injectionSignals) ? (obj.injectionSignals as string[]) : [],
          textLength: obj.textLength,
        },
      };
    },
    async execute() {
      const res = await browserManager.readPageContent();
      if (!res.ok || !res.data) {
        return {
          ok: false,
          error: res.error || 'Failed to read webpage content.',
          verified: false,
          verificationNote: res.verificationNote,
        };
      }
      return {
        ok: true,
        output: res.data,
        verified: res.verified,
        verificationNote: res.verificationNote,
      };
    },
  };

  const identifyFormFieldsTool: ToolDefinition<
    Record<string, never>,
    { url: string; fieldCount: number; fields: Array<Record<string, unknown>> }
  > = {
    name: 'identify_form_fields',
    description:
      'Identify all form inputs, dropdowns, checkboxes, and radio buttons on the current page (including iframes and Shadow DOM) with labels, placeholders, and accessibility attributes.',
    riskLevel: 'read',
    parameterSchema: {
      type: 'object',
      properties: {},
    },
    validateInput(raw) {
      if (raw !== undefined && raw !== null && typeof raw !== 'object') {
        return { ok: false, error: 'identify_form_fields accepts an object.' };
      }
      return { ok: true, value: {} };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (!obj || typeof obj.url !== 'string' || typeof obj.fieldCount !== 'number' || !Array.isArray(obj.fields)) {
        return { ok: false, error: 'Invalid identify_form_fields output payload.' };
      }
      return {
        ok: true,
        value: obj as { url: string; fieldCount: number; fields: Array<Record<string, unknown>> },
      };
    },
    async execute() {
      const res = await browserManager.inspectCurrentPage();
      if (!res.ok || !res.data) {
        return {
          ok: false,
          error: res.error || 'Could not identify form fields.',
          verified: false,
          verificationNote: res.verificationNote,
        };
      }
      return {
        ok: true,
        output: {
          url: res.data.url,
          fieldCount: res.data.fields.length,
          fields: res.data.fields.map((f) => ({
            elementId: f.elementId,
            category: f.category,
            controlType: f.controlType,
            label: f.label,
            placeholder: f.placeholder,
            name: f.name,
            required: f.required,
            disabled: f.disabled,
            visible: f.visible,
            pattern: f.pattern,
            maxLength: f.maxLength,
            options: f.options,
            checked: f.checked,
            selectedText: f.selectedText,
            currentValue: f.currentValue,
            ariaDescription: f.ariaDescription,
            inShadowDom: f.inShadowDom,
            frameUrl: f.frameUrl,
            accept: f.accept,
            maxBytes: f.maxBytes,
            groupLabel: f.groupLabel,
          })),
        },
        verified: true,
        verificationNote: `Identified ${res.data.fields.length} form controls across page and frames.`,
        requiresUserHandoff: res.requiresUserHandoff,
      };
    },
  };

  const clickElementTool: ToolDefinition<
    { elementId?: string; selector?: string; text?: string },
    { clickedLabel: string; beforeUrl: string; afterUrl: string; navigated: boolean; validationAlerts: string[] }
  > = {
    name: 'click_element',
    description:
      'Click a button, link, or interactive control identified by elementId, accessible text, or selector and verify the resulting page state.',
    riskLevel: 'write',
    parameterSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Stable elementId returned by inspect_current_page (e.g. el-5).' },
        selector: { type: 'string', description: 'Optional DOM selector fallback.' },
        text: { type: 'string', description: 'Accessible button or link label text.' },
      },
    },
    validateInput(raw) {
      const obj = asObject(raw);
      if (!obj) return { ok: false, error: 'click_element requires an argument object.' };
      const elementId = typeof obj.elementId === 'string' ? obj.elementId.trim() : undefined;
      const selector = typeof obj.selector === 'string' ? obj.selector.trim() : undefined;
      const text = typeof obj.text === 'string' ? obj.text.trim() : undefined;
      if (!elementId && !selector && !text) {
        return { ok: false, error: 'click_element requires elementId, text, or selector.' };
      }
      return { ok: true, value: { elementId, selector, text } };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (
        !obj ||
        typeof obj.clickedLabel !== 'string' ||
        typeof obj.beforeUrl !== 'string' ||
        typeof obj.afterUrl !== 'string' ||
        typeof obj.navigated !== 'boolean'
      ) {
        return { ok: false, error: 'Invalid click_element output payload.' };
      }
      return {
        ok: true,
        value: {
          clickedLabel: obj.clickedLabel,
          beforeUrl: obj.beforeUrl,
          afterUrl: obj.afterUrl,
          navigated: obj.navigated,
          validationAlerts: Array.isArray(obj.validationAlerts) ? (obj.validationAlerts as string[]) : [],
        },
      };
    },
    async execute(input) {
      const res = await browserManager.clickElement(input);
      if (!res.ok || !res.data) {
        return {
          ok: false,
          error: res.error || 'Click failed.',
          verified: false,
          verificationNote: res.verificationNote,
          requiresUserHandoff: res.requiresUserHandoff,
        };
      }
      return {
        ok: true,
        output: {
          clickedLabel: res.data.clickedLabel,
          beforeUrl: res.data.beforeUrl,
          afterUrl: res.data.afterUrl,
          navigated: res.data.navigated,
          validationAlerts: res.data.validationAlerts,
        },
        verified: res.verified,
        verificationNote: res.verificationNote,
      };
    },
  };

  const fillFormFieldTool: ToolDefinition<
    { elementId?: string; selector?: string; label?: string; value: string },
    { fieldLabel: string; verifiedValue: string; controlType: string }
  > = {
    name: 'fill_form_field',
    description:
      'Enter text into a visible, non-sensitive form field (or toggle checkbox/radio) and re-read the field value to verify success.',
    riskLevel: 'write',
    parameterSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Stable elementId returned by identify_form_fields.' },
        label: { type: 'string', description: 'Accessible field label.' },
        selector: { type: 'string', description: 'Optional CSS selector.' },
        value: { type: 'string', description: 'Text value to enter (or "true"/"false" for checkboxes).' },
      },
      required: ['value'],
    },
    validateInput(raw) {
      const obj = asObject(raw);
      if (!obj || typeof obj.value !== 'string') {
        return { ok: false, error: 'fill_form_field requires a string "value" parameter.' };
      }
      const elementId = typeof obj.elementId === 'string' ? obj.elementId.trim() : undefined;
      const label = typeof obj.label === 'string' ? obj.label.trim() : undefined;
      const selector = typeof obj.selector === 'string' ? obj.selector.trim() : undefined;
      if (!elementId && !label && !selector) {
        return { ok: false, error: 'fill_form_field requires elementId, label, or selector.' };
      }
      return { ok: true, value: { elementId, label, selector, value: obj.value } };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (
        !obj ||
        typeof obj.fieldLabel !== 'string' ||
        typeof obj.verifiedValue !== 'string' ||
        typeof obj.controlType !== 'string'
      ) {
        return { ok: false, error: 'Invalid fill_form_field output payload.' };
      }
      return {
        ok: true,
        value: {
          fieldLabel: obj.fieldLabel,
          verifiedValue: obj.verifiedValue,
          controlType: obj.controlType,
        },
      };
    },
    async execute(input) {
      const res = await browserManager.fillFormField(input);
      if (!res.ok || !res.data) {
        return {
          ok: false,
          error: res.error || 'Failed to enter field value.',
          verified: false,
          verificationNote: res.verificationNote,
          requiresUserHandoff: res.requiresUserHandoff,
        };
      }
      return {
        ok: true,
        output: res.data,
        verified: res.verified,
        verificationNote: res.verificationNote,
      };
    },
  };

  const selectDropdownOptionTool: ToolDefinition<
    { elementId?: string; selector?: string; label?: string; option: string },
    { dropdownLabel: string; selectedLabel: string; selectedValue: string }
  > = {
    name: 'select_dropdown_option',
    description:
      'Select an option in a native <select> or accessible custom combobox dropdown and verify the selected state.',
    riskLevel: 'write',
    parameterSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Stable elementId returned by identify_form_fields.' },
        label: { type: 'string', description: 'Accessible dropdown label.' },
        selector: { type: 'string', description: 'Optional CSS selector.' },
        option: { type: 'string', description: 'Option text or value to select.' },
      },
      required: ['option'],
    },
    validateInput(raw) {
      const obj = asObject(raw);
      if (!obj || typeof obj.option !== 'string' || !obj.option.trim()) {
        return { ok: false, error: 'select_dropdown_option requires a non-empty "option" string.' };
      }
      const elementId = typeof obj.elementId === 'string' ? obj.elementId.trim() : undefined;
      const label = typeof obj.label === 'string' ? obj.label.trim() : undefined;
      const selector = typeof obj.selector === 'string' ? obj.selector.trim() : undefined;
      if (!elementId && !label && !selector) {
        return { ok: false, error: 'select_dropdown_option requires elementId, label, or selector.' };
      }
      return { ok: true, value: { elementId, label, selector, option: obj.option.trim() } };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (
        !obj ||
        typeof obj.dropdownLabel !== 'string' ||
        typeof obj.selectedLabel !== 'string' ||
        typeof obj.selectedValue !== 'string'
      ) {
        return { ok: false, error: 'Invalid select_dropdown_option output payload.' };
      }
      return {
        ok: true,
        value: {
          dropdownLabel: obj.dropdownLabel,
          selectedLabel: obj.selectedLabel,
          selectedValue: obj.selectedValue,
        },
      };
    },
    async execute(input) {
      const res = await browserManager.selectDropdownOption(input);
      if (!res.ok || !res.data) {
        return {
          ok: false,
          error: res.error || 'Dropdown selection failed.',
          verified: false,
          verificationNote: res.verificationNote,
        };
      }
      return {
        ok: true,
        output: res.data,
        verified: res.verified,
        verificationNote: res.verificationNote,
      };
    },
  };

  return [
    navigateUrlTool,
    inspectCurrentPageTool,
    readPageContentTool,
    identifyFormFieldsTool,
    clickElementTool,
    fillFormFieldTool,
    selectDropdownOptionTool,
  ];
}

function urlOrCheck(normalized: string): string {
  return normalized;
}
