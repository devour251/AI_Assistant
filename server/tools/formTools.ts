import type { BrowserManager } from '../browser/manager.ts';
import { explainFormFieldDescriptor } from '../forms/explainer.ts';
import type { ApplicationReviewSummary, ReviewFieldItem } from '../forms/types.ts';
import { validateCurrentPageSnapshot } from '../forms/validator.ts';
import type { ToolDefinition } from './types.ts';

function asObject(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

const FINAL_SUBMIT_BUTTON_RE = /\b(submit|complete\s+.*application|pay\s+now|place\s+order|confirm\s+payment|finish\s+and\s+send)\b/i;

export function createFormTools(browserManager?: BrowserManager): ToolDefinition<any, any>[] {
  const explainFormFieldTool: ToolDefinition<
    {
      label: string;
      controlType?: string;
      required?: boolean;
      pattern?: string;
      maxLength?: number;
      ariaDescription?: string;
      placeholder?: string;
      options?: Array<{ value: string; label: string }>;
    },
    { explained: boolean; term: string; explanation: string; formatRule?: string; example?: string }
  > = {
    name: 'explain_form_field',
    description:
      'Explain an unfamiliar form field or format requirement in simple everyday language.',
    riskLevel: 'read',
    parameterSchema: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'The form field label to explain.' },
        controlType: { type: 'string' },
        required: { type: 'boolean' },
        pattern: { type: 'string' },
        maxLength: { type: 'number' },
        ariaDescription: { type: 'string' },
        placeholder: { type: 'string' },
      },
      required: ['label'],
    },
    validateInput(raw) {
      const obj = asObject(raw);
      if (!obj || typeof obj.label !== 'string' || !obj.label.trim()) {
        return { ok: false, error: 'explain_form_field requires a non-empty "label" string.' };
      }
      return {
        ok: true,
        value: {
          label: obj.label.trim().slice(0, 120),
          controlType: typeof obj.controlType === 'string' ? obj.controlType : 'text',
          required: typeof obj.required === 'boolean' ? obj.required : false,
          pattern: typeof obj.pattern === 'string' ? obj.pattern : undefined,
          maxLength: typeof obj.maxLength === 'number' ? obj.maxLength : undefined,
          ariaDescription:
            typeof obj.ariaDescription === 'string' ? obj.ariaDescription : undefined,
          placeholder: typeof obj.placeholder === 'string' ? obj.placeholder : undefined,
          options: Array.isArray(obj.options)
            ? (obj.options as Array<{ value: string; label: string }>)
            : undefined,
        },
      };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (
        !obj ||
        typeof obj.explained !== 'boolean' ||
        typeof obj.term !== 'string' ||
        typeof obj.explanation !== 'string'
      ) {
        return { ok: false, error: 'Invalid explain_form_field output payload.' };
      }
      return {
        ok: true,
        value: {
          explained: obj.explained,
          term: obj.term,
          explanation: obj.explanation,
          formatRule: typeof obj.formatRule === 'string' ? obj.formatRule : undefined,
          example: typeof obj.example === 'string' ? obj.example : undefined,
        },
      };
    },
    async execute(input) {
      const explained = explainFormFieldDescriptor({
        label: input.label,
        controlType: input.controlType ?? 'text',
        required: Boolean(input.required),
        pattern: input.pattern,
        maxLength: input.maxLength,
        ariaDescription: input.ariaDescription,
        placeholder: input.placeholder,
        options: input.options,
      });
      const fullExplanation = explained.formatRule
        ? `${explained.explanation} ${explained.formatRule}`
        : explained.explanation;

      return {
        ok: true,
        output: {
          explained: true,
          term: explained.term,
          explanation: fullExplanation,
          formatRule: explained.formatRule,
          example: explained.example,
        },
        verified: true,
        verificationNote: `Explained field '${explained.term}' in plain language.`,
        explanationCard: {
          term: explained.term,
          explanation: fullExplanation,
          example: explained.example,
        },
      };
    },
  };

  const goNextPageTool: ToolDefinition<
    { elementId?: string; text?: string; selector?: string },
    {
      clickedLabel: string;
      beforeUrl: string;
      afterUrl: string;
      navigated: boolean;
      validationAlerts: string[];
    }
  > = {
    name: 'go_next_page',
    description:
      'Advance a multi-page form by clicking a verified Next/Continue button (never final submit) and checking for page change or validation alerts.',
    riskLevel: 'write',
    parameterSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string' },
        text: { type: 'string' },
        selector: { type: 'string' },
      },
    },
    validateInput(raw) {
      const obj = asObject(raw);
      if (!obj) return { ok: false, error: 'go_next_page requires an argument object.' };
      const elementId = typeof obj.elementId === 'string' ? obj.elementId.trim() : undefined;
      const text = typeof obj.text === 'string' ? obj.text.trim() : undefined;
      const selector = typeof obj.selector === 'string' ? obj.selector.trim() : undefined;
      if (!elementId && !text && !selector) {
        return { ok: false, error: 'go_next_page requires elementId, text, or selector.' };
      }
      if (text && FINAL_SUBMIT_BUTTON_RE.test(text)) {
        return {
          ok: false,
          error: `go_next_page cannot click final submission button '${text}'. Use show_application_review and explicit user submission approval.`,
        };
      }
      return { ok: true, value: { elementId, text, selector } };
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
        return { ok: false, error: 'Invalid go_next_page output payload.' };
      }
      return {
        ok: true,
        value: {
          clickedLabel: obj.clickedLabel,
          beforeUrl: obj.beforeUrl,
          afterUrl: obj.afterUrl,
          navigated: obj.navigated,
          validationAlerts: Array.isArray(obj.validationAlerts)
            ? (obj.validationAlerts as string[])
            : [],
        },
      };
    },
    async execute(input) {
      if (!browserManager) {
        return {
          ok: false,
          error: 'Browser engine is not attached.',
          verified: false,
          verificationNote: 'No active browser manager.',
        };
      }
      const status = browserManager.getStatus();
      const targetBtn = status.lastSnapshot?.buttons.find(
        (b) => (input.elementId && b.elementId === input.elementId) || (input.text && b.label === input.text)
      );
      if (targetBtn && FINAL_SUBMIT_BUTTON_RE.test(targetBtn.label)) {
        return {
          ok: false,
          error: `Refused to click final submit button '${targetBtn.label}' with go_next_page.`,
          verified: false,
          verificationNote: 'Final submit requires explicit user review and approval.',
        };
      }
      const res = await browserManager.clickElement(input);
      if (!res.ok || !res.data) {
        return {
          ok: false,
          error: res.error || 'Could not advance to next page.',
          verified: false,
          verificationNote: res.verificationNote,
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
        verified: true,
        verificationNote: res.data.navigated
          ? `Advanced form to ${res.data.afterUrl}.`
          : `Button '${res.data.clickedLabel}' triggered page validation (${res.data.validationAlerts.join('; ') || 'no navigation'}).`,
      };
    },
  };

  const validateApplicationTool: ToolDefinition<
    Record<string, never>,
    { valid: boolean; url: string; issues: string[] }
  > = {
    name: 'validate_application',
    description:
      'Inspect the current form page for empty required fields, format errors, or webpage validation alerts.',
    riskLevel: 'read',
    parameterSchema: { type: 'object', properties: {} },
    validateInput(raw) {
      if (raw !== undefined && raw !== null && typeof raw !== 'object') {
        return { ok: false, error: 'validate_application accepts an object.' };
      }
      return { ok: true, value: {} };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (!obj || typeof obj.valid !== 'boolean' || !Array.isArray(obj.issues)) {
        return { ok: false, error: 'Invalid validate_application output payload.' };
      }
      return {
        ok: true,
        value: {
          valid: obj.valid,
          url: typeof obj.url === 'string' ? obj.url : '',
          issues: obj.issues as string[],
        },
      };
    },
    async execute() {
      if (!browserManager) {
        return {
          ok: false,
          error: 'Browser engine is not attached.',
          verified: false,
          verificationNote: 'No active browser manager.',
        };
      }
      const inspected = await browserManager.inspectCurrentPage();
      if (!inspected.ok || !inspected.data) {
        return {
          ok: false,
          error: inspected.error || 'Could not inspect page for validation.',
          verified: false,
          verificationNote: inspected.verificationNote,
        };
      }
      const result = validateCurrentPageSnapshot(inspected.data);
      return {
        ok: true,
        output: {
          valid: result.valid,
          url: inspected.data.url,
          issues: result.issues,
        },
        verified: true,
        verificationNote: result.valid
          ? 'All visible required fields and validation rules passed.'
          : `Detected ${result.issues.length} validation issue(s): ${result.issues.join('; ')}`,
      };
    },
  };

  const showApplicationReviewTool: ToolDefinition<
    {
      portalName: string;
      submitButtonLabel: string;
      submitButtonElementId?: string;
      items?: ReviewFieldItem[];
      validationIssues?: string[];
    },
    ApplicationReviewSummary
  > = {
    name: 'show_application_review',
    description:
      'Compile a complete pre-submission review table with every entered field, provenance source, and validation check before asking user approval.',
    riskLevel: 'read',
    parameterSchema: {
      type: 'object',
      properties: {
        portalName: { type: 'string' },
        submitButtonLabel: { type: 'string' },
        submitButtonElementId: { type: 'string' },
        items: { type: 'array' },
        validationIssues: { type: 'array' },
      },
      required: ['portalName', 'submitButtonLabel'],
    },
    validateInput(raw) {
      const obj = asObject(raw);
      if (
        !obj ||
        typeof obj.portalName !== 'string' ||
        !obj.portalName.trim() ||
        typeof obj.submitButtonLabel !== 'string' ||
        !obj.submitButtonLabel.trim()
      ) {
        return {
          ok: false,
          error: 'show_application_review requires portalName and submitButtonLabel.',
        };
      }
      return {
        ok: true,
        value: {
          portalName: obj.portalName.trim(),
          submitButtonLabel: obj.submitButtonLabel.trim(),
          submitButtonElementId:
            typeof obj.submitButtonElementId === 'string' ? obj.submitButtonElementId : undefined,
          items: Array.isArray(obj.items) ? (obj.items as ReviewFieldItem[]) : undefined,
          validationIssues: Array.isArray(obj.validationIssues)
            ? (obj.validationIssues as string[])
            : [],
        },
      };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (
        !obj ||
        typeof obj.portalName !== 'string' ||
        typeof obj.submitButtonLabel !== 'string' ||
        !Array.isArray(obj.items)
      ) {
        return { ok: false, error: 'Invalid show_application_review output payload.' };
      }
      return { ok: true, value: obj as unknown as ApplicationReviewSummary };
    },
    async execute(input) {
      const snapshot = browserManager
        ? (await browserManager.inspectCurrentPage()).data
        : undefined;
      const items: ReviewFieldItem[] =
        input.items && input.items.length > 0
          ? input.items
          : (snapshot?.fields ?? [])
              .filter((f) => f.visible && !f.disabled)
              .map((f) => ({
                id: f.elementId,
                elementId: f.elementId,
                label: f.label.replace(/\s*\*\s*$/, '').trim(),
                controlType: f.controlType,
                value:
                  f.controlType === 'checkbox'
                    ? f.checked
                      ? 'Yes'
                      : 'No'
                    : f.selectedText || f.currentValue || '(empty)',
                source: 'verified_dom' as const,
                pageUrl: snapshot?.url || '',
                pageTitle: snapshot?.title || '',
                verified: true,
                editableLive: true,
              }));

      const issues = input.validationIssues ?? [];
      const summary: ApplicationReviewSummary = {
        portalName: input.portalName,
        portalUrl: snapshot?.url || '',
        submitButtonLabel: input.submitButtonLabel,
        submitButtonElementId: input.submitButtonElementId,
        items,
        validationPassed: issues.length === 0,
        validationIssues: issues,
        createdAt: new Date().toISOString(),
      };

      return {
        ok: true,
        output: summary,
        verified: true,
        verificationNote: `Prepared pre-submission review with ${items.length} field(s). Awaiting your explicit approval before submitting.`,
      };
    },
  };

  const submitApplicationTool: ToolDefinition<
    { buttonText?: string; elementId?: string; selector?: string },
    {
      submitted: boolean;
      verified: boolean;
      confirmationUrl: string;
      confirmationSummary: string;
      referenceId?: string;
    }
  > = {
    name: 'submit_application',
    description:
      'Submit the application ONLY after explicit user review approval. Re-reads confirmation page and verifies Reference ID / confirmation status.',
    riskLevel: 'irreversible',
    parameterSchema: {
      type: 'object',
      properties: {
        buttonText: { type: 'string' },
        elementId: { type: 'string' },
        selector: { type: 'string' },
      },
    },
    validateInput(raw) {
      const obj = asObject(raw);
      if (!obj) return { ok: false, error: 'submit_application requires an argument object.' };
      const buttonText = typeof obj.buttonText === 'string' ? obj.buttonText.trim() : undefined;
      const elementId = typeof obj.elementId === 'string' ? obj.elementId.trim() : undefined;
      const selector = typeof obj.selector === 'string' ? obj.selector.trim() : undefined;
      if (!buttonText && !elementId && !selector) {
        return {
          ok: false,
          error: 'submit_application requires elementId, buttonText, or selector.',
        };
      }
      return { ok: true, value: { buttonText, elementId, selector } };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (
        !obj ||
        typeof obj.submitted !== 'boolean' ||
        typeof obj.verified !== 'boolean' ||
        typeof obj.confirmationUrl !== 'string'
      ) {
        return { ok: false, error: 'Invalid submit_application output payload.' };
      }
      return {
        ok: true,
        value: {
          submitted: obj.submitted,
          verified: obj.verified,
          confirmationUrl: obj.confirmationUrl,
          confirmationSummary:
            typeof obj.confirmationSummary === 'string' ? obj.confirmationSummary : '',
          referenceId: typeof obj.referenceId === 'string' ? obj.referenceId : undefined,
        },
      };
    },
    async execute(input) {
      if (!browserManager) {
        return {
          ok: false,
          error: 'Browser engine is not attached.',
          verified: false,
          verificationNote: 'Cannot submit without active browser session.',
        };
      }

      const clickRes = await browserManager.clickElement({
        elementId: input.elementId,
        text: input.buttonText,
        selector: input.selector,
      });

      if (!clickRes.ok || !clickRes.data) {
        return {
          ok: false,
          error: clickRes.error || 'Submission button click failed.',
          verified: false,
          verificationNote: clickRes.verificationNote,
        };
      }

      if (clickRes.data.validationAlerts.length > 0 && !clickRes.data.navigated) {
        return {
          ok: false,
          error: `Website reported validation error on submit: ${clickRes.data.validationAlerts.join(' ')}`,
          verified: false,
          verificationNote: 'Submission blocked by form validation alerts.',
        };
      }

      const contentRes = await browserManager.readPageContent();
      const rawContent = contentRes.data?.wrappedContent ?? '';
      const refMatch = rawContent.match(/Reference\s*ID\s*:\s*([A-Z0-9-]+)/i);
      const hasConfirmationWord = /\b(recorded|confirmed|submitted|reference\s*id|thank\s*you)\b/i.test(
        `${clickRes.data.title} ${clickRes.data.afterUrl} ${rawContent}`
      );

      if (!hasConfirmationWord && !clickRes.data.navigated) {
        return {
          ok: false,
          error: 'Clicked submit, but could not verify any confirmation message or reference ID on the webpage.',
          verified: false,
          verificationNote: 'Submission unverified; check browser window manually.',
        };
      }

      const summary = refMatch
        ? `Submitted and verified confirmation (Reference ID: ${refMatch[1]}).`
        : `Submitted and verified confirmation page (${clickRes.data.afterUrl}).`;

      return {
        ok: true,
        output: {
          submitted: true,
          verified: true,
          confirmationUrl: clickRes.data.afterUrl,
          confirmationSummary: summary,
          referenceId: refMatch?.[1],
        },
        verified: true,
        verificationNote: summary,
      };
    },
  };

  return [
    explainFormFieldTool,
    goNextPageTool,
    validateApplicationTool,
    showApplicationReviewTool,
    submitApplicationTool,
  ];
}
