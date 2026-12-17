export type ActiveView = 'chat' | 'tasks' | 'profile' | 'settings';

export type MessageRole = 'user' | 'assistant' | 'system';

export type LLMProviderId = 'gemini' | 'openai' | 'anthropic' | 'mock';

export interface LLMModelOption {
  id: string;
  label: string;
  description: string;
}

export interface LLMProviderInfo {
  id: LLMProviderId;
  displayName: string;
  configured: boolean;
  envVarName: string | null;
  models: LLMModelOption[];
  defaultModel: string;
  isCloud: boolean;
}

export interface UsageStats {
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  provider?: string;
  model?: string;
}

export type VoiceProviderId = 'local' | 'gemini' | 'mock';

export type MicPermissionState = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unavailable';

export type VoiceListeningState =
  | 'idle'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'wake_listening'
  | 'error';

export interface VoiceProviderInfo {
  id: VoiceProviderId;
  displayName: string;
  description: string;
  isLocal: boolean;
  supportsStt: boolean;
  supportsTts: boolean;
  configured: boolean;
  envVarName: string | null;
}

export interface SttResult {
  ok: boolean;
  transcript: string;
  confidence: number;
  lowConfidence: boolean;
  noiseDetected: boolean;
  engine: string;
  providerId: VoiceProviderId;
  durationMs: number;
  errorCode?: string;
  message?: string;
}

export interface TtsResult {
  ok: boolean;
  text: string;
  speechText: string;
  audioBase64: string | null;
  mimeType: string;
  engine: string;
  providerId: VoiceProviderId;
  useLocalTts: boolean;
  errorCode?: string;
  message?: string;
}

export interface AssistantSettings {
  shortcut: string;
  autostart: boolean;
  alwaysOnTop: boolean;
  backgroundPaused: boolean;
  theme: 'light' | 'dark';
  aiProvider: LLMProviderId;
  aiModel: string;
  cloudAiConsentAccepted: boolean;
  tokenBudget: number;
  inputMode: 'text' | 'voice';
  voiceOutputEnabled: boolean;
  micPermissionGranted: boolean;
  voiceProvider: VoiceProviderId;
  sttLanguage: string;
  speechRate: number;
  noiseSuppressionEnabled: boolean;
  wakeWordEnabled: boolean;
  wakeWordPhrase: string;
}

export interface BackendConnectionInfo {
  baseUrl: string;
  wsUrl: string;
  token: string;
  port: number;
  pid: number | null;
  status: string;
  lastError: string | null;
}

export interface BackendHealth {
  status: 'ok' | 'paused' | 'error';
  service: string;
  version: string;
  phase: number;
  pid: number;
  uptimeSeconds: number;
  backgroundPaused: boolean;
}

export interface ShortcutState {
  shortcut: string;
  active: boolean;
  paused: boolean;
  lastError: string | null;
}

export type WsConnectionStatus = 'connecting' | 'connected' | 'disconnected' | 'error';

export interface PingResult {
  latencyMs: number;
  timestamp: string;
}

export interface ChatErrorState {
  code: string;
  message: string;
  retryable: boolean;
  failedPrompt?: string;
}

export type RiskLevel = 'read' | 'write' | 'sensitive' | 'irreversible';

export type AgentPhase =
  | 'IDLE'
  | 'OBSERVING'
  | 'UNDERSTANDING'
  | 'PLANNING'
  | 'AWAITING_PERMISSION'
  | 'WAITING_FOR_USER'
  | 'EXECUTING'
  | 'VERIFYING'
  | 'AWAITING_SUBMISSION_APPROVAL'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type TaskStepStatus =
  | 'pending'
  | 'awaiting_permission'
  | 'waiting_for_user'
  | 'running'
  | 'completed'
  | 'denied'
  | 'failed'
  | 'cancelled';

export interface ToolDescriptor {
  name: string;
  description: string;
  riskLevel: RiskLevel;
  parameters: Record<string, unknown>;
}

export interface PlannedStep {
  id: string;
  title: string;
  toolName: string;
  args: Record<string, unknown>;
  rationale: string;
  riskLevel: RiskLevel;
  status: TaskStepStatus;
  attempts: number;
  permissionPrompt?: string;
  output?: Record<string, unknown>;
  verificationNote?: string;
  error?: string;
}

export interface PendingPermission {
  taskId: string;
  stepId: string;
  toolName: string;
  riskLevel: RiskLevel;
  prompt: string;
  argsPreview: Record<string, unknown>;
}

export interface PendingQuestion {
  taskId: string;
  stepId: string;
  question: string;
  fieldName?: string;
  options?: string[];
}

export interface ExplanationCard {
  id: string;
  stepId: string;
  term: string;
  explanation: string;
  example?: string;
  createdAt: string;
}

export interface ReviewFieldItem {
  id: string;
  elementId: string;
  label: string;
  controlType: string;
  value: string;
  source: 'user_profile' | 'user_message' | 'user_answer' | 'verified_dom';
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

export interface TaskRecord {
  id: string;
  instruction: string;
  goal: string;
  phase: AgentPhase;
  progressPercent: number;
  statusMessage: string;
  steps: PlannedStep[];
  currentStepId: string | null;
  pendingPermission: PendingPermission | null;
  pendingQuestion: PendingQuestion | null;
  explanations: ExplanationCard[];
  userAnswers: Record<string, string>;
  filledFields?: ReviewFieldItem[];
  documentChecklist?: DocumentRequirement[];
  applicationReview?: ApplicationReviewSummary | null;
  untrustedSource?: string;
  injectionSignalsDetected: string[];
  providerId: string;
  modelId: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  taskId: string;
  stepId: string;
  toolName: string;
  riskLevel: RiskLevel;
  decision: 'allowed' | 'approved' | 'denied' | 'blocked';
  summary: string;
  createdAt: string;
}

export interface BrowserDropdownOption {
  value: string;
  label: string;
  selected?: boolean;
}

export interface BrowserElementDescriptor {
  elementId: string;
  category: 'field' | 'button' | 'link' | 'dropdown' | 'checkbox' | 'radio';
  tagName: string;
  controlType: string;
  label: string;
  placeholder?: string;
  name?: string;
  required: boolean;
  disabled: boolean;
  visible: boolean;
  pattern?: string;
  maxLength?: number;
  checked?: boolean;
  selectedText?: string;
  currentValue?: string;
  options?: BrowserDropdownOption[];
  href?: string;
  frameUrl: string;
  inShadowDom: boolean;
}

export interface SecurityBlockerSignal {
  kind: 'password' | 'otp' | 'captcha' | 'payment' | 'login';
  reason: string;
}

export interface PageInspectionSnapshot {
  url: string;
  title: string;
  headings: string[];
  validationAlerts: string[];
  blockers: SecurityBlockerSignal[];
  fields: BrowserElementDescriptor[];
  buttons: BrowserElementDescriptor[];
  links: BrowserElementDescriptor[];
  counts: {
    totalElements: number;
    fields: number;
    buttons: number;
    links: number;
    dropdowns: number;
    checkboxes: number;
    radios: number;
  };
  inspectedAt: string;
}

export interface BrowserSessionStatus {
  open: boolean;
  url: string | null;
  title: string | null;
  runtime: 'chromium' | 'msedge' | 'chrome';
  lastSnapshot: PageInspectionSnapshot | null;
}

export type ProfileCategory = 'identity' | 'academic' | 'contact' | 'financial' | 'custom';

export interface ProfileFieldDefinition {
  key: string;
  label: string;
  category: ProfileCategory;
  sensitive: boolean;
  placeholder: string;
  helpText: string;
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

export interface OcrExtractionResult {
  ok: boolean;
  summary: string;
  extractedFields: Record<string, { value: string; label: string }>;
  engine: 'gemini-vision' | 'local-text-parser' | 'unavailable';
  error?: string;
}
