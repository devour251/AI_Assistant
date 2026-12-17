import type { BrowserElementDescriptor, PageInspectionSnapshot } from '../browser/types.ts';
import { describePatternRule } from './explainer.ts';

export interface FieldValidationResult {
  valid: boolean;
  normalizedValue: string;
  errorMessage?: string;
}

function matchOption(options: Array<{ value: string; label: string }>, input: string) {
  const lower = input.trim().toLowerCase();
  if (!lower) return null;
  return (
    options.find(
      (o) =>
        o.value !== '' &&
        (o.value.toLowerCase() === lower || o.label.trim().toLowerCase() === lower)
    ) ??
    options.find((o) => o.value !== '' && o.label.trim().toLowerCase().includes(lower)) ??
    null
  );
}

export function validateValueForField(
  field: BrowserElementDescriptor,
  rawAnswer: string
): FieldValidationResult {
  const trimmed = rawAnswer.trim();

  if (field.controlType === 'checkbox') {
    const lower = trimmed.toLowerCase();
    if (['yes', 'true', '1', 'agree', 'confirm', 'checked', 'check', 'ok'].includes(lower)) {
      return { valid: true, normalizedValue: 'true' };
    }
    if (['no', 'false', '0', 'uncheck'].includes(lower)) {
      if (field.required) {
        return {
          valid: false,
          normalizedValue: trimmed,
          errorMessage: `"${field.label.replace(/\s*\*\s*$/, '')}" is required to continue. Reply "Yes" if you confirm, or stop the task if you do not want to agree.`,
        };
      }
      return { valid: true, normalizedValue: 'false' };
    }
    return {
      valid: false,
      normalizedValue: trimmed,
      errorMessage: 'Please reply "Yes" to confirm this checkbox or "No" to decline.',
    };
  }

  if (field.controlType === 'radio') {
    return { valid: true, normalizedValue: trimmed };
  }

  if (!trimmed) {
    if (field.required) {
      return {
        valid: false,
        normalizedValue: '',
        errorMessage: `"${field.label.replace(/\s*\*\s*$/, '')}" cannot be empty.`,
      };
    }
    return { valid: true, normalizedValue: '' };
  }

  if (field.options && field.options.length > 0) {
    const matched = matchOption(field.options, trimmed);
    if (!matched) {
      const validLabels = field.options
        .filter((o) => o.value !== '')
        .map((o) => o.label)
        .join(', ');
      return {
        valid: false,
        normalizedValue: trimmed,
        errorMessage: `"${trimmed}" does not match any option for "${field.label.replace(/\s*\*\s*$/, '')}". Please choose one of: ${validLabels}.`,
      };
    }
    return { valid: true, normalizedValue: matched.label };
  }

  if (field.controlType === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return {
      valid: false,
      normalizedValue: trimmed,
      errorMessage: 'Please enter a valid email address (for example, name@college.edu).',
    };
  }

  if (field.controlType === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return {
        valid: false,
        normalizedValue: trimmed,
        errorMessage: 'Please enter the date in YYYY-MM-DD format (for example, 2004-08-15).',
      };
    }
  }

  if (field.maxLength && field.maxLength > 0 && trimmed.length > field.maxLength) {
    return {
      valid: false,
      normalizedValue: trimmed,
      errorMessage: `Input is too long (${trimmed.length} characters; maximum allowed is ${field.maxLength}).`,
    };
  }

  if (field.pattern) {
    try {
      const re = new RegExp(`^(?:${field.pattern})$`);
      if (!re.test(trimmed)) {
        const hint =
          describePatternRule(field) ||
          `Value does not match required format (${field.placeholder || field.pattern}).`;
        return {
          valid: false,
          normalizedValue: trimmed,
          errorMessage: hint,
        };
      }
    } catch {
      // Ignore invalid DOM regex pattern safely
    }
  }

  return { valid: true, normalizedValue: trimmed };
}

export function validateCurrentPageSnapshot(snapshot: PageInspectionSnapshot): {
  valid: boolean;
  issues: string[];
} {
  const issues: string[] = [];

  for (const alert of snapshot.validationAlerts) {
    if (alert.trim()) {
      issues.push(alert.trim());
    }
  }

  for (const field of snapshot.fields) {
    if (!field.visible || field.disabled) continue;
    const cleanLabel = field.label.replace(/\s*\*\s*$/, '').trim();
    if (field.validationMessage && field.validationMessage.trim()) {
      issues.push(`${cleanLabel}: ${field.validationMessage.trim()}`);
    }
    if (field.required) {
      if (field.controlType === 'checkbox' && !field.checked) {
        issues.push(`${cleanLabel} must be confirmed.`);
      } else if (
        field.category === 'dropdown' &&
        !field.currentValue &&
        (!field.selectedText || /choose|select/i.test(field.selectedText))
      ) {
        issues.push(`Please select an option for ${cleanLabel}.`);
      } else if (
        field.controlType !== 'checkbox' &&
        field.controlType !== 'radio' &&
        field.category !== 'dropdown' &&
        !(field.currentValue ?? '').trim()
      ) {
        issues.push(`${cleanLabel} is required.`);
      }
    }
  }

  return {
    valid: issues.length === 0,
    issues: Array.from(new Set(issues)),
  };
}
