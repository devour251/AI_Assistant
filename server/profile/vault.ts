import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  EncryptedBlob,
  ProfileCategory,
  ProfileFactForTask,
  ProfileFieldDefinition,
  ProfileSummary,
  PublicProfileField,
  StoredProfileRecord,
} from './types.ts';

export const PROFILE_FIELD_CATALOG: ProfileFieldDefinition[] = [
  {
    key: 'fullName',
    label: 'Full Name',
    category: 'identity',
    sensitive: false,
    placeholder: 'e.g., Aarav Sharma',
    helpText: 'Legal full name as printed on your official ID card.',
  },
  {
    key: 'dob',
    label: 'Date of Birth',
    category: 'identity',
    sensitive: true,
    placeholder: 'YYYY-MM-DD (e.g., 2004-08-15)',
    helpText: 'Encrypted at rest using AES-256-GCM.',
  },
  {
    key: 'email',
    label: 'Email Address',
    category: 'contact',
    sensitive: false,
    placeholder: 'e.g., name@college.edu',
    helpText: 'Primary email for application confirmations.',
  },
  {
    key: 'phone',
    label: 'Phone Number',
    category: 'contact',
    sensitive: true,
    placeholder: '10-digit mobile number',
    helpText: 'Encrypted at rest using AES-256-GCM.',
  },
  {
    key: 'address',
    label: 'Residential Address',
    category: 'contact',
    sensitive: true,
    placeholder: 'House/Hostel number, street, city',
    helpText: 'Encrypted at rest using AES-256-GCM.',
  },
  {
    key: 'collegeName',
    label: 'College / Institution',
    category: 'academic',
    sensitive: false,
    placeholder: 'e.g., ABC College',
    helpText: 'Full name of your college, university, or institute.',
  },
  {
    key: 'courseName',
    label: 'Course / Program',
    category: 'academic',
    sensitive: false,
    placeholder: 'e.g., B.Sc Computer Science',
    helpText: 'Current enrolled degree, branch, or diploma.',
  },
  {
    key: 'apaarId',
    label: 'APAAR ID (12-digit)',
    category: 'academic',
    sensitive: true,
    placeholder: '12-digit academic ID',
    helpText: 'Student academic registry ID — encrypted at rest.',
  },
  {
    key: 'domicileStatus',
    label: 'Domicile Status',
    category: 'identity',
    sensitive: false,
    placeholder: 'e.g., State Resident',
    helpText: 'Eligibility category required by state portals.',
  },
  {
    key: 'incomeBracket',
    label: 'Annual Family Income Bracket',
    category: 'financial',
    sensitive: true,
    placeholder: 'e.g., Below 2.5 Lakhs',
    helpText: 'Encrypted at rest using AES-256-GCM.',
  },
  {
    key: 'accountHolderName',
    label: 'Bank Account Holder Name',
    category: 'financial',
    sensitive: false,
    placeholder: 'Name printed on bank passbook',
    helpText: 'Used for scholarship direct benefit transfer forms.',
  },
  {
    key: 'ifscCode',
    label: 'Bank IFSC Code',
    category: 'financial',
    sensitive: true,
    placeholder: '11-character code (e.g., SBIN0001234)',
    helpText: 'Branch routing code — encrypted at rest.',
  },
];

const CATALOG_BY_KEY = new Map(PROFILE_FIELD_CATALOG.map((d) => [d.key, d]));

const FORBIDDEN_SECRET_RE =
  /\b(password|passcode|passphrase|pin|otp|one[-_\s]?time|cvv|cvc|security[_\s]?answer|secret|api[_\s]?key|access[_\s]?token|refresh[_\s]?token|private[_\s]?key)\b/i;

export class ProfileValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ProfileValidationError';
    this.statusCode = statusCode;
  }
}

export function isForbiddenProfileSecret(keyOrLabel: string): boolean {
  const normalized = keyOrLabel
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  return FORBIDDEN_SECRET_RE.test(normalized) || FORBIDDEN_SECRET_RE.test(keyOrLabel);
}

export function maskSensitiveValue(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 4) return '•'.repeat(trimmed.length);
  return `${'•'.repeat(Math.min(8, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

interface VaultFilePayload {
  version: 1;
  updatedAt: string;
  records: Record<string, StoredProfileRecord>;
}

export class EncryptedProfileVault {
  private readonly dataDir: string;
  private readonly vaultPath: string;
  private readonly keyPath: string;
  private cachedKey: Buffer | null = null;

  constructor(dataDir = path.resolve(process.cwd(), '.assistant_preview_data')) {
    this.dataDir = path.resolve(dataDir);
    this.vaultPath = path.join(this.dataDir, 'profile_vault.json');
    this.keyPath = path.join(this.dataDir, '.profile_vault.key');
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    }
  }

  private getEncryptionKey(): Buffer {
    if (this.cachedKey) return this.cachedKey;
    const envSecret = (process.env.ASSISTANT_PROFILE_KEY ?? '').trim();
    if (envSecret) {
      this.cachedKey = crypto.createHash('sha256').update(envSecret, 'utf8').digest();
      return this.cachedKey;
    }

    this.ensureDir();
    if (fs.existsSync(this.keyPath)) {
      const hex = fs.readFileSync(this.keyPath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        this.cachedKey = Buffer.from(hex, 'hex');
        return this.cachedKey;
      }
    }

    const generated = crypto.randomBytes(32);
    fs.writeFileSync(this.keyPath, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(this.keyPath, 0o600);
    } catch {
      // Ignore chmod errors on filesystems without POSIX permissions
    }
    this.cachedKey = generated;
    return generated;
  }

  private encryptValue(keyName: string, plaintext: string): EncryptedBlob {
    const key = this.getEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(keyName, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      alg: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: encrypted.toString('base64'),
    };
  }

  private decryptValue(keyName: string, blob: EncryptedBlob): string {
    const key = this.getEncryptionKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(blob.iv, 'base64')
    );
    decipher.setAAD(Buffer.from(keyName, 'utf8'));
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(blob.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  private readVault(): VaultFilePayload {
    try {
      if (fs.existsSync(this.vaultPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.vaultPath, 'utf8')) as Partial<VaultFilePayload>;
        if (parsed && parsed.records && typeof parsed.records === 'object') {
          return {
            version: 1,
            updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
            records: parsed.records,
          };
        }
      }
    } catch {
      // Recover safely if vault file was corrupted or partial
    }
    return { version: 1, updatedAt: new Date().toISOString(), records: {} };
  }

  private writeVault(payload: VaultFilePayload): void {
    this.ensureDir();
    const tmpPath = `${this.vaultPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpPath, this.vaultPath);
  }

  private sanitizeKey(rawKey: string): string {
    const clean = rawKey.trim().replace(/[^a-zA-Z0-9_]/g, '');
    if (!clean || clean.length > 64) {
      throw new ProfileValidationError(
        'Profile field key must be 1 to 64 alphanumeric or underscore characters.'
      );
    }
    return clean;
  }

  private resolveFieldValue(record: StoredProfileRecord): string {
    if (record.encrypted && record.encryptedPayload) {
      return this.decryptValue(record.key, record.encryptedPayload);
    }
    return record.plainValue ?? '';
  }

  upsertFields(
    entries: Array<{
      key: string;
      value: string;
      label?: string;
      category?: ProfileCategory;
      sensitive?: boolean;
    }>,
    source: 'manual' | 'task_confirmed' = 'manual'
  ): ProfileSummary {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new ProfileValidationError('At least one profile field is required.');
    }

    const vault = this.readVault();
    const now = new Date().toISOString();

    for (const entry of entries) {
      const key = this.sanitizeKey(String(entry.key ?? ''));
      const catalogDef = CATALOG_BY_KEY.get(key);
      const label = (entry.label ?? catalogDef?.label ?? key).trim().slice(0, 80);

      if (isForbiddenProfileSecret(key) || isForbiddenProfileSecret(label)) {
        throw new ProfileValidationError(
          `Security policy prohibits storing passwords, OTPs, PINs, or secrets ("${label}") in the user profile.`
        );
      }

      const rawValue = typeof entry.value === 'string' ? entry.value.trim() : '';
      if (!rawValue) {
        delete vault.records[key];
        continue;
      }
      if (rawValue.length > 400) {
        throw new ProfileValidationError(`Value for "${label}" cannot exceed 400 characters.`);
      }

      const category: ProfileCategory =
        entry.category ?? catalogDef?.category ?? 'custom';
      const sensitive =
        typeof entry.sensitive === 'boolean'
          ? entry.sensitive
          : (catalogDef?.sensitive ?? true);

      if (sensitive) {
        vault.records[key] = {
          key,
          label,
          category,
          sensitive: true,
          encrypted: true,
          encryptedPayload: this.encryptValue(key, rawValue),
          source,
          updatedAt: now,
        };
      } else {
        vault.records[key] = {
          key,
          label,
          category,
          sensitive: false,
          encrypted: false,
          plainValue: rawValue,
          source,
          updatedAt: now,
        };
      }
    }

    vault.updatedAt = now;
    this.writeVault(vault);
    return this.getSummary({ revealSensitive: false });
  }

  updateField(
    key: string,
    value: string,
    options?: { label?: string; category?: ProfileCategory; sensitive?: boolean; source?: 'manual' | 'task_confirmed' }
  ): ProfileSummary {
    return this.upsertFields(
      [
        {
          key,
          value,
          label: options?.label,
          category: options?.category,
          sensitive: options?.sensitive,
        },
      ],
      options?.source ?? 'manual'
    );
  }

  deleteField(key: string): boolean {
    const cleanKey = this.sanitizeKey(key);
    const vault = this.readVault();
    if (!(cleanKey in vault.records)) {
      return false;
    }
    delete vault.records[cleanKey];
    vault.updatedAt = new Date().toISOString();
    this.writeVault(vault);
    return true;
  }

  clearAll(): void {
    const vault: VaultFilePayload = {
      version: 1,
      updatedAt: new Date().toISOString(),
      records: {},
    };
    this.writeVault(vault);
  }

  getSummary(options?: { revealSensitive?: boolean }): ProfileSummary {
    const reveal = options?.revealSensitive === true;
    const vault = this.readVault();
    const fields: PublicProfileField[] = [];
    let sensitiveEncryptedCount = 0;

    for (const record of Object.values(vault.records)) {
      if (isForbiddenProfileSecret(record.key) || isForbiddenProfileSecret(record.label)) {
        continue;
      }
      if (record.sensitive && record.encrypted) {
        sensitiveEncryptedCount += 1;
      }
      let decrypted = '';
      try {
        decrypted = this.resolveFieldValue(record);
      } catch {
        continue;
      }
      const maskedValue = record.sensitive ? maskSensitiveValue(decrypted) : decrypted;
      fields.push({
        key: record.key,
        label: record.label,
        category: record.category,
        sensitive: record.sensitive,
        encrypted: record.encrypted,
        maskedValue,
        value: !record.sensitive || reveal ? decrypted : undefined,
        source: record.source,
        updatedAt: record.updatedAt,
      });
    }

    fields.sort((a, b) => a.label.localeCompare(b.label));

    return {
      fieldCount: fields.length,
      sensitiveEncryptedCount,
      encryptionAlgorithm: 'AES-256-GCM',
      catalog: PROFILE_FIELD_CATALOG,
      fields,
    };
  }

  hasSavedFields(): boolean {
    const vault = this.readVault();
    return Object.keys(vault.records).length > 0;
  }

  /**
   * Returns ONLY human labels (no values) for building permission prompts
   * before asking the user whether to reuse saved profile details.
   */
  describeStoredLabels(): string[] {
    const vault = this.readVault();
    return Object.values(vault.records)
      .filter((r) => !isForbiddenProfileSecret(r.key) && !isForbiddenProfileSecret(r.label))
      .map((r) => r.label);
  }

  /**
   * Decrypts approved saved profile facts for form automation ONLY after
   * explicit user permission has been verified by SafetyPolicyEngine.
   */
  exportApprovedTaskFacts(): Record<string, ProfileFactForTask> {
    const vault = this.readVault();
    const out: Record<string, ProfileFactForTask> = {};
    for (const record of Object.values(vault.records)) {
      if (isForbiddenProfileSecret(record.key) || isForbiddenProfileSecret(record.label)) {
        continue;
      }
      try {
        const value = this.resolveFieldValue(record);
        if (value.trim()) {
          out[record.key] = {
            key: record.key,
            label: record.label,
            value: value.trim(),
            sensitive: record.sensitive,
          };
        }
      } catch {
        // Skip unreadable record safely
      }
    }
    return out;
  }
}
