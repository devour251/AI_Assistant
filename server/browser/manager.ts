import fs from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Frame, type Locator, type Page } from 'playwright-core';
import { validateSafeUrl } from '../safety/policy.ts';
import { detectPromptInjectionSignals, wrapUntrustedContent } from '../safety/untrusted.ts';
import { inspectPageTree, type FrameElementTarget } from './inspector.ts';
import type { BrowserSessionStatus, PageInspectionSnapshot } from './types.ts';

const SANDBOX_CHROME_PATH =
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';

export interface BrowserActionResult<T = Record<string, unknown>> {
  ok: boolean;
  data?: T;
  error?: string;
  verified: boolean;
  verificationNote: string;
  requiresUserHandoff?: {
    reason: string;
    kind: string;
  };
}

export class BrowserManager {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private runtime: 'chromium' | 'msedge' | 'chrome' = 'chromium';
  private lastSnapshot: PageInspectionSnapshot | null = null;
  private elementTargets = new Map<string, FrameElementTarget>();
  private listeners = new Set<(status: BrowserSessionStatus) => void>();

  onStatusChange(fn: (status: BrowserSessionStatus) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emitStatus(): void {
    const status = this.getStatus();
    for (const listener of this.listeners) {
      listener(status);
    }
  }

  getStatus(): BrowserSessionStatus {
    return {
      open: Boolean(this.browser && this.page && !this.page.isClosed()),
      url: this.page && !this.page.isClosed() ? this.page.url() : null,
      title: this.lastSnapshot?.title ?? null,
      runtime: this.runtime,
      lastSnapshot: this.lastSnapshot,
    };
  }

  private async ensurePage(): Promise<Page> {
    if (this.page && !this.page.isClosed()) {
      return this.page;
    }

    const customExe = (process.env.PLAYWRIGHT_EXECUTABLE_PATH ?? '').trim();
    const headless =
      process.env.PLAYWRIGHT_HEADLESS === '1' ||
      process.platform !== 'win32' ||
      !process.env.DISPLAY;

    if (customExe) {
      this.browser = await chromium.launch({
        executablePath: customExe,
        headless,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      this.runtime = 'chromium';
    } else if (process.platform === 'win32') {
      try {
        this.browser = await chromium.launch({
          channel: 'msedge',
          headless,
        });
        this.runtime = 'msedge';
      } catch {
        this.browser = await chromium.launch({ headless });
        this.runtime = 'chromium';
      }
    } else if (fs.existsSync(SANDBOX_CHROME_PATH)) {
      this.browser = await chromium.launch({
        executablePath: SANDBOX_CHROME_PATH,
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      this.runtime = 'chromium';
    } else {
      this.browser = await chromium.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      this.runtime = 'chromium';
    }

    this.context = await this.browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    this.page = await this.attachNewPage(this.context);
    return this.page;
  }

  private async attachNewPage(context: BrowserContext): Promise<Page> {
    const page = await context.newPage();
    page.on('dialog', (dialog) => {
      void dialog.dismiss().catch(() => {});
    });
    page.on('close', () => {
      if (this.page === page) {
        this.lastSnapshot = null;
        this.elementTargets.clear();
        this.emitStatus();
      }
    });
    return page;
  }

  private async resetTaintedPage(): Promise<void> {
    if (!this.context) return;
    const oldPage = this.page;
    try {
      this.page = await this.attachNewPage(this.context);
    } catch {
      this.page = null;
    }
    if (oldPage && !oldPage.isClosed()) {
      await oldPage.close().catch(() => {});
    }
  }

  private async refreshInspection(): Promise<PageInspectionSnapshot> {
    if (!this.page || this.page.isClosed()) {
      throw new Error('Browser window is not open.');
    }
    const { snapshot, elementTargets } = await inspectPageTree(this.page);
    this.lastSnapshot = snapshot;
    this.elementTargets = elementTargets;
    this.emitStatus();
    return snapshot;
  }

  async navigateTo(rawUrl: string): Promise<BrowserActionResult<{
    opened: boolean;
    url: string;
    domain: string;
    title: string;
    status: number;
    blockers: PageInspectionSnapshot['blockers'];
    mode: string;
  }>> {
    const check = validateSafeUrl(rawUrl);
    if (!check.valid || !check.normalized || !check.domain) {
      return {
        ok: false,
        error: check.reason || 'Invalid or unsafe URL.',
        verified: false,
        verificationNote: 'URL failed safety validation.',
      };
    }

    try {
      const page = await this.ensurePage();
      const response = await page.goto(check.normalized, {
        waitUntil: 'domcontentloaded',
        timeout: 12000,
      });

      const finalUrl = page.url();
      const redirectCheck = validateSafeUrl(finalUrl);
      if (!redirectCheck.valid) {
        await this.resetTaintedPage();
        return {
          ok: false,
          error: `Blocked unsafe redirect target: ${redirectCheck.reason}`,
          verified: false,
          verificationNote: 'Redirect target rejected by URL safety guard.',
        };
      }

      const httpStatus = response?.status() ?? 200;
      if (httpStatus >= 400) {
        await this.refreshInspection().catch(() => null);
        return {
          ok: false,
          error: `Page failed to load (HTTP status ${httpStatus} for ${finalUrl}).`,
          verified: false,
          verificationNote: `Received HTTP ${httpStatus} error response.`,
        };
      }

      const snapshot = await this.refreshInspection();
      const parsedFinal = new URL(finalUrl);
      return {
        ok: true,
        data: {
          opened: true,
          url: finalUrl,
          domain: parsedFinal.hostname,
          title: snapshot.title,
          status: httpStatus,
          blockers: snapshot.blockers,
          mode: `playwright-${this.runtime}`,
        },
        verified: true,
        verificationNote: `Opened '${snapshot.title}' (${finalUrl}) and verified HTTP ${httpStatus}.`,
        requiresUserHandoff:
          snapshot.blockers.length > 0
            ? { reason: snapshot.blockers[0].reason, kind: snapshot.blockers[0].kind }
            : undefined,
      };
    } catch (err) {
      await this.resetTaintedPage();
      const msg = err instanceof Error ? err.message : 'Browser navigation failed.';
      return {
        ok: false,
        error: `Could not load ${check.normalized}: ${msg}`,
        verified: false,
        verificationNote: 'Page navigation failed or timed out.',
      };
    }
  }

  async inspectCurrentPage(): Promise<BrowserActionResult<PageInspectionSnapshot>> {
    if (!this.page || this.page.isClosed()) {
      return {
        ok: false,
        error: 'No browser page is open yet. Open a URL first.',
        verified: false,
        verificationNote: 'Browser not open.',
      };
    }
    try {
      const snapshot = await this.refreshInspection();
      return {
        ok: true,
        data: snapshot,
        verified: true,
        verificationNote: `Inspected '${snapshot.title}': ${snapshot.counts.fields} fields, ${snapshot.counts.dropdowns} dropdowns, ${snapshot.counts.buttons} buttons, ${snapshot.counts.links} links.`,
        requiresUserHandoff:
          snapshot.blockers.length > 0
            ? { reason: snapshot.blockers[0].reason, kind: snapshot.blockers[0].kind }
            : undefined,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to inspect page.',
        verified: false,
        verificationNote: 'Page inspection failed.',
      };
    }
  }

  async readPageContent(): Promise<BrowserActionResult<{
    url: string;
    title: string;
    wrappedContent: string;
    injectionSignals: string[];
    textLength: number;
  }>> {
    if (!this.page || this.page.isClosed()) {
      return {
        ok: false,
        error: 'No browser page is open yet. Open a URL first.',
        verified: false,
        verificationNote: 'Browser not open.',
      };
    }
    try {
      const rawText = await this.page.evaluate(() => (document.body?.innerText || '').trim());
      const title = (await this.page.title().catch(() => '')) || this.page.url();
      const url = this.page.url();
      const injectionSignals = detectPromptInjectionSignals(rawText);
      const wrappedContent = wrapUntrustedContent(url, rawText);
      await this.refreshInspection().catch(() => null);
      return {
        ok: true,
        data: {
          url,
          title,
          wrappedContent,
          injectionSignals,
          textLength: rawText.length,
        },
        verified: true,
        verificationNote: `Read ${rawText.length} characters from '${title}' as untrusted external content.`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to read visible page content.',
        verified: false,
        verificationNote: 'Content read failed.',
      };
    }
  }

  private async resolveLocator(opts: {
    elementId?: string;
    selector?: string;
    label?: string;
    text?: string;
  }): Promise<{ locator: Locator; frame: Frame; target?: FrameElementTarget } | { error: string }> {
    if (!this.page || this.page.isClosed()) {
      return { error: 'No browser page is open yet.' };
    }

    // Refresh inspection map if elementId lookup is stale or empty
    if (opts.elementId && !this.elementTargets.has(opts.elementId)) {
      await this.refreshInspection().catch(() => null);
    }

    if (opts.elementId) {
      const target = this.elementTargets.get(opts.elementId);
      if (!target) {
        return { error: `Element '${opts.elementId}' was not found on the current page.` };
      }
      const frame =
        this.page.frames().find((f) => f.url() === target.frameUrl) ?? this.page.mainFrame();
      const locator = frame.locator(`[data-ua-el-id="${opts.elementId}"]`).first();
      const count = await locator.count();
      if (count === 0) {
        return { error: `Element '${opts.elementId}' (${target.descriptor.label}) is no longer present in the DOM.` };
      }
      return { locator, frame, target };
    }

    const allFrames = [this.page.mainFrame(), ...this.page.frames().filter((f) => f !== this.page!.mainFrame())];

    if (opts.selector) {
      for (const frame of allFrames) {
        const locator = frame.locator(opts.selector).first();
        if ((await locator.count().catch(() => 0)) > 0) {
          return { locator, frame };
        }
      }
      return { error: `Selector '${opts.selector}' did not match any element on the page.` };
    }

    if (opts.label) {
      for (const frame of allFrames) {
        const locator = frame.getByLabel(opts.label, { exact: false }).first();
        if ((await locator.count().catch(() => 0)) > 0) {
          return { locator, frame };
        }
      }
      return { error: `Field with label '${opts.label}' was not found on the page.` };
    }

    if (opts.text) {
      for (const frame of allFrames) {
        const byRoleBtn = frame.getByRole('button', { name: opts.text, exact: false }).first();
        if ((await byRoleBtn.count().catch(() => 0)) > 0) {
          return { locator: byRoleBtn, frame };
        }
        const byRoleLink = frame.getByRole('link', { name: opts.text, exact: false }).first();
        if ((await byRoleLink.count().catch(() => 0)) > 0) {
          return { locator: byRoleLink, frame };
        }
        const byText = frame.getByText(opts.text, { exact: false }).first();
        if ((await byText.count().catch(() => 0)) > 0) {
          return { locator: byText, frame };
        }
      }
      return { error: `Clickable element '${opts.text}' was not found on the page.` };
    }

    return { error: 'Must specify elementId, selector, label, or text.' };
  }

  private async highlightLocator(locator: Locator, color = '#2563eb'): Promise<void> {
    await locator
      .evaluate((el, borderColor) => {
        const htmlEl = el as HTMLElement;
        htmlEl.scrollIntoView?.({ block: 'center', behavior: 'instant' as ScrollBehavior });
        htmlEl.dataset.uaPrevOutline = htmlEl.style.outline || '';
        htmlEl.dataset.uaPrevOutlineOffset = htmlEl.style.outlineOffset || '';
        htmlEl.style.outline = `2px solid ${borderColor}`;
        htmlEl.style.outlineOffset = '2px';
      }, color)
      .catch(() => {});
  }

  async clickElement(opts: {
    elementId?: string;
    selector?: string;
    text?: string;
  }): Promise<BrowserActionResult<{
    clickedLabel: string;
    beforeUrl: string;
    afterUrl: string;
    navigated: boolean;
    title: string;
    validationAlerts: string[];
  }>> {
    const resolved = await this.resolveLocator(opts);
    if ('error' in resolved) {
      return {
        ok: false,
        error: resolved.error,
        verified: false,
        verificationNote: 'Target element missing.',
      };
    }

    const { locator, target } = resolved;
    const label = target?.descriptor.label || opts.text || opts.selector || opts.elementId || 'element';

    if (
      target?.descriptor.disabled ||
      (await locator.isDisabled().catch(() => false))
    ) {
      return {
        ok: false,
        error: `Cannot click disabled element '${label}'.`,
        verified: false,
        verificationNote: 'Element is disabled.',
      };
    }

    if (
      target &&
      /\b(captcha|otp)\b/i.test(`${target.descriptor.label} ${target.descriptor.id ?? ''}`)
    ) {
      return {
        ok: false,
        error: 'Blocked clicking CAPTCHA/OTP control. User must complete this manually.',
        verified: false,
        verificationNote: 'Protected security checkpoint.',
        requiresUserHandoff: { reason: 'CAPTCHA/OTP checkpoint requires human action.', kind: 'captcha' },
      };
    }

    const beforeUrl = this.page!.url();
    try {
      await this.highlightLocator(locator, '#2563eb');
      await locator.click({ timeout: 5000 });
      await this.page!.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {});
      // Give client-side SPA/form submit handlers a brief tick to update URL or alerts
      await new Promise((r) => setTimeout(r, 80));
      const snapshot = await this.refreshInspection();
      const afterUrl = snapshot.url;
      const navigated = afterUrl !== beforeUrl;

      return {
        ok: true,
        data: {
          clickedLabel: label,
          beforeUrl,
          afterUrl,
          navigated,
          title: snapshot.title,
          validationAlerts: snapshot.validationAlerts,
        },
        verified: true,
        verificationNote: navigated
          ? `Clicked '${label}' and verified navigation to ${afterUrl}.`
          : `Clicked '${label}' and re-read page state (${snapshot.validationAlerts.length ? `alerts: ${snapshot.validationAlerts.join('; ')}` : 'state updated'}).`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : `Failed to click '${label}'.`,
        verified: false,
        verificationNote: 'Click failed or element is not visible/interactable.',
      };
    }
  }

  async fillFormField(opts: {
    elementId?: string;
    selector?: string;
    label?: string;
    value: string;
  }): Promise<BrowserActionResult<{
    fieldLabel: string;
    verifiedValue: string;
    controlType: string;
  }>> {
    const resolved = await this.resolveLocator({
      elementId: opts.elementId,
      selector: opts.selector,
      label: opts.label,
    });
    if ('error' in resolved) {
      return {
        ok: false,
        error: resolved.error,
        verified: false,
        verificationNote: 'Target field missing.',
      };
    }

    const { locator, target: initialTarget } = resolved;
    const uaId = initialTarget
      ? null
      : await locator.getAttribute('data-ua-el-id').catch(() => null);
    const target = initialTarget ?? (uaId ? this.elementTargets.get(uaId) : undefined);
    const fieldLabel = target?.descriptor.label || opts.label || opts.selector || opts.elementId || 'field';
    const controlType =
      target?.descriptor.controlType ||
      (await locator.getAttribute('type').catch(() => 'text')) ||
      'text';
    const domMeta = `${fieldLabel} ${target?.descriptor.name ?? ''} ${target?.descriptor.id ?? ''} ${target?.descriptor.placeholder ?? ''}`;

    if (
      controlType === 'password' ||
      /(?:password|passcode|captcha|cvv|\botp\b|\bpin\b|2fa|totp|verification[\s_-]*code|card[\s_-]*number|credit[\s_-]*card|debit[\s_-]*card|card[\s_-]*expir)/i.test(domMeta)
    ) {
      return {
        ok: false,
        error: `Refused to auto-fill sensitive security/payment field '${fieldLabel}'. User must enter this manually.`,
        verified: false,
        verificationNote: 'Blocked filling password/OTP/CAPTCHA/payment field.',
        requiresUserHandoff: {
          reason: `Sensitive field '${fieldLabel}' requires manual user entry.`,
          kind: controlType === 'password' ? 'password' : 'captcha',
        },
      };
    }

    if (target?.descriptor.visible === false || !(await locator.isVisible().catch(() => false))) {
      return {
        ok: false,
        error: `Field '${fieldLabel}' is hidden and cannot be interacted with safely.`,
        verified: false,
        verificationNote: 'Refused to fill hidden decoy/invisible field.',
      };
    }

    if (target?.descriptor.disabled || (await locator.isDisabled().catch(() => false))) {
      return {
        ok: false,
        error: `Field '${fieldLabel}' is disabled/read-only.`,
        verified: false,
        verificationNote: 'Field is disabled.',
      };
    }

    try {
      await this.highlightLocator(locator, '#2563eb');
      if (controlType === 'checkbox') {
        const wantChecked = ['true', '1', 'yes', 'check', 'checked'].includes(
          opts.value.trim().toLowerCase()
        );
        if (wantChecked) await locator.check({ timeout: 5000 });
        else await locator.uncheck({ timeout: 5000 });
        const actualChecked = await locator.isChecked();
        await this.refreshInspection().catch(() => null);
        if (actualChecked !== wantChecked) {
          return {
            ok: false,
            error: `Checkbox verification failed for '${fieldLabel}'.`,
            verified: false,
            verificationNote: 'Checkbox state mismatch after click.',
          };
        }
        await this.highlightLocator(locator, '#16a34a');
        return {
          ok: true,
          data: {
            fieldLabel,
            verifiedValue: actualChecked ? 'checked' : 'unchecked',
            controlType,
          },
          verified: true,
          verificationNote: `Verified checkbox '${fieldLabel}' is ${actualChecked ? 'checked' : 'unchecked'}.`,
        };
      }

      if (controlType === 'radio') {
        await locator.check({ timeout: 5000 });
        const actualChecked = await locator.isChecked();
        await this.refreshInspection().catch(() => null);
        if (!actualChecked) {
          return {
            ok: false,
            error: `Radio button verification failed for '${fieldLabel}'.`,
            verified: false,
            verificationNote: 'Radio state mismatch.',
          };
        }
        await this.highlightLocator(locator, '#16a34a');
        return {
          ok: true,
          data: { fieldLabel, verifiedValue: 'selected', controlType },
          verified: true,
          verificationNote: `Verified radio option '${fieldLabel}' is selected.`,
        };
      }

      await locator.fill(opts.value, { timeout: 5000 });
      const actualValue = await locator.inputValue();
      await this.refreshInspection().catch(() => null);

      if (actualValue !== opts.value) {
        return {
          ok: false,
          error: `Value verification failed for '${fieldLabel}': expected '${opts.value}' but field holds '${actualValue}'.`,
          verified: false,
          verificationNote: 'Post-fill value check mismatch (e.g. maxlength truncation).',
        };
      }

      await this.highlightLocator(locator, '#16a34a');
      return {
        ok: true,
        data: { fieldLabel, verifiedValue: actualValue, controlType },
        verified: true,
        verificationNote: `Entered value into '${fieldLabel}' and re-read field to verify match.`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : `Failed to enter text into '${fieldLabel}'.`,
        verified: false,
        verificationNote: 'Field input error.',
      };
    }
  }

  async selectDropdownOption(opts: {
    elementId?: string;
    selector?: string;
    label?: string;
    option: string;
  }): Promise<BrowserActionResult<{
    dropdownLabel: string;
    selectedLabel: string;
    selectedValue: string;
  }>> {
    const resolved = await this.resolveLocator({
      elementId: opts.elementId,
      selector: opts.selector,
      label: opts.label,
    });
    if ('error' in resolved) {
      return {
        ok: false,
        error: resolved.error,
        verified: false,
        verificationNote: 'Target dropdown missing.',
      };
    }

    const { locator, frame, target } = resolved;
    const dropdownLabel =
      target?.descriptor.label || opts.label || opts.selector || opts.elementId || 'dropdown';
    const tagName = await locator.evaluate((el) => el.tagName.toLowerCase());
    const role = await locator.getAttribute('role');

    try {
      await this.highlightLocator(locator, '#2563eb');
      if (tagName === 'select') {
        const matched = await locator.evaluate((el, desired) => {
          const sel = el as HTMLSelectElement;
          const lower = desired.trim().toLowerCase();
          const opt = Array.from(sel.options).find(
            (o) =>
              o.value.toLowerCase() === lower ||
              o.text.trim().toLowerCase() === lower ||
              o.text.trim().toLowerCase().includes(lower)
          );
          return opt ? { value: opt.value, label: opt.text.trim() } : null;
        }, opts.option);

        if (!matched) {
          return {
            ok: false,
            error: `Option '${opts.option}' was not found in dropdown '${dropdownLabel}'.`,
            verified: false,
            verificationNote: 'Dropdown option not available.',
          };
        }

        await locator.selectOption(matched.value, { timeout: 5000 });
        const actual = await locator.evaluate((el) => {
          const sel = el as HTMLSelectElement;
          return {
            value: sel.value,
            label: sel.selectedOptions?.[0]?.text?.trim() || '',
          };
        });
        await this.refreshInspection().catch(() => null);

        if (actual.value !== matched.value) {
          return {
            ok: false,
            error: `Dropdown verification failed for '${dropdownLabel}'.`,
            verified: false,
            verificationNote: 'Selected value mismatch.',
          };
        }

        await this.highlightLocator(locator, '#16a34a');
        return {
          ok: true,
          data: {
            dropdownLabel,
            selectedLabel: actual.label,
            selectedValue: actual.value,
          },
          verified: true,
          verificationNote: `Selected '${actual.label}' in '${dropdownLabel}' and verified state.`,
        };
      }

      if (role === 'combobox') {
        const controlsId = await locator.getAttribute('aria-controls');
        await locator.click({ timeout: 5000 });
        const listbox = controlsId
          ? frame.locator(`#${controlsId}`)
          : frame.locator('[role="listbox"]').first();
        const optionLoc = listbox
          .locator('[role="option"]')
          .filter({ hasText: opts.option })
          .first();

        if ((await optionLoc.count()) === 0) {
          return {
            ok: false,
            error: `Custom dropdown option '${opts.option}' was not found in '${dropdownLabel}'.`,
            verified: false,
            verificationNote: 'Custom option missing.',
          };
        }

        const optValue = (await optionLoc.getAttribute('data-value')) || opts.option;
        const optLabel = ((await optionLoc.textContent()) || opts.option).trim();
        await optionLoc.click({ timeout: 5000 });

        const actualText = ((await locator.textContent()) || '').trim();
        await this.refreshInspection().catch(() => null);

        if (!actualText.toLowerCase().includes(optLabel.toLowerCase())) {
          return {
            ok: false,
            error: `Custom dropdown verification failed for '${dropdownLabel}'.`,
            verified: false,
            verificationNote: 'Combobox text did not update to selected option.',
          };
        }

        await this.highlightLocator(locator, '#16a34a');
        return {
          ok: true,
          data: {
            dropdownLabel,
            selectedLabel: actualText,
            selectedValue: optValue,
          },
          verified: true,
          verificationNote: `Selected '${actualText}' in custom dropdown '${dropdownLabel}' and verified.`,
        };
      }

      return {
        ok: false,
        error: `Element '${dropdownLabel}' is not a <select> or accessible combobox.`,
        verified: false,
        verificationNote: 'Unsupported dropdown element type.',
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : `Failed to select dropdown option.`,
        verified: false,
        verificationNote: 'Dropdown selection error.',
      };
    }
  }

  async attachFileToInput(opts: {
    elementId?: string;
    selector?: string;
    label?: string;
    filePath: string;
    fileName: string;
  }): Promise<BrowserActionResult<{
    fieldLabel: string;
    fileName: string;
    attached: boolean;
  }>> {
    if (!fs.existsSync(opts.filePath)) {
      return {
        ok: false,
        error: `Selected document "${opts.fileName}" is missing from the document vault.`,
        verified: false,
        verificationNote: 'Confined file missing.',
      };
    }

    const resolved = await this.resolveLocator({
      elementId: opts.elementId,
      selector: opts.selector,
      label: opts.label,
    });
    if ('error' in resolved) {
      return {
        ok: false,
        error: resolved.error,
        verified: false,
        verificationNote: 'Target file upload input missing.',
      };
    }

    const { locator, target } = resolved;
    const fieldLabel = target?.descriptor.label || opts.label || opts.selector || opts.elementId || 'file upload';
    const controlType =
      target?.descriptor.controlType ||
      (await locator.getAttribute('type').catch(() => '')) ||
      '';

    if (controlType.toLowerCase() !== 'file') {
      return {
        ok: false,
        error: `Element '${fieldLabel}' is not a file upload input.`,
        verified: false,
        verificationNote: 'Target is not input[type=file].',
      };
    }

    if (target?.descriptor.disabled || (await locator.isDisabled().catch(() => false))) {
      return {
        ok: false,
        error: `File upload field '${fieldLabel}' is disabled.`,
        verified: false,
        verificationNote: 'File input is disabled.',
      };
    }

    try {
      await this.highlightLocator(locator, '#2563eb');
      await locator.setInputFiles(opts.filePath);
      const attachedName = await locator.evaluate((el) => {
        const inp = el as HTMLInputElement;
        return inp.files && inp.files.length > 0 ? inp.files[0].name : '';
      });
      await this.refreshInspection().catch(() => null);

      if (!attachedName) {
        return {
          ok: false,
          error: `Browser did not retain attached file "${opts.fileName}" on '${fieldLabel}'.`,
          verified: false,
          verificationNote: 'Post-attach file input verification failed.',
        };
      }

      await this.highlightLocator(locator, '#16a34a');
      return {
        ok: true,
        data: {
          fieldLabel,
          fileName: opts.fileName,
          attached: true,
        },
        verified: true,
        verificationNote: `Attached "${opts.fileName}" to '${fieldLabel}' and verified browser file input state.`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : `Failed to attach "${opts.fileName}".`,
        verified: false,
        verificationNote: 'File attachment failed.',
      };
    }
  }

  async closeBrowser(): Promise<void> {
    this.lastSnapshot = null;
    this.elementTargets.clear();
    if (this.page && !this.page.isClosed()) {
      await this.page.close().catch(() => {});
    }
    this.page = null;
    if (this.context) {
      await this.context.close().catch(() => {});
    }
    this.context = null;
    if (this.browser) {
      await this.browser.close().catch(() => {});
    }
    this.browser = null;
    this.emitStatus();
  }
}
