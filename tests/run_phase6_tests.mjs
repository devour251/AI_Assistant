import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BrowserManager } from '../server/browser/manager.ts';
import { buildDocumentChecklist } from '../server/documents/requirements.ts';
import { RestrictedDocumentVault } from '../server/documents/vault.ts';
import { EncryptedProfileVault, isForbiddenProfileSecret } from '../server/profile/vault.ts';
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

async function waitForTask(baseUrl, headers, predicate, timeoutMs = 20000) {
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
    `Timed out waiting for task. Last phase=${lastTask?.phase}, status=${lastTask?.statusMessage}, error=${lastTask?.error}`
  );
}

function makeMinimalPdfBuffer(text = 'Bonafide Certificate\nStudent Name: Priya Menon') {
  const body = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${text}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

function makeMinimalPngBuffer() {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
}

function runPhase6UnitTests() {
  cleanDataDir();
  try {
    // 1. Secret rejection checks
    for (const secretKey of ['password', 'login_pin', 'bankOtp', 'cardCvv', 'apiKey']) {
      assert.equal(
        isForbiddenProfileSecret(secretKey),
        true,
        `Expected '${secretKey}' to be blocked from profile vault`
      );
    }

    const vault = new EncryptedProfileVault(DATA_DIR);
    vault.upsertFields([
      { key: 'fullName', value: 'Aarav Sharma' },
      { key: 'dob', value: '2004-08-15' },
      { key: 'phone', value: '9876543210' },
      { key: 'apaarId', value: '123456789012' },
    ]);

    const rawVaultJson = fs.readFileSync(path.join(DATA_DIR, 'profile_vault.json'), 'utf8');
    assert.ok(rawVaultJson.includes('aes-256-gcm'), 'Expected AES-256-GCM encrypted records on disk');
    assert.equal(rawVaultJson.includes('2004-08-15'), false, 'DOB must NOT appear in plaintext on disk');
    assert.equal(rawVaultJson.includes('9876543210'), false, 'Phone must NOT appear in plaintext on disk');
    assert.equal(rawVaultJson.includes('123456789012'), false, 'APAAR ID must NOT appear in plaintext on disk');

    const maskedSummary = vault.getSummary({ revealSensitive: false });
    const dobMasked = maskedSummary.fields.find((f) => f.key === 'dob');
    assert.ok(dobMasked && dobMasked.encrypted === true && dobMasked.value === undefined);
    assert.match(dobMasked.maskedValue, /•/);

    const revealedSummary = vault.getSummary({ revealSensitive: true });
    assert.equal(revealedSummary.fields.find((f) => f.key === 'dob')?.value, '2004-08-15');
    assert.equal(revealedSummary.fields.find((f) => f.key === 'apaarId')?.value, '123456789012');

    // 2. Restricted document vault confinement & checklist
    const docVault = new RestrictedDocumentVault(DATA_DIR);
    const traversalDoc = docVault.selectDocument({
      fileName: '../../etc/passwd.txt',
      contentBase64: Buffer.from('Full Name: Aarav Sharma\nCollege: ABC College', 'utf8').toString('base64'),
      requirementId: 'address_id_proof',
    });
    const confined = docVault.getConfinedFilePath(traversalDoc.id);
    assert.ok(confined && confined.startsWith(path.join(DATA_DIR, 'vault_docs') + path.sep));

    const checklist = buildDocumentChecklist({
      portalId: 'city-library',
      selectedDocuments: docVault.listDocuments(),
    });
    assert.equal(checklist[0].status, 'verified');

    // 3. SafetyPolicyEngine rules for Phase 6 tools
    const bm = new BrowserManager();
    const reg = createDefaultToolRegistry({ browserManager: bm, profileVault: vault, documentVault: docVault });
    const policy = new SafetyPolicyEngine();
    const readTool = reg.get('read_user_profile');
    assert.ok(readTool);
    const evalRes = policy.evaluate(readTool, { purpose: 'Prefill bus pass form', labelsPreview: ['Full Name', 'Date of Birth'] });
    assert.equal(evalRes.requiresPermission, true);
    assert.match(evalRes.permissionPrompt, /Full Name/);
    assert.doesNotMatch(evalRes.permissionPrompt, /2004-08-15/);

    console.log('PHASE6_UNIT_TESTS_PASSED');
  } finally {
    cleanDataDir();
  }
}

async function runPhase6ApiAndE2ETests() {
  cleanDataDir();
  const browserManager = new BrowserManager();
  const { server } = await createServer({ browserManager });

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

    const settingsRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ aiProvider: 'mock', cloudAiConsentAccepted: true }),
    });
    assert.equal(settingsRes.status, 200);

    // =========================================================================
    // TEST 1: Profile CRUD, Masking, Secret Rejection, Encryption on Disk
    // =========================================================================
    for (const forbidden of [
      { key: 'password', value: 'MySecret123!' },
      { key: 'otp', value: '482910' },
      { key: 'pin', value: '1234' },
      { key: 'cvv', value: '999' },
      { key: 'apiKey', value: 'sk-12345' },
    ]) {
      const badRes = await fetch(`${baseUrl}/api/profile`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ fields: [forbidden] }),
      });
      assert.equal(badRes.status, 400, `Forbidden key '${forbidden.key}' must be rejected with HTTP 400`);
    }

    const putRes = await fetch(`${baseUrl}/api/profile`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        fields: [
          { key: 'fullName', value: 'Aarav Sharma' },
          { key: 'dob', value: '2004-08-15' },
          { key: 'email', value: 'aarav@college.edu' },
          { key: 'phone', value: '9876543210' },
          { key: 'address', value: 'Hostel 4, East Campus Road' },
          { key: 'collegeName', value: 'ABC College' },
          { key: 'courseName', value: 'B.Sc Computer Science' },
          { key: 'apaarId', value: '123456789012' },
          { key: 'domicileStatus', value: 'State Resident (5+ Years)' },
          { key: 'incomeBracket', value: 'Below 2.5 Lakh' },
          { key: 'accountHolderName', value: 'Aarav Sharma' },
          { key: 'ifscCode', value: 'SBIN0001234' },
        ],
      }),
    });
    assert.equal(putRes.status, 200);
    const putBody = await putRes.json();
    assert.equal(putBody.profile.fieldCount, 12);
    assert.equal(putBody.profile.sensitiveEncryptedCount, 6);

    const maskedRes = await fetch(`${baseUrl}/api/profile`, { headers });
    const maskedData = await maskedRes.json();
    assert.equal(maskedData.profile.fields.find((f) => f.key === 'phone')?.value, undefined);

    const revealRes = await fetch(`${baseUrl}/api/profile?reveal=1`, { headers });
    const revealData = await revealRes.json();
    assert.equal(revealData.profile.fields.find((f) => f.key === 'phone')?.value, '9876543210');

    // Edit & delete single field
    const patchFieldRes = await fetch(`${baseUrl}/api/profile/field`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ key: 'customRoll', value: 'ROLL-2026-01', label: 'Roll Number' }),
    });
    assert.equal(patchFieldRes.status, 200);
    const delFieldRes = await fetch(`${baseUrl}/api/profile/field/customRoll`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(delFieldRes.status, 200);
    const afterDel = await delFieldRes.json();
    assert.equal(afterDel.profile.fieldCount, 12);

    // =========================================================================
    // TEST 2: Document Selection Validation + Permission-Gated OCR
    // =========================================================================
    // Reject unsupported extension (.exe)
    const exeRes = await fetch(`${baseUrl}/api/documents/select`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fileName: 'malware.exe',
        contentBase64: Buffer.from('MZfake').toString('base64'),
      }),
    });
    assert.equal(exeRes.status, 400);

    // Reject fake magic bytes (.png with plain text)
    const fakePngRes = await fetch(`${baseUrl}/api/documents/select`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fileName: 'fake_photo.png',
        contentBase64: Buffer.from('not really png').toString('base64'),
        requirementId: 'passport_photo',
        acceptedFormats: ['jpg', 'jpeg', 'png'],
      }),
    });
    assert.equal(fakePngRes.status, 400);

    // Reject oversized file (> 2 MB)
    const oversizedBuf = Buffer.concat([makeMinimalPdfBuffer(), Buffer.alloc(2 * 1024 * 1024 + 50, 0x20)]);
    const bigRes = await fetch(`${baseUrl}/api/documents/select`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fileName: 'huge_bonafide.pdf',
        contentBase64: oversizedBuf.toString('base64'),
        requirementId: 'bonafide_certificate',
        maxSizeBytes: 2 * 1024 * 1024,
      }),
    });
    assert.equal(bigRes.status, 400);

    // Valid PNG upload + Valid PDF upload for Scholarship bonafide requirement
    const pngRes = await fetch(`${baseUrl}/api/documents/select`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fileName: 'student_photo.png',
        contentBase64: makeMinimalPngBuffer().toString('base64'),
        requirementId: 'passport_photo',
        acceptedFormats: ['jpg', 'jpeg', 'png'],
      }),
    });
    assert.equal(pngRes.status, 200);

    const pdfRes = await fetch(`${baseUrl}/api/documents/select`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fileName: 'bonafide_certificate.pdf',
        contentBase64: makeMinimalPdfBuffer().toString('base64'),
        requirementId: 'bonafide_certificate',
        acceptedFormats: ['pdf', 'jpg', 'jpeg', 'png'],
      }),
    });
    assert.equal(pdfRes.status, 200);

    // Upload readable TXT document & test OCR permission gate
    const txtRes = await fetch(`${baseUrl}/api/documents/select`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fileName: 'student_summary.txt',
        contentBase64: Buffer.from(
          'Student Name: Kavya Rao\nCollege: Metro Tech Institute\nCourse: B.Tech AI\nDate of Birth: 2003-11-20\nAPAAR ID: 998877665544\nIFSC: HDFC0004321\nPassword: should-ignore',
          'utf8'
        ).toString('base64'),
        requirementId: 'address_id_proof',
      }),
    });
    assert.equal(txtRes.status, 200);
    const { document: txtDoc } = await txtRes.json();

    // Must fail with 403 when permissionGranted is false
    const deniedOcrRes = await fetch(`${baseUrl}/api/documents/${txtDoc.id}/ocr`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ permissionGranted: false }),
    });
    assert.equal(deniedOcrRes.status, 403);

    // Succeeds when permissionGranted: true and ignores forbidden secrets
    const okOcrRes = await fetch(`${baseUrl}/api/documents/${txtDoc.id}/ocr`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ permissionGranted: true }),
    });
    assert.equal(okOcrRes.status, 200);
    const ocrPayload = await okOcrRes.json();
    assert.equal(ocrPayload.ocrResult.ok, true);
    assert.equal(ocrPayload.ocrResult.extractedFields.fullName?.value, 'Kavya Rao');
    assert.equal(ocrPayload.ocrResult.extractedFields.apaarId?.value, '998877665544');
    assert.equal(ocrPayload.ocrResult.extractedFields.ifscCode?.value, 'HDFC0004321');
    assert.equal(ocrPayload.ocrResult.extractedFields.password, undefined);

    // =========================================================================
    // TEST 3: Playwright E2E — Profile Reuse Permission Gate (Deny vs Allow)
    // =========================================================================
    // 3A: Deny read_user_profile -> assistant must ask questions manually instead of reusing profile
    const runDenyRes = await fetch(`${baseUrl}/api/tasks/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ instruction: 'I want to apply for a student bus pass' }),
    });
    assert.equal(runDenyRes.status, 200);
    const { task: denyTaskInit } = await runDenyRes.json();

    let sawProfilePermissionPrompt = false;
    let askedManualAfterDeny = false;
    for (let i = 0; i < 15; i += 1) {
      const t = await waitForTask(
        baseUrl,
        headers,
        (x) =>
          x.id === denyTaskInit.id &&
          ['AWAITING_PERMISSION', 'WAITING_FOR_USER', 'FAILED', 'CANCELLED'].includes(x.phase)
      );
      if (t.phase === 'AWAITING_PERMISSION' && t.pendingPermission) {
        if (t.pendingPermission.toolName === 'read_user_profile') {
          sawProfilePermissionPrompt = true;
          // Ensure labels are shown, NEVER raw sensitive values!
          assert.match(t.pendingPermission.prompt, /Full Name|Date of Birth/);
          assert.doesNotMatch(t.pendingPermission.prompt, /2004-08-15/);
          assert.doesNotMatch(t.pendingPermission.prompt, /9876543210/);
          await fetch(`${baseUrl}/api/tasks/${t.id}/approve`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ stepId: t.pendingPermission.stepId, approved: false }),
          });
        } else {
          await fetch(`${baseUrl}/api/tasks/${t.id}/approve`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ stepId: t.pendingPermission.stepId, approved: true }),
          });
        }
        await sleep(30);
        continue;
      }
      if (t.phase === 'WAITING_FOR_USER' && t.pendingQuestion) {
        askedManualAfterDeny = t.pendingQuestion.fieldName === 'fullName' || t.pendingQuestion.fieldName === 'collegeName';
        await fetch(`${baseUrl}/api/tasks/${t.id}/stop`, { method: 'POST', headers });
        break;
      }
      break;
    }
    assert.equal(sawProfilePermissionPrompt, true, 'Must ask permission before reading saved profile');
    assert.equal(askedManualAfterDeny, true, 'Declining read_user_profile must fall back to asking the user');

    // 3B: Approve read_user_profile -> reuses ALL saved profile fields without re-asking!
    const runAllowRes = await fetch(`${baseUrl}/api/tasks/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ instruction: 'I want to apply for a student bus pass' }),
    });
    assert.equal(runAllowRes.status, 200);
    const { task: allowTaskInit } = await runAllowRes.json();

    const askedFieldsWhenProfileAllowed = [];
    let busReviewTask = null;
    for (let i = 0; i < 40; i += 1) {
      const t = await waitForTask(
        baseUrl,
        headers,
        (x) =>
          x.id === allowTaskInit.id &&
          [
            'AWAITING_PERMISSION',
            'WAITING_FOR_USER',
            'AWAITING_SUBMISSION_APPROVAL',
            'COMPLETED',
            'FAILED',
            'CANCELLED',
          ].includes(x.phase)
      );
      if (t.phase === 'AWAITING_PERMISSION' && t.pendingPermission) {
        await fetch(`${baseUrl}/api/tasks/${t.id}/approve`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ stepId: t.pendingPermission.stepId, approved: true }),
        });
        await sleep(30);
        continue;
      }
      if (t.phase === 'WAITING_FOR_USER' && t.pendingQuestion) {
        const fn = t.pendingQuestion.fieldName;
        askedFieldsWhenProfileAllowed.push(fn);
        let ans = 'Yes';
        if (fn === 'busRoute') ans = 'Route 204 - Central Station';
        else if (fn === 'passDuration') ans = '3 Months';
        else if (fn === 'boardingZone') ans = 'Zone B - East Hostel';
        else if (String(fn).startsWith('confirm_')) ans = 'Yes';
        else throw new Error(`Profile reuse should NOT have re-asked saved field '${fn}'!`);

        await fetch(`${baseUrl}/api/tasks/${t.id}/respond`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ stepId: t.pendingQuestion.stepId, answer: ans }),
        });
        await sleep(30);
        continue;
      }
      busReviewTask = t;
      break;
    }

    assert.ok(busReviewTask && busReviewTask.phase === 'AWAITING_SUBMISSION_APPROVAL');
    assert.deepEqual(
      askedFieldsWhenProfileAllowed.sort(),
      ['boardingZone', 'busRoute', 'confirm_confirmenrollment', 'passDuration'].sort(),
      'Assistant must only ask form-specific fields when user approves saved profile reuse'
    );
    assert.ok(
      busReviewTask.applicationReview.items.some((item) => item.source === 'user_profile'),
      'Expected provenance user_profile in pre-submission review'
    );

    // Cancel without submitting
    await fetch(`${baseUrl}/api/tasks/${busReviewTask.id}/submit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ approved: false }),
    });
    await waitForTask(
      baseUrl,
      headers,
      (x) => x.id === busReviewTask.id && x.phase === 'CANCELLED'
    );

    // =========================================================================
    // TEST 4: Playwright E2E — Merit Scholarship with Auto Document Attachment & Checklist
    // =========================================================================
    const runSchRes = await fetch(`${baseUrl}/api/tasks/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ instruction: 'Apply for a student merit scholarship' }),
    });
    assert.equal(runSchRes.status, 200);
    const { task: schInit } = await runSchRes.json();

    const askedScholarshipFields = [];
    let schReviewTask = null;
    for (let i = 0; i < 40; i += 1) {
      const t = await waitForTask(
        baseUrl,
        headers,
        (x) =>
          x.id === schInit.id &&
          [
            'AWAITING_PERMISSION',
            'WAITING_FOR_USER',
            'AWAITING_SUBMISSION_APPROVAL',
            'COMPLETED',
            'FAILED',
            'CANCELLED',
          ].includes(x.phase)
      );
      if (t.phase === 'AWAITING_PERMISSION' && t.pendingPermission) {
        await fetch(`${baseUrl}/api/tasks/${t.id}/approve`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ stepId: t.pendingPermission.stepId, approved: true }),
        });
        await sleep(30);
        continue;
      }
      if (t.phase === 'WAITING_FOR_USER' && t.pendingQuestion) {
        const fn = t.pendingQuestion.fieldName;
        askedScholarshipFields.push(fn);
        let ans = 'Yes';
        if (fn === 'bonafideRef') ans = 'Skip';
        else if (String(fn).startsWith('confirm_')) ans = 'Yes';
        else throw new Error(`Scholarship profile reuse should NOT have re-asked '${fn}'!`);

        await fetch(`${baseUrl}/api/tasks/${t.id}/respond`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ stepId: t.pendingQuestion.stepId, answer: ans }),
        });
        await sleep(30);
        continue;
      }
      schReviewTask = t;
      break;
    }

    assert.ok(schReviewTask && schReviewTask.phase === 'AWAITING_SUBMISSION_APPROVAL');
    assert.ok(
      Array.isArray(schReviewTask.documentChecklist) &&
        schReviewTask.documentChecklist.some(
          (d) => d.id === 'bonafide_certificate' && d.status === 'verified'
        ),
      'Scholarship task documentChecklist must show verified bonafide_certificate'
    );
    assert.ok(
      schReviewTask.applicationReview.items.some(
        (item) => item.controlType === 'file' && item.value === 'bonafide_certificate.pdf'
      ),
      'Pre-submission review must show the attached bonafide_certificate.pdf file'
    );

    // Clear profile endpoint check
    const clearRes = await fetch(`${baseUrl}/api/profile`, { method: 'DELETE', headers });
    assert.equal(clearRes.status, 200);
    const clearBody = await clearRes.json();
    assert.equal(clearBody.profile.fieldCount, 0);

    console.log('PHASE6_E2E_AND_API_TESTS_PASSED');
  } finally {
    await browserManager.closeBrowser();
    await new Promise((resolve) => server.close(resolve));
    cleanDataDir();
  }
}

runPhase6UnitTests();
await runPhase6ApiAndE2ETests();
process.exit(process.exitCode ?? 0);
