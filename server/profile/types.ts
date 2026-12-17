export type ProfileCategory = 'identity' | 'academic' | 'contact' | 'financial' | 'custom';

export interface ProfileFieldDefinition {
  key: string;
  label: string;
  category: ProfileCategory;
  sensitive: boolean;
  placeholder: string;
  helpText: string;
}

export interface EncryptedBlob {
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface StoredProfileRecord {
  key: string;
  label: string;
  category: ProfileCategory;
  sensitive: boolean;
  encrypted: boolean;
  plainValue?: string;
  encryptedPayload?: EncryptedBlob;
  source: 'manual' | 'task_confirmed';
  updatedAt: string;
}

export interface PublicProfileField {
  key: string;
  label: string;
  category: ProfileCategory;
  sensitive: boolean;
  encrypted: boolean;
  maskedValue: string;
  value?: string;
  source: 'manual' | 'task_confirmed';
  updatedAt: string;
}

export interface ProfileSummary {
  fieldCount: number;
  sensitiveEncryptedCount: number;
  encryptionAlgorithm: 'AES-256-GCM';
  catalog: ProfileFieldDefinition[];
  fields: PublicProfileField[];
}

export interface ProfileFactForTask {
  key: string;
  label: string;
  value: string;
  sensitive: boolean;
}
