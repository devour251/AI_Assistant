import type { BrowserSessionStatus } from '../browser/types.ts';
import type { DocumentRequirement } from '../documents/types.ts';
import type { ApplicationReviewSummary, ReviewFieldItem } from '../forms/types.ts';
import type { AuditLogEntry, RiskLevel } from '../safety/types.ts';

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
  filledFields: ReviewFieldItem[];
  documentChecklist?: DocumentRequirement[];
  applicationReview: ApplicationReviewSummary | null;
  untrustedSource?: string;
  injectionSignalsDetected: string[];
  providerId: string;
  modelId: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export type AgentBroadcastEvent =
  | { type: 'task.updated'; payload: { task: TaskRecord } }
  | { type: 'agent.phase'; payload: { taskId: string; phase: AgentPhase; message: string; progressPercent: number } }
  | { type: 'approval.request'; payload: PendingPermission }
  | { type: 'ask_user'; payload: PendingQuestion }
  | { type: 'explanation.card'; payload: { taskId: string; card: ExplanationCard } }
  | { type: 'audit.logged'; payload: AuditLogEntry }
  | { type: 'browser.status'; payload: BrowserSessionStatus };

