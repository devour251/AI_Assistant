export type DocumentStatus = 'missing' | 'selected' | 'invalid' | 'verified';

export interface DocumentRequirement {
  id: string;
  portalId: string;
  name: string;
  required: boolean;
  explanation: string;
  acceptedFormats: string[];
  maxSizeBytes: number;
  maxSizeLabel: string;
  elementId?: string;
  status: DocumentStatus;
  selectedDocumentId?: string;
  selectedFileName?: string;
  validationMessage?: string;
}

export interface StoredDocumentRecord {
  id: string;
  requirementId?: string;
  originalName: string;
  safeFileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  accepted: boolean;
  validationError?: string;
  ocrStatus: 'none' | 'extracted' | 'failed';
  ocrExtractedFields?: Record<string, { value: string; label: string }>;
  ocrSummary?: string;
  uploadedAt: string;
}
