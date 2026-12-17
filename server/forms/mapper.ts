import { GoogleGenAI } from '@google/genai';
import type { LLMProviderId } from '../llm/types.ts';
import type { BrowserElementDescriptor } from '../browser/types.ts';
import { explainFormFieldDescriptor } from './explainer.ts';
import type { FieldMappingCandidate, ProvidedUserFact, UserFactsMap } from './types.ts';

interface CanonicalRule {
  key: string;
  patterns: RegExp[];
  question: string;
}

const CANONICAL_RULES: CanonicalRule[] = [
  {
    key: 'email',
    patterns: [/\be-?mail\b/i],
    question: 'What email address should be entered on the form?',
  },
  {
    key: 'dob',
    patterns: [/\bdate\s*of\s*birth\b/i, /\bdob\b/i, /\bbirth\s*date\b/i],
    question: 'What is your date of birth (YYYY-MM-DD, e.g., 2004-08-15)?',
  },
  {
    key: 'phone',
    patterns: [/\bphone\b/i, /\bmobile\b/i, /\bcontact\s*number\b/i],
    question: 'What is your 10-digit phone or mobile number?',
  },
  {
    key: 'apaarId',
    patterns: [/\bapaar\b/i],
    question: 'What is your 12-digit APAAR ID?',
  },
  {
    key: 'ifscCode',
    patterns: [/\bifsc\b/i],
    question: 'What is your 11-character Bank IFSC Code (e.g., SBIN0001234)?',
  },
  {
    key: 'accountHolderName',
    patterns: [/\baccount\s*holder\b/i],
    question: 'What is the Bank Account Holder Name as shown on the passbook?',
  },
  {
    key: 'domicileStatus',
    patterns: [/\bdomicile\b/i],
    question: 'What is your Domicile Status?',
  },
  {
    key: 'incomeBracket',
    patterns: [/\bincome\b/i],
    question: 'Which Annual Family Income Bracket applies to your family?',
  },
  {
    key: 'bonafideRef',
    patterns: [/\bbonafide\b/i],
    question: 'Do you have a Bonafide Certificate reference number? (Type it, or reply "Skip" if not applicable)',
  },
  {
    key: 'busRoute',
    patterns: [/\bbus\s*route\b/i, /\bprimary\s*route\b/i],
    question: 'Which Primary Bus Route do you need?',
  },
  {
    key: 'boardingZone',
    patterns: [/\bboarding\s*zone\b/i],
    question: 'Which Boarding Zone will you use?',
  },
  {
    key: 'libraryBranch',
    patterns: [/\bhome\s*branch\b/i, /\bpreferred\s*branch\b/i],
    question: 'Which library branch would you like as your home branch?',
  },
  {
    key: 'passDuration',
    patterns: [/\bpass\s*duration\b/i, /\bduration\b/i],
    question: 'Which pass duration do you want?',
  },
  {
    key: 'membershipTier',
    patterns: [/\bmembership\s*plan\b/i, /\bmembership\s*tier\b/i],
    question: 'Which membership plan would you like?',
  },
  {
    key: 'address',
    patterns: [/\baddress\b/i, /\bresidential\b/i],
    question: 'What residential or hostel address should be entered?',
  },
  {
    key: 'collegeName',
    patterns: [/\bcollege\b/i, /\binstitution\b/i, /\buniversity\b/i, /\bschool\b/i],
    question: 'What is your college or institution name?',
  },
  {
    key: 'courseName',
    patterns: [/\bcourse\b/i, /\bstream\b/i, /\bdegree\b/i, /\bprogram\b/i, /\bbranch\b/i],
    question: 'Which course or program are you studying?',
  },
  {
    key: 'fullName',
    patterns: [
      /\bfull\s*name\b/i,
      /\bapplicant.*name\b/i,
      /\bstudent.*name\b/i,
      /\breader.*name\b/i,
      /\bscholar.*name\b/i,
    ],
    question: 'What is your full name as printed on your official ID?',
  },
];

export function extractInitialUserFactsFromInstruction(
  instruction: string,
  profileSeed?: Record<string, string>
): UserFactsMap {
  const facts: UserFactsMap = {};

  if (profileSeed && typeof profileSeed === 'object') {
    for (const [k, v] of Object.entries(profileSeed)) {
      if (typeof v === 'string' && v.trim()) {
        facts[k] = { value: v.trim(), source: 'user_profile' };
      }
    }
  }

  // Only extract facts explicitly stated by the user in their instruction — NEVER invent
  const nameMatch = instruction.match(/(?:my\s+name\s+is|applicant\s+is)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})/i);
  if (nameMatch?.[1]) {
    facts.fullName = { value: nameMatch[1].trim(), source: 'user_message' };
  }

  const emailMatch = instruction.match(/\b([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/);
  if (emailMatch?.[1]) {
    facts.email = { value: emailMatch[1].trim(), source: 'user_message' };
  }

  const collegeMatch = instruction.match(/(?:college\s+is|study(?:ing)?\s+at|from)\s+([A-Za-z0-9 .&'-]{3,60}?)(?=\s*(?:,|and\b|\.|for\b|$))/i);
  if (collegeMatch?.[1] && !/bus pass|scholarship|library/i.test(collegeMatch[1])) {
    facts.collegeName = { value: collegeMatch[1].trim(), source: 'user_message' };
  }

  return facts;
}

export function inferCanonicalKey(field: BrowserElementDescriptor): {
  key: string;
  confidence: number;
  question: string;
} {
  if (field.controlType === 'checkbox') {
    const clean = field.label.replace(/\s*\*\s*$/, '').trim();
    const safeKey = `confirm_${(field.name || clean).replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()}`;
    return {
      key: safeKey,
      confidence: 0.95,
      question: `Please confirm: "${clean}"`,
    };
  }

  if (field.controlType === 'radio') {
    const groupText = `${field.groupLabel ?? ''} ${field.label} ${field.name ?? ''}`;
    for (const rule of CANONICAL_RULES) {
      if (rule.patterns.some((re) => re.test(groupText))) {
        return { key: rule.key, confidence: 0.9, question: rule.question };
      }
    }
    const cleanName = (field.groupLabel || field.name || field.label).replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase();
    return {
      key: `radio_${cleanName}`,
      confidence: 0.8,
      question: `Which option would you like for "${field.groupLabel || field.name || field.label}"?`,
    };
  }

  if (field.controlType === 'email') {
    return {
      key: 'email',
      confidence: 0.96,
      question: 'What email address should be entered on the form?',
    };
  }

  const descriptorText = `${field.label} ${field.name ?? ''} ${field.placeholder ?? ''} ${field.ariaDescription ?? ''}`;

  for (const rule of CANONICAL_RULES) {
    if (rule.patterns.some((re) => re.test(descriptorText))) {
      // Match strictly on label/name for higher confidence vs vague placeholder
      const strongLabelMatch = rule.patterns.some((re) => re.test(`${field.label} ${field.name ?? ''}`));
      return {
        key: rule.key,
        confidence: strongLabelMatch ? 0.94 : 0.72,
        question: rule.question,
      };
    }
  }

  const fallbackLabel = field.label.replace(/\s*\*\s*$/, '').trim() || field.name || field.elementId;
  const fallbackKey = `field_${fallbackLabel.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()}`;
  return {
    key: fallbackKey,
    confidence: 0.5,
    question: `What value should I enter for "${fallbackLabel}"?`,
  };
}

export interface InspectableFieldUnit {
  canonicalKey: string;
  representative: BrowserElementDescriptor;
  radioGroupElements?: BrowserElementDescriptor[];
}

export function groupInspectableFields(fields: BrowserElementDescriptor[]): InspectableFieldUnit[] {
  const units: InspectableFieldUnit[] = [];
  const seenRadioGroups = new Set<string>();

  for (const field of fields) {
    if (!field.visible || field.disabled) continue;
    if (field.controlType === 'file') continue;
    // Never map/auto-fill blocked security fields
    if (
      field.controlType === 'password' ||
      /(?:password|passcode|captcha|cvv|\botp\b|\bpin\b)/i.test(
        `${field.label} ${field.name ?? ''} ${field.id ?? ''} ${field.placeholder ?? ''}`
      )
    ) {
      continue;
    }

    if (field.controlType === 'radio') {
      const groupName = field.name || field.elementId;
      if (seenRadioGroups.has(groupName)) continue;
      seenRadioGroups.add(groupName);
      const siblings = fields.filter(
        (f) => f.visible && !f.disabled && f.controlType === 'radio' && (f.name || f.elementId) === groupName
      );
      const { key } = inferCanonicalKey(field);
      units.push({
        canonicalKey: key,
        representative: field,
        radioGroupElements: siblings,
      });
      continue;
    }

    const { key } = inferCanonicalKey(field);
    units.push({
      canonicalKey: key,
      representative: field,
    });
  }

  return units;
}

export function mapFormFieldsToAvailableInfo(
  fields: BrowserElementDescriptor[],
  userFacts: UserFactsMap
): FieldMappingCandidate[] {
  const units = groupInspectableFields(fields);
  const candidates: FieldMappingCandidate[] = [];

  for (const unit of units) {
    const field = unit.representative;
    const { key, confidence, question } = inferCanonicalKey(field);
    const explanation = explainFormFieldDescriptor(field);

    let fact: ProvidedUserFact | undefined = userFacts[key];
    // For dynamic radio groups or renamed labels, also check direct label key
    const labelKey = `field_${field.label.replace(/\s*\*\s*$/, '').trim().replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()}`;
    if (!fact && userFacts[labelKey]) {
      fact = userFacts[labelKey];
    }

    // Confidence threshold: NEVER guess or fill if mapping confidence < 0.75 or no verified user fact exists
    const highConfidence = confidence >= 0.75;
    const hasFact = Boolean(fact && fact.value !== '');

    // Checkboxes & radios with an existing user answer are mapped; unchecked required declarations must ask explicitly!
    const mappedValue = hasFact && highConfidence ? fact!.value : undefined;
    const source = hasFact ? (highConfidence ? fact!.source : 'ambiguous') : 'missing';

    let options: string[] | undefined;
    if (unit.radioGroupElements && unit.radioGroupElements.length > 0) {
      options = unit.radioGroupElements.map((r) => r.label.replace(/\s*\*\s*$/, '').trim());
    } else if (field.options && field.options.length > 0) {
      options = field.options.filter((o) => o.value !== '').map((o) => o.label);
    } else if (field.controlType === 'checkbox') {
      options = ['Yes, I confirm'];
    }

    const needsQuestion = !mappedValue;

    const displayLabel =
      field.controlType === 'radio' && field.groupLabel
        ? field.groupLabel.replace(/\s*\*\s*$/, '').trim()
        : field.label.replace(/\s*\*\s*$/, '').trim();

    candidates.push({
      elementId: field.elementId,
      label: displayLabel,
      controlType: field.controlType,
      category: field.category,
      required: field.required,
      canonicalKey: key,
      confidence,
      mappedValue,
      source,
      needsExplanation: explanation.isUnfamiliar,
      needsQuestion,
      questionText: question,
      formatHint: explanation.formatRule,
      options,
    });
  }

  return candidates;
}

const KNOWN_CANONICAL_KEYS = CANONICAL_RULES.map((r) => r.key);

export async function mapFieldsWithOptionalGemini(params: {
  fields: BrowserElementDescriptor[];
  userFacts: UserFactsMap;
  providerId: LLMProviderId;
  modelId: string;
  signal?: AbortSignal;
}): Promise<FieldMappingCandidate[]> {
  const candidates = mapFormFieldsToAvailableInfo(params.fields, params.userFacts);
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  const canUseGemini =
    params.providerId === 'gemini' && Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');

  const unresolvedUnknown = candidates.filter(
    (c) => c.needsQuestion && c.confidence < 0.75 && !c.controlType.includes('checkbox')
  );
  if (!canUseGemini || unresolvedUnknown.length === 0) {
    return candidates;
  }

  // Only send field labels/types + available canonical key names (never user PII values)
  const availableUserKeys = Object.keys(params.userFacts).filter((k) =>
    KNOWN_CANONICAL_KEYS.includes(k)
  );
  if (availableUserKeys.length === 0) {
    return candidates;
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const schema = {
      type: 'object',
      properties: {
        mappings: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              elementId: { type: 'string' },
              canonicalKey: { type: 'string' },
              confidence: { type: 'number' },
              plainQuestion: { type: 'string' },
            },
            required: ['elementId', 'canonicalKey', 'confidence'],
          },
        },
      },
      required: ['mappings'],
    };

    const payload = unresolvedUnknown.map((c) => ({
      elementId: c.elementId,
      label: c.label,
      controlType: c.controlType,
      options: c.options?.slice(0, 6),
    }));

    const call = ai.interactions.create({
      model: params.modelId || 'gemini-4-hydrogen',
      input:
        `Known user profile keys: ${JSON.stringify(availableUserKeys)}\n` +
        `Form fields to classify: ${JSON.stringify(payload)}\n` +
        `Map a field ONLY if confident >= 0.75. Never invent values.`,
      system_instruction:
        'Classify unknown HTML form labels to known semantic keys cleanly. Return valid JSON only.',
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      } as never,
    });

    const resp = (await Promise.race([
      call,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Gemini field mapper timeout')), 8000)
      ),
    ])) as { outputs?: Array<{ type?: string; text?: string }> };

    if (params.signal?.aborted) return candidates;
    const text = resp.outputs?.find((o) => o.type === 'text' && typeof o.text === 'string')?.text;
    if (!text) return candidates;

    const parsed = JSON.parse(text) as {
      mappings?: Array<{
        elementId?: string;
        canonicalKey?: string;
        confidence?: number;
        plainQuestion?: string;
      }>;
    };

    for (const m of parsed.mappings ?? []) {
      const target = candidates.find((c) => c.elementId === m.elementId);
      if (!target) continue;
      if (
        typeof m.canonicalKey === 'string' &&
        typeof m.confidence === 'number' &&
        m.confidence >= 0.75 &&
        params.userFacts[m.canonicalKey]
      ) {
        target.canonicalKey = m.canonicalKey;
        target.confidence = m.confidence;
        target.mappedValue = params.userFacts[m.canonicalKey].value;
        target.source = params.userFacts[m.canonicalKey].source;
        target.needsQuestion = false;
      }
      if (typeof m.plainQuestion === 'string' && m.plainQuestion.trim()) {
        target.questionText = m.plainQuestion.trim();
      }
    }
  } catch {
    // Clean deterministic fallback — never block form workflow on AI mapper error
  }

  return candidates;
}
