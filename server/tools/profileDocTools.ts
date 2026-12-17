import type { BrowserManager } from '../browser/manager.ts';
import { extractDocumentInfoWithPermission } from '../documents/ocr.ts';
import type { RestrictedDocumentVault } from '../documents/vault.ts';
import type { LLMProviderId } from '../llm/types.ts';
import { isForbiddenProfileSecret, type EncryptedProfileVault } from '../profile/vault.ts';
import type { ToolDefinition } from './types.ts';

function asObject(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

export function createProfileDocTools(options: {
  profileVault?: EncryptedProfileVault;
  documentVault?: RestrictedDocumentVault;
  browserManager?: BrowserManager;
  getAiProviderId?: () => LLMProviderId;
}): ToolDefinition<any, any>[] {
  const tools: ToolDefinition<any, any>[] = [];

  if (options.profileVault) {
    const profileVault = options.profileVault;

    const readUserProfileTool: ToolDefinition<
      { purpose?: string; labelsPreview?: string[] },
      {
        retrieved: boolean;
        fieldCount: number;
        labels: string[];
        facts: Record<string, { key: string; label: string; value: string; sensitive: boolean }>;
      }
    > = {
      name: 'read_user_profile',
      description:
        'Retrieve and decrypt approved non-secret fields from the encrypted local user profile ONLY after explicit user permission.',
      riskLevel: 'sensitive',
      parameterSchema: {
        type: 'object',
        properties: {
          purpose: { type: 'string', description: 'Plain-language reason profile data is needed.' },
          labelsPreview: {
            type: 'array',
            items: { type: 'string' },
            description: 'Human-readable field labels shown in the permission prompt.',
          },
        },
      },
      validateInput(raw) {
        const obj = asObject(raw ?? {});
        if (!obj) {
          return { ok: false, error: 'read_user_profile expects an object argument.' };
        }
        const purpose = typeof obj.purpose === 'string' ? obj.purpose.trim().slice(0, 240) : undefined;
        const labelsPreview = Array.isArray(obj.labelsPreview)
          ? obj.labelsPreview
              .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              .map((x) => x.trim().slice(0, 80))
          : undefined;
        if (labelsPreview?.some((lbl) => isForbiddenProfileSecret(lbl))) {
          return {
            ok: false,
            error: 'Blocked reading secret/password/OTP fields from profile.',
          };
        }
        return { ok: true, value: { purpose, labelsPreview } };
      },
      validateOutput(raw) {
        const obj = asObject(raw);
        if (
          !obj ||
          typeof obj.retrieved !== 'boolean' ||
          typeof obj.fieldCount !== 'number' ||
          !Array.isArray(obj.labels) ||
          !obj.facts ||
          typeof obj.facts !== 'object'
        ) {
          return { ok: false, error: 'Invalid read_user_profile output payload.' };
        }
        return {
          ok: true,
          value: {
            retrieved: obj.retrieved,
            fieldCount: obj.fieldCount,
            labels: obj.labels as string[],
            facts: obj.facts as Record<
              string,
              { key: string; label: string; value: string; sensitive: boolean }
            >,
          },
        };
      },
      async execute() {
        if (!profileVault.hasSavedFields()) {
          return {
            ok: true,
            output: {
              retrieved: true,
              fieldCount: 0,
              labels: [],
              facts: {},
            },
            verified: true,
            verificationNote: 'User profile is currently empty.',
          };
        }
        const facts = profileVault.exportApprovedTaskFacts();
        const labels = Object.values(facts).map((f) => f.label);
        const fieldCount = Object.keys(facts).length;
        return {
          ok: true,
          output: {
            retrieved: true,
            fieldCount,
            labels,
            facts,
          },
          verified: true,
          verificationNote: `Loaded ${fieldCount} approved field(s) from encrypted local profile (${labels.join(', ')}).`,
        };
      },
    };

    tools.push(readUserProfileTool);
  }

  if (options.documentVault) {
    const documentVault = options.documentVault;

    const extractDocumentInfoTool: ToolDefinition<
      { documentId: string; fileName?: string },
      {
        extracted: boolean;
        documentId: string;
        fileName: string;
        engine: string;
        summary: string;
        extractedFields: Record<string, { value: string; label: string }>;
      }
    > = {
      name: 'extract_document_info',
      description:
        'Extract safe profile fields (via OCR/text parsing) from a user-selected document inside the restricted vault ONLY after explicit permission.',
      riskLevel: 'sensitive',
      parameterSchema: {
        type: 'object',
        properties: {
          documentId: { type: 'string', description: 'ID of the manually selected document in vault.' },
          fileName: { type: 'string', description: 'Display name for permission prompt.' },
        },
        required: ['documentId'],
      },
      validateInput(raw) {
        const obj = asObject(raw);
        if (!obj || typeof obj.documentId !== 'string' || !obj.documentId.trim()) {
          return { ok: false, error: 'extract_document_info requires a non-empty documentId.' };
        }
        return {
          ok: true,
          value: {
            documentId: obj.documentId.trim().slice(0, 120),
            fileName: typeof obj.fileName === 'string' ? obj.fileName.trim().slice(0, 120) : undefined,
          },
        };
      },
      validateOutput(raw) {
        const obj = asObject(raw);
        if (
          !obj ||
          typeof obj.extracted !== 'boolean' ||
          typeof obj.documentId !== 'string' ||
          typeof obj.fileName !== 'string' ||
          typeof obj.engine !== 'string' ||
          typeof obj.summary !== 'string' ||
          !obj.extractedFields ||
          typeof obj.extractedFields !== 'object'
        ) {
          return { ok: false, error: 'Invalid extract_document_info output payload.' };
        }
        return {
          ok: true,
          value: {
            extracted: obj.extracted,
            documentId: obj.documentId,
            fileName: obj.fileName,
            engine: obj.engine,
            summary: obj.summary,
            extractedFields: obj.extractedFields as Record<string, { value: string; label: string }>,
          },
        };
      },
      async execute(input, ctx) {
        const doc = documentVault.getDocument(input.documentId);
        const confinedPath = documentVault.getConfinedFilePath(input.documentId);
        if (!doc || !confinedPath) {
          return {
            ok: false,
            error: `Document '${input.documentId}' was not found in the restricted vault.`,
            verified: false,
            verificationNote: 'Document missing from confined vault.',
          };
        }

        const ocrRes = await extractDocumentInfoWithPermission({
          doc,
          confinedFilePath: confinedPath,
          providerId: options.getAiProviderId ? options.getAiProviderId() : 'gemini',
          signal: ctx.signal,
        });

        documentVault.updateDocumentOcr(doc.id, {
          ocrStatus: ocrRes.ok ? 'extracted' : 'failed',
          ocrExtractedFields: ocrRes.extractedFields,
          ocrSummary: ocrRes.summary,
        });

        if (!ocrRes.ok) {
          return {
            ok: false,
            error: ocrRes.error || ocrRes.summary,
            verified: false,
            verificationNote: ocrRes.summary,
          };
        }

        return {
          ok: true,
          output: {
            extracted: true,
            documentId: doc.id,
            fileName: doc.originalName,
            engine: ocrRes.engine,
            summary: ocrRes.summary,
            extractedFields: ocrRes.extractedFields,
          },
          verified: true,
          verificationNote: ocrRes.summary,
        };
      },
    };

    const attachSelectedDocumentTool: ToolDefinition<
      { documentId: string; fileName?: string; elementId?: string; selector?: string; label?: string },
      { attached: boolean; documentId: string; fileName: string; fieldLabel: string }
    > = {
      name: 'attach_selected_document',
      description:
        'Attach a user-selected, validated document from the restricted vault to a webpage file upload field after permission.',
      riskLevel: 'write',
      parameterSchema: {
        type: 'object',
        properties: {
          documentId: { type: 'string' },
          fileName: { type: 'string' },
          elementId: { type: 'string' },
          selector: { type: 'string' },
          label: { type: 'string' },
        },
        required: ['documentId'],
      },
      validateInput(raw) {
        const obj = asObject(raw);
        if (!obj || typeof obj.documentId !== 'string' || !obj.documentId.trim()) {
          return { ok: false, error: 'attach_selected_document requires a non-empty documentId.' };
        }
        const elementId = typeof obj.elementId === 'string' ? obj.elementId.trim() : undefined;
        const selector = typeof obj.selector === 'string' ? obj.selector.trim() : undefined;
        const label = typeof obj.label === 'string' ? obj.label.trim() : undefined;
        if (!elementId && !selector && !label) {
          return {
            ok: false,
            error: 'attach_selected_document requires elementId, selector, or label.',
          };
        }
        return {
          ok: true,
          value: {
            documentId: obj.documentId.trim().slice(0, 120),
            fileName: typeof obj.fileName === 'string' ? obj.fileName.trim().slice(0, 120) : undefined,
            elementId,
            selector,
            label,
          },
        };
      },
      validateOutput(raw) {
        const obj = asObject(raw);
        if (
          !obj ||
          typeof obj.attached !== 'boolean' ||
          typeof obj.documentId !== 'string' ||
          typeof obj.fileName !== 'string' ||
          typeof obj.fieldLabel !== 'string'
        ) {
          return { ok: false, error: 'Invalid attach_selected_document output payload.' };
        }
        return {
          ok: true,
          value: {
            attached: obj.attached,
            documentId: obj.documentId,
            fileName: obj.fileName,
            fieldLabel: obj.fieldLabel,
          },
        };
      },
      async execute(input) {
        if (!options.browserManager) {
          return {
            ok: false,
            error: 'Browser manager is not available for file upload attachment.',
            verified: false,
            verificationNote: 'No active browser manager.',
          };
        }
        const doc = documentVault.getDocument(input.documentId);
        const confinedPath = documentVault.getConfinedFilePath(input.documentId);
        if (!doc || !confinedPath) {
          return {
            ok: false,
            error: `Selected document '${input.documentId}' is missing or unverified.`,
            verified: false,
            verificationNote: 'Document not available in vault.',
          };
        }
        const res = await options.browserManager.attachFileToInput({
          elementId: input.elementId,
          selector: input.selector,
          label: input.label,
          filePath: confinedPath,
          fileName: doc.originalName,
        });
        if (!res.ok || !res.data) {
          return {
            ok: false,
            error: res.error || 'Could not attach document to webpage.',
            verified: false,
            verificationNote: res.verificationNote,
          };
        }
        return {
          ok: true,
          output: {
            attached: true,
            documentId: doc.id,
            fileName: doc.originalName,
            fieldLabel: res.data.fieldLabel,
          },
          verified: true,
          verificationNote: res.verificationNote,
        };
      },
    };

    tools.push(extractDocumentInfoTool, attachSelectedDocumentTool);
  }

  return tools;
}
