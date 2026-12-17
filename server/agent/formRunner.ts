import crypto from 'node:crypto';
import type { BrowserElementDescriptor, PageInspectionSnapshot } from '../browser/types.ts';
import { buildDocumentChecklist } from '../documents/requirements.ts';
import type { RestrictedDocumentVault } from '../documents/vault.ts';
import { identifySupportedPortal, SUPPORTED_PORTALS } from '../forms/catalog.ts';
import {
  extractInitialUserFactsFromInstruction,
  groupInspectableFields,
  mapFieldsWithOptionalGemini,
} from '../forms/mapper.ts';
import type { ApplicationReviewSummary, ReviewFieldItem, UserFactsMap } from '../forms/types.ts';
import { validateValueForField } from '../forms/validator.ts';
import type { LLMProviderId } from '../llm/types.ts';
import type { EncryptedProfileVault } from '../profile/vault.ts';
import type { PolicyEvaluationContext, SafetyPolicyEngine } from '../safety/policy.ts';
import type { AuditLogEntry } from '../safety/types.ts';
import type { ToolRegistry } from '../tools/registry.ts';
import type { ToolExecutionOutcome } from '../tools/types.ts';
import type { AgentPhase, PlannedStep, TaskRecord } from './types.ts';

export interface FormRunnerHost {
  toolRegistry: ToolRegistry;
  policyEngine: SafetyPolicyEngine;
  profileVault?: EncryptedProfileVault;
  documentVault?: RestrictedDocumentVault;
  runtimeMode: 'windows-tauri' | 'preview';
  emitPhase: (task: TaskRecord, phase: AgentPhase, message: string) => void;
  emitTaskUpdate: (task: TaskRecord) => void;
  recordAudit: (entry: Omit<AuditLogEntry, 'id' | 'createdAt'>) => void;
  addExplanationCard: (
    task: TaskRecord,
    stepId: string,
    card: { term: string; explanation: string; example?: string }
  ) => void;
  requestStepPermission: (
    task: TaskRecord,
    step: PlannedStep,
    prompt: string,
    signal: AbortSignal
  ) => Promise<boolean>;
  askStepQuestion: (
    task: TaskRecord,
    step: PlannedStep,
    question: string,
    fieldName: string | undefined,
    options: string[] | undefined,
    signal: AbortSignal
  ) => Promise<string>;
  waitForSubmissionDecision: (task: TaskRecord, signal: AbortSignal) => Promise<boolean>;
}

const FINAL_SUBMIT_BUTTON_RE =
  /\b(submit|complete\s+.*application|pay\s+now|place\s+order|confirm\s+payment|finish\s+and\s+send)\b/i;
const NEXT_PAGE_BUTTON_RE = /\b(next|continue|proceed|step\s*2)\b/i;

export function isFormApplicationTask(instruction: string): boolean {
  const lower = instruction.trim().toLowerCase();
  if (!lower) return false;
  // Preserve Phase 4 inspection-only test instructions without hijacking them
  if (
    lower.includes('sample portal') ||
    lower.includes('sample bus pass') ||
    lower.includes('inspect form')
  ) {
    return false;
  }
  if (/\binspect\b/i.test(lower) && !/\b(apply|fill|submit|register)\b/i.test(lower)) {
    return false;
  }
  return /\b(apply\s+for|fill(\s+out)?(\s+the)?\s+form|bus\s*pass|scholarship|library\s*(card|membership)?|submit\s+application|form\s+application|register\s+for\s+library)\b/i.test(
    lower
  );
}

function createStep(
  title: string,
  toolName: string,
  args: Record<string, unknown>,
  rationale: string,
  host: FormRunnerHost
): PlannedStep {
  const tool = host.toolRegistry.get(toolName);
  return {
    id: crypto.randomUUID(),
    title,
    toolName,
    args,
    rationale,
    riskLevel: tool?.riskLevel ?? 'write',
    status: 'pending',
    attempts: 0,
  };
}

async function runTrackedTool(
  task: TaskRecord,
  step: PlannedStep,
  host: FormRunnerHost,
  signal: AbortSignal,
  policyContext?: PolicyEvaluationContext
): Promise<ToolExecutionOutcome> {
  task.steps.push(step);
  task.currentStepId = step.id;
  host.emitTaskUpdate(task);

  const tool = host.toolRegistry.get(step.toolName);
  const decision = host.policyEngine.evaluate(tool, step.args, policyContext);

  if (!decision.allowed) {
    step.status = 'failed';
    step.error = decision.reason;
    step.verificationNote = 'Blocked by deterministic SafetyPolicyEngine.';
    host.recordAudit({
      taskId: task.id,
      stepId: step.id,
      toolName: step.toolName,
      riskLevel: step.riskLevel,
      decision: 'blocked',
      summary: decision.reason,
    });
    host.emitTaskUpdate(task);
    return {
      ok: false,
      error: decision.reason,
      verified: false,
      verificationNote: decision.reason,
    };
  }

  if (decision.requiresPermission) {
    const prompt = decision.permissionPrompt || `Allow ${step.toolName}?`;
    step.status = 'awaiting_permission';
    step.permissionPrompt = prompt;
    const approved = await host.requestStepPermission(task, step, prompt, signal);
    if (!approved) {
      step.status = 'denied';
      step.verificationNote = 'Declined by user.';
      host.recordAudit({
        taskId: task.id,
        stepId: step.id,
        toolName: step.toolName,
        riskLevel: step.riskLevel,
        decision: 'denied',
        summary: `User declined: ${prompt}`,
      });
      host.emitTaskUpdate(task);
      return {
        ok: false,
        error: `User declined permission for ${step.title}.`,
        verified: false,
        verificationNote: 'Declined by user.',
      };
    }
    host.recordAudit({
      taskId: task.id,
      stepId: step.id,
      toolName: step.toolName,
      riskLevel: step.riskLevel,
      decision: 'approved',
      summary: `User approved: ${prompt}`,
    });
  } else {
    host.recordAudit({
      taskId: task.id,
      stepId: step.id,
      toolName: step.toolName,
      riskLevel: step.riskLevel,
      decision: 'allowed',
      summary: decision.reason,
    });
  }

  step.status = 'running';
  step.attempts += 1;
  host.emitPhase(task, 'EXECUTING', `Running: ${step.title}`);

  const outcome = await host.toolRegistry.execute(step.toolName, step.args, {
    taskId: task.id,
    stepId: step.id,
    signal,
    runtimeMode: host.runtimeMode,
    emitProgress: (summary, pct) => {
      task.statusMessage = summary;
      if (typeof pct === 'number') {
        task.progressPercent = Math.max(task.progressPercent, Math.min(100, pct));
      }
      host.emitTaskUpdate(task);
    },
  });

  if (outcome.ok) {
    step.status = 'completed';
    step.output = outcome.output;
    step.verificationNote = outcome.verificationNote;
    if (outcome.explanationCard) {
      host.addExplanationCard(task, step.id, outcome.explanationCard);
    }
    if (outcome.output?.injectionSignals && Array.isArray(outcome.output.injectionSignals)) {
      for (const sig of outcome.output.injectionSignals) {
        if (typeof sig === 'string' && !task.injectionSignalsDetected.includes(sig)) {
          task.injectionSignalsDetected.push(sig);
        }
      }
    }
    host.emitPhase(task, 'VERIFYING', outcome.verificationNote);
  } else {
    step.status = 'failed';
    step.error = outcome.error || 'Tool execution failed.';
    step.verificationNote = outcome.verificationNote;
    host.emitTaskUpdate(task);
  }

  return outcome;
}

function upsertFilledField(task: TaskRecord, item: ReviewFieldItem): void {
  const idx = task.filledFields.findIndex(
    (f) => f.id === item.id || (f.pageUrl === item.pageUrl && f.elementId === item.elementId)
  );
  if (idx >= 0) {
    task.filledFields[idx] = item;
  } else {
    task.filledFields.push(item);
  }
}

export async function runDynamicFormApplication(
  task: TaskRecord,
  host: FormRunnerHost,
  signal: AbortSignal,
  params: {
    instruction: string;
    providerId: LLMProviderId;
    modelId: string;
    localPortalBaseUrl?: string;
    profileSeed?: Record<string, string>;
  }
): Promise<void> {
  const basePortalUrl = params.localPortalBaseUrl || 'http://127.0.0.1:3000/sample-portal';
  const userFacts: UserFactsMap = extractInitialUserFactsFromInstruction(
    params.instruction,
    params.profileSeed
  );

  // 1. OBSERVE & UNDERSTAND portal target
  host.emitPhase(task, 'OBSERVING', 'Understanding your application request...');
  task.progressPercent = 10;

  let portal = identifySupportedPortal(params.instruction, basePortalUrl);
  if (!portal) {
    const pickStep = createStep(
      'Identify target application portal',
      'ask_user',
      {
        question: 'Which application would you like me to help you fill out?',
        fieldName: 'portalChoice',
        options: SUPPORTED_PORTALS.map((p) => p.name),
      },
      'Ask user to clarify ambiguous portal instead of guessing.',
      host
    );
    task.steps.push(pickStep);
    task.currentStepId = pickStep.id;
    const chosen = await host.askStepQuestion(
      task,
      pickStep,
      'Which application would you like me to help you fill out?',
      'portalChoice',
      SUPPORTED_PORTALS.map((p) => p.name),
      signal
    );
    pickStep.status = 'completed';
    pickStep.output = { answer: chosen };
    pickStep.verificationNote = `User selected '${chosen}'.`;
    portal = identifySupportedPortal(chosen, basePortalUrl);
    if (!portal) {
      throw new Error(
        `Could not identify a supported website or safe URL from '${chosen}'. Try requesting Bus Pass, Merit Scholarship, Library Membership, or provide an http(s) URL.`
      );
    }
  }

  task.goal = `Fill ${portal.portalName} safely with review before submission`;
  task.documentChecklist = buildDocumentChecklist({
    portalId: portal.portalId,
    selectedDocuments: host.documentVault?.listDocuments() ?? [],
  });
  task.progressPercent = 18;
  host.emitPhase(task, 'PLANNING', `Identified target portal: ${portal.portalName}. Opening after permission...`);

  // 2. OPEN BROWSER (with user permission)
  const openStep = createStep(
    `Open ${portal.portalName}`,
    'open_browser',
    { url: portal.url, purpose: `Open ${portal.portalName} to inspect the form` },
    'Requires explicit permission before launching browser.',
    host
  );
  const openOutcome = await runTrackedTool(task, openStep, host, signal);
  if (!openOutcome.ok) {
    throw new Error(openOutcome.error || 'Could not open target portal.');
  }

  let submittedSuccessfully = false;
  let finalConfirmationMsg = '';
  let profileRequested = false;

  // 3. ITERATIVE MULTI-PAGE INSPECT -> MAP -> EXPLAIN -> ASK -> FILL -> VERIFY -> VALIDATE LOOP
  for (let pageLoop = 1; pageLoop <= 6; pageLoop++) {
    if (signal.aborted) throw new Error('ABORTED');

    // Handle any manual CAPTCHA / Login / OTP checkpoint before touching fields
    for (let guardPass = 0; guardPass < 3; guardPass++) {
      const inspectStep = createStep(
        `Inspect form page ${pageLoop}`,
        'inspect_current_page',
        {},
        'Inspect headings, fields, dropdowns, buttons, and security checkpoints.',
        host
      );
      const inspectRes = await runTrackedTool(task, inspectStep, host, signal);
      if (!inspectRes.ok) {
        throw new Error(inspectRes.error || 'Failed to inspect webpage.');
      }

      if (inspectRes.requiresUserHandoff) {
        const handoffStep = createStep(
          'Wait for manual security verification',
          'ask_user',
          {
            question: `${inspectRes.requiresUserHandoff.reason} Please finish it in the browser and click "Completed in browser".`,
            fieldName: `handoff_${inspectRes.requiresUserHandoff.kind}`,
            options: ['Completed in browser'],
          },
          'Never bypass passwords, OTPs, or CAPTCHAs.',
          host
        );
        task.steps.push(handoffStep);
        await host.askStepQuestion(
          task,
          handoffStep,
          `${inspectRes.requiresUserHandoff.reason} Please finish it in the browser and click "Completed in browser".`,
          `handoff_${inspectRes.requiresUserHandoff.kind}`,
          ['Completed in browser'],
          signal
        );
        handoffStep.status = 'completed';
        continue;
      }
      break;
    }

    const readStep = createStep(
      `Read page ${pageLoop} instructions safely`,
      'read_page_content',
      {},
      'Quarantine webpage text as untrusted external data.',
      host
    );
    const readOutcome = await runTrackedTool(task, readStep, host, signal);

    const identifyStep = createStep(
      `Identify page ${pageLoop} form fields`,
      'identify_form_fields',
      {},
      'Extract labels, placeholders, constraints, and options from live DOM.',
      host
    );
    const fieldsOutcome = await runTrackedTool(task, identifyStep, host, signal);
    if (!fieldsOutcome.ok) {
      throw new Error(fieldsOutcome.error || 'Failed to identify form fields.');
    }

    // Read full latest snapshot from inspect_current_page output or previous step
    const lastInspect = [...task.steps]
      .reverse()
      .find((s) => s.toolName === 'inspect_current_page' && s.status === 'completed');
    const snapshot = lastInspect?.output as unknown as PageInspectionSnapshot | undefined;
    const rawFields: BrowserElementDescriptor[] =
      (fieldsOutcome.output?.fields as BrowserElementDescriptor[] | undefined) ??
      snapshot?.fields ??
      [];
    const pageUrl = snapshot?.url || portal.url;
    const pageTitle = snapshot?.title || portal.portalName;
    const pageText =
      typeof readOutcome.output?.wrappedContent === 'string'
        ? readOutcome.output.wrappedContent
        : '';

    task.documentChecklist = buildDocumentChecklist({
      portalId: portal.portalId,
      fields: rawFields,
      pageText,
      selectedDocuments: host.documentVault?.listDocuments() ?? [],
    });
    host.emitTaskUpdate(task);

    // Ask explicit permission once per task before retrieving/reusing saved user profile details
    if (
      !profileRequested &&
      host.profileVault &&
      host.profileVault.hasSavedFields() &&
      host.toolRegistry.get('read_user_profile')
    ) {
      profileRequested = true;
      const storedLabels = host.profileVault.describeStoredLabels();
      const profileStep = createStep(
        'Request permission to reuse saved profile details',
        'read_user_profile',
        {
          purpose: `Reuse saved profile details for ${portal.portalName}`,
          labelsPreview: storedLabels,
        },
        'Always ask explicit permission before retrieving or reusing stored user profile information.',
        host
      );
      const profileRes = await runTrackedTool(task, profileStep, host, signal);
      if (profileRes.ok && profileRes.output?.facts && typeof profileRes.output.facts === 'object') {
        const loadedFacts = profileRes.output.facts as Record<string, { value?: string }>;
        for (const [k, fact] of Object.entries(loadedFacts)) {
          if (fact && typeof fact.value === 'string' && fact.value.trim() && !userFacts[k]) {
            userFacts[k] = {
              value: fact.value.trim(),
              source: 'user_profile',
            };
          }
        }
      } else {
        host.emitPhase(
          task,
          'VERIFYING',
          'Continuing without loading saved profile. I will ask you directly for any needed fields.'
        );
      }
    }

    const units = groupInspectableFields(rawFields);
    const candidates = await mapFieldsWithOptionalGemini({
      fields: rawFields,
      userFacts,
      providerId: params.providerId,
      modelId: params.modelId,
      signal,
    });

    // Explain unfamiliar fields & ask one conversational question per missing/low-confidence field
    const answeredForPage = new Map<string, { value: string; source: 'user_profile' | 'user_message' | 'user_answer' }>();

    for (const candidate of candidates) {
      if (signal.aborted) throw new Error('ABORTED');
      const unit = units.find((u) => u.representative.elementId === candidate.elementId);
      const descriptor = unit?.representative;
      if (!descriptor) continue;

      if (candidate.needsExplanation || candidate.formatHint) {
        const explainStep = createStep(
          `Explain "${candidate.label}"`,
          'explain_form_field',
          {
            label: descriptor.label,
            controlType: descriptor.controlType,
            required: descriptor.required,
            pattern: descriptor.pattern,
            maxLength: descriptor.maxLength,
            ariaDescription: descriptor.ariaDescription,
            placeholder: descriptor.placeholder,
            options: descriptor.options,
          },
          'Explain unfamiliar fields or format rules in plain everyday language.',
          host
        );
        await runTrackedTool(task, explainStep, host, signal);
      }

      if (!candidate.needsQuestion && candidate.mappedValue !== undefined) {
        const checkExisting = validateValueForField(descriptor, candidate.mappedValue);
        if (checkExisting.valid) {
          answeredForPage.set(candidate.elementId, {
            value: checkExisting.normalizedValue,
            source:
              candidate.source === 'user_profile' ||
              candidate.source === 'user_message' ||
              candidate.source === 'user_answer'
                ? candidate.source
                : 'user_profile',
          });
          continue;
        }
      }

      // Ask user conversationally and validate answer locally before filling
      let askPrompt = candidate.questionText;
      if (candidate.formatHint && !askPrompt.includes(candidate.formatHint)) {
        askPrompt = `${askPrompt} (${candidate.formatHint})`;
      }

      let resolvedValue: string | null = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        const askStep = createStep(
          `Ask for "${candidate.label}"`,
          'ask_user',
          {
            question: askPrompt,
            fieldName: candidate.canonicalKey,
            options: candidate.options,
          },
          'Never guess or invent personal details — ask the user directly.',
          host
        );
        task.steps.push(askStep);
        task.currentStepId = askStep.id;
        const rawAnswer = await host.askStepQuestion(
          task,
          askStep,
          askPrompt,
          candidate.canonicalKey,
          candidate.options,
          signal
        );

        // Allow cleanly skipping optional non-required fields
        if (!descriptor.required && /^skip$/i.test(rawAnswer.trim())) {
          askStep.status = 'completed';
          askStep.output = { answer: 'Skipped (optional)' };
          askStep.verificationNote = `Optional field "${candidate.label}" skipped by user.`;
          resolvedValue = '';
          break;
        }

        const validation = validateValueForField(descriptor, rawAnswer);
        if (validation.valid) {
          askStep.status = 'completed';
          askStep.output = { answer: validation.normalizedValue };
          askStep.verificationNote = `Validated response for "${candidate.label}".`;
          resolvedValue = validation.normalizedValue;
          break;
        }

        askStep.status = 'failed';
        askStep.error = validation.errorMessage;
        askStep.verificationNote = validation.errorMessage;
        askPrompt = `${validation.errorMessage || 'Invalid format.'} Please enter a valid value for "${candidate.label}":`;
      }

      if (resolvedValue === null) {
        throw new Error(`Could not obtain a valid answer for "${candidate.label}".`);
      }

      if (resolvedValue !== '') {
        userFacts[candidate.canonicalKey] = {
          value: resolvedValue,
          source: 'user_answer',
        };
        task.userAnswers[candidate.canonicalKey] = resolvedValue;
        answeredForPage.set(candidate.elementId, {
          value: resolvedValue,
          source: 'user_answer',
        });
      }
    }

    // Request 1 clean page-fill permission listing the confirmed fields & verified documents before modifying webpage
    const fillEntries = candidates.filter((c) => answeredForPage.has(c.elementId));
    const fileUploadMatches = (task.documentChecklist ?? [])
      .filter(
        (req) =>
          Boolean(req.elementId) &&
          req.status === 'verified' &&
          Boolean(req.selectedDocumentId) &&
          Boolean(req.selectedFileName)
      )
      .filter((req) =>
        rawFields.some((rf) => rf.elementId === req.elementId && rf.controlType === 'file')
      );
    const totalFillActions = fillEntries.length + fileUploadMatches.length;

    if (totalFillActions > 0) {
      const summaryLabels = [
        ...fillEntries.map((f) => f.label),
        ...fileUploadMatches.map((d) => `${d.name} (${d.selectedFileName})`),
      ].join(', ');
      const pageFillGateStep = createStep(
        `Approve filling ${totalFillActions} field(s) on ${pageTitle}`,
        'fill_form_field',
        {
          label: `${totalFillActions} verified fields (${summaryLabels})`,
          value: '[User-verified values]',
        },
        'Obtain explicit permission before entering verified answers or attaching selected documents into the webpage.',
        host
      );
      task.steps.push(pageFillGateStep);
      task.currentStepId = pageFillGateStep.id;
      const fillPermPrompt = `Allow assistant to enter your ${totalFillActions} confirmed answer(s) into "${pageTitle}" (${summaryLabels})?`;
      pageFillGateStep.status = 'awaiting_permission';
      pageFillGateStep.permissionPrompt = fillPermPrompt;
      const approved = await host.requestStepPermission(task, pageFillGateStep, fillPermPrompt, signal);
      if (!approved) {
        pageFillGateStep.status = 'denied';
        host.recordAudit({
          taskId: task.id,
          stepId: pageFillGateStep.id,
          toolName: 'fill_form_field',
          riskLevel: 'write',
          decision: 'denied',
          summary: `User declined page fill: ${fillPermPrompt}`,
        });
        throw new Error('User declined permission to enter values into the webpage.');
      }
      pageFillGateStep.status = 'completed';
      pageFillGateStep.verificationNote = `User approved filling ${totalFillActions} field(s).`;
      host.recordAudit({
        taskId: task.id,
        stepId: pageFillGateStep.id,
        toolName: 'fill_form_field',
        riskLevel: 'write',
        decision: 'approved',
        summary: fillPermPrompt,
      });

      // Fill & verify every field on the page
      for (const candidate of fillEntries) {
        const entry = answeredForPage.get(candidate.elementId)!;
        const unit = units.find((u) => u.representative.elementId === candidate.elementId);
        const descriptor = unit?.representative;
        if (!descriptor) continue;

        let outcome: ToolExecutionOutcome;
        let reviewValue = entry.value;

        if (descriptor.category === 'dropdown') {
          const step = createStep(
            `Select "${candidate.label}"`,
            'select_dropdown_option',
            { elementId: descriptor.elementId, label: candidate.label, option: entry.value },
            `Select user-chosen option in ${candidate.label} and verify DOM.`,
            host
          );
          outcome = await runTrackedTool(task, step, host, signal, { pageFillApproved: true });
          if (outcome.ok && typeof outcome.output?.selectedText === 'string') {
            reviewValue = outcome.output.selectedText;
          }
        } else if (descriptor.controlType === 'radio' && unit?.radioGroupElements) {
          const targetRadio =
            unit.radioGroupElements.find(
              (r) =>
                r.label.trim().toLowerCase() === entry.value.trim().toLowerCase() ||
                (r.currentValue ?? '').trim().toLowerCase() === entry.value.trim().toLowerCase()
            ) ?? unit.radioGroupElements[0];

          const step = createStep(
            `Select "${candidate.label}" (${targetRadio.label})`,
            'fill_form_field',
            { elementId: targetRadio.elementId, label: candidate.label, value: 'true' },
            `Select chosen radio option and verify checked state.`,
            host
          );
          outcome = await runTrackedTool(task, step, host, signal, { pageFillApproved: true });
          reviewValue = targetRadio.label;
        } else {
          const step = createStep(
            `Fill "${candidate.label}"`,
            'fill_form_field',
            { elementId: descriptor.elementId, label: candidate.label, value: entry.value },
            `Enter verified value into ${candidate.label} and verify DOM readback.`,
            host
          );
          outcome = await runTrackedTool(task, step, host, signal, { pageFillApproved: true });
          if (descriptor.controlType === 'checkbox') {
            reviewValue = entry.value === 'true' ? 'Confirmed (Yes)' : 'No';
          } else if (outcome.ok && typeof outcome.output?.verifiedValue === 'string') {
            reviewValue = outcome.output.verifiedValue;
          }
        }

        if (!outcome.ok) {
          throw new Error(outcome.error || `Failed to fill field "${candidate.label}".`);
        }

        upsertFilledField(task, {
          id: `page${pageLoop}-${candidate.elementId}`,
          elementId: candidate.elementId,
          label: candidate.label,
          controlType: candidate.controlType,
          value: reviewValue,
          source: entry.source,
          pageUrl,
          pageTitle,
          verified: true,
          editableLive: false,
        });
      }

      // Attach any user-selected verified documents matching file inputs on this page
      for (const docReq of fileUploadMatches) {
        if (!host.toolRegistry.get('attach_selected_document')) continue;
        const attachStep = createStep(
          `Attach "${docReq.selectedFileName}" to "${docReq.name}"`,
          'attach_selected_document',
          {
            documentId: docReq.selectedDocumentId,
            fileName: docReq.selectedFileName,
            elementId: docReq.elementId,
            label: docReq.name,
          },
          `Attach verified user-selected file "${docReq.selectedFileName}" to form input.`,
          host
        );
        const attachOutcome = await runTrackedTool(task, attachStep, host, signal, {
          pageFillApproved: true,
        });
        if (!attachOutcome.ok) {
          throw new Error(attachOutcome.error || `Failed to attach "${docReq.selectedFileName}".`);
        }
        upsertFilledField(task, {
          id: `page${pageLoop}-${docReq.elementId}`,
          elementId: docReq.elementId!,
          label: docReq.name,
          controlType: 'file',
          value: docReq.selectedFileName!,
          source: 'user_profile',
          pageUrl,
          pageTitle,
          verified: true,
          editableLive: false,
        });
      }
    }

    // Detect action button (Next Page vs Final Submit)
    const buttons = snapshot?.buttons ?? [];
    const nextButton = buttons.find(
      (b) => NEXT_PAGE_BUTTON_RE.test(b.label) && !FINAL_SUBMIT_BUTTON_RE.test(b.label)
    );
    const submitButton = buttons.find((b) => FINAL_SUBMIT_BUTTON_RE.test(b.label));

    // Validate before transitioning or showing final review
    const validateStep = createStep(
      `Validate ${pageTitle}`,
      'validate_application',
      {},
      'Check for empty required fields, format errors, or page alerts.',
      host
    );
    const valOutcome = await runTrackedTool(task, validateStep, host, signal);
    const valIssues = Array.isArray(valOutcome.output?.issues)
      ? (valOutcome.output!.issues as string[])
      : [];

    if (nextButton) {
      const nextStep = createStep(
        `Advance via "${nextButton.label}"`,
        'go_next_page',
        { elementId: nextButton.elementId, text: nextButton.label },
        'Move to the next page of the multi-page application.',
        host
      );
      const nextRes = await runTrackedTool(task, nextStep, host, signal);
      if (!nextRes.ok) {
        throw new Error(nextRes.error || `Could not click "${nextButton.label}".`);
      }

      const alerts = Array.isArray(nextRes.output?.validationAlerts)
        ? (nextRes.output!.validationAlerts as string[])
        : [];
      const navigated = Boolean(nextRes.output?.navigated);

      if (!navigated) {
        // Recover from webpage validation alert instead of crashing!
        const errText =
          alerts.join(' ') ||
          valIssues.join(' ') ||
          'The webpage reported a validation error. Let us fix the flagged field.';
        host.addExplanationCard(task, nextStep.id, {
          term: 'Form Validation Check',
          explanation: errText,
          example: 'Check the highlighted format rule and re-enter the value.',
        });
        // Clear any mismatched fields mentioned by the alert so the next iteration re-asks cleanly
        for (const f of candidates) {
          if (errText.toLowerCase().includes(f.label.toLowerCase())) {
            delete userFacts[f.canonicalKey];
          }
        }
        continue;
      }

      task.progressPercent = Math.min(82, task.progressPercent + 20);
      continue;
    }

    // Final Page -> Mark current-page fields editable live, compile Pre-Submission Review, and STOP before submitting!
    const currentIds = new Set(rawFields.map((f) => f.elementId));
    for (const item of task.filledFields) {
      item.editableLive = currentIds.has(item.elementId);
    }

    const submitBtnLabel = submitButton?.label || 'Submit Application';
    const reviewStep = createStep(
      'Prepare complete pre-submission review',
      'show_application_review',
      {
        portalName: portal.portalName,
        submitButtonLabel: submitBtnLabel,
        submitButtonElementId: submitButton?.elementId,
        items: task.filledFields,
        validationIssues: valIssues,
      },
      'Display all entered fields for explicit user review before any submission is allowed.',
      host
    );
    const reviewOutcome = await runTrackedTool(task, reviewStep, host, signal);
    if (!reviewOutcome.ok || !reviewOutcome.output) {
      throw new Error(reviewOutcome.error || 'Could not build pre-submission review.');
    }

    task.applicationReview = reviewOutcome.output as unknown as ApplicationReviewSummary;
    task.progressPercent = 92;
    host.emitPhase(
      task,
      'AWAITING_SUBMISSION_APPROVAL',
      'Review every entered field below. Click "Approve & Submit Application" only when you are ready to submit.'
    );

    // Block here until user explicitly clicks Approve & Submit OR Cancel Without Submitting
    const approvedSubmit = await host.waitForSubmissionDecision(task, signal);
    if (!approvedSubmit) {
      task.currentStepId = null;
      host.emitPhase(
        task,
        'CANCELLED',
        'Submission declined by user after review. Application was NOT submitted.'
      );
      return;
    }

    // Explicit approval received -> evaluate submit_application WITH context.submissionApproved = true
    const submitStep = createStep(
      `Submit via "${submitBtnLabel}"`,
      'submit_application',
      submitButton?.elementId
        ? { elementId: submitButton.elementId, buttonText: submitBtnLabel }
        : { buttonText: submitBtnLabel },
      'Execute final submission only after explicit user approval and verify confirmation page.',
      host
    );
    const submitOutcome = await runTrackedTool(task, submitStep, host, signal, {
      submissionApproved: true,
    });
    if (!submitOutcome.ok) {
      throw new Error(submitOutcome.error || 'Submission failed.');
    }

    submittedSuccessfully = true;
    finalConfirmationMsg =
      (submitOutcome.output?.confirmationSummary as string | undefined) ||
      `Submitted ${portal.portalName} and verified confirmation.`;
    break;
  }

  if (!submittedSuccessfully) {
    throw new Error('Form workflow ended before reaching final submission confirmation.');
  }

  const reportStep = createStep(
    'Report verified application submission',
    'report_task_status',
    { summary: finalConfirmationMsg, progressPercent: 100 },
    'Confirm verified application completion.',
    host
  );
  await runTrackedTool(task, reportStep, host, signal);
  task.currentStepId = null;
  task.progressPercent = 100;
  host.emitPhase(task, 'COMPLETED', finalConfirmationMsg);
}
