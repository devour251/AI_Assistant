import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { StoredDocumentRecord } from './types.ts';

const ALLOWED_EXTENSIONS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'txt']);
const MAX_VAULT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB hard upper cap

const EXTENSION_MIME_MAP: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  txt: 'text/plain',
};

export class DocumentValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'DocumentValidationError';
    this.statusCode = statusCode;
  }
}

function sanitizeBaseFilename(rawName: string): string {
  const base = path.basename(rawName.trim());
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new DocumentValidationError('Invalid file name.');
  }
  return cleaned.slice(0, 120);
}

function checkMagicBytes(ext: string, buffer: Buffer): boolean {
  if (ext === 'png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (ext === 'jpg' || ext === 'jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (ext === 'pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (ext === 'txt') {
    // Reject binary null bytes in plain text uploads
    return !buffer.includes(0x00);
  }
  return false;
}

interface DocumentIndexPayload {
  version: 1;
  documents: StoredDocumentRecord[];
}

export class RestrictedDocumentVault {
  private readonly dataDir: string;
  private readonly docsDir: string;
  private readonly indexPath: string;

  constructor(dataDir = path.resolve(process.cwd(), '.assistant_preview_data')) {
    this.dataDir = path.resolve(dataDir);
    this.docsDir = path.join(this.dataDir, 'vault_docs');
    this.indexPath = path.join(this.dataDir, 'documents_vault.json');
  }

  private ensureDirs(): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    }
    if (!fs.existsSync(this.docsDir)) {
      fs.mkdirSync(this.docsDir, { recursive: true, mode: 0o700 });
    }
  }

  private resolveConfinedPath(safeFileName: string): string {
    const clean = sanitizeBaseFilename(safeFileName);
    this.ensureDirs();
    const realDocsDir = fs.realpathSync(this.docsDir);
    const resolved = path.resolve(realDocsDir, clean);
    if (!resolved.startsWith(realDocsDir + path.sep)) {
      throw new DocumentValidationError('Blocked path traversal attempt outside document vault.', 403);
    }
    if (fs.existsSync(resolved)) {
      const stat = fs.lstatSync(resolved);
      if (stat.isSymbolicLink() || !fs.realpathSync(resolved).startsWith(realDocsDir + path.sep)) {
        throw new DocumentValidationError('Blocked symbolic link escape outside document vault.', 403);
      }
    }
    return resolved;
  }

  private readIndex(): DocumentIndexPayload {
    try {
      if (fs.existsSync(this.indexPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.indexPath, 'utf8')) as Partial<DocumentIndexPayload>;
        if (parsed && Array.isArray(parsed.documents)) {
          return { version: 1, documents: parsed.documents };
        }
      }
    } catch {
      // Recover cleanly
    }
    return { version: 1, documents: [] };
  }

  private writeIndex(payload: DocumentIndexPayload): void {
    this.ensureDirs();
    const tmpPath = `${this.indexPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpPath, this.indexPath);
  }

  /**
   * Accepts ONLY manually selected file bytes submitted by the user UI/API.
   * Never reads arbitrary paths from disk.
   */
  selectDocument(params: {
    fileName: string;
    contentBase64: string;
    mimeType?: string;
    requirementId?: string;
    maxSizeBytes?: number;
    acceptedFormats?: string[];
  }): StoredDocumentRecord {
    const cleanOriginalName = sanitizeBaseFilename(params.fileName);
    const ext = path.extname(cleanOriginalName).slice(1).toLowerCase();

    if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
      throw new DocumentValidationError(
        `Unsupported file format ".${ext || 'unknown'}". Allowed formats: .pdf, .jpg, .jpeg, .png, .txt.`
      );
    }

    if (params.acceptedFormats && params.acceptedFormats.length > 0) {
      const normalizedAllowed = params.acceptedFormats.map((f) => f.toLowerCase());
      if (!normalizedAllowed.includes(ext)) {
        throw new DocumentValidationError(
          `File "${cleanOriginalName}" (.${ext}) does not match accepted formats for this requirement (${normalizedAllowed.map((f) => `.${f}`).join(', ')}).`
        );
      }
    }

    if (typeof params.contentBase64 !== 'string' || !params.contentBase64.trim()) {
      throw new DocumentValidationError('File content cannot be empty.');
    }

    const strippedB64 = params.contentBase64
      .replace(/^data:[^;]+;base64,/, '')
      .replace(/\s+/g, '');
    if (
      !strippedB64 ||
      strippedB64.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(strippedB64)
    ) {
      throw new DocumentValidationError('Invalid base64-encoded file content.');
    }
    const buffer = Buffer.from(strippedB64, 'base64');

    if (buffer.length === 0) {
      throw new DocumentValidationError('Selected file is empty (0 bytes).');
    }

    const maxBytes = Math.min(
      MAX_VAULT_FILE_BYTES,
      typeof params.maxSizeBytes === 'number' && params.maxSizeBytes > 0
        ? params.maxSizeBytes
        : MAX_VAULT_FILE_BYTES
    );

    if (buffer.length > maxBytes) {
      const mbLimit = (maxBytes / (1024 * 1024)).toFixed(1);
      throw new DocumentValidationError(
        `File "${cleanOriginalName}" is too large (${buffer.length} bytes). Maximum allowed size is ${mbLimit} MB (${maxBytes} bytes).`
      );
    }

    if (!checkMagicBytes(ext, buffer)) {
      throw new DocumentValidationError(
        `File "${cleanOriginalName}" failed basic file signature validation for .${ext.toUpperCase()}. Please select a genuine, uncorrupted file.`
      );
    }

    this.ensureDirs();
    const docId = crypto.randomUUID();
    const safeFileName = `${docId}_${cleanOriginalName}`;
    const confinedPath = this.resolveConfinedPath(safeFileName);
    fs.writeFileSync(confinedPath, buffer, { mode: 0o600 });

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const record: StoredDocumentRecord = {
      id: docId,
      requirementId: params.requirementId?.trim() || undefined,
      originalName: cleanOriginalName,
      safeFileName,
      extension: ext,
      mimeType: EXTENSION_MIME_MAP[ext] || params.mimeType || 'application/octet-stream',
      sizeBytes: buffer.length,
      sha256,
      accepted: true,
      ocrStatus: 'none',
      uploadedAt: new Date().toISOString(),
    };

    const index = this.readIndex();
    // Replace prior document linked to the same requirementId cleanly
    if (record.requirementId) {
      const existingSameReq = index.documents.filter((d) => d.requirementId === record.requirementId);
      for (const old of existingSameReq) {
        try {
          const oldPath = this.resolveConfinedPath(old.safeFileName);
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        } catch {
          // Ignore missing file cleanup
        }
      }
      index.documents = index.documents.filter((d) => d.requirementId !== record.requirementId);
    }

    index.documents.push(record);
    this.writeIndex(index);
    return record;
  }

  listDocuments(): StoredDocumentRecord[] {
    return this.readIndex().documents;
  }

  getDocument(id: string): StoredDocumentRecord | null {
    return this.readIndex().documents.find((d) => d.id === id) ?? null;
  }

  getConfinedFilePath(id: string): string | null {
    const rec = this.getDocument(id);
    if (!rec) return null;
    const target = this.resolveConfinedPath(rec.safeFileName);
    if (!fs.existsSync(target)) return null;
    return target;
  }

  updateDocumentOcr(
    id: string,
    patch: {
      ocrStatus: StoredDocumentRecord['ocrStatus'];
      ocrExtractedFields?: Record<string, { value: string; label: string }>;
      ocrSummary?: string;
    }
  ): StoredDocumentRecord | null {
    const index = this.readIndex();
    const doc = index.documents.find((d) => d.id === id);
    if (!doc) return null;
    doc.ocrStatus = patch.ocrStatus;
    doc.ocrExtractedFields = patch.ocrExtractedFields;
    doc.ocrSummary = patch.ocrSummary;
    this.writeIndex(index);
    return doc;
  }

  deleteDocument(id: string): boolean {
    const index = this.readIndex();
    const target = index.documents.find((d) => d.id === id);
    if (!target) return false;
    try {
      const resolved = this.resolveConfinedPath(target.safeFileName);
      if (fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    } catch {
      // Ignore unlink error
    }
    index.documents = index.documents.filter((d) => d.id !== id);
    this.writeIndex(index);
    return true;
  }
}
