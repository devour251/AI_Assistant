import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Edit3,
  FileCheck2,
  Globe,
  HelpCircle,
  Loader2,
  Mic,
  Play,
  ShieldAlert,
  ShieldCheck,
  Square,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useAssistantStore } from '../store/assistantStore';
import type { AgentPhase, ReviewFieldItem, TaskStepStatus } from '../types/assistant';
import { VoiceControlBar } from './VoiceControlBar';

const LIFECYCLE_STAGES: Array<{ key: AgentPhase; label: string }> = [
  { key: 'OBSERVING', label: 'Observe' },
  { key: 'PLANNING', label: 'Plan' },
  { key: 'AWAITING_PERMISSION', label: 'Permission' },
  { key: 'EXECUTING', label: 'Act' },
  { key: 'AWAITING_SUBMISSION_APPROVAL', label: 'Review' },
  { key: 'COMPLETED', label: 'Verify' },
];

const SAMPLE_TASKS = [
  'I want to apply for a student bus pass',
  'Apply for a student merit scholarship',
  'Apply for city library membership',
  'Open sample bus pass portal and inspect form fields',
];

function getStageOrder(phase: AgentPhase): number {
  switch (phase) {
    case 'OBSERVING':
    case 'UNDERSTANDING':
      return 0;
    case 'PLANNING':
      return 1;
    case 'AWAITING_PERMISSION':
      return 2;
    case 'EXECUTING':
    case 'WAITING_FOR_USER':
    case 'VERIFYING':
      return 3;
    case 'AWAITING_SUBMISSION_APPROVAL':
      return 4;
    case 'COMPLETED':
      return 5;
    default:
      return -1;
  }
}

function formatProvenance(source: ReviewFieldItem['source']): string {
  switch (source) {
    case 'user_profile':
      return 'Saved profile';
    case 'user_message':
      return 'From your prompt';
    case 'user_answer':
      return 'Typed by you';
    case 'verified_dom':
      return 'Verified on page';
  }
}

function StepStatusIcon({ status }: { status: TaskStepStatus }) {
  if (status === 'completed') {
    return <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
  }
  if (status === 'running') {
    return <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />;
  }
  if (status === 'awaiting_permission') {
    return <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
  }
  if (status === 'waiting_for_user') {
    return <HelpCircle className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />;
  }
  if (status === 'failed' || status === 'denied' || status === 'cancelled') {
    return <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />;
  }
  return <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0" />;
}

export const TaskView: React.FC = () => {
  const activeTask = useAssistantStore((s) => s.activeTask);
  const tools = useAssistantStore((s) => s.tools);
  const auditLogs = useAssistantStore((s) => s.auditLogs);
  const browserStatus = useAssistantStore((s) => s.browserStatus);
  const providers = useAssistantStore((s) => s.providers);
  const settings = useAssistantStore((s) => s.settings);
  const taskActionPending = useAssistantStore((s) => s.taskActionPending);

  const runTask = useAssistantStore((s) => s.runTask);
  const approveTaskPermission = useAssistantStore((s) => s.approveTaskPermission);
  const respondToTaskQuestion = useAssistantStore((s) => s.respondToTaskQuestion);
  const editReviewField = useAssistantStore((s) => s.editReviewField);
  const submitTaskApplication = useAssistantStore((s) => s.submitTaskApplication);
  const stopActiveTask = useAssistantStore((s) => s.stopActiveTask);
  const closeBrowserSession = useAssistantStore((s) => s.closeBrowserSession);
  const acceptCloudConsent = useAssistantStore((s) => s.acceptCloudConsent);
  const setActiveView = useAssistantStore((s) => s.setActiveView);
  const saveTaskAnswersToProfile = useAssistantStore((s) => s.saveTaskAnswersToProfile);
  const voiceListeningState = useAssistantStore((s) => s.voiceListeningState);
  const startVoiceListening = useAssistantStore((s) => s.startVoiceListening);
  const stopVoiceListening = useAssistantStore((s) => s.stopVoiceListening);

  const [instruction, setInstruction] = useState('');
  const [answerDraft, setAnswerDraft] = useState('');
  const [editingFieldId, setEditingFieldId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [showToolsAndAudit, setShowToolsAndAudit] = useState(false);
  const [showBrowserFields, setShowBrowserFields] = useState(true);
  const [savedProfileState, setSavedProfileState] = useState<{
    taskId: string;
    count: number;
  } | null>(null);
  const savedProfileCount =
    savedProfileState && activeTask && savedProfileState.taskId === activeTask.id
      ? savedProfileState.count
      : null;

  const activeProvider = providers.find((p) => p.id === settings.aiProvider);
  const needsCloudConsent =
    Boolean(activeProvider?.isCloud) && !settings.cloudAiConsentAccepted;

  const isTaskRunning = Boolean(
    activeTask &&
      !['IDLE', 'COMPLETED', 'FAILED', 'CANCELLED'].includes(activeTask.phase)
  );

  const activeStageIndex = activeTask ? getStageOrder(activeTask.phase) : -1;

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = instruction.trim();
    if (!text || needsCloudConsent || taskActionPending) return;
    setInstruction('');
    await runTask(text);
  };

  const handleAnswerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = answerDraft.trim();
    if (!text || taskActionPending) return;
    setAnswerDraft('');
    await respondToTaskQuestion(text);
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-slate-50 dark:bg-slate-950">
      {/* Sub-header metadata */}
      <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-slate-200/80 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400 bg-white/70 dark:bg-slate-900/50">
        <span>
          Controlled Agent · {tools.length} approved tools
        </span>
        {isTaskRunning && (
          <button
            type="button"
            onClick={() => void stopActiveTask()}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-red-600 text-white hover:bg-red-700 whitespace-nowrap shrink-0"
          >
            <Square className="w-3 h-3 fill-current" aria-hidden="true" />
            <span>Stop Task</span>
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {needsCloudConsent && (
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Accept the Cloud AI notice to plan tasks with{' '}
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {activeProvider?.displayName}
                </span>
                . Every action still requires your permission before running.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void acceptCloudConsent()}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 whitespace-nowrap"
              >
                Accept & Enable
              </button>
              <button
                type="button"
                onClick={() => setActiveView('settings')}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap"
              >
                Provider Settings
              </button>
            </div>
          </div>
        )}

        {/* Active Task Progress & 6-Stage Lifecycle */}
        {activeTask ? (
          <div className="space-y-3">
            {/* 6-Stage Agent Loop Strip */}
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeTask.goal}
                </span>
                <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 shrink-0">
                  {activeTask.progressPercent}%
                </span>
              </div>

              <div className="w-full h-1.5 rounded-sm bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    activeTask.phase === 'FAILED' || activeTask.phase === 'CANCELLED'
                      ? 'bg-red-600'
                      : activeTask.phase === 'COMPLETED'
                        ? 'bg-emerald-600'
                        : 'bg-blue-600'
                  }`}
                  style={{ width: `${activeTask.progressPercent}%` }}
                />
              </div>

              <div className="grid grid-cols-6 gap-1 pt-1">
                {LIFECYCLE_STAGES.map((stage, idx) => {
                  const isCurrent = idx === activeStageIndex;
                  const isPast =
                    activeTask.phase === 'COMPLETED' || idx < activeStageIndex;
                  return (
                    <div
                      key={stage.key}
                      className={`text-center py-1 px-0.5 rounded text-[10px] font-medium truncate ${
                        isCurrent
                          ? 'bg-blue-600 text-white'
                          : isPast
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {stage.label}
                    </div>
                  );
                })}
              </div>

              <p className="text-xs text-slate-600 dark:text-slate-300">
                {activeTask.statusMessage}
              </p>

              {activeTask.injectionSignalsDetected.length > 0 && (
                <div className="flex items-start gap-2 pt-1 text-xs text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>
                    Suspicious instructions in untrusted external data were quarantined and ignored.
                  </span>
                </div>
              )}
            </div>

            {/* Interactive Permission Prompt */}
            {activeTask.pendingPermission && (
              <div
                role="region"
                aria-label="Permission approval request"
                className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-300 mt-0.5 shrink-0" />
                  <div className="space-y-1 min-w-0">
                    <div className="text-xs font-semibold text-amber-950 dark:text-amber-100">
                      Permission Required · {activeTask.pendingPermission.toolName}
                    </div>
                    <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                      {activeTask.pendingPermission.prompt}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={taskActionPending}
                    onClick={() => void approveTaskPermission(true)}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    Allow Action
                  </button>
                  <button
                    type="button"
                    disabled={taskActionPending}
                    onClick={() => void approveTaskPermission(false)}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 hover:bg-amber-100 dark:hover:bg-amber-900/40 disabled:opacity-50 whitespace-nowrap"
                  >
                    Deny
                  </button>
                </div>
              </div>
            )}

            {/* Follow-up Question Prompt (ask_user) */}
            {activeTask.pendingQuestion && (
              <div
                role="region"
                aria-label="Assistant question"
                className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <HelpCircle className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Question for you
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                      {activeTask.pendingQuestion.question}
                    </p>
                  </div>
                </div>

                {activeTask.pendingQuestion.options &&
                  activeTask.pendingQuestion.options.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {activeTask.pendingQuestion.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          disabled={taskActionPending}
                          onClick={() => void respondToTaskQuestion(opt)}
                          className="px-2.5 py-1 text-xs rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-blue-400 whitespace-nowrap"
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  )}

                <form onSubmit={(e) => void handleAnswerSubmit(e)} className="flex gap-2">
                  <input
                    type="text"
                    value={answerDraft}
                    onChange={(e) => setAnswerDraft(e.target.value)}
                    placeholder="Type your answer..."
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={!answerDraft.trim() || taskActionPending}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    Reply
                  </button>
                </form>
              </div>
            )}

            {/* Pre-Submission Application Review (Phase 5 Final Safety Gate) */}
            {activeTask.phase === 'AWAITING_SUBMISSION_APPROVAL' && activeTask.applicationReview && (
              <div
                role="region"
                aria-label="Pre-submission application review"
                className="p-3.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <FileCheck2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        Review Before Submitting · {activeTask.applicationReview.portalName}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Nothing has been submitted yet. Check every field below before approving final submission.
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                    {activeTask.applicationReview.items.length} fields
                  </span>
                </div>

                {!activeTask.applicationReview.validationPassed &&
                  activeTask.applicationReview.validationIssues.length > 0 && (
                    <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-[11px] text-red-700 dark:text-red-300">
                      {activeTask.applicationReview.validationIssues.join(' ')}
                    </div>
                  )}

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                  {activeTask.applicationReview.items.map((item) => {
                    const isEditing = editingFieldId === item.id;
                    return (
                      <div key={item.id} className="px-3 py-2 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate">
                              {item.label}
                            </div>
                            <div className="text-[10px] font-mono-tabular text-slate-400 truncate">
                              {formatProvenance(item.source)}
                              {item.pageTitle ? ` · ${item.pageTitle}` : ''}
                            </div>
                          </div>
                          {item.editableLive && !isEditing && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingFieldId(item.id);
                                setEditDraft(item.value);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                            >
                              <Edit3 className="w-3 h-3" aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                          )}
                        </div>

                        {isEditing ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void editReviewField(item.id, editDraft).then((ok) => {
                                if (ok) {
                                  setEditingFieldId(null);
                                  setEditDraft('');
                                }
                              });
                            }}
                            className="flex items-center gap-1.5"
                          >
                            <input
                              type="text"
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              className="flex-1 min-w-0 px-2.5 py-1 text-xs rounded border border-blue-400 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={!editDraft.trim() || taskActionPending}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-blue-600 text-white disabled:opacity-40 whitespace-nowrap shrink-0"
                            >
                              <Check className="w-3 h-3" aria-hidden="true" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingFieldId(null);
                                setEditDraft('');
                              }}
                              className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0"
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <div className="text-xs font-medium text-slate-900 dark:text-slate-100 break-words">
                            {item.value}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={taskActionPending || !activeTask.applicationReview.validationPassed}
                    onClick={() => void submitTaskApplication(true)}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    Approve & Submit Application
                  </button>
                  <button
                    type="button"
                    disabled={taskActionPending}
                    onClick={() => void submitTaskApplication(false)}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    Cancel Without Submitting
                  </button>
                  <button
                    type="button"
                    disabled={taskActionPending}
                    onClick={() => {
                      const items = activeTask.applicationReview?.items ?? [];
                      void saveTaskAnswersToProfile(items).then((count) => {
                        setSavedProfileState({ taskId: activeTask.id, count });
                      });
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/30 disabled:opacity-50 whitespace-nowrap"
                  >
                    <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Save Details to Profile</span>
                  </button>
                </div>

                {savedProfileCount !== null && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                    {savedProfileCount > 0
                      ? `Saved ${savedProfileCount} field(s) to your local encrypted profile.`
                      : 'No reusable profile fields were detected in this review.'}
                  </p>
                )}
              </div>
            )}

            {/* Save Details shortcut on Completed tasks when not already shown */}
            {activeTask.phase === 'COMPLETED' &&
              activeTask.filledFields &&
              activeTask.filledFields.length > 0 && (
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-600 dark:text-slate-300">
                    Reuse your verified details in future applications?
                  </span>
                  <button
                    type="button"
                    disabled={taskActionPending}
                    onClick={() => {
                      void saveTaskAnswersToProfile(activeTask.filledFields ?? []).then((count) => {
                        setSavedProfileState({ taskId: activeTask.id, count });
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/30 whitespace-nowrap shrink-0"
                  >
                    <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {savedProfileCount !== null && savedProfileCount > 0
                        ? `Saved (${savedProfileCount})`
                        : 'Save to Profile'}
                    </span>
                  </button>
                </div>
              )}

            {/* Detected Form Document Checklist (Phase 6) */}
            {activeTask.documentChecklist && activeTask.documentChecklist.length > 0 && (
              <div
                role="region"
                aria-label="Form document requirements"
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Document Checklist
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveView('profile')}
                    className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    Manage in Profile
                  </button>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeTask.documentChecklist.map((req) => (
                    <div key={req.id} className="py-2 first:pt-0 last:pb-0 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                          {req.name}
                          {req.required ? ' *' : ''}
                        </span>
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
                            ? req.selectedFileName || 'Verified'
                            : req.status === 'invalid'
                              ? 'Invalid'
                              : 'Missing'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {req.explanation} ({req.acceptedFormats.map((f) => `.${f}`).join(', ')}, max{' '}
                        {req.maxSizeLabel})
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Plain-Language Explanation Cards */}
            {activeTask.explanations.map((card) => (
              <div
                key={card.id}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1"
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>{card.term}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {card.explanation}
                </p>
                {card.example && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Example: {card.example}
                  </p>
                )}
              </div>
            ))}

            {/* Planned & Executed Steps */}
            {activeTask.steps.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                {activeTask.steps.map((step, index) => (
                  <div key={step.id} className="px-3.5 py-2.5 flex items-start gap-2.5">
                    <div className="mt-0.5">
                      <StepStatusIcon status={step.status} />
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {index + 1}. {step.title}
                        </span>
                        <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                          {step.toolName}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {step.error || step.verificationNote || step.rationale}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="py-2 space-y-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Plan a guided task
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Describe what you want to do. The assistant will build a step-by-step plan, explain
                unfamiliar terms, and ask permission before opening any app or website.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              {SAMPLE_TASKS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  disabled={needsCloudConsent || taskActionPending}
                  onClick={() => void runTask(sample)}
                  className="text-left px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl hover:border-blue-400 disabled:opacity-50 transition-colors"
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Controlled Browser Session & Inspected Page State (Phase 4) */}
        {browserStatus && (browserStatus.open || browserStatus.lastSnapshot) && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {browserStatus.lastSnapshot?.title || browserStatus.title || 'Controlled Browser'}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 truncate">
                    {browserStatus.open ? browserStatus.url : 'Browser closed'} · {browserStatus.runtime}
                  </div>
                </div>
              </div>
              {browserStatus.open && (
                <button
                  type="button"
                  onClick={() => void closeBrowserSession()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                  <span>Close Browser</span>
                </button>
              )}
            </div>

            {browserStatus.lastSnapshot && (
              <div className="px-3.5 py-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                  <span>
                    {browserStatus.lastSnapshot.counts.fields} inputs ·{' '}
                    {browserStatus.lastSnapshot.counts.dropdowns} dropdowns ·{' '}
                    {browserStatus.lastSnapshot.counts.buttons} buttons ·{' '}
                    {browserStatus.lastSnapshot.counts.links} links
                  </span>
                  {browserStatus.lastSnapshot.fields.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowBrowserFields((v) => !v)}
                      className="text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      {showBrowserFields ? 'Hide fields' : 'Show fields'}
                    </button>
                  )}
                </div>

                {browserStatus.lastSnapshot.blockers.length > 0 && (
                  <div className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300">
                    <ShieldAlert className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    <span>{browserStatus.lastSnapshot.blockers[0].reason}</span>
                  </div>
                )}

                {browserStatus.lastSnapshot.validationAlerts.length > 0 && (
                  <div className="text-[11px] text-red-600 dark:text-red-400">
                    Alert: {browserStatus.lastSnapshot.validationAlerts.join(' ')}
                  </div>
                )}

                {showBrowserFields && browserStatus.lastSnapshot.fields.length > 0 && (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 pt-1">
                    {browserStatus.lastSnapshot.fields.slice(0, 12).map((field) => (
                      <div
                        key={field.elementId}
                        className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0 truncate text-slate-800 dark:text-slate-200">
                          <span className="font-medium">{field.label}</span>
                          {field.required && <span className="text-red-500 ml-0.5">*</span>}
                          {field.inShadowDom && (
                            <span className="text-slate-400 ml-1">(shadow)</span>
                          )}
                          {!field.visible && (
                            <span className="text-slate-400 ml-1">(hidden)</span>
                          )}
                        </div>
                        <span className="font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                          {field.controlType}
                          {field.options ? ` (${field.options.length})` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Controlled Tool Registry & Safety Audit Log */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setShowToolsAndAudit((v) => !v)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-xl"
          >
            <span>Controlled Tools & Safety Audit ({auditLogs.length})</span>
            {showToolsAndAudit ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>

          {showToolsAndAudit && (
            <div className="px-3.5 pb-3 pt-1 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Approved Tools
                </div>
                {tools.map((tool) => (
                  <div
                    key={tool.name}
                    className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300"
                  >
                    <span className="font-mono-tabular">{tool.name}</span>
                    <span className="text-slate-400">{tool.riskLevel}</span>
                  </div>
                ))}
              </div>

              {auditLogs.length > 0 && (
                <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Recent Decisions
                  </div>
                  {auditLogs
                    .slice(-6)
                    .reverse()
                    .map((entry) => (
                      <div
                        key={entry.id}
                        className="text-[11px] text-slate-600 dark:text-slate-300 flex items-center justify-between gap-2"
                      >
                        <span className="truncate">
                          <span className="font-mono-tabular">{entry.toolName}</span> · {entry.summary}
                        </span>
                        <span className="font-mono-tabular text-slate-400 shrink-0">
                          {entry.decision}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Task & Voice Composer */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 space-y-2">
        <VoiceControlBar
          disabled={needsCloudConsent || taskActionPending}
          contextLabel={
            activeTask?.phase === 'WAITING_FOR_USER'
              ? 'Speak your answer to the question above'
              : activeTask?.phase === 'AWAITING_PERMISSION'
                ? 'Say "Allow" or "Deny" to respond'
                : 'Speak a task like "Apply for a student bus pass"'
          }
        />

        {settings.inputMode === 'text' && (
          <form onSubmit={(e) => void handleRun(e)}>
            <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 focus-within:border-blue-600">
              <input
                type="text"
                value={instruction}
                disabled={needsCloudConsent}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder={
                  needsCloudConsent
                    ? 'Accept the Cloud AI notice above first...'
                    : 'Describe a task to plan (e.g., Open Notepad)...'
                }
                aria-label="Task instruction input"
                className="flex-1 min-w-0 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none disabled:opacity-50"
              />
              <button
                type="button"
                disabled={needsCloudConsent || taskActionPending}
                onClick={() =>
                  voiceListeningState === 'listening'
                    ? void stopVoiceListening()
                    : void startVoiceListening()
                }
                aria-label={
                  voiceListeningState === 'listening'
                    ? 'Stop speaking task'
                    : 'Speak task instruction'
                }
                title={
                  voiceListeningState === 'listening'
                    ? 'Finish speaking'
                    : 'Speak task instruction'
                }
                className={`inline-flex items-center justify-center p-1.5 rounded-lg border transition-colors shrink-0 ${
                  voiceListeningState === 'listening'
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
              </button>
              <button
                type="submit"
                disabled={!instruction.trim() || needsCloudConsent || taskActionPending}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white disabled:opacity-40 hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                <span>Run Task</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
