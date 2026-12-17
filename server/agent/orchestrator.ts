import crypto from 'node:crypto';
import type { BrowserManager } from '../browser/manager.ts';
import type { RestrictedDocumentVault } from '../documents/vault.ts';
import { validateValueForField } from '../forms/validator.ts';
import type { LLMProviderId } from '../llm/types.ts';
import type { EncryptedProfileVault } from '../profile/vault.ts';
import { SafetyPolicyEngine } from '../safety/policy.ts';
import { redactSensitiveText, sanitizeArgsPreview } from '../safety/redaction.ts';
import type { AuditLogEntry } from '../safety/types.ts';
import { ToolRegistry } from '../tools/registry.ts';
import { isFormApplicationTask, runDynamicFormApplication, type FormRunnerHost } from './formRunner.ts';
import { TaskPlanner } from './planner.ts';
import type {
  AgentBroadcastEvent,
  AgentPhase,
  PlannedStep,
  TaskRecord,
} from './types.ts';

interface TaskRuntimeControl {
  abortController: AbortController;
  pendingPermissionResolver?: (approved: boolean) => void;
  pendingQuestionResolver?: (answer: string) => void;
  pendingSubmissionResolver?: (approved: boolean) => void;
}

export interface OrchestratorDeps {
  toolRegistry: ToolRegistry;
  browserManager?: BrowserManager;
  profileVault?: EncryptedProfileVault;
  documentVault?: RestrictedDocumentVault;
  policyEngine?: SafetyPolicyEngine;
  planner?: TaskPlanner;
  initialTask?: TaskRecord | null;
  initialAuditLogs?: AuditLogEntry[];
  onStateChange?: (task: TaskRecord | null, auditLogs: AuditLogEntry[]) => void;
  onBroadcast?: (event: AgentBroadcastEvent) => void;
  onUsage?: (inputTokens: number, outputTokens: number) => void;
  runtimeMode?: 'windows-tauri' | 'preview';
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new Error('ABORTED'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('ABORTED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export class AgentOrchestrator {
  private readonly toolRegistry: ToolRegistry;
  private readonly browserManager?: BrowserManager;
  private readonly profileVault?: EncryptedProfileVault;
  private readonly documentVault?: RestrictedDocumentVault;
  private readonly policyEngine: SafetyPolicyEngine;
  private readonly planner: TaskPlanner;
  private readonly onStateChange?: (task: TaskRecord | null, auditLogs: AuditLogEntry[]) => void;
  private readonly onBroadcast?: (event: AgentBroadcastEvent) => void;
  private readonly onUsage?: (inputTokens: number, outputTokens: number) => void;
  private readonly runtimeMode: 'windows-tauri' | 'preview';

  private currentTask: TaskRecord | null;
  private auditLogs: AuditLogEntry[];
  private controls = new Map<string, TaskRuntimeControl>();

  constructor(deps: OrchestratorDeps) {
    this.toolRegistry = deps.toolRegistry;
    this.browserManager = deps.browserManager;
    this.profileVault = deps.profileVault;
    this.documentVault = deps.documentVault;
    this.policyEngine = deps.policyEngine ?? new SafetyPolicyEngine();
    this.planner = deps.planner ?? new TaskPlanner();
    this.onStateChange = deps.onStateChange;
    this.onBroadcast = deps.onBroadcast;
    this.onUsage = deps.onUsage;
    this.runtimeMode = deps.runtimeMode ?? 'preview';
    this.currentTask = deps.initialTask
      ? {
          ...deps.initialTask,
          filledFields: deps.initialTask.filledFields ?? [],
          documentChecklist: deps.initialTask.documentChecklist ?? [],
          applicationReview: deps.initialTask.applicationReview ?? null,
        }
      : null;
    this.auditLogs = deps.initialAuditLogs ?? [];

    // If a task was interrupted in-flight during an unclean restart, mark cleanly cancelled/resumable note
    if (
      this.currentTask &&
      !['COMPLETED', 'FAILED', 'CANCELLED', 'IDLE'].includes(this.currentTask.phase)
    ) {
      this.currentTask.phase = 'FAILED';
      this.currentTask.statusMessage = 'Previous task was interrupted when the service restarted.';
      this.currentTask.pendingPermission = null;
      this.currentTask.pendingQuestion = null;
      this.currentTask.updatedAt = new Date().toISOString();
    }
  }

  getCurrentTask(): TaskRecord | null {
    return this.currentTask;
  }

  getAuditLogs(): AuditLogEntry[] {
    return this.auditLogs.slice(-100);
  }

  private persist(): void {
    this.onStateChange?.(this.currentTask, this.auditLogs);
  }

  private emitPhase(task: TaskRecord, phase: AgentPhase, message: string): void {
    const safeMessage = redactSensitiveText(message);
    task.phase = phase;
    task.statusMessage = safeMessage;
    task.updatedAt = new Date().toISOString();
    this.persist();
    this.onBroadcast?.({
      type: 'agent.phase',
      payload: {
        taskId: task.id,
        phase,
        message: safeMessage,
        progressPercent: task.progressPercent,
      },
    });
    this.onBroadcast?.({ type: 'task.updated', payload: { task } });
  }

  private emitTaskUpdate(task: TaskRecord): void {
    task.updatedAt = new Date().toISOString();
    this.persist();
    this.onBroadcast?.({ type: 'task.updated', payload: { task } });
  }

  private recordAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): AuditLogEntry {
    const full: AuditLogEntry = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...entry,
      summary: redactSensitiveText(entry.summary),
    };
    this.auditLogs.push(full);
    if (this.auditLogs.length > 200) {
      this.auditLogs = this.auditLogs.slice(-200);
    }
    this.persist();
    this.onBroadcast?.({ type: 'audit.logged', payload: full });
    return full;
  }

  async startTask(params: {
    instruction: string;
    providerId: LLMProviderId;
    modelId: string;
    localPortalBaseUrl?: string;
    profileSeed?: Record<string, string>;
    untrustedContext?: { source: string; content: string };
    stepDelayMs?: number;
  }): Promise<TaskRecord> {
    // Stop any currently active task before starting a new one
    if (this.currentTask && this.controls.has(this.currentTask.id)) {
      this.stopTask(this.currentTask.id, 'Replaced by a new task.');
    }

    const now = new Date().toISOString();
    const task: TaskRecord = {
      id: crypto.randomUUID(),
      instruction: params.instruction.trim(),
      goal: 'Analyzing instruction...',
      phase: 'OBSERVING',
      progressPercent: 5,
      statusMessage: 'Observing context and checking safety rules...',
      steps: [],
      currentStepId: null,
      pendingPermission: null,
      pendingQuestion: null,
      explanations: [],
      userAnswers: {},
      filledFields: [],
      applicationReview: null,
      untrustedSource: params.untrustedContext?.source,
      injectionSignalsDetected: [],
      providerId: params.providerId,
      modelId: params.modelId,
      createdAt: now,
      updatedAt: now,
    };

    const control: TaskRuntimeControl = {
      abortController: new AbortController(),
    };
    this.currentTask = task;
    this.controls.set(task.id, control);
    this.emitTaskUpdate(task);

    // Run lifecycle asynchronously so caller receives task immediately and receives WS/poll updates,
    // while also allowing callers who only need initial record (or await completion via events) to proceed.
    void this.runLifecycle(task, control, params);
    return task;
  }

  private createFormRunnerHost(control: TaskRuntimeControl): FormRunnerHost {
    return {
      toolRegistry: this.toolRegistry,
      policyEngine: this.policyEngine,
      profileVault: this.profileVault,
      documentVault: this.documentVault,
      runtimeMode: this.runtimeMode,
      emitPhase: (task, phase, message) => this.emitPhase(task, phase, message),
      emitTaskUpdate: (task) => this.emitTaskUpdate(task),
      recordAudit: (entry) => this.recordAudit(entry),
      addExplanationCard: (task, stepId, cardData) => {
        const card = {
          id: crypto.randomUUID(),
          stepId,
          term: cardData.term,
          explanation: cardData.explanation,
          example: cardData.example,
          createdAt: new Date().toISOString(),
        };
        task.explanations.push(card);
        this.emitTaskUpdate(task);
        this.onBroadcast?.({ type: 'explanation.card', payload: { taskId: task.id, card } });
      },
      requestStepPermission: async (task, step, prompt, signal) => {
        task.pendingPermission = {
          taskId: task.id,
          stepId: step.id,
          toolName: step.toolName,
          riskLevel: step.riskLevel,
          prompt,
          argsPreview: sanitizeArgsPreview(step.args),
        };
        this.emitPhase(task, 'AWAITING_PERMISSION', prompt);
        this.onBroadcast?.({ type: 'approval.request', payload: task.pendingPermission });
        const approved = await this.waitForPermission(control, signal);
        task.pendingPermission = null;
        this.emitTaskUpdate(task);
        return approved;
      },
      askStepQuestion: async (task, step, question, fieldName, options, signal) => {
        step.status = 'waiting_for_user';
        task.pendingQuestion = {
          taskId: task.id,
          stepId: step.id,
          question,
          fieldName,
          options,
        };
        this.emitPhase(task, 'WAITING_FOR_USER', question);
        this.onBroadcast?.({ type: 'ask_user', payload: task.pendingQuestion });
        const answer = await this.waitForUserAnswer(control, signal);
        task.pendingQuestion = null;
        this.emitTaskUpdate(task);
        return answer;
      },
      waitForSubmissionDecision: async (_task, signal) => {
        return this.waitForSubmissionApproval(control, signal);
      },
    };
  }

  private async runLifecycle(
    task: TaskRecord,
    control: TaskRuntimeControl,
    params: {
      instruction: string;
      providerId: LLMProviderId;
      modelId: string;
      localPortalBaseUrl?: string;
      profileSeed?: Record<string, string>;
      untrustedContext?: { source: string; content: string };
      stepDelayMs?: number;
    }
  ): Promise<void> {
    const { signal } = control.abortController;
    const delayMs = params.stepDelayMs ?? 40;

    try {
      const canRunPhase5Form =
        Boolean(this.toolRegistry.get('identify_form_fields')) &&
        Boolean(this.toolRegistry.get('show_application_review')) &&
        isFormApplicationTask(params.instruction);

      if (canRunPhase5Form) {
        await runDynamicFormApplication(task, this.createFormRunnerHost(control), signal, {
          instruction: params.instruction,
          providerId: params.providerId,
          modelId: params.modelId,
          localPortalBaseUrl: params.localPortalBaseUrl,
          profileSeed: params.profileSeed,
        });
        this.recordAudit({
          taskId: task.id,
          stepId: 'task-outcome',
          toolName: 'task.outcome',
          riskLevel: 'read',
          decision: task.phase === 'CANCELLED' ? 'denied' : 'allowed',
          summary: `Task ended in phase ${task.phase}: ${task.goal}`,
        });
        return;
      }

      // 1. OBSERVE
      this.emitPhase(task, 'OBSERVING', 'Observing request context and scanning untrusted data...');
      await sleepAbortable(delayMs, signal);

      // 2. UNDERSTAND
      task.progressPercent = 15;
      this.emitPhase(task, 'UNDERSTANDING', 'Understanding your goal and safety boundaries...');
      await sleepAbortable(delayMs, signal);

      // 3. PLAN
      task.progressPercent = 25;
      this.emitPhase(task, 'PLANNING', 'Creating a structured step-by-step plan...');
      const plan = await this.planner.createPlan({
        instruction: params.instruction,
        providerId: params.providerId,
        modelId: params.modelId,
        registry: this.toolRegistry,
        localPortalBaseUrl: params.localPortalBaseUrl,
        untrustedContext: params.untrustedContext,
        signal,
      });

      if (signal.aborted) throw new Error('ABORTED');

      if (plan.estimatedInputTokens > 0 || plan.estimatedOutputTokens > 0) {
        this.onUsage?.(plan.estimatedInputTokens, plan.estimatedOutputTokens);
      }

      task.goal = plan.goal;
      task.injectionSignalsDetected = plan.injectionSignalsDetected;
      task.steps = plan.steps.map((s) => {
        const tool = this.toolRegistry.get(s.toolName);
        return {
          id: crypto.randomUUID(),
          title: s.title,
          toolName: s.toolName,
          args: s.args,
          rationale: s.rationale,
          riskLevel: tool?.riskLevel ?? 'sensitive',
          status: 'pending',
          attempts: 0,
        } satisfies PlannedStep;
      });
      this.emitTaskUpdate(task);

      const totalSteps = Math.max(1, task.steps.length);

      for (let i = 0; i < task.steps.length; i++) {
        if (signal.aborted) throw new Error('ABORTED');

        const step = task.steps[i];
        task.currentStepId = step.id;
        const stepBasePct = 25 + Math.round((i / totalSteps) * 70);
        const stepDonePct = 25 + Math.round(((i + 1) / totalSteps) * 70);

        const tool = this.toolRegistry.get(step.toolName);
        const decision = this.policyEngine.evaluate(tool, step.args);

        if (!decision.allowed) {
          step.status = 'failed';
          step.error = decision.reason;
          step.verificationNote = 'Blocked by deterministic SafetyPolicyEngine.';
          this.recordAudit({
            taskId: task.id,
            stepId: step.id,
            toolName: step.toolName,
            riskLevel: step.riskLevel,
            decision: 'blocked',
            summary: decision.reason,
          });
          task.error = decision.reason;
          task.phase = 'FAILED';
          task.statusMessage = `Blocked unsafe action: ${decision.reason}`;
          task.currentStepId = null;
          this.emitTaskUpdate(task);
          return;
        }

        // 4. REQUEST PERMISSION (when required by policy)
        if (decision.requiresPermission) {
          const prompt = decision.permissionPrompt || `Allow ${step.toolName}?`;
          step.status = 'awaiting_permission';
          step.permissionPrompt = prompt;
          task.pendingPermission = {
            taskId: task.id,
            stepId: step.id,
            toolName: step.toolName,
            riskLevel: step.riskLevel,
            prompt,
            argsPreview: sanitizeArgsPreview(step.args),
          };
          task.progressPercent = stepBasePct;
          this.emitPhase(task, 'AWAITING_PERMISSION', prompt);
          this.onBroadcast?.({
            type: 'approval.request',
            payload: task.pendingPermission,
          });

          const approved = await this.waitForPermission(control, signal);
          task.pendingPermission = null;

          if (!approved) {
            step.status = 'denied';
            step.verificationNote = 'User declined permission for this step.';
            this.recordAudit({
              taskId: task.id,
              stepId: step.id,
              toolName: step.toolName,
              riskLevel: step.riskLevel,
              decision: 'denied',
              summary: `User denied permission: ${prompt}`,
            });
            // Error recovery: skip denied sensitive/write action gracefully and continue safe reporting
            this.emitPhase(
              task,
              'VERIFYING',
              `Skipped "${step.title}" because you declined permission. Continuing safely.`
            );
            continue;
          }

          this.recordAudit({
            taskId: task.id,
            stepId: step.id,
            toolName: step.toolName,
            riskLevel: step.riskLevel,
            decision: 'approved',
            summary: `User approved: ${prompt}`,
          });
        } else {
          this.recordAudit({
            taskId: task.id,
            stepId: step.id,
            toolName: step.toolName,
            riskLevel: step.riskLevel,
            decision: 'allowed',
            summary: decision.reason,
          });
        }

        // 5. ACT (with bounded error recovery: up to 2 attempts)
        step.status = 'running';
        task.progressPercent = stepBasePct;
        this.emitPhase(task, 'EXECUTING', `Running: ${step.title}`);

        let outcome = await this.executeStepAttempt(task, step, control);
        if (!outcome.ok && !signal.aborted && step.attempts < 2) {
          this.emitPhase(
            task,
            'EXECUTING',
            `Recovering and retrying "${step.title}"...`
          );
          outcome = await this.executeStepAttempt(task, step, control);
        }

        if (signal.aborted) throw new Error('ABORTED');

        if (!outcome.ok) {
          step.status = 'failed';
          step.error = redactSensitiveText(outcome.error || 'Tool execution failed.');
          step.verificationNote = redactSensitiveText(outcome.verificationNote);
          task.error = step.error;
          task.currentStepId = null;
          this.recordAudit({
            taskId: task.id,
            stepId: 'task-outcome',
            toolName: 'task.outcome',
            riskLevel: 'read',
            decision: 'blocked',
            summary: `Task failed at step "${step.title}": ${step.error}`,
          });
          this.emitPhase(task, 'FAILED', `Error recovery stopped task: ${step.error}`);
          return;
        }

        // Handle interactive user clarification (`ask_user`) or manual security handoff (CAPTCHA/login/OTP)
        const handoffOrQuestion = outcome.requiresUserInput
          ? outcome.requiresUserInput
          : outcome.requiresUserHandoff
            ? {
                question: `${outcome.requiresUserHandoff.reason} Please complete it manually in the browser, then click "Completed" to continue.`,
                fieldName: `handoff_${outcome.requiresUserHandoff.kind}`,
                options: ['Completed in browser'],
              }
            : null;

        if (handoffOrQuestion) {
          step.status = 'waiting_for_user';
          task.pendingQuestion = {
            taskId: task.id,
            stepId: step.id,
            question: handoffOrQuestion.question,
            fieldName: handoffOrQuestion.fieldName,
            options: handoffOrQuestion.options,
          };
          this.emitPhase(task, 'WAITING_FOR_USER', handoffOrQuestion.question);
          this.onBroadcast?.({ type: 'ask_user', payload: task.pendingQuestion });

          const answer = await this.waitForUserAnswer(control, signal);
          task.pendingQuestion = null;
          const answerKey = handoffOrQuestion.fieldName || step.id;
          task.userAnswers[answerKey] = answer;
          step.output = {
            ...(outcome.output ?? {}),
            answer,
          };
        } else {
          step.output = outcome.output;
        }

        // Track any prompt-injection signals detected when reading webpage content
        const maybeSignals = outcome.output?.injectionSignals;
        if (Array.isArray(maybeSignals) && maybeSignals.length > 0) {
          for (const sig of maybeSignals) {
            if (typeof sig === 'string' && !task.injectionSignalsDetected.includes(sig)) {
              task.injectionSignalsDetected.push(sig);
            }
          }
        }

        if (outcome.explanationCard) {
          const card = {
            id: crypto.randomUUID(),
            stepId: step.id,
            term: outcome.explanationCard.term,
            explanation: outcome.explanationCard.explanation,
            example: outcome.explanationCard.example,
            createdAt: new Date().toISOString(),
          };
          task.explanations.push(card);
          this.onBroadcast?.({ type: 'explanation.card', payload: { taskId: task.id, card } });
        }

        // 6. VERIFY
        step.status = 'completed';
        step.verificationNote = outcome.verificationNote;
        task.progressPercent = Math.max(task.progressPercent, stepDonePct);
        this.emitPhase(task, 'VERIFYING', outcome.verificationNote);
        await sleepAbortable(delayMs, signal);
      }

      task.currentStepId = null;
      task.progressPercent = 100;
      this.recordAudit({
        taskId: task.id,
        stepId: 'task-outcome',
        toolName: 'task.outcome',
        riskLevel: 'read',
        decision: 'allowed',
        summary: `Completed task: ${task.goal}`,
      });
      this.emitPhase(task, 'COMPLETED', `Completed: ${task.goal}`);
    } catch (err) {
      const isAbort =
        signal.aborted || (err instanceof Error && err.message === 'ABORTED');
      if (isAbort) {
        this.markTaskCancelled(task, 'Stopped by user.');
        return;
      }
      const message = redactSensitiveText(
        err instanceof Error ? err.message : 'Unexpected task orchestration failure.'
      );
      task.error = message;
      task.currentStepId = null;
      task.pendingPermission = null;
      task.pendingQuestion = null;
      this.recordAudit({
        taskId: task.id,
        stepId: 'task-outcome',
        toolName: 'task.outcome',
        riskLevel: 'read',
        decision: 'blocked',
        summary: `Task failed: ${message}`,
      });
      this.emitPhase(task, 'FAILED', message);
    } finally {
      this.controls.delete(task.id);
    }
  }

  private async executeStepAttempt(
    task: TaskRecord,
    step: PlannedStep,
    control: TaskRuntimeControl
  ) {
    step.attempts += 1;
    return this.toolRegistry.execute(step.toolName, step.args, {
      taskId: task.id,
      stepId: step.id,
      signal: control.abortController.signal,
      runtimeMode: this.runtimeMode,
      emitProgress: (summary, percent) => {
        task.statusMessage = summary;
        if (typeof percent === 'number') {
          task.progressPercent = Math.max(task.progressPercent, Math.min(100, percent));
        }
        this.emitTaskUpdate(task);
      },
    });
  }

  private waitForPermission(control: TaskRuntimeControl, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.reject(new Error('ABORTED'));
    return new Promise<boolean>((resolve, reject) => {
      const onAbort = () => {
        control.pendingPermissionResolver = undefined;
        reject(new Error('ABORTED'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      control.pendingPermissionResolver = (approved: boolean) => {
        signal.removeEventListener('abort', onAbort);
        control.pendingPermissionResolver = undefined;
        resolve(approved);
      };
    });
  }

  private waitForUserAnswer(control: TaskRuntimeControl, signal: AbortSignal): Promise<string> {
    if (signal.aborted) return Promise.reject(new Error('ABORTED'));
    return new Promise<string>((resolve, reject) => {
      const onAbort = () => {
        control.pendingQuestionResolver = undefined;
        reject(new Error('ABORTED'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      control.pendingQuestionResolver = (answer: string) => {
        signal.removeEventListener('abort', onAbort);
        control.pendingQuestionResolver = undefined;
        resolve(answer);
      };
    });
  }

  private waitForSubmissionApproval(control: TaskRuntimeControl, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.reject(new Error('ABORTED'));
    return new Promise<boolean>((resolve, reject) => {
      const onAbort = () => {
        control.pendingSubmissionResolver = undefined;
        reject(new Error('ABORTED'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      control.pendingSubmissionResolver = (approved: boolean) => {
        signal.removeEventListener('abort', onAbort);
        control.pendingSubmissionResolver = undefined;
        resolve(approved);
      };
    });
  }

  approvePermission(taskId: string, stepId: string, approved: boolean): { ok: boolean; error?: string } {
    const task = this.currentTask;
    const control = this.controls.get(taskId);
    if (!task || task.id !== taskId || !control?.pendingPermissionResolver) {
      return { ok: false, error: 'No matching permission request is awaiting approval.' };
    }
    if (task.pendingPermission?.stepId !== stepId) {
      return { ok: false, error: 'Permission step mismatch.' };
    }
    control.pendingPermissionResolver(approved);
    return { ok: true };
  }

  submitUserAnswer(taskId: string, stepId: string, answer: string): { ok: boolean; error?: string } {
    const trimmed = answer.trim();
    if (!trimmed) {
      return { ok: false, error: 'Answer cannot be empty.' };
    }
    const task = this.currentTask;
    const control = this.controls.get(taskId);
    if (!task || task.id !== taskId || !control?.pendingQuestionResolver) {
      return { ok: false, error: 'No matching follow-up question is waiting for an answer.' };
    }
    if (task.pendingQuestion?.stepId !== stepId) {
      return { ok: false, error: 'Question step mismatch.' };
    }
    control.pendingQuestionResolver(trimmed);
    return { ok: true };
  }

  approveSubmission(taskId: string, approved: boolean): { ok: boolean; error?: string } {
    const task = this.currentTask;
    const control = this.controls.get(taskId);
    if (
      !task ||
      task.id !== taskId ||
      task.phase !== 'AWAITING_SUBMISSION_APPROVAL' ||
      !control?.pendingSubmissionResolver
    ) {
      return { ok: false, error: 'No application review is awaiting submission approval.' };
    }
    this.recordAudit({
      taskId: task.id,
      stepId: task.currentStepId ?? 'review-gate',
      toolName: 'submit_application',
      riskLevel: 'irreversible',
      decision: approved ? 'approved' : 'denied',
      summary: approved
        ? 'User explicitly approved final submission after reviewing summary.'
        : 'User cancelled submission during pre-submission review.',
    });
    control.pendingSubmissionResolver(approved);
    return { ok: true };
  }

  async editReviewField(
    taskId: string,
    fieldId: string,
    newValue: string
  ): Promise<{ ok: boolean; error?: string; task: TaskRecord | null }> {
    const task = this.currentTask;
    if (
      !task ||
      task.id !== taskId ||
      task.phase !== 'AWAITING_SUBMISSION_APPROVAL' ||
      !task.applicationReview
    ) {
      return {
        ok: false,
        error: 'Fields can only be edited during pre-submission review.',
        task: this.currentTask,
      };
    }

    const item = task.applicationReview.items.find(
      (i) => i.id === fieldId || i.elementId === fieldId
    );
    if (!item) {
      return { ok: false, error: 'Field not found in pre-submission review.', task };
    }

    const trimmed = newValue.trim();
    if (!trimmed) {
      return { ok: false, error: 'Updated field value cannot be empty.', task };
    }

    if (this.browserManager) {
      const snapshot = this.browserManager.getStatus().lastSnapshot;
      const descriptor = snapshot?.fields.find((f) => f.elementId === item.elementId);
      if (descriptor) {
        const validation = validateValueForField(descriptor, trimmed);
        if (!validation.valid) {
          return {
            ok: false,
            error: validation.errorMessage || 'Invalid value for this field.',
            task,
          };
        }
        const toolName =
          descriptor.category === 'dropdown' ? 'select_dropdown_option' : 'fill_form_field';
        let targetElementId = descriptor.elementId;
        let fillArgValue = validation.normalizedValue;
        let resolvedDisplayValue: string | undefined;

        if (descriptor.controlType === 'radio') {
          const groupName = descriptor.name || descriptor.elementId;
          const siblings = snapshot!.fields.filter(
            (f) => f.visible && !f.disabled && f.controlType === 'radio' && (f.name || f.elementId) === groupName
          );
          const matchedRadio = siblings.find(
            (r) =>
              r.label.trim().toLowerCase() === trimmed.toLowerCase() ||
              (r.currentValue ?? '').trim().toLowerCase() === trimmed.toLowerCase()
          );
          if (!matchedRadio) {
            return {
              ok: false,
              error: `Option "${trimmed}" does not match any choice (${siblings.map((s) => s.label).join(', ')}).`,
              task,
            };
          }
          targetElementId = matchedRadio.elementId;
          fillArgValue = 'true';
          resolvedDisplayValue = matchedRadio.label;
        }

        const args =
          descriptor.category === 'dropdown'
            ? { elementId: targetElementId, label: item.label, option: fillArgValue }
            : { elementId: targetElementId, label: item.label, value: fillArgValue };

        const res = await this.toolRegistry.execute(toolName, args, {
          taskId: task.id,
          stepId: `edit-${item.elementId}`,
          signal: new AbortController().signal,
          runtimeMode: this.runtimeMode,
          emitProgress: () => {},
        });
        if (!res.ok) {
          return { ok: false, error: res.error || 'Could not update webpage field.', task };
        }

        const displayVal =
          resolvedDisplayValue ??
          (descriptor.category === 'dropdown' && typeof res.output?.selectedText === 'string'
            ? res.output.selectedText
            : descriptor.controlType === 'checkbox'
              ? fillArgValue === 'true'
                ? 'Confirmed (Yes)'
                : 'No'
              : typeof res.output?.verifiedValue === 'string'
                ? res.output.verifiedValue
                : validation.normalizedValue);

        item.value = displayVal;
        item.source = 'user_answer';
        item.verified = true;

        const filledIdx = task.filledFields.findIndex(
          (f) => f.id === item.id || (f.pageUrl === item.pageUrl && f.elementId === item.elementId)
        );
        if (filledIdx >= 0) {
          task.filledFields[filledIdx] = { ...item };
        }

        const validateOut = await this.toolRegistry.execute('validate_application', {}, {
          taskId: task.id,
          stepId: `revalidate-${item.elementId}`,
          signal: new AbortController().signal,
          runtimeMode: this.runtimeMode,
          emitProgress: () => {},
        });
        const issues = Array.isArray(validateOut.output?.issues)
          ? (validateOut.output.issues as string[])
          : [];
        task.applicationReview.validationIssues = issues;
        task.applicationReview.validationPassed = issues.length === 0;
        this.emitTaskUpdate(task);
        return { ok: true, task };
      }
    }

    if (!item.editableLive) {
      return {
        ok: false,
        error: `Field "${item.label}" was filled on a previous page (${item.pageTitle}). Cancel review to restart if earlier-page fields need changes.`,
        task,
      };
    }

    item.value = trimmed;
    item.source = 'user_answer';
    this.emitTaskUpdate(task);
    return { ok: true, task };
  }

  stopTask(taskId?: string, reason = 'Stopped by user.'): { stopped: boolean; task: TaskRecord | null } {
    const targetTask =
      taskId && this.currentTask?.id === taskId ? this.currentTask : !taskId ? this.currentTask : null;
    if (!targetTask) {
      return { stopped: false, task: this.currentTask };
    }

    const control = this.controls.get(targetTask.id);
    if (control) {
      control.abortController.abort();
      this.controls.delete(targetTask.id);
    }

    if (!['COMPLETED', 'FAILED', 'CANCELLED'].includes(targetTask.phase)) {
      this.markTaskCancelled(targetTask, reason);
      return { stopped: true, task: targetTask };
    }

    return { stopped: false, task: targetTask };
  }

  private markTaskCancelled(task: TaskRecord, reason: string): void {
    const safeReason = redactSensitiveText(reason);
    for (const step of task.steps) {
      if (['pending', 'awaiting_permission', 'waiting_for_user', 'running'].includes(step.status)) {
        step.status = 'cancelled';
        step.verificationNote = safeReason;
      }
    }
    task.currentStepId = null;
    task.pendingPermission = null;
    task.pendingQuestion = null;
    this.recordAudit({
      taskId: task.id,
      stepId: 'task-outcome',
      toolName: 'task.outcome',
      riskLevel: 'read',
      decision: 'denied',
      summary: `Task cancelled: ${safeReason}`,
    });
    this.emitPhase(task, 'CANCELLED', safeReason);
  }
}
