import fs from 'node:fs';
import { GoogleGenAI } from '@google/genai';
import { isForbiddenProfileSecret } from '../profile/vault.ts';
import type { LLMProviderId } from '../llm/types.ts';
import type { StoredDocumentRecord } from './types.ts';

export interface OcrExtractionResult {
  ok: boolean;
  summary: string;
  extractedFields: Record<string, { value: string; label: string }>;
  engine: 'gemini-vision' | 'local-text-parser' | 'unavailable';
  error?: string;
}

const SAFE_OCR_FIELD_PATTERNS: Array<{
  key: string;
  label: string;
  re: RegExp;
}> = [
  { key: 'fullName', label: 'Full Name', re: /(?:full\s*name|student\s*name|applicant\s*name|name)\s*[:=-]\s*([^\n\r,;]{2,80})/i },
  { key: 'collegeName', label: 'College / Institution', re: /(?:college|institution|university|institute)\s*[:=-]\s*([^\n\r]{2,90})/i },
  { key: 'courseName', label: 'Course / Program', re: /(?:course|program|degree|branch)\s*[:=-]\s*([^\n\r]{2,80})/i },
  { key: 'dob', label: 'Date of Birth', re: /(?:date\s*of\s*birth|dob)\s*[:=-]\s*(\d{4}-\d{2}-\d{2})/i },
  { key: 'email', label: 'Email Address', re: /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/ },
  { key: 'phone', label: 'Phone Number', re: /(?:phone|mobile|contact)\s*[:=-]\s*(\d{10})\b/i },
  { key: 'apaarId', label: 'APAAR ID (12-digit)', re: /(?:apaar(?:\s*id)?)\s*[:=-]\s*(\d{12})\b/i },
  { key: 'ifscCode', label: 'Bank IFSC Code', re: /\b([A-Z]{4}0[A-Z0-9]{6})\b/ },
  { key: 'accountHolderName', label: 'Bank Account Holder Name', re: /(?:account\s*holder(?:\s*name)?)\s*[:=-]\s*([^\n\r]{2,80})/i },
  { key: 'incomeBracket', label: 'Annual Family Income Bracket', re: /(?:income(?:\s*bracket)?|annual\s*income)\s*[:=-]\s*([^\n\r]{2,60})/i },
  { key: 'domicileStatus', label: 'Domicile Status', re: /(?:domicile(?:\s*status)?)\s*[:=-]\s*([^\n\r]{2,60})/i },
  { key: 'address', label: 'Residential Address', re: /(?:address|residential\s*address)\s*[:=-]\s*([^\n\r]{4,140})/i },
  { key: 'bonafideRef', label: 'Bonafide Reference Number', re: /(?:bonafide\s*(?:ref|reference|no|number)?)\s*[:=-]\s*([A-Za-z0-9/-]{3,40})/i },
];

function extractStructuredFieldsFromPlainText(rawText: string): Record<string, { value: string; label: string }> {
  const out: Record<string, { value: string; label: string }> = {};
  for (const rule of SAFE_OCR_FIELD_PATTERNS) {
    const m = rawText.match(rule.re);
    if (m?.[1]) {
      const val = m[1].trim().slice(0, 200);
      if (val && !isForbiddenProfileSecret(rule.key) && !isForbiddenProfileSecret(rule.label)) {
        out[rule.key] = { value: val, label: rule.label };
      }
    }
  }
  return out;
}

export async function extractDocumentInfoWithPermission(params: {
  doc: StoredDocumentRecord;
  confinedFilePath: string;
  providerId?: LLMProviderId;
  signal?: AbortSignal;
}): Promise<OcrExtractionResult> {
  const fileBuffer = fs.readFileSync(params.confinedFilePath);

  if (params.doc.extension === 'txt') {
    const text = fileBuffer.toString('utf8');
    const fields = extractStructuredFieldsFromPlainText(text);
    const count = Object.keys(fields).length;
    return {
      ok: true,
      engine: 'local-text-parser',
      extractedFields: fields,
      summary:
        count > 0
          ? `Extracted ${count} safe field(s) from "${params.doc.originalName}". Review carefully before saving to your profile.`
          : `Read "${params.doc.originalName}", but no structured profile fields were recognized.`,
    };
  }

  // Optional Gemini Multimodal OCR when user has Gemini configured & API key set
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  const canUseGemini =
    params.providerId === 'gemini' && Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');

  if (canUseGemini && (params.doc.extension === 'png' || params.doc.extension === 'jpg' || params.doc.extension === 'jpeg' || params.doc.extension === 'pdf')) {
    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const contentType = params.doc.extension === 'pdf' ? 'document' : 'image';
      const interaction = await ai.interactions.create(
        {
          model: 'gemini-4-hydrogen',
          store: false,
          system_instruction:
            'Extract only explicitly visible student application profile details (fullName, collegeName, courseName, dob, email, phone, address, apaarId, ifscCode, accountHolderName, domicileStatus, incomeBracket, bonafideRef). NEVER extract or output passwords, PINs, OTPs, CVVs, or secrets. Never guess missing fields.',
          input: [
            {
              type: contentType,
              mime_type: params.doc.mimeType,
              data: fileBuffer.toString('base64'),
            },
            {
              type: 'text',
              text: 'Return JSON listing only fields clearly visible on this document.',
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                fields: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      key: { type: 'string' },
                      label: { type: 'string' },
                      value: { type: 'string' },
                    },
                    required: ['key', 'label', 'value'],
                  },
                },
              },
              required: ['fields'],
            },
          },
        },
        params.signal ? { signal: params.signal } : undefined
      );

      const rawJson = interaction.output_text?.trim();
      if (rawJson) {
        const parsed = JSON.parse(rawJson) as {
          fields?: Array<{ key?: string; label?: string; value?: string }>;
        };
        const out: Record<string, { value: string; label: string }> = {};
        for (const item of parsed.fields ?? []) {
          if (
            typeof item.key === 'string' &&
            typeof item.value === 'string' &&
            item.value.trim() &&
            !isForbiddenProfileSecret(item.key) &&
            !isForbiddenProfileSecret(item.label ?? '')
          ) {
            out[item.key.trim()] = {
              label: (item.label || item.key).trim().slice(0, 80),
              value: item.value.trim().slice(0, 200),
            };
          }
        }
        return {
          ok: true,
          engine: 'gemini-vision',
          extractedFields: out,
          summary: `Gemini OCR extracted ${Object.keys(out).length} field(s) from "${params.doc.originalName}". Review before saving.`,
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OCR request failed.';
      return {
        ok: false,
        engine: 'unavailable',
        extractedFields: {},
        error: msg,
        summary: `Could not complete AI OCR for "${params.doc.originalName}": ${msg}`,
      };
    }
  }

  // Fallback for local PDF with embedded readable text (e.g. demo PDFs generated locally)
  if (params.doc.extension === 'pdf') {
    const asciiText = fileBuffer.toString('latin1');
    const fields = extractStructuredFieldsFromPlainText(asciiText);
    if (Object.keys(fields).length > 0) {
      return {
        ok: true,
        engine: 'local-text-parser',
        extractedFields: fields,
        summary: `Extracted ${Object.keys(fields).length} readable text field(s) from PDF "${params.doc.originalName}". Review before saving.`,
      };
    }
  }

  return {
    ok: false,
    engine: 'unavailable',
    extractedFields: {},
    error: 'Scanned image/PDF OCR requires Gemini AI provider with GEMINI_API_KEY configured, or upload a .txt text extract.',
    summary:
      'Offline OCR is available for readable .txt documents and text-layer PDFs; scanned images/PDFs require Gemini AI.',
  };
}
