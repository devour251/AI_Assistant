import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BrowserManager } from '../server/browser/manager.ts';
import { identifySupportedPortal } from '../server/forms/catalog.ts';
import { explainFormFieldDescriptor } from '../server/forms/explainer.ts';
import { mapFormFieldsToAvailableInfo } from '../server/forms/mapper.ts';
import { validateValueForField } from '../server/forms/validator.ts';
import { SafetyPolicyEngine } from '../server/safety/policy.ts';
import { createDefaultToolRegistry } from '../server/tools/builtin.ts';

process.env.NODE_ENV = 'production';
const { createServer } = await import('../server.ts');

const DATA_DIR = path.resolve(process.cwd(), '.assistant_preview_data');

function cleanDataDir() {
  if (fs.existsSync(DATA_DIR)) {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForTask(baseUrl, headers, predicate, timeoutMs = 15000) {
  const started = Date.now();
  let lastTask = null;
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(`${baseUrl}/api/tasks/current`, { headers });
    assert.equal(res.status, 200);
    const body = await res.json();
    lastTask = body.task;
    if (lastTask && predicate(lastTask)) {
      return lastTask;
    }
    await sleep(40);
  }
  throw new Error(
    `Timed out waiting for task condition. Last phase=${lastTask?.phase}, status=${lastTask?.statusMessage}, error=${lastTask?.error}`
  );
}

/**
 * Drives an active conversational form task interactively via HTTP endpoints
 * until it reaches AWAITING_SUBMISSION_APPROVAL (or terminal failure/cancel).
 */
async function driveInteractiveFormToReview({
  baseUrl,
  headers,
  instruction,
  profileSeed,
  onQuestion,
}) {
  const runRes = await fetch(`${baseUrl}/api/tasks/run`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ instruction, profileSeed }),
  });
  assert.equal(runRes.status, 200);
  const { task: initialTask } = await runRes.json();

  const askedHistory = [];
  const started = Date.now();
  while (Date.now() - started < 45000) {
    const task = await waitForTask(
      baseUrl,
      headers,
      (t) =>
        t.id === initialTask.id &&
        [
          'AWAITING_PERMISSION',
          'WAITING_FOR_USER',
          'AWAITING_SUBMISSION_APPROVAL',
          'COMPLETED',
          'FAILED',
          'CANCELLED',
        ].includes(t.phase)
    );

    if (task.phase === 'AWAITING_PERMISSION' && task.pendingPermission) {
      const approveRes = await fetch(`${baseUrl}/api/tasks/${task.id}/approve`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          stepId: task.pendingPermission.stepId,
          approved: true,
        }),
      });
      assert.equal(approveRes.status, 200);
      await sleep(30);
      continue;
    }

    if (task.phase === 'WAITING_FOR_USER' && task.pendingQuestion) {
      const q = task.pendingQuestion;
      const answer = await onQuestion(q, task);
      askedHistory.push({ fieldName: q.fieldName, question: q.question, answer });
      const respondRes = await fetch(`${baseUrl}/api/tasks/${task.id}/respond`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          stepId: q.stepId,
          answer,
        }),
      });
      assert.equal(respondRes.status, 200);
      await sleep(30);
      continue;
    }

    return { task, askedHistory };
  }

  throw new Error(`Timed out driving interactive workflow for '${instruction}'`);
}

function runPhase5UnitTests() {
  // 1. Portal identification & explicit ambiguity (returns null so assistant asks)
  const busTarget = identifySupportedPortal('I want to apply for a student bus pass', 'http://127.0.0.1:3000/sample-portal');
  assert.ok(busTarget && busTarget.url.endsWith('/index.html'));

  const schTarget = identifySupportedPortal('Apply for merit scholarship', 'http://127.0.0.1:3000/sample-portal');
  assert.ok(schTarget && schTarget.url.endsWith('/scholarship.html'));

  const libTarget = identifySupportedPortal('Register for city library card', 'http://127.0.0.1:3000/sample-portal');
  assert.ok(libTarget && libTarget.url.endsWith('/library.html'));

  const unknownTarget = identifySupportedPortal('I want to apply for a subsidy', 'http://127.0.0.1:3000/sample-portal');
  assert.equal(unknownTarget, null);

  // 2. Plain-language explainer & format rule generator
  const apaarExp = explainFormFieldDescriptor({
    label: 'APAAR ID *',
    controlType: 'text',
    required: true,
    pattern: '[0-9]{12}',
    maxLength: 12,
  });
  assert.equal(apaarExp.isUnfamiliar, true);
  assert.match(apaarExp.explanation, /12-digit/i);

  const ifscExp = explainFormFieldDescriptor({
    label: 'Bank IFSC Code *',
    controlType: 'text',
    required: true,
    pattern: '[A-Za-z]{4}0[A-Za-z0-9]{6}',
  });
  assert.equal(ifscExp.isUnfamiliar, true);
  assert.match(ifscExp.explanation, /passbook|cheque/i);
  assert.equal(ifscExp.example, 'SBIN0001234');

  // 3. Field mapper never invents values and respects >= 0.75 confidence gate + security exclusions
  const mapped = mapFormFieldsToAvailableInfo(
    [
      {
        elementId: 'f1',
        category: 'field',
        tagName: 'input',
        controlType: 'text',
        label: 'College Name',
        required: true,
        disabled: false,
        visible: true,
        frameUrl: 'http://127.0.0.1/form',
        inShadowDom: false,
      },
      {
        elementId: 'f2',
        category: 'field',
        tagName: 'input',
        controlType: 'text',
        label: 'Obscure Internal Voucher Ref',
        required: false,
        disabled: false,
        visible: true,
        frameUrl: 'http://127.0.0.1/form',
        inShadowDom: false,
      },
      {
        elementId: 'f3',
        category: 'field',
        tagName: 'input',
        controlType: 'password',
        label: 'Account Password',
        required: true,
        disabled: false,
        visible: true,
        frameUrl: 'http://127.0.0.1/form',
        inShadowDom: false,
      },
    ],
    { collegeName: { value: 'ABC College', source: 'user_message' } }
  );
  assert.equal(mapped.length, 2, 'Password field must be excluded from mapping');
  assert.equal(mapped[0].mappedValue, 'ABC College');
  assert.equal(mapped[0].needsQuestion, false);
  assert.equal(mapped[1].mappedValue, undefined, 'Low-confidence unknown field must NEVER be guessed');
  assert.equal(mapped[1].needsQuestion, true);
  assert.ok(mapped[1].confidence < 0.75);

  // 4. Validator format checks
  const phoneField = {
    elementId: 'p1',
    category: 'field',
    tagName: 'input',
    controlType: 'tel',
    label: 'Emergency Contact Phone *',
    required: true,
    disabled: false,
    visible: true,
    pattern: '[0-9]{10}',
    maxLength: 10,
    frameUrl: 'http://127.0.0.1/form',
    inShadowDom: false,
  };
  assert.equal(validateValueForField(phoneField, '12345').valid, false);
  assert.equal(validateValueForField(phoneField, '9876543210').valid, true);

  const ifscField = {
    ...phoneField,
    controlType: 'text',
    label: 'Bank IFSC Code *',
    pattern: '[A-Za-z]{4}0[A-Za-z0-9]{6}',
    maxLength: 11,
  };
  assert.equal(validateValueForField(ifscField, 'INVALID').valid, false);
  assert.equal(validateValueForField(ifscField, 'SBIN0001234').valid, true);

  // 5. Hard safety gate: submit_application MUST be blocked without explicit review approval
  const browserManager = new BrowserManager();
  const registry = createDefaultToolRegistry({ browserManager });
  const policy = new SafetyPolicyEngine();
  const submitTool = registry.get('submit_application');
  assert.ok(submitTool, 'submit_application tool must be registered');
  assert.equal(policy.evaluate(submitTool, { buttonText: 'Submit' }).allowed, false);
  assert.equal(
    policy.evaluate(submitTool, { buttonText: 'Submit' }, { submissionApproved: false }).allowed,
    false
  );
  assert.equal(
    policy.evaluate(submitTool, { buttonText: 'Submit' }, { submissionApproved: true }).allowed,
    true
  );

  const nextTool = registry.get('go_next_page');
  assert.ok(nextTool);
  assert.equal(
    nextTool.validateInput({ text: 'Submit Application' }).ok,
    false,
    'go_next_page must reject final submit buttons'
  );

  console.log('PHASE5_UNIT_TESTS_PASSED');
}

async function runPhase5E2ETests() {
  cleanDataDir();
  const browserManager = new BrowserManager();
  const toolRegistry = createDefaultToolRegistry({ browserManager });
  const { server } = await createServer({ browserManager, toolRegistry });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 3000;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const sessionRes = await fetch(`${baseUrl}/api/session`);
    const session = await sessionRes.json();
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.token}`,
    };

    const patchRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ aiProvider: 'mock', cloudAiConsentAccepted: true }),
    });
    assert.equal(patchRes.status, 200);

    // =========================================================================
    // TEST 1: Student Bus Pass (2-Step Form, Zero Pre-filled Data, Error Recovery, Live Edit, Final Submit)
    // =========================================================================
    let phoneAttempt = 0;
    const { task: busReviewTask, askedHistory: busQuestions } = await driveInteractiveFormToReview({
      baseUrl,
      headers,
      instruction: 'I want to apply for a student bus pass',
      onQuestion: (q) => {
        switch (q.fieldName) {
          case 'collegeName':
            return 'ABC College';
          case 'courseName':
            return 'B.Sc Computer Science';
          case 'fullName':
            return 'Aarav Sharma';
          case 'dob':
            return '2004-08-15';
          case 'email':
            return 'aarav@college.edu';
          case 'busRoute':
            return 'Route 204 - Central Station';
          case 'passDuration':
            return '3 Months';
          case 'boardingZone':
            return 'Zone B - East Hostel';
          case 'phone':
            phoneAttempt += 1;
            // First intentionally give bad 5-digit input to verify validation recovery!
            return phoneAttempt === 1 ? '12345' : '9876543210';
          case 'address':
            return 'Hostel 4, East Campus Road';
          default:
            if (String(q.fieldName).startsWith('confirm_')) return 'Yes';
            throw new Error(`Unexpected question key in Bus Pass test: ${q.fieldName} (${q.question})`);
        }
      },
    });

    assert.equal(
      busReviewTask.phase,
      'AWAITING_SUBMISSION_APPROVAL',
      'Bus pass flow must pause at Pre-Submission Review before submitting'
    );
    assert.ok(phoneAttempt === 2, 'Assistant must detect bad 5-digit phone and re-ask cleanly');
    assert.ok(busQuestions.some((q) => q.fieldName === 'collegeName'));
    assert.ok(busQuestions.some((q) => q.fieldName === 'courseName'));
    assert.ok(
      busReviewTask.explanations.some((e) => /Boarding Zone/i.test(e.term)),
      'Expected plain-language ExplanationCard for Boarding Zone'
    );
    assert.ok(busReviewTask.applicationReview);
    assert.equal(busReviewTask.applicationReview.validationPassed, true);
    assert.ok(busReviewTask.applicationReview.items.length >= 9);

    // Edit a live Step 2 field during review and verify DOM + review state updates
    const phoneReviewItem = busReviewTask.applicationReview.items.find((i) =>
      /Emergency Contact Phone/i.test(i.label)
    );
    assert.ok(phoneReviewItem && phoneReviewItem.editableLive === true);

    const editRes = await fetch(`${baseUrl}/api/tasks/${busReviewTask.id}/edit-field`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ fieldId: phoneReviewItem.id, value: '9988776655' }),
    });
    assert.equal(editRes.status, 200);
    const editedBody = await editRes.json();
    const updatedPhone = editedBody.task.applicationReview.items.find((i) => i.id === phoneReviewItem.id);
    assert.equal(updatedPhone.value, '9988776655');

    // Approve final submission from review screen
    const submitRes = await fetch(`${baseUrl}/api/tasks/${busReviewTask.id}/submit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ approved: true }),
    });
    assert.equal(submitRes.status, 200);

    const busCompleted = await waitForTask(
      baseUrl,
      headers,
      (t) => t.id === busReviewTask.id && ['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.phase)
    );
    assert.equal(busCompleted.phase, 'COMPLETED');
    assert.match(busCompleted.statusMessage, /BUS-DEMO-2026-8421/);

    // =========================================================================
    // TEST 2: Merit Scholarship Portal (Distinct 2-Page Form, Unfamiliar Fields, Format Recovery, Decline Review)
    // =========================================================================
    let apaarAttempt = 0;
    let ifscAttempt = 0;
    const { task: scholarReviewTask } = await driveInteractiveFormToReview({
      baseUrl,
      headers,
      instruction: 'Apply for a student merit scholarship',
      onQuestion: (q) => {
        switch (q.fieldName) {
          case 'fullName':
            return 'Meera Nair';
          case 'collegeName':
            return 'National Institute of Science';
          case 'apaarId':
            apaarAttempt += 1;
            return apaarAttempt === 1 ? '123456' : '123456789012';
          case 'domicileStatus':
            return 'State Resident (5+ Years)';
          case 'incomeBracket':
            return 'Below 2.5 Lakh';
          case 'accountHolderName':
            return 'Meera Nair';
          case 'ifscCode':
            ifscAttempt += 1;
            return ifscAttempt === 1 ? 'INVALID' : 'SBIN0001234';
          case 'bonafideRef':
            return 'Skip';
          default:
            if (String(q.fieldName).startsWith('confirm_')) return 'Yes';
            throw new Error(`Unexpected question in Scholarship test: ${q.fieldName}`);
        }
      },
    });

    assert.equal(scholarReviewTask.phase, 'AWAITING_SUBMISSION_APPROVAL');
    assert.equal(apaarAttempt, 2, 'Expected APAAR ID format error recovery');
    assert.equal(ifscAttempt, 2, 'Expected IFSC format error recovery');
    assert.ok(scholarReviewTask.explanations.some((e) => /APAAR/i.test(e.term)));
    assert.ok(scholarReviewTask.explanations.some((e) => /IFSC/i.test(e.term)));

    // Cancel during review -> MUST NOT submit!
    const declineRes = await fetch(`${baseUrl}/api/tasks/${scholarReviewTask.id}/submit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ approved: false }),
    });
    assert.equal(declineRes.status, 200);
    const scholarCancelled = await waitForTask(
      baseUrl,
      headers,
      (t) => t.id === scholarReviewTask.id && ['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.phase)
    );
    assert.equal(scholarCancelled.phase, 'CANCELLED');
    assert.match(scholarCancelled.statusMessage, /NOT submitted/i);
    assert.doesNotMatch(browserManager.getStatus().url || '', /confirmation\.html/);

    // =========================================================================
    // TEST 3: City Library Membership (Distinct Single-Page Form, Radio Edit in Review, Confirmed Submit)
    // =========================================================================
    const { task: libReviewTask } = await driveInteractiveFormToReview({
      baseUrl,
      headers,
      instruction: 'Apply for city library membership',
      onQuestion: (q) => {
        switch (q.fieldName) {
          case 'fullName':
            return 'Rohan Verma';
          case 'email':
            return 'rohan@reader.org';
          case 'phone':
            return '9123456789';
          case 'libraryBranch':
            return 'Digital Study Hub';
          case 'membershipTier':
            return 'General Annual';
          default:
            if (String(q.fieldName).startsWith('confirm_')) return 'Yes';
            throw new Error(`Unexpected question in Library test: ${q.fieldName}`);
        }
      },
    });

    assert.equal(libReviewTask.phase, 'AWAITING_SUBMISSION_APPROVAL');
    const tierItem = libReviewTask.applicationReview.items.find((i) =>
      /Membership Plan/i.test(i.label)
    );
    assert.ok(tierItem && tierItem.value === 'General Annual');

    // Edit radio tier live on single-page review -> Research Scholar
    const editTierRes = await fetch(`${baseUrl}/api/tasks/${libReviewTask.id}/edit-field`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ fieldId: tierItem.id, value: 'Research Scholar' }),
    });
    assert.equal(editTierRes.status, 200);
    const editTierBody = await editTierRes.json();
    assert.equal(
      editTierBody.task.applicationReview.items.find((i) => i.id === tierItem.id).value,
      'Research Scholar'
    );

    const libSubmitRes = await fetch(`${baseUrl}/api/tasks/${libReviewTask.id}/submit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ approved: true }),
    });
    assert.equal(libSubmitRes.status, 200);
    const libCompleted = await waitForTask(
      baseUrl,
      headers,
      (t) => t.id === libReviewTask.id && ['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.phase)
    );
    assert.equal(libCompleted.phase, 'COMPLETED');
    assert.match(libCompleted.statusMessage, /LIB-DEMO-2026-3072/);

    console.log('PHASE5_MULTI_FORM_E2E_PASSED');
  } finally {
    await browserManager.closeBrowser();
    await new Promise((resolve) => server.close(resolve));
    cleanDataDir();
  }
}

runPhase5UnitTests();
await runPhase5E2ETests();
process.exit(process.exitCode ?? 0);
