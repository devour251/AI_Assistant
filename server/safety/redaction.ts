const SECRET_TEXT_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  { re: /(Bearer\s+)[A-Za-z0-9\-._~+/=]{8,}/gi, replacement: '$1[REDACTED]' },
  { re: /([?&](?:token|key|api_key)=)[^&\s]+/gi, replacement: '$1[REDACTED]' },
  { re: /\b(?:AIza[0-9A-Za-z\-_]{20,}|sk-(?:proj-|ant-)?[0-9A-Za-z\-_]{16,})\b/g, replacement: '[REDACTED_KEY]' },
];

const SENSITIVE_ARG_FIELD_RE =
  /(dob|date\s*of\s*birth|phone|mobile|address|apaar|ifsc|income|aadhaar|pan|passport|ssn|account\s*number|card\s*number|credit\s*card|debit\s*card|cvv|otp|pin|password|passcode|secret|token|key)/i;

export function redactSensitiveText(input: string): string {
  let out = input;
  for (const { re, replacement } of SECRET_TEXT_PATTERNS) {
    out = out.replace(re, replacement);
  }
  return out;
}

export function sanitizeArgsPreview(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const descriptorHint = `${String(args.label ?? '')} ${String(args.fieldName ?? '')} ${String(args.key ?? '')} ${String(args.selector ?? '')}`;
  const isSensitiveTarget = SENSITIVE_ARG_FIELD_RE.test(descriptorHint);

  for (const [k, v] of Object.entries(args)) {
    if (k === 'value' && isSensitiveTarget && typeof v === 'string') {
      out[k] = '[REDACTED]';
    } else if (SENSITIVE_ARG_FIELD_RE.test(k) && typeof v === 'string' && k !== 'label' && k !== 'fieldName') {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      out[k] = redactSensitiveText(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}
