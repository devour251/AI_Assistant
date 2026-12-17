import type { BrowserManager } from '../browser/manager.ts';
import type { RestrictedDocumentVault } from '../documents/vault.ts';
import type { LLMProviderId } from '../llm/types.ts';
import type { EncryptedProfileVault } from '../profile/vault.ts';
import { validateAllowedApp, validateSafeUrl } from '../safety/policy.ts';
import { createBrowserTools } from './browserTools.ts';
import { createFormTools } from './formTools.ts';
import { createProfileDocTools } from './profileDocTools.ts';
import { ToolRegistry } from './registry.ts';
import type { ToolDefinition } from './types.ts';

function asObject(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

export function createOpenBrowserTool(
  browserManager?: BrowserManager
): ToolDefinition<
  { url: string; purpose?: string },
  { opened: boolean; url: string; domain: string; mode: string; title?: string }
> {
  return {
    name: 'open_browser',
    description:
      'Open an approved http/https website URL in a browser after receiving user permission.',
    riskLevel: 'write',
    parameterSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The full http:// or https:// website URL to open.' },
        purpose: { type: 'string', description: 'Short plain-language reason for opening the site.' },
      },
      required: ['url'],
    },
    validateInput(raw) {
      const obj = asObject(raw);
      if (!obj || typeof obj.url !== 'string') {
        return { ok: false, error: 'open_browser requires a string "url" parameter.' };
      }
      const urlCheck = validateSafeUrl(obj.url);
      if (!urlCheck.valid || !urlCheck.normalized) {
        return { ok: false, error: urlCheck.reason || 'Invalid URL.' };
      }
      const purpose = typeof obj.purpose === 'string' ? obj.purpose.trim().slice(0, 240) : undefined;
      return { ok: true, value: { url: urlCheck.normalized, purpose } };
    },
    validateOutput(raw) {
      const obj = asObject(raw);
      if (
        !obj ||
        typeof obj.opened !== 'boolean' ||
        typeof obj.url !== 'string' ||
        typeof obj.domain !== 'string' ||
        typeof obj.mode !== 'string'
      ) {
        return { ok: false, error: 'Invalid open_browser output payload.' };
      }
      return {
        ok: true,
        value: {
          opened: obj.opened,
          url: obj.url,
          domain: obj.domain,
          mode: obj.mode,
          title: typeof obj.title === 'string' ? obj.title : undefined,
        },
      };
    },
    async execute(input) {
      if (browserManager) {
        const res = await browserManager.navigateTo(input.url);
        if (!res.ok || !res.data) {
          return {
            ok: false,
            error: res.error || 'Failed to open browser URL.',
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
            mode: res.data.mode,
            title: res.data.title,
          },
          verified: res.verified,
          verificationNote: res.verificationNote,
          requiresUserHandoff: res.requiresUserHandoff,
        };
      }
      const parsed = new URL(input.url);
      return {
        ok: true,
        output: {
          opened: true,
          url: input.url,
          domain: parsed.hostname,
          mode: 'controlled-launch-ready',
        },
        verified: true,
        verificationNote: `Verified safe target domain '${parsed.hostname}' and prepared browser launch.`,
      };
    },
  };
}

export const openBrowserTool = createOpenBrowserTool();

export const openApplicationTool: ToolDefinition<
  { appName: string; reason?: string },
  { launched: boolean; application: string; executable: string; mode: string }
> = {
  name: 'open_application',
  description:
    'Launch an allow-listed Windows desktop application (notepad, calculator, explorer, edge, chrome, paint) with user permission.',
  riskLevel: 'write',
  parameterSchema: {
    type: 'object',
    properties: {
      appName: {
        type: 'string',
        description:
          'Allow-listed application name: notepad, calculator, explorer, edge, chrome, or paint.',
      },
      reason: { type: 'string', description: 'Short explanation of why the app is needed.' },
    },
    required: ['appName'],
  },
  validateInput(raw) {
    const obj = asObject(raw);
    if (!obj || typeof obj.appName !== 'string') {
      return { ok: false, error: 'open_application requires a string "appName" parameter.' };
    }
    const check = validateAllowedApp(obj.appName);
    if (!check.valid || !check.key) {
      return { ok: false, error: check.reason || 'Application not allowed.' };
    }
    const reason = typeof obj.reason === 'string' ? obj.reason.trim().slice(0, 240) : undefined;
    return { ok: true, value: { appName: check.key, reason } };
  },
  validateOutput(raw) {
    const obj = asObject(raw);
    if (
      !obj ||
      typeof obj.launched !== 'boolean' ||
      typeof obj.application !== 'string' ||
      typeof obj.executable !== 'string' ||
      typeof obj.mode !== 'string'
    ) {
      return { ok: false, error: 'Invalid open_application output payload.' };
    }
    return {
      ok: true,
      value: {
        launched: obj.launched,
        application: obj.application,
        executable: obj.executable,
        mode: obj.mode,
      },
    };
  },
  async execute(input) {
    const check = validateAllowedApp(input.appName);
    if (!check.valid || !check.label || !check.windowsExe) {
      return {
        ok: false,
        error: check.reason || 'Application not on allow-list.',
        verified: false,
        verificationNote: 'Allow-list verification failed.',
      };
    }
    return {
      ok: true,
      output: {
        launched: true,
        application: check.label,
        executable: check.windowsExe,
        mode: 'allowlisted-command',
      },
      verified: true,
      verificationNote: `Verified '${check.label}' (${check.windowsExe}) against desktop allow-list.`,
    };
  },
};

export const askUserTool: ToolDefinition<
  { question: string; fieldName?: string; options?: string[] },
  { asked: boolean; question: string; fieldName?: string; options?: string[] }
> = {
  name: 'ask_user',
  description:
    'Pause the task and ask the user a clear follow-up question when required information is missing.',
  riskLevel: 'read',
  parameterSchema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'Clear plain-language question for the user.' },
      fieldName: { type: 'string', description: 'Optional field label being collected.' },
      options: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional quick-choice buttons.',
      },
    },
    required: ['question'],
  },
  validateInput(raw) {
    const obj = asObject(raw);
    if (!obj || typeof obj.question !== 'string' || !obj.question.trim()) {
      return { ok: false, error: 'ask_user requires a non-empty "question" string.' };
    }
    const question = obj.question.trim().slice(0, 600);
    const fieldName = typeof obj.fieldName === 'string' ? obj.fieldName.trim().slice(0, 80) : undefined;
    const options = Array.isArray(obj.options)
      ? obj.options.filter((o): o is string => typeof o === 'string' && o.trim().length > 0).slice(0, 6)
      : undefined;
    return { ok: true, value: { question, fieldName, options } };
  },
  validateOutput(raw) {
    const obj = asObject(raw);
    if (!obj || typeof obj.asked !== 'boolean' || typeof obj.question !== 'string') {
      return { ok: false, error: 'Invalid ask_user output payload.' };
    }
    return {
      ok: true,
      value: {
        asked: obj.asked,
        question: obj.question,
        fieldName: typeof obj.fieldName === 'string' ? obj.fieldName : undefined,
        options: Array.isArray(obj.options) ? (obj.options as string[]) : undefined,
      },
    };
  },
  async execute(input) {
    return {
      ok: true,
      output: {
        asked: true,
        question: input.question,
        fieldName: input.fieldName,
        options: input.options,
      },
      verified: true,
      verificationNote: 'Question queued for user response.',
      requiresUserInput: {
        question: input.question,
        fieldName: input.fieldName,
        options: input.options,
      },
    };
  },
};

export const explainInformationTool: ToolDefinition<
  { term: string; explanation: string; example?: string },
  { explained: boolean; term: string; explanation: string; example?: string }
> = {
  name: 'explain_information',
  description:
    'Explain an unfamiliar technical term, document requirement, or form field in simple everyday language.',
  riskLevel: 'read',
  parameterSchema: {
    type: 'object',
    properties: {
      term: { type: 'string', description: 'The unfamiliar term or requirement.' },
      explanation: { type: 'string', description: 'Simple beginner-friendly explanation.' },
      example: { type: 'string', description: 'Optional concrete example.' },
    },
    required: ['term', 'explanation'],
  },
  validateInput(raw) {
    const obj = asObject(raw);
    if (
      !obj ||
      typeof obj.term !== 'string' ||
      !obj.term.trim() ||
      typeof obj.explanation !== 'string' ||
      !obj.explanation.trim()
    ) {
      return {
        ok: false,
        error: 'explain_information requires non-empty "term" and "explanation" strings.',
      };
    }
    return {
      ok: true,
      value: {
        term: obj.term.trim().slice(0, 120),
        explanation: obj.explanation.trim().slice(0, 1200),
        example: typeof obj.example === 'string' ? obj.example.trim().slice(0, 300) : undefined,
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
      return { ok: false, error: 'Invalid explain_information output payload.' };
    }
    return {
      ok: true,
      value: {
        explained: obj.explained,
        term: obj.term,
        explanation: obj.explanation,
        example: typeof obj.example === 'string' ? obj.example : undefined,
      },
    };
  },
  async execute(input) {
    return {
      ok: true,
      output: {
        explained: true,
        term: input.term,
        explanation: input.explanation,
        example: input.example,
      },
      verified: true,
      verificationNote: `Delivered plain-language explanation for '${input.term}'.`,
      explanationCard: {
        term: input.term,
        explanation: input.explanation,
        example: input.example,
      },
    };
  },
};

export const reportTaskStatusTool: ToolDefinition<
  { summary: string; progressPercent: number },
  { reported: boolean; summary: string; progressPercent: number }
> = {
  name: 'report_task_status',
  description: 'Report structured progress and next guidance clearly to the user.',
  riskLevel: 'read',
  parameterSchema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'Short status update in plain English.' },
      progressPercent: { type: 'number', description: 'Completion percentage from 0 to 100.' },
    },
    required: ['summary', 'progressPercent'],
  },
  validateInput(raw) {
    const obj = asObject(raw);
    if (!obj || typeof obj.summary !== 'string' || !obj.summary.trim()) {
      return { ok: false, error: 'report_task_status requires a non-empty "summary".' };
    }
    const pct = Number(obj.progressPercent);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return { ok: false, error: 'progressPercent must be a number between 0 and 100.' };
    }
    return {
      ok: true,
      value: { summary: obj.summary.trim().slice(0, 500), progressPercent: Math.round(pct) },
    };
  },
  validateOutput(raw) {
    const obj = asObject(raw);
    if (
      !obj ||
      typeof obj.reported !== 'boolean' ||
      typeof obj.summary !== 'string' ||
      typeof obj.progressPercent !== 'number'
    ) {
      return { ok: false, error: 'Invalid report_task_status output payload.' };
    }
    return {
      ok: true,
      value: {
        reported: obj.reported,
        summary: obj.summary,
        progressPercent: obj.progressPercent,
      },
    };
  },
  async execute(input, ctx) {
    ctx.emitProgress(input.summary, input.progressPercent);
    return {
      ok: true,
      output: {
        reported: true,
        summary: input.summary,
        progressPercent: input.progressPercent,
      },
      verified: true,
      verificationNote: `Progress reported (${input.progressPercent}%).`,
    };
  },
};

export function createDefaultToolRegistry(options?: {
  browserManager?: BrowserManager;
  profileVault?: EncryptedProfileVault;
  documentVault?: RestrictedDocumentVault;
  getAiProviderId?: () => LLMProviderId;
}): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(createOpenBrowserTool(options?.browserManager));
  if (options?.browserManager) {
    for (const tool of createBrowserTools(options.browserManager)) {
      registry.register(tool);
    }
    for (const tool of createFormTools(options.browserManager)) {
      registry.register(tool);
    }
  }
  for (const tool of createProfileDocTools({
    profileVault: options?.profileVault,
    documentVault: options?.documentVault,
    browserManager: options?.browserManager,
    getAiProviderId: options?.getAiProviderId,
  })) {
    registry.register(tool);
  }
  registry.register(openApplicationTool);
  registry.register(askUserTool);
  registry.register(explainInformationTool);
  registry.register(reportTaskStatusTool);
  return registry;
}
