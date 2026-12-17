import type { ToolDefinition } from '../tools/types.ts';
import type { PolicyDecision } from './types.ts';

export const ALLOWED_APPLICATIONS: Record<string, { label: string; windowsExe: string }> = {
  notepad: { label: 'Notepad', windowsExe: 'notepad.exe' },
  calculator: { label: 'Calculator', windowsExe: 'calc.exe' },
  explorer: { label: 'File Explorer', windowsExe: 'explorer.exe' },
  edge: { label: 'Microsoft Edge', windowsExe: 'msedge.exe' },
  chrome: { label: 'Google Chrome', windowsExe: 'chrome.exe' },
  paint: { label: 'Paint', windowsExe: 'mspaint.exe' },
};

const BLOCKED_COMMANDS_RE =
  /(powershell|cmd\.exe|\bcmd\b|bash|\bsh\b|wscript|cscript|mshta|regedit|rundll32|[;&|`$><])/i;

const IRREVERSIBLE_CLICK_RE =
  /\b(pay\s*now|confirm\s*payment|make\s*payment|checkout|place\s*order|complete\s*purchase|transfer\s*funds|submit\s*(?:application|form|order)|complete\s+sample\s+application|submit\s+scholarship|submit\s+membership)\b/i;

function isPrivateOrMetadataIp(hostname: string): boolean {
  const raw = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const lower = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  if (
    lower === '169.254.169.254' ||
    /^169\.254\./.test(lower) ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata.azure.internal' ||
    lower === '0.0.0.0' ||
    lower === '::' ||
    /^fe80:/i.test(lower) ||
    /^fc00:/i.test(lower) ||
    /^fd[0-9a-f]{2}:/i.test(lower)
  ) {
    return true;
  }
  if (/^10\./.test(lower)) return true;
  if (/^192\.168\./.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(lower)) return true;
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(lower)) return true;
  return false;
}

export function validateSafeUrl(rawUrl: string): { valid: boolean; normalized?: string; domain?: string; reason?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, reason: 'URL cannot be empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: `Invalid URL format: '${trimmed}'.` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      reason: `Blocked unsafe URL scheme '${parsed.protocol}'. Only http: and https: are permitted.`,
    };
  }
  if (parsed.username || parsed.password) {
    return {
      valid: false,
      reason: 'Blocked URL containing embedded credentials.',
    };
  }
  if (isPrivateOrMetadataIp(parsed.hostname)) {
    return {
      valid: false,
      reason: `Blocked internal/metadata address '${parsed.hostname}'.`,
    };
  }
  return {
    valid: true,
    normalized: parsed.toString(),
    domain: parsed.hostname,
  };
}

export function validateAllowedApp(appName: string): {
  valid: boolean;
  key?: string;
  label?: string;
  windowsExe?: string;
  reason?: string;
} {
  const trimmed = appName.trim().toLowerCase();
  if (!trimmed || BLOCKED_COMMANDS_RE.test(trimmed)) {
    return {
      valid: false,
      reason: `Blocked unsafe or restricted application request '${appName}'. Only allow-listed desktop apps may be opened.`,
    };
  }
  const aliasMap: Record<string, string> = {
    calc: 'calculator',
    'file explorer': 'explorer',
    'microsoft edge': 'edge',
    'google chrome': 'chrome',
    mspaint: 'paint',
  };
  const key = aliasMap[trimmed] ?? trimmed;
  const entry = ALLOWED_APPLICATIONS[key];
  if (!entry) {
    const allowedList = Object.keys(ALLOWED_APPLICATIONS).join(', ');
    return {
      valid: false,
      reason: `Application '${appName}' is not on the approved allow-list (${allowedList}).`,
    };
  }
  return {
    valid: true,
    key,
    label: entry.label,
    windowsExe: entry.windowsExe,
  };
}

export interface PolicyEvaluationContext {
  submissionApproved?: boolean;
  pageFillApproved?: boolean;
}

export class SafetyPolicyEngine {
  evaluate(
    tool: ToolDefinition | undefined,
    args: Record<string, unknown>,
    context?: PolicyEvaluationContext
  ): PolicyDecision {
    if (!tool) {
      return {
        allowed: false,
        requiresPermission: false,
        reason: 'Blocked unregistered tool call. Only allow-listed tools can run.',
      };
    }

    if (tool.name === 'submit_application') {
      if (context?.submissionApproved !== true) {
        return {
          allowed: false,
          requiresPermission: false,
          reason:
            'Blocked automatic submission: final application submission requires explicit user review and approval.',
        };
      }
      return {
        allowed: true,
        requiresPermission: false,
        reason: 'User explicitly approved final submission from pre-submission review.',
      };
    }

    if (tool.name === 'open_browser' || tool.name === 'navigate_url') {
      const check = validateSafeUrl(String(args.url ?? ''));
      if (!check.valid) {
        return { allowed: false, requiresPermission: false, reason: check.reason! };
      }
      return {
        allowed: true,
        requiresPermission: true,
        reason: `Browser navigation to '${check.domain}' requires user confirmation.`,
        permissionPrompt: `Allow assistant to open ${check.normalized} in the browser?`,
      };
    }

    if (tool.name === 'open_application') {
      const check = validateAllowedApp(String(args.appName ?? ''));
      if (!check.valid) {
        return { allowed: false, requiresPermission: false, reason: check.reason! };
      }
      return {
        allowed: true,
        requiresPermission: true,
        reason: `Launching '${check.label}' requires user confirmation.`,
        permissionPrompt: `Allow assistant to open ${check.label} (${check.windowsExe})?`,
      };
    }

    if (tool.name === 'fill_form_field') {
      const target = String(args.label || args.elementId || args.selector || 'field');
      if (context?.pageFillApproved === true) {
        return {
          allowed: true,
          requiresPermission: false,
          reason: `User approved page fill including '${target}'.`,
        };
      }
      return {
        allowed: true,
        requiresPermission: true,
        reason: `Entering text into '${target}' requires user confirmation.`,
        permissionPrompt: `Allow assistant to enter text into "${target}" on the webpage?`,
      };
    }

    if (tool.name === 'select_dropdown_option') {
      const target = String(args.label || args.elementId || args.selector || 'dropdown');
      const option = String(args.option || '');
      if (context?.pageFillApproved === true) {
        return {
          allowed: true,
          requiresPermission: false,
          reason: `User approved page fill selection '${option}' in '${target}'.`,
        };
      }
      return {
        allowed: true,
        requiresPermission: true,
        reason: `Selecting dropdown option '${option}' requires user confirmation.`,
        permissionPrompt: `Allow assistant to select "${option}" in "${target}"?`,
      };
    }

    if (tool.name === 'click_element' || tool.name === 'go_next_page') {
      const target = String(args.text || args.elementId || args.selector || 'element');
      if (
        tool.name === 'click_element' &&
        IRREVERSIBLE_CLICK_RE.test(`${args.text ?? ''} ${args.selector ?? ''}`) &&
        context?.submissionApproved !== true
      ) {
        return {
          allowed: false,
          requiresPermission: false,
          reason:
            'Blocked automatic payment or final submission via click_element: requires explicit Pre-Submission Review & Approval.',
        };
      }
      return {
        allowed: true,
        requiresPermission: true,
        reason: `Clicking '${target}' requires user confirmation.`,
        permissionPrompt: `Allow assistant to click "${target}" on the webpage?`,
      };
    }

    if (tool.name === 'read_user_profile') {
      const labels = Array.isArray(args.labelsPreview)
        ? (args.labelsPreview as unknown[]).filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : [];
      const labelsText = labels.length > 0 ? labels.join(', ') : 'saved profile details';
      return {
        allowed: true,
        requiresPermission: true,
        reason: 'Retrieving or reusing stored user profile information requires explicit user permission.',
        permissionPrompt: `Allow assistant to retrieve and reuse your saved profile details (${labelsText}) to fill this form?`,
      };
    }

    if (tool.name === 'extract_document_info') {
      const fileName = String(args.fileName || args.documentId || 'selected document');
      return {
        allowed: true,
        requiresPermission: true,
        reason: 'Extracting information from a selected document via OCR requires explicit user permission.',
        permissionPrompt: `Allow assistant to inspect and extract details from selected document "${fileName}" using OCR?`,
      };
    }

    if (tool.name === 'attach_selected_document') {
      const target = String(args.label || args.elementId || args.selector || 'upload field');
      const fileName = String(args.fileName || args.documentId || 'selected file');
      if (context?.pageFillApproved === true) {
        return {
          allowed: true,
          requiresPermission: false,
          reason: `User approved attaching '${fileName}' to '${target}'.`,
        };
      }
      return {
        allowed: true,
        requiresPermission: true,
        reason: `Attaching selected document '${fileName}' requires user confirmation.`,
        permissionPrompt: `Allow assistant to attach "${fileName}" to "${target}" on the webpage?`,
      };
    }

    if (tool.riskLevel === 'read') {
      return {
        allowed: true,
        requiresPermission: false,
        reason: 'Read/communication tool permitted without extra confirmation.',
      };
    }

    return {
      allowed: true,
      requiresPermission: true,
      reason: `Tool '${tool.name}' (${tool.riskLevel}) requires explicit user permission.`,
      permissionPrompt: `Allow assistant to run ${tool.name}?`,
    };
  }
}
