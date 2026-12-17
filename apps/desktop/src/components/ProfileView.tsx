import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  Lock,
  Plus,
  ScanText,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAssistantStore } from '../store/assistantStore';
import type { DocumentRequirement, ProfileCategory, ProfileFieldDefinition } from '../types/assistant';

const PORTAL_TABS: Array<{ id: string; label: string }> = [
  { id: 'student-bus-pass', label: 'Bus Pass' },
  { id: 'merit-scholarship', label: 'Scholarship' },
  { id: 'city-library', label: 'Library' },
];

const CATEGORY_LABELS: Record<ProfileCategory, string> = {
  identity: 'Identity',
  academic: 'Academic',
  contact: 'Contact',
  financial: 'Financial',
  custom: 'Custom',
};

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const ProfileView: React.FC = () => {
  const profileSummary = useAssistantStore((s) => s.profileSummary);
  const documents = useAssistantStore((s) => s.documents);
  const requirementsByPortal = useAssistantStore((s) => s.requirementsByPortal);
  const profileRevealSensitive = useAssistantStore((s) => s.profileRevealSensitive);
  const profileActionPending = useAssistantStore((s) => s.profileActionPending);
  const ocrPendingDocId = useAssistantStore((s) => s.ocrPendingDocId);
  const lastOcrPreview = useAssistantStore((s) => s.lastOcrPreview);

  const toggleRevealSensitive = useAssistantStore((s) => s.toggleRevealSensitive);
  const saveProfileFields = useAssistantStore((s) => s.saveProfileFields);
  const deleteProfileField = useAssistantStore((s) => s.deleteProfileField);
  const clearProfile = useAssistantStore((s) => s.clearProfile);
  const selectDocumentFile = useAssistantStore((s) => s.selectDocumentFile);
  const requestDocumentOcr = useAssistantStore((s) => s.requestDocumentOcr);
  const clearOcrPreview = useAssistantStore((s) => s.clearOcrPreview);
  const saveOcrFieldsToProfile = useAssistantStore((s) => s.saveOcrFieldsToProfile);
  const deleteDocumentFile = useAssistantStore((s) => s.deleteDocumentFile);

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [confirmClearProfile, setConfirmClearProfile] = useState(false);

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customLabel, setCustomLabel] = useState('');
  const [customValue, setCustomValue] = useState('');
  const [customCategory, setCustomCategory] = useState<ProfileCategory>('custom');
  const [customSensitive, setCustomSensitive] = useState(false);

  const [selectedPortal, setSelectedPortal] = useState('student-bus-pass');
  const [pendingOcrDocId, setPendingOcrDocId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [activeUploadReq, setActiveUploadReq] = useState<DocumentRequirement | null>(null);

  const savedMap = useMemo(() => {
    const map = new Map<string, NonNullable<typeof profileSummary>['fields'][number]>();
    for (const f of profileSummary?.fields ?? []) {
      map.set(f.key, f);
    }
    return map;
  }, [profileSummary]);

  const customFields = useMemo(() => {
    const catalogKeys = new Set((profileSummary?.catalog ?? []).map((c) => c.key));
    return (profileSummary?.fields ?? []).filter((f) => !catalogKeys.has(f.key));
  }, [profileSummary]);

  const portalRequirements = requirementsByPortal[selectedPortal] ?? [];

  const handleStartEdit = (key: string, currentValue?: string) => {
    setEditingKey(key);
    setEditValue(currentValue ?? '');
    setStatusNotice(null);
  };

  const handleSaveField = async (
    def: Pick<ProfileFieldDefinition, 'key' | 'label' | 'category' | 'sensitive'>
  ) => {
    const trimmed = editValue.trim();
    if (!trimmed) return;
    const ok = await saveProfileFields(
      [
        {
          key: def.key,
          value: trimmed,
          label: def.label,
          category: def.category,
          sensitive: def.sensitive,
        },
      ],
      'manual'
    );
    if (ok) {
      setEditingKey(null);
      setEditValue('');
      setStatusNotice(`Saved "${def.label}" locally.`);
    }
  };

  const handleAddCustomField = async (e: React.FormEvent) => {
    e.preventDefault();
    const lbl = customLabel.trim();
    const val = customValue.trim();
    if (!lbl || !val) return;
    const key = lbl
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const ok = await saveProfileFields(
      [
        {
          key: key || `custom_${Date.now()}`,
          value: val,
          label: lbl,
          category: customCategory,
          sensitive: customSensitive,
        },
      ],
      'manual'
    );
    if (ok) {
      setCustomLabel('');
      setCustomValue('');
      setCustomSensitive(false);
      setShowCustomForm(false);
      setStatusNotice(`Added "${lbl}" to your encrypted profile.`);
    }
  };

  const triggerFilePicker = (req: DocumentRequirement) => {
    setActiveUploadReq(req);
    setStatusNotice(null);
    if (fileInputRef.current) {
      fileInputRef.current.accept = req.acceptedFormats.map((ext) => `.${ext}`).join(',');
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const req = activeUploadReq;
    setActiveUploadReq(null);
    if (!file || !req) return;

    try {
      const contentBase64 = await readFileAsBase64(file);
      const saved = await selectDocumentFile({
        fileName: file.name,
        contentBase64,
        mimeType: file.type || undefined,
        requirementId: req.id,
        maxSizeBytes: req.maxSizeBytes,
        acceptedFormats: req.acceptedFormats,
      });
      if (saved) {
        setStatusNotice(`Verified "${saved.originalName}" for ${req.name}.`);
      }
    } catch {
      // Error surfaced via store.errorMessage
    }
  };

  const pendingOcrDoc = documents.find((d) => d.id === pendingOcrDocId) ?? null;

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-slate-50 dark:bg-slate-950 overflow-y-auto px-4 py-4 space-y-5">
      {/* Hidden manual file picker (user-triggered only) */}
      <input
        ref={fileInputRef}
        type="file"
        aria-label="Select supporting document"
        onChange={(e) => void handleFileChosen(e)}
        className="hidden"
      />

      {statusNotice && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-200">
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{statusNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            aria-label="Dismiss notice"
            className="p-0.5 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/50 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Section 1: Encrypted User Profile Vault */}
      <section aria-label="Encrypted user profile" className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Local User Profile</span>
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {profileSummary?.fieldCount ?? 0} saved ·{' '}
              <span className="font-mono-tabular">
                {profileSummary?.sensitiveEncryptedCount ?? 0} AES-256-GCM encrypted
              </span>
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void toggleRevealSensitive()}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {profileRevealSensitive ? (
                <>
                  <EyeOff className="w-3 h-3" aria-hidden="true" />
                  <span>Mask</span>
                </>
              ) : (
                <>
                  <Eye className="w-3 h-3" aria-hidden="true" />
                  <span>Reveal</span>
                </>
              )}
            </button>
            {(profileSummary?.fieldCount ?? 0) > 0 && !confirmClearProfile && (
              <button
                type="button"
                onClick={() => setConfirmClearProfile(true)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 bg-white dark:bg-slate-900 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                <span>Clear All</span>
              </button>
            )}
          </div>
        </div>

        {confirmClearProfile && (
          <div className="p-3 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 flex items-center justify-between gap-2">
            <span className="text-xs text-red-900 dark:text-red-100">
              Delete all saved profile fields permanently?
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={profileActionPending}
                onClick={() => {
                  void clearProfile().then(() => {
                    setConfirmClearProfile(false);
                    setStatusNotice('Cleared all profile data.');
                  });
                }}
                className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-red-600 text-white hover:bg-red-700 whitespace-nowrap"
              >
                Confirm Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearProfile(false)}
                className="px-2.5 py-1 text-[11px] rounded-md border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-300">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <span>
            Stored locally only. The assistant always asks your permission before reusing profile
            fields in a form. Passwords, PINs, OTPs, and CVVs are never stored.
          </span>
        </div>

        {/* Standard Catalog Fields + Custom Saved Fields */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          {(profileSummary?.catalog ?? []).map((def) => {
            const saved = savedMap.get(def.key);
            const isEditing = editingKey === def.key;
            const displayValue = saved
              ? saved.value ?? saved.maskedValue
              : null;

            return (
              <div key={def.key} className="px-3.5 py-2.5 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-900 dark:text-slate-100">
                      <span className="truncate">{def.label}</span>
                      {def.sensitive && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-mono-tabular text-amber-700 dark:text-amber-300 shrink-0">
                          <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                          <span>Encrypted</span>
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      {CATEGORY_LABELS[def.category]} · {def.helpText}
                    </p>
                  </div>

                  {!isEditing && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handleStartEdit(
                            def.key,
                            saved ? (saved.value ?? (saved.sensitive ? '' : saved.maskedValue)) : ''
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Edit3 className="w-3 h-3" aria-hidden="true" />
                        <span>{saved ? 'Edit' : 'Add'}</span>
                      </button>
                      {saved && (
                        <button
                          type="button"
                          aria-label={`Delete ${def.label}`}
                          disabled={profileActionPending}
                          onClick={() => void deleteProfileField(def.key)}
                          className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:border-red-300"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {isEditing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveField(def);
                    }}
                    className="flex items-center gap-1.5 pt-1"
                  >
                    <input
                      type="text"
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      placeholder={def.placeholder}
                      aria-label={`Value for ${def.label}`}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-blue-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!editValue.trim() || profileActionPending}
                      className="px-2.5 py-1.5 text-[11px] font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white disabled:opacity-40 whitespace-nowrap shrink-0"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingKey(null);
                        setEditValue('');
                      }}
                      className="px-2 py-1.5 text-[11px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0"
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <div className="text-xs font-mono-tabular text-slate-800 dark:text-slate-200 break-words">
                    {displayValue ? (
                      displayValue
                    ) : (
                      <span className="text-slate-400 font-sans italic">Not set</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {customFields.map((field) => {
            const isEditing = editingKey === field.key;
            const displayValue = field.value ?? field.maskedValue;
            return (
              <div key={field.key} className="px-3.5 py-2.5 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-900 dark:text-slate-100">
                      <span className="truncate">{field.label}</span>
                      {field.sensitive && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-mono-tabular text-amber-700 dark:text-amber-300 shrink-0">
                          <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                          <span>Encrypted</span>
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      Custom field · {CATEGORY_LABELS[field.category]}
                    </p>
                  </div>
                  {!isEditing && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handleStartEdit(
                            field.key,
                            field.value ?? (field.sensitive ? '' : field.maskedValue)
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Edit3 className="w-3 h-3" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${field.label}`}
                        disabled={profileActionPending}
                        onClick={() => void deleteProfileField(field.key)}
                        className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:border-red-300"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>

                {isEditing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveField({
                        key: field.key,
                        label: field.label,
                        category: field.category,
                        sensitive: field.sensitive,
                      });
                    }}
                    className="flex items-center gap-1.5 pt-1"
                  >
                    <input
                      type="text"
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-blue-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!editValue.trim() || profileActionPending}
                      className="px-2.5 py-1.5 text-[11px] font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white disabled:opacity-40 whitespace-nowrap shrink-0"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingKey(null);
                        setEditValue('');
                      }}
                      className="px-2 py-1.5 text-[11px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0"
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <div className="text-xs font-mono-tabular text-slate-800 dark:text-slate-200 break-words">
                    {displayValue}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Add Custom Non-Secret Field */}
        {showCustomForm ? (
          <form
            onSubmit={(e) => void handleAddCustomField(e)}
            className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5"
          >
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Add Custom Field
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder="Field label (e.g., Roll Number)"
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
              />
              <select
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value as ProfileCategory)}
                aria-label="Custom field category"
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
              >
                <option value="custom">Custom</option>
                <option value="identity">Identity</option>
                <option value="academic">Academic</option>
                <option value="contact">Contact</option>
                <option value="financial">Financial</option>
              </select>
            </div>
            <input
              type="text"
              value={customValue}
              onChange={(e) => setCustomValue(e.target.value)}
              placeholder="Field value"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
            />
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={customSensitive}
                onChange={(e) => setCustomSensitive(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Encrypt value at rest with AES-256-GCM</span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={!customLabel.trim() || !customValue.trim() || profileActionPending}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white disabled:opacity-40 whitespace-nowrap"
              >
                Save Field
              </button>
              <button
                type="button"
                onClick={() => setShowCustomForm(false)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setShowCustomForm(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-blue-400"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Custom Field</span>
          </button>
        )}
      </section>

      {/* Section 2: Document Checklist & Restricted Manual File Selection */}
      <section aria-label="Document assistance checklist" className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <FileCheck2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Document Checklist</span>
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Only files you pick manually are validated and kept inside the restricted folder.
            </p>
          </div>
        </div>

        {/* Portal selector */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
          {PORTAL_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSelectedPortal(tab.id)}
              className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                selectedPortal === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="space-y-2.5">
          {portalRequirements.map((req) => {
            const linkedDoc = req.selectedDocumentId
              ? documents.find((d) => d.id === req.selectedDocumentId)
              : documents.find((d) => d.requirementId === req.id);

            return (
              <div
                key={req.id}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {req.name}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                      {req.required ? 'Required' : 'Optional'} ·{' '}
                      {req.acceptedFormats.map((f) => `.${f}`).join(', ')} · Max {req.maxSizeLabel}
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${
                      req.status === 'verified'
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : req.status === 'invalid'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {req.status === 'verified'
                      ? 'Verified'
                      : req.status === 'invalid'
                        ? 'Needs Fix'
                        : 'Missing'}
                  </span>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {req.explanation}
                </p>

                {req.validationMessage && (
                  <p className="text-[11px] text-red-600 dark:text-red-400">
                    {req.validationMessage}
                  </p>
                )}

                {linkedDoc && (
                  <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-slate-900 dark:text-slate-100 truncate">
                          {linkedDoc.originalName}
                        </div>
                        <div className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                          {formatSize(linkedDoc.sizeBytes)} · .{linkedDoc.extension.toUpperCase()}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={ocrPendingDocId === linkedDoc.id}
                        onClick={() => setPendingOcrDocId(linkedDoc.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
                      >
                        <ScanText className="w-3 h-3" aria-hidden="true" />
                        <span>{ocrPendingDocId === linkedDoc.id ? 'Scanning...' : 'OCR'}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${linkedDoc.originalName}`}
                        onClick={() => void deleteDocumentFile(linkedDoc.id)}
                        className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={profileActionPending}
                    onClick={() => triggerFilePicker(req)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Upload className="w-3 h-3" aria-hidden="true" />
                    <span>{linkedDoc ? 'Replace File' : 'Select File'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Permission Gate for Optional OCR */}
        {pendingOcrDoc && (
          <div
            role="region"
            aria-label="OCR permission request"
            className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 space-y-2.5"
          >
            <div className="flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-300 mt-0.5 shrink-0" />
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-semibold text-amber-950 dark:text-amber-100">
                  Permission Required for Document OCR
                </div>
                <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                  Allow the assistant to scan &ldquo;{pendingOcrDoc.originalName}&rdquo; and extract
                  non-secret profile fields? Nothing will be saved to your profile until you review
                  and confirm.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={Boolean(ocrPendingDocId)}
                onClick={() => {
                  const id = pendingOcrDoc.id;
                  setPendingOcrDocId(null);
                  void requestDocumentOcr(id, true);
                }}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white whitespace-nowrap"
              >
                Allow OCR Scan
              </button>
              <button
                type="button"
                onClick={() => setPendingOcrDocId(null)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* OCR Extraction Review Panel */}
        {lastOcrPreview && (
          <div className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  OCR Review · {lastOcrPreview.fileName}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {lastOcrPreview.result.summary}
                </p>
              </div>
              <button
                type="button"
                onClick={clearOcrPreview}
                aria-label="Close OCR review"
                className="p-0.5 rounded text-slate-400 hover:text-slate-700 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {Object.keys(lastOcrPreview.result.extractedFields).length > 0 && (
              <>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                  {Object.entries(lastOcrPreview.result.extractedFields).map(([key, item]) => (
                    <div key={key} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600 dark:text-slate-300">{item.label}</span>
                      <span className="font-mono-tabular font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.value}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={profileActionPending}
                    onClick={() =>
                      void saveOcrFieldsToProfile().then((ok) => {
                        if (ok) setStatusNotice('Saved extracted fields into your encrypted profile.');
                      })
                    }
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap"
                  >
                    Save Extracted Fields to Profile
                  </button>
                  <button
                    type="button"
                    onClick={clearOcrPreview}
                    className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 whitespace-nowrap"
                  >
                    Discard
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
