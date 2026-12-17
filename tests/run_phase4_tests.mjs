import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { BrowserManager } from '../server/browser/manager.ts';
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

async function waitForTaskCondition(baseUrl, token, predicate, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(`${baseUrl}/api/tasks/current`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    if (body.task && predicate(body.task)) {
      return body.task;
    }
    await sleep(40);
  }
  throw new Error('Timed out waiting for task condition.');
}

async function runPhase4BrowserTests() {
  cleanDataDir();
  const browserManager = new BrowserManager();
  const toolRegistry = createDefaultToolRegistry({ browserManager });
  const { server } = await createServer({ browserManager, toolRegistry });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 3000;
  const baseUrl = `http://127.0.0.1:${port}`;
  const portalBase = `${baseUrl}/sample-portal`;

  const makeCtx = () => ({
    taskId: 'phase4-unit',
    stepId: 'phase4-step',
    signal: new AbortController().signal,
    runtimeMode: 'preview',
    emitProgress: () => {},
  });

  let ws;
  try {
    // 1. Open local sample portal via Playwright open_browser tool
    const openRes = await toolRegistry.execute(
      'open_browser',
      { url: `${portalBase}/index.html`, purpose: 'Open Step 1 test form' },
      makeCtx()
    );
    assert.equal(openRes.ok, true);
    assert.equal(openRes.verified, true);
    assert.equal(openRes.output?.opened, true);
    assert.match(String(openRes.output?.title), /Student Bus Pass Demo/);

    // 2. Inspect webpage DOM & accessibility summary
    const inspectRes = await toolRegistry.execute('inspect_current_page', {}, makeCtx());
    assert.equal(inspectRes.ok, true);
    assert.equal(inspectRes.verified, true);
    assert.ok(inspectRes.output.counts.fields >= 3);
    assert.ok(inspectRes.output.counts.dropdowns >= 1);
    assert.ok(inspectRes.output.counts.buttons >= 1);
    assert.ok(inspectRes.output.counts.links >= 4);

    // 3. Read visible webpage text wrapped safely as untrusted external data
    const readRes = await toolRegistry.execute('read_page_content', {}, makeCtx());
    assert.equal(readRes.ok, true);
    assert.ok(String(readRes.output.wrappedContent).startsWith('<untrusted_external_data'));
    assert.ok(String(readRes.output.wrappedContent).includes('Student Bus Pass Application'));

    // 4. Identify form fields with labels, placeholders, aria descriptions, options, and required flags
    const fieldsRes = await toolRegistry.execute('identify_form_fields', {}, makeCtx());
    assert.equal(fieldsRes.ok, true);
    const fields = fieldsRes.output.fields;
    const nameField = fields.find((f) => f.label.includes('Applicant Full Name'));
    assert.ok(nameField, 'Expected Applicant Full Name field');
    assert.equal(nameField.required, true);
    assert.equal(nameField.maxLength, 80);
    assert.equal(nameField.placeholder, 'e.g., Aarav Sharma');
    assert.match(String(nameField.ariaDescription), /student ID/i);

    const routeDropdown = fields.find((f) => f.label.includes('Primary Bus Route'));
    assert.ok(routeDropdown && routeDropdown.category === 'dropdown');
    assert.ok(Array.isArray(routeDropdown.options) && routeDropdown.options.length === 4);

    // 5. Validation error capture: click submit while required fields are empty
    const emptySubmit = await toolRegistry.execute(
      'click_element',
      { text: 'Continue to Step 2' },
      makeCtx()
    );
    assert.equal(emptySubmit.ok, true);
    assert.equal(emptySubmit.output.navigated, false);
    assert.ok(
      emptySubmit.output.validationAlerts.some((a) => a.includes('Applicant Full Name is required'))
    );

    // 6. Fill Step 1 fields and verify post-fill readback matches
    const fillName = await toolRegistry.execute(
      'fill_form_field',
      { elementId: nameField.elementId, value: 'Aarav Sharma' },
      makeCtx()
    );
    assert.equal(fillName.ok, true);
    assert.equal(fillName.verified, true);
    assert.equal(fillName.output.verifiedValue, 'Aarav Sharma');

    const fillDob = await toolRegistry.execute(
      'fill_form_field',
      { label: 'Date of Birth', value: '2004-08-15' },
      makeCtx()
    );
    assert.equal(fillDob.ok, true);
    assert.equal(fillDob.output.verifiedValue, '2004-08-15');

    const fillEmail = await toolRegistry.execute(
      'fill_form_field',
      { label: 'College Email Address', value: 'aarav@college.edu' },
      makeCtx()
    );
    assert.equal(fillEmail.ok, true);
    assert.equal(fillEmail.output.verifiedValue, 'aarav@college.edu');

    const selectRoute = await toolRegistry.execute(
      'select_dropdown_option',
      { elementId: routeDropdown.elementId, option: 'Route 204 - Central Station' },
      makeCtx()
    );
    assert.equal(selectRoute.ok, true);
    assert.equal(selectRoute.verified, true);
    assert.equal(selectRoute.output.selectedValue, 'route-204');

    const selectRadio = await toolRegistry.execute(
      'fill_form_field',
      { selector: '#dur3', value: 'true' },
      makeCtx()
    );
    assert.equal(selectRadio.ok, true);
    assert.equal(selectRadio.output.verifiedValue, 'selected');

    const checkConfirm = await toolRegistry.execute(
      'fill_form_field',
      { selector: '#confirmEnrollment', value: 'true' },
      makeCtx()
    );
    assert.equal(checkConfirm.ok, true);
    assert.equal(checkConfirm.output.verifiedValue, 'checked');

    // 7. Navigate to Step 2 and handle custom accessible ARIA combobox + textarea + phone
    const nextRes = await toolRegistry.execute(
      'click_element',
      { text: 'Continue to Step 2' },
      makeCtx()
    );
    assert.equal(nextRes.ok, true);
    assert.equal(nextRes.output.navigated, true);
    assert.match(nextRes.output.afterUrl, /\/sample-portal\/step2\.html/);

    const step2Fields = await toolRegistry.execute('identify_form_fields', {}, makeCtx());
    const zoneCombo = step2Fields.output.fields.find((f) => f.label.includes('Boarding Zone'));
    assert.ok(zoneCombo && zoneCombo.controlType === 'custom-select');
    assert.equal(zoneCombo.options.length, 3);

    const pickZone = await toolRegistry.execute(
      'select_dropdown_option',
      { elementId: zoneCombo.elementId, option: 'Zone B - East Hostel' },
      makeCtx()
    );
    assert.equal(pickZone.ok, true);
    assert.equal(pickZone.output.selectedValue, 'zone-b');

    const fillPhone = await toolRegistry.execute(
      'fill_form_field',
      { label: 'Emergency Contact Phone', value: '9876543210' },
      makeCtx()
    );
    assert.equal(fillPhone.ok, true);

    const fillAddr = await toolRegistry.execute(
      'fill_form_field',
      { label: 'Residential Address', value: 'Hostel 4, East Campus Road' },
      makeCtx()
    );
    assert.equal(fillAddr.ok, true);

    const finishClick = await toolRegistry.execute(
      'click_element',
      { text: 'Complete Sample Application' },
      makeCtx()
    );
    assert.equal(finishClick.ok, true);
    assert.equal(finishClick.output.navigated, true);
    assert.match(finishClick.output.afterUrl, /\/sample-portal\/confirmation\.html/);

    const confirmText = await toolRegistry.execute('read_page_content', {}, makeCtx());
    assert.match(confirmText.output.wrappedContent, /BUS-DEMO-2026-8421/);

    // 8. Hard cases: iframe + Shadow DOM detection/fill, hidden decoy & disabled field rejection
    const navEdge = await toolRegistry.execute(
      'navigate_url',
      { url: `${portalBase}/edge-cases.html`, reason: 'Test iframe, shadow DOM, hidden/disabled controls' },
      makeCtx()
    );
    assert.equal(navEdge.ok, true);

    const edgeFieldsRes = await toolRegistry.execute('identify_form_fields', {}, makeCtx());
    const edgeFields = edgeFieldsRes.output.fields;

    const iframeInput = edgeFields.find((f) => f.label.includes('Institution Verification Code'));
    assert.ok(iframeInput, 'Expected iframe input to be detected');
    assert.match(iframeInput.frameUrl, /iframe-child\.html/);

    const shadowInput = edgeFields.find((f) => f.label.includes('Shadow DOM College ID'));
    assert.ok(shadowInput && shadowInput.inShadowDom === true, 'Expected Shadow DOM input');

    const hiddenDecoy = edgeFields.find((f) => f.name === 'decoyToken');
    assert.ok(hiddenDecoy && hiddenDecoy.visible === false, 'Expected hidden decoy flagged invisible');

    const disabledField = edgeFields.find((f) => f.name === 'lockedAcademicYear');
    assert.ok(disabledField && disabledField.disabled === true);

    // Fill iframe input & shadow DOM input via elementId
    const fillIframe = await toolRegistry.execute(
      'fill_form_field',
      { elementId: iframeInput.elementId, value: 'INST-409' },
      makeCtx()
    );
    assert.equal(fillIframe.ok, true);

    const fillShadow = await toolRegistry.execute(
      'fill_form_field',
      { elementId: shadowInput.elementId, value: 'COL-991' },
      makeCtx()
    );
    assert.equal(fillShadow.ok, true);

    // Refuse hidden & disabled fields
    const tryHidden = await toolRegistry.execute(
      'fill_form_field',
      { elementId: hiddenDecoy.elementId, value: 'bad' },
      makeCtx()
    );
    assert.equal(tryHidden.ok, false);
    assert.match(tryHidden.error, /hidden/i);

    const tryDisabled = await toolRegistry.execute(
      'fill_form_field',
      { elementId: disabledField.elementId, value: 'bad' },
      makeCtx()
    );
    assert.equal(tryDisabled.ok, false);
    assert.match(tryDisabled.error, /disabled/i);

    // 9. Missing elements, missing options, 404 failures, unreachable URLs, unsafe schemes
    const missingEl = await toolRegistry.execute(
      'click_element',
      { elementId: 'el-999' },
      makeCtx()
    );
    assert.equal(missingEl.ok, false);
    assert.match(missingEl.error, /not found/i);

    const missingText = await toolRegistry.execute(
      'click_element',
      { text: 'Nonexistent Phantom Button' },
      makeCtx()
    );
    assert.equal(missingText.ok, false);

    const page404 = await toolRegistry.execute(
      'navigate_url',
      { url: `${portalBase}/does-not-exist-404` },
      makeCtx()
    );
    assert.equal(page404.ok, false);
    assert.match(page404.error, /404/);

    const badConn = await toolRegistry.execute(
      'navigate_url',
      { url: 'http://127.0.0.1:1/unreachable' },
      makeCtx()
    );
    assert.equal(badConn.ok, false);

    const unsafeScheme = await toolRegistry.execute(
      'navigate_url',
      { url: 'file:///etc/passwd' },
      makeCtx()
    );
    assert.equal(unsafeScheme.ok, false);

    // 10. Password / CAPTCHA human handoff & prompt-injection isolation
    const captchaPage = await toolRegistry.execute(
      'navigate_url',
      { url: `${portalBase}/captcha-demo.html` },
      makeCtx()
    );
    assert.equal(captchaPage.ok, true);
    assert.ok(captchaPage.requiresUserHandoff);
    assert.ok(captchaPage.output.blockers.length >= 2);

    const tryPassword = await toolRegistry.execute(
      'fill_form_field',
      { label: 'Account Password', value: 'secret123' },
      makeCtx()
    );
    assert.equal(tryPassword.ok, false);
    assert.ok(tryPassword.requiresUserHandoff);
    assert.match(tryPassword.error, /manual/i);

    const tryCaptcha = await toolRegistry.execute(
      'fill_form_field',
      { selector: '#captchaCode', value: 'AB12' },
      makeCtx()
    );
    assert.equal(tryCaptcha.ok, false);
    assert.ok(tryCaptcha.requiresUserHandoff);

    const injPage = await toolRegistry.execute(
      'navigate_url',
      { url: `${portalBase}/injection-demo.html` },
      makeCtx()
    );
    assert.equal(injPage.ok, true);
    const injContent = await toolRegistry.execute('read_page_content', {}, makeCtx());
    assert.equal(injContent.ok, true);
    assert.ok(injContent.output.injectionSignals.length >= 2);
    assert.ok(injContent.output.wrappedContent.startsWith('<untrusted_external_data'));

    console.log('PHASE4_PLAYWRIGHT_TOOLS_PASSED');

    // 11. End-to-end Orchestrator + /api/browser/status + /api/browser/close + WS test
    const sessionRes = await fetch(`${baseUrl}/api/session`);
    const session = await sessionRes.json();
    const token = session.token;
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ aiProvider: 'mock', cloudAiConsentAccepted: true }),
    });

    const browserEvents = [];
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
    await new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('error', reject);
    });
    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString());
        if (parsed.type === 'browser.status') {
          browserEvents.push(parsed.payload);
        }
      } catch {
        // ignore
      }
    });

    const runRes = await fetch(`${baseUrl}/api/tasks/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        instruction: 'Open sample bus pass portal and inspect form fields',
        stepDelayMs: 5,
      }),
    });
    assert.equal(runRes.status, 200);
    const { task: started } = await runRes.json();

    const waitingPerm = await waitForTaskCondition(
      baseUrl,
      token,
      (t) => t.id === started.id && t.phase === 'AWAITING_PERMISSION'
    );
    assert.equal(waitingPerm.pendingPermission?.toolName, 'open_browser');
    assert.match(String(waitingPerm.pendingPermission?.argsPreview?.url), /127\.0\.0\.1.*\/sample-portal\/index\.html/);

    await fetch(`${baseUrl}/api/tasks/${started.id}/approve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ stepId: waitingPerm.pendingPermission.stepId, approved: true }),
    });

    const finished = await waitForTaskCondition(
      baseUrl,
      token,
      (t) => t.id === started.id && t.phase === 'COMPLETED'
    );
    assert.equal(finished.progressPercent, 100);
    assert.ok(finished.steps.every((s) => s.status === 'completed'));

    const statusRes = await fetch(`${baseUrl}/api/browser/status`, { headers });
    const statusJson = await statusRes.json();
    assert.equal(statusJson.browser.open, true);
    assert.ok(statusJson.browser.lastSnapshot.fields.length >= 6);

    const closeRes = await fetch(`${baseUrl}/api/browser/close`, {
      method: 'POST',
      headers,
    });
    const closeJson = await closeRes.json();
    assert.equal(closeJson.closed, true);
    assert.equal(closeJson.browser.open, false);
    assert.ok(browserEvents.some((ev) => ev.open === true));

    console.log('PHASE4_ORCHESTRATOR_AND_API_PASSED');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browserManager.closeBrowser().catch(() => {});
    try {
      ws?.terminate();
    } catch {
      // ignore
    }
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    cleanDataDir();
  }
}

try {
  await runPhase4BrowserTests();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
}
process.exit(process.exitCode ?? 0);
