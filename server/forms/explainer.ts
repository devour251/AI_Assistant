import type { BrowserElementDescriptor } from '../browser/types.ts';

export interface FieldExplanationResult {
  term: string;
  explanation: string;
  formatRule?: string;
  example?: string;
  isUnfamiliar: boolean;
}

interface GlossaryRule {
  pattern: RegExp;
  term: string;
  explanation: string;
  example: string;
  formatRule?: string;
}

const UNFAMILIAR_GLOSSARY: GlossaryRule[] = [
  {
    pattern: /\bapaar\b/i,
    term: 'APAAR ID',
    explanation:
      'Your 12-digit "One Nation, One Student ID" number issued through your school/college or DigiLocker for academic records.',
    formatRule: 'Must be exactly 12 digits (numbers only, no spaces).',
    example: '123456789012',
  },
  {
    pattern: /\bdomicile\b/i,
    term: 'Domicile Status',
    explanation:
      'Indicates whether your permanent home residence is inside this state (usually for 5 or more years) or in another state.',
    example: 'Select "State Resident" if your family permanently lives in the same state.',
  },
  {
    pattern: /\bifsc\b/i,
    term: 'Bank IFSC Code',
    explanation:
      'An 11-character routing code printed on your bank passbook or cheque book that identifies your exact bank and branch for transfers.',
    formatRule: '11 characters: 4 letters (bank), the digit 0, then 6 branch letters/digits.',
    example: 'SBIN0001234',
  },
  {
    pattern: /\bbonafide\b/i,
    term: 'Bonafide Certificate Reference',
    explanation:
      'The reference number printed on the official enrollment letter issued by your college office confirming you are a current student.',
    example: 'BON-2026-104 (leave blank if your college has not issued one yet)',
  },
  {
    pattern: /\bboarding\s*zone\b/i,
    term: 'Boarding Zone',
    explanation:
      'The campus gate or bus stop area nearest to your hostel or home where you usually get on the bus.',
    example: 'Zone B - East Hostel',
  },
  {
    pattern: /\bincome\s*bracket\b/i,
    term: 'Annual Family Income Bracket',
    explanation:
      'The total combined yearly income range of your parents or guardians, used to determine scholarship eligibility.',
    example: 'Below 2.5 Lakh',
  },
];

export function describePatternRule(field: {
  controlType?: string;
  pattern?: string;
  maxLength?: number;
  ariaDescription?: string;
  placeholder?: string;
}): string | undefined {
  const parts: string[] = [];

  if (field.controlType === 'date') {
    parts.push('Enter a calendar date in YYYY-MM-DD format (for example, 2004-08-15).');
  } else if (field.controlType === 'email') {
    parts.push('Enter a valid email address with @ and a domain (for example, name@college.edu).');
  }

  if (field.pattern) {
    if (field.pattern === '[0-9]{10}') {
      parts.push('Must be exactly 10 digits with no spaces or country code (e.g., 9876543210).');
    } else if (field.pattern === '[0-9]{12}') {
      parts.push('Must be exactly 12 numeric digits with no spaces.');
    } else if (/A-Za-z.*4.*0.*6/i.test(field.pattern)) {
      parts.push('11 characters: 4 letters, the digit 0, then 6 letters or numbers (e.g., SBIN0001234).');
    } else {
      parts.push(`Must follow the required pattern${field.placeholder ? ` (${field.placeholder})` : ''}.`);
    }
  } else if (field.maxLength && field.maxLength > 0 && field.maxLength <= 40) {
    parts.push(`Maximum length: ${field.maxLength} characters.`);
  }

  if (field.ariaDescription && field.ariaDescription.trim()) {
    parts.push(field.ariaDescription.trim());
  }

  return parts.length > 0 ? parts.join(' ') : undefined;
}

export function explainFormFieldDescriptor(
  field: Pick<
    BrowserElementDescriptor,
    'label' | 'controlType' | 'required' | 'pattern' | 'maxLength' | 'ariaDescription' | 'placeholder' | 'options'
  >
): FieldExplanationResult {
  const cleanLabel = field.label.replace(/\s*\*\s*$/, '').trim();
  const formatRule = describePatternRule(field);

  for (const entry of UNFAMILIAR_GLOSSARY) {
    if (entry.pattern.test(`${cleanLabel} ${field.ariaDescription ?? ''}`)) {
      return {
        term: cleanLabel || entry.term,
        explanation: entry.explanation,
        formatRule: entry.formatRule ?? formatRule,
        example: entry.example,
        isUnfamiliar: true,
      };
    }
  }

  const reqNote = field.required ? 'This field is required before moving forward.' : 'This field is optional.';
  const optionNote =
    field.options && field.options.length > 0
      ? ` Available choices: ${field.options.filter((o) => o.value !== '').map((o) => o.label).join(', ')}.`
      : '';

  return {
    term: cleanLabel || 'Form Field',
    explanation: `${cleanLabel} asks for your information on this form. ${reqNote}${optionNote}`,
    formatRule,
    example: field.placeholder || undefined,
    isUnfamiliar: false,
  };
}
