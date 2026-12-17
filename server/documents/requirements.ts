import type { BrowserElementDescriptor } from '../browser/types.ts';
import type { DocumentRequirement, StoredDocumentRecord } from './types.ts';

interface RequirementTemplate {
  id: string;
  portalId: string;
  name: string;
  required: boolean;
  explanation: string;
  acceptedFormats: string[];
  maxSizeBytes: number;
  maxSizeLabel: string;
}

const PORTAL_DOCUMENT_TEMPLATES: Record<string, RequirementTemplate[]> = {
  'student-bus-pass': [
    {
      id: 'student_id_card',
      portalId: 'student-bus-pass',
      name: 'College / Student ID Card',
      required: true,
      explanation:
        'A clear scan or photo of your valid college identity card showing your full name, institution, and academic year.',
      acceptedFormats: ['pdf', 'jpg', 'jpeg', 'png'],
      maxSizeBytes: 2 * 1024 * 1024,
      maxSizeLabel: '2 MB',
    },
    {
      id: 'passport_photo',
      portalId: 'student-bus-pass',
      name: 'Passport-Size Photograph',
      required: false,
      explanation:
        'A recent front-facing photo against a light background printed on your bus pass.',
      acceptedFormats: ['jpg', 'jpeg', 'png'],
      maxSizeBytes: 1 * 1024 * 1024,
      maxSizeLabel: '1 MB',
    },
  ],
  'merit-scholarship': [
    {
      id: 'bonafide_certificate',
      portalId: 'merit-scholarship',
      name: 'Bonafide Student Certificate',
      required: true,
      explanation:
        'An official certificate from your college office confirming that you are an active full-time student.',
      acceptedFormats: ['pdf', 'jpg', 'jpeg', 'png'],
      maxSizeBytes: 2 * 1024 * 1024,
      maxSizeLabel: '2 MB',
    },
    {
      id: 'income_certificate',
      portalId: 'merit-scholarship',
      name: 'Family Annual Income Certificate',
      required: true,
      explanation:
        'A government-issued certificate verifying your annual family income bracket for scholarship eligibility.',
      acceptedFormats: ['pdf', 'jpg', 'jpeg', 'png'],
      maxSizeBytes: 2 * 1024 * 1024,
      maxSizeLabel: '2 MB',
    },
    {
      id: 'bank_passbook',
      portalId: 'merit-scholarship',
      name: 'Bank Passbook Front Page',
      required: false,
      explanation:
        'First page of your bank passbook or a cancelled cheque showing your account holder name and IFSC code.',
      acceptedFormats: ['pdf', 'jpg', 'jpeg', 'png'],
      maxSizeBytes: 2 * 1024 * 1024,
      maxSizeLabel: '2 MB',
    },
  ],
  'city-library': [
    {
      id: 'address_id_proof',
      portalId: 'city-library',
      name: 'Identity & Address Proof',
      required: false,
      explanation:
        'Optional identity or student card confirming your residential details for library card pickup.',
      acceptedFormats: ['pdf', 'jpg', 'jpeg', 'png', 'txt'],
      maxSizeBytes: 2 * 1024 * 1024,
      maxSizeLabel: '2 MB',
    },
  ],
};

export function formatBytesLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}

function parseAcceptExtensions(acceptAttr?: string): string[] {
  if (!acceptAttr) return ['pdf', 'jpg', 'jpeg', 'png'];
  const exts = acceptAttr
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .map((part) => {
      if (part.startsWith('.')) return part.slice(1);
      if (part === 'application/pdf') return 'pdf';
      if (part === 'image/jpeg') return 'jpg';
      if (part === 'image/png') return 'png';
      if (part === 'text/plain') return 'txt';
      return '';
    })
    .filter(Boolean);
  return exts.length > 0 ? Array.from(new Set(exts)) : ['pdf', 'jpg', 'jpeg', 'png'];
}

export function validateDocumentAgainstRequirement(
  doc: StoredDocumentRecord,
  req: Pick<DocumentRequirement, 'acceptedFormats' | 'maxSizeBytes' | 'name'>
): { ok: boolean; reason?: string } {
  if (!doc.accepted) {
    return { ok: false, reason: doc.validationError || 'Selected file failed safety checks.' };
  }
  if (!req.acceptedFormats.includes(doc.extension.toLowerCase())) {
    return {
      ok: false,
      reason: `"${doc.originalName}" (.${doc.extension}) is not allowed for ${req.name}. Accepted formats: ${req.acceptedFormats.map((f) => `.${f}`).join(', ')}.`,
    };
  }
  if (doc.sizeBytes <= 0) {
    return { ok: false, reason: `"${doc.originalName}" is empty (0 bytes).` };
  }
  if (doc.sizeBytes > req.maxSizeBytes) {
    return {
      ok: false,
      reason: `"${doc.originalName}" (${formatBytesLabel(doc.sizeBytes)}) exceeds the ${formatBytesLabel(req.maxSizeBytes)} limit for ${req.name}.`,
    };
  }
  return { ok: true };
}

export function buildDocumentChecklist(params: {
  portalId?: string;
  fields?: BrowserElementDescriptor[];
  pageText?: string;
  selectedDocuments?: StoredDocumentRecord[];
}): DocumentRequirement[] {
  const rawPortalId = params.portalId || 'general';
  const portalId = rawPortalId === 'library-membership' ? 'city-library' : rawPortalId;
  const templates = [...(PORTAL_DOCUMENT_TEMPLATES[portalId] ?? [])];
  const fileFields = (params.fields ?? []).filter((f) => f.controlType === 'file' && f.visible && !f.disabled);

  const items: DocumentRequirement[] = templates.map((t) => ({
    ...t,
    status: 'missing',
  }));

  // Merge live DOM <input type="file"> requirements into checklist
  for (const ff of fileFields) {
    const cleanLabel = ff.label.replace(/\s*\*\s*$/, '').trim() || 'Supporting Document';
    const acceptedFormats = parseAcceptExtensions(ff.accept);
    const maxSizeBytes =
      typeof ff.maxBytes === 'number' && ff.maxBytes > 0 ? ff.maxBytes : 2 * 1024 * 1024;

    const existing = items.find(
      (it) =>
        cleanLabel.toLowerCase().includes(it.name.toLowerCase().split(' ')[0]) ||
        it.name.toLowerCase().includes(cleanLabel.toLowerCase().split(' ')[0])
    );

    if (existing) {
      existing.elementId = ff.elementId;
      existing.acceptedFormats = acceptedFormats;
      existing.maxSizeBytes = maxSizeBytes;
      existing.maxSizeLabel = formatBytesLabel(maxSizeBytes);
      if (ff.required) existing.required = true;
    } else {
      items.push({
        id: `dom_${(ff.name || cleanLabel).replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()}`,
        portalId,
        name: cleanLabel,
        required: ff.required,
        explanation:
          ff.ariaDescription ||
          `Upload "${cleanLabel}" in one of the supported formats (${acceptedFormats.map((e) => `.${e}`).join(', ')}).`,
        acceptedFormats,
        maxSizeBytes,
        maxSizeLabel: formatBytesLabel(maxSizeBytes),
        elementId: ff.elementId,
        status: 'missing',
      });
    }
  }

  // Also detect plain text document mentions if portalId is custom/external
  if (items.length === 0 && params.pageText) {
    const text = params.pageText;
    const hints: Array<{ re: RegExp; id: string; name: string; exp: string }> = [
      {
        re: /\bbonafide\b/i,
        id: 'bonafide_certificate',
        name: 'Bonafide Student Certificate',
        exp: 'Official enrollment confirmation letter from your college.',
      },
      {
        re: /\bstudent\s*id\b|\bid\s*card\b/i,
        id: 'student_id_card',
        name: 'Student ID Card',
        exp: 'Photo or PDF scan of your current student identity card.',
      },
      {
        re: /\bincome\s*certificate\b/i,
        id: 'income_certificate',
        name: 'Income Certificate',
        exp: 'Government-issued annual family income verification document.',
      },
    ];
    for (const h of hints) {
      if (h.re.test(text)) {
        items.push({
          id: h.id,
          portalId,
          name: h.name,
          required: false,
          explanation: h.exp,
          acceptedFormats: ['pdf', 'jpg', 'jpeg', 'png'],
          maxSizeBytes: 2 * 1024 * 1024,
          maxSizeLabel: '2 MB',
          status: 'missing',
        });
      }
    }
  }

  const docs = params.selectedDocuments ?? [];
  for (const reqItem of items) {
    const matched = docs.find((d) => d.requirementId === reqItem.id);
    if (!matched) continue;
    const check = validateDocumentAgainstRequirement(matched, reqItem);
    reqItem.selectedDocumentId = matched.id;
    reqItem.selectedFileName = matched.originalName;
    if (check.ok) {
      reqItem.status = 'verified';
    } else {
      reqItem.status = 'invalid';
      reqItem.validationMessage = check.reason;
    }
  }

  return items;
}

export function listAllPortalRequirements(): Record<string, DocumentRequirement[]> {
  return {
    'student-bus-pass': buildDocumentChecklist({ portalId: 'student-bus-pass' }),
    'merit-scholarship': buildDocumentChecklist({ portalId: 'merit-scholarship' }),
    'city-library': buildDocumentChecklist({ portalId: 'city-library' }),
  };
}
