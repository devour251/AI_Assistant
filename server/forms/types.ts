export type ValueProvenance =
  | 'user_profile'
  | 'user_message'
  | 'user_answer'
  | 'missing'
  | 'ambiguous';

export interface ProvidedUserFact {
  value: string;
  source: Exclude<ValueProvenance, 'missing' | 'ambiguous'>;
}

export type UserFactsMap = Record<string, ProvidedUserFact>;

export interface FieldMappingCandidate {
  elementId: string;
  label: string;
  controlType: string;
  category: string;
  required: boolean;
  canonicalKey: string;
  confidence: number;
  mappedValue?: string;
  source: ValueProvenance;
  needsExplanation: boolean;
  needsQuestion: boolean;
  questionText: string;
  formatHint?: string;
  options?: string[];
}

export interface ReviewFieldItem {
  id: string;
  elementId: string;
  label: string;
  controlType: string;
  value: string;
  source: Exclude<ValueProvenance, 'missing' | 'ambiguous'> | 'verified_dom';
  pageUrl: string;
  pageTitle: string;
  verified: boolean;
  editableLive: boolean;
}

export interface ApplicationReviewSummary {
  portalName: string;
  portalUrl: string;
  submitButtonLabel: string;
  submitButtonElementId?: string;
  items: ReviewFieldItem[];
  validationPassed: boolean;
  validationIssues: string[];
  createdAt: string;
}

export interface SupportedPortalEntry {
  id: string;
  name: string;
  description: string;
  path: string;
  aliases: string[];
}
