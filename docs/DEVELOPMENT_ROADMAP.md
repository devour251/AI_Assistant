# DEVELOPMENT_ROADMAP.md

Status: **PROPOSED – awaiting owner approval.**
Rules: one phase at a time · every feature tested before "done" · fix errors before moving on · never replace a working implementation with an untested one · ask before paid services, destructive actions, sensitive permissions, or architecture changes.

Spec phases 1–10 are kept exactly. **Phase 0 (setup) is added** because nothing can be built or tested without the Windows toolchain (see ADR-012).

Each phase is split into small **steps** (named e.g. 1.1, 1.2). One step per working chunk; docs updated after every step, and a full handoff at the end of every phase.

Test tiers (details in `TESTING.md`): **T1** automated in my sandbox · **T2** automated script you run on Windows · **T3** manual checklist on Windows.

---

## Phase 0 – Environment & project foundation  *(added)*
**Goal:** a verified toolchain and empty-but-running project skeleton.
**Steps**
- 0.1 Tool installation guide + `setup_windows.ps1` (checks, never silently installs) for Git, Node LTS, Rust, VS Build Tools (C++), WebView2, Python 3.12.
- 0.2 Create folder structure, `.gitignore` (blocks secrets), README, `.env.example`.
- 0.3 Backend skeleton: FastAPI `/health`, pytest wired up.
- 0.4 Frontend skeleton: Vite + React + TS strict, Vitest wired up.
- 0.5 Tauri "hello window" builds and runs on Windows.
- 0.6 `run_tests.ps1` runs everything; `collect_diagnostics.ps1`.

**Tests:** T1 backend + frontend unit smoke tests · T2 `setup_windows.ps1 --check` output · T3 hello window opens.
**Done when:** you can run one command and see the app window + a passing test summary; docs updated.
**Needs approval:** installing developer tools on your PC.

---

## Phase 1 – Desktop application & background functionality
**Spec:** MVP 1–4; FR-A1…A8
**Steps**
- 1.1 Tauri tray icon + menu (Open, Settings, Pause, Quit).
- 1.2 Single-instance guard; close-to-tray (window close ≠ quit).
- 1.3 Global hotkey (configurable; conflict detection) to show/hide the floating window.
- 1.4 Floating frameless always-on-top assistant window (placeholder chat UI), correct focus behaviour.
- 1.5 Python sidecar: Tauri starts it on a random port with a per-launch token, monitors it, restarts on crash, kills it on quit.
- 1.6 Secure local API: 127.0.0.1 bind, token auth, Origin check, WebSocket "ping".
- 1.7 Autostart toggle (off by default) + Settings page for hotkey/autostart.

**Tests**
- T1: API auth tests (no token → 401, wrong origin → rejected), health, WS ping; React component tests.
- T2: script verifies sidecar starts/stops, no orphan `python` process after quit.
- T3 checklist: tray icon visible · menu works · hotkey opens/closes from any app · closing window leaves tray + backend running · Quit stops everything · autostart works after sign-out/sign-in · second launch focuses existing instance · window does not steal focus unexpectedly.

**Done when:** all T1/T2 pass, T3 checklist 100% ticked by you, docs + handoff written.

---

## Phase 2 – Conversational AI integration
**Spec:** MVP 5–6; FR-B1–B3, FR-G7, FR-J2
**Steps**
- 2.1 LLM provider interface + **mock provider** (deterministic, free).
- 2.2 First real adapter (provider chosen by you).
- 2.3 API-key entry in Settings → Windows Credential Manager (never shown again, never logged).
- 2.4 Chat UI with streaming text, conversation history, stop button.
- 2.5 System prompt v1 (assistant identity, honesty rules, no-invention rule).
- 2.6 Usage/cost counter + spending cap; first-run cloud-AI consent notice.
- 2.7 Error handling: no key, bad key, rate limit, offline, timeout – each with a clear plain-language message.

**Tests**
- T1: provider contract tests against mock; context-retention test (multi-turn); error-path tests; verify key never appears in logs/DB/files (automated grep).
- T2/T3: one live smoke test using your key (you approve cost; tiny prompt) – conversation works, streaming works, wrong-key message is friendly.

**Done when:** a multi-turn text conversation works end-to-end in the floating window with real and mock providers; key stored only in Credential Manager.
**Needs approval:** paid API provider + spending limit.

---

## Phase 3 – AI agent & controlled tool execution
**Spec:** FR-B3–B9, FR-I1/I2/I4/I7/I8/I9, FR-J3/J4
**Steps**
- 3.1 Tool base class, registry, JSON-schema validation, structured results/errors.
- 3.2 Safety layer: policy engine, risk levels, approval gate, provenance model, sensitive-field rules, audit log.
- 3.3 Task state machine + SQLite persistence.
- 3.4 Orchestrator loop (observe→understand→plan→act→verify) with native tool calling.
- 3.5 `ask_user`, progress events, approval dialog in UI, Stop button + global stop hotkey, cancellation tokens.
- 3.6 Untrusted-content wrapper + first prompt-injection tests (fake tools, no browser yet).
- 3.7 Allow-listed `open_application` (e.g. Notepad, Calculator) as the first real "computer action".

**Tests**
- T1: every tool has valid/invalid input tests; policy tests (submit without approval is **impossible**); cancellation within ~1 s; injection tests with scripted malicious "page text"; state persistence/restore.
- T3: approval dialog, Stop button/hotkey, `open_application` opens an allowed app and refuses a non-allowed one.

**Done when:** agent completes a scripted multi-step task with fake tools, asks questions, handles stop, and **cannot** perform an X-risk action without approval (proved by tests).

---

## Phase 4 – Browser automation
**Spec:** MVP 7–9; FR-C2–C5, C10, C12, FR-H5, FR-I5/I6
**Steps**
- 4.1 **Sample site v1** (fake Student Bus Pass portal: multi-page, selects, radios, checkboxes, date field, required/format validation, file upload, confirmation page).
- 4.2 Browser manager: launch installed Edge/Chrome via Playwright with dedicated profile, visible window, clean shutdown.
- 4.3 `open_browser`, `read_page_content`, `inspect_current_page` (DOM + accessibility snapshot).
- 4.4 Field extractor (JS): label, type, required, pattern, maxlength, options, hint text, validation message, group; handles iframes and shadow DOM; element registry with stable IDs.
- 4.5 `identify_form_fields`, `click_element` (non-submit), action verification helpers.
- 4.6 Detectors for login, CAPTCHA, OTP, password, payment fields → `request_user_handoff` pause/resume.
- 4.7 Sample site v2 hard cases: custom dropdown, date-picker widget, iframe, hidden/decoy fields, injection-text page, fake CAPTCHA page.

**Tests**
- T1: Playwright (headless Chromium in sandbox) against sample site – extractor returns exact expected fields for every page; hard cases pass; navigation-failure recovery test; handoff triggers on CAPTCHA/login pages.
- T2: same suite with real Edge/Chrome on Windows.
- T3: you watch the visible browser open and inspect the sample site.

**Done when:** extractor output matches expected fixtures for 100% of sample pages on both Chromium (T1) and Edge (T2); handoff verified; no automation of blocked field types (tested).

---

## Phase 5 – Intelligent form understanding & filling
**Spec:** MVP 10–13, 15–16; FR-C6–C9, FR-D1–D6, FR-B4/B6, FR-H1–H7, FR-I3
**Steps**
- 5.1 Field model + LLM field→profile-key mapper with confidence score; local value formatter (dates, phone, case).
- 5.2 Missing-information flow: ask one question at a time, remember answers, no repeats.
- 5.3 `explain_form_field` in simple language; format-rule explanations.
- 5.4 `fill_form_field`, `select_dropdown_option` (native + custom), checkbox/radio; verify-after-fill by re-reading the page; live field highlighting.
- 5.5 Multi-page navigation (`go_next_page`).
- 5.6 Validation: required/format/consistency checks + translation of site error messages.
- 5.7 `show_application_review` screen (all values, source, edit link) + `submit_application` behind approval gate.
- 5.8 Post-submit verification (confirmation text/reference found? else report "could not verify").
- 5.9 End-to-end scenario: "I want to apply for a student bus pass" on sample site (scripted LLM, then real LLM).

**Tests**
- T1: scripted-LLM end-to-end on sample site (happy path, missing info, wrong format, validation error, user changes mind, stop mid-way, injection page, CAPTCHA pause); mapper accuracy on a labelled field set (target ≥ 95% on sample fields; unsure fields must ask, never guess).
- T2: same on Windows/Edge.
- T3: real-LLM run watched by you.

**Done when:** all MVP items 10–13, 15–16 verified; zero cases where a value was typed without provenance; submit impossible without your click; "submitted" only claimed after verification.

---

## Phase 6 – User profile & document assistance
**Spec:** MVP 14; FR-E1–E8, FR-F1–F7
**Steps**
- 6.1 Encrypted SQLite profile (AES-GCM, key in Credential Manager), Alembic migrations.
- 6.2 Profile UI: view/edit/delete per item, "ask before use" setting, export/wipe-all.
- 6.3 Consent prompts when an item is first used for a site; remembered per item/domain if user chooses.
- 6.4 Save-new-answers prompt ("Save this for next time?").
- 6.5 Document requirements parser (from form text) + plain-language explanation.
- 6.6 File validator (type, size, image dimensions/DPI where stated, PDF page count).
- 6.7 Manual selection via native file dialog; assistant attaches only the file you chose; never browses your disk.
- 6.8 *(Optional)* OCR with explicit permission.

**Tests**
- T1: encryption round-trip, tamper detection, wrong-key failure, deletion truly removes data, no plaintext in DB file (automated byte search), no password/OTP storable, validator edge cases.
- T3: UI editing, delete-all, consent prompts; upload flow on sample site.

**Done when:** MVP 14 verified; DB inspected and contains no readable personal data; deletion verified.

---

## Phase 7 – Voice interaction
**Spec:** FR-G1–G6, FR-A6, FR-B2
**Steps**
- 7.1 Audio capture (push-to-talk) with visible mic indicator; device selection.
- 7.2 faster-whisper STT; model-size choice by speed/accuracy on your PC.
- 7.3 TTS (Piper, or Windows speech fallback); spoken explanations/questions; mute switch.
- 7.4 Voice follow-up loop inside tasks (listen after a spoken question).
- 7.5 Language evaluation (English first; test Kannada/Hindi accuracy honestly and report results).
- 7.6 Wake word (opt-in, configurable) using openWakeWord.

**Tests**
- T1: STT on recorded sample clips (word-error rate reported), TTS produces audio, voice events feed the agent identically to text.
- T3: you speak real commands in your normal environment; wake-word false-accept/false-reject notes.

**Done when:** voice-driven version of the sample-site scenario works; text-only still works; mic never active unless enabled.
**Needs approval:** model downloads; microphone permission.

---

## Phase 8 – Security, reliability & testing
**Steps**
- 8.1 Threat-model review against ARCHITECTURE §6; fix gaps.
- 8.2 Red-team suite: prompt injection variants, hidden text, lookalike submit buttons, domain switching, oversize inputs.
- 8.3 Log redaction audit, secrets scan of repo and logs.
- 8.4 Crash/restart/offline/timeouts/sleep-resume testing.
- 8.5 Performance & memory measurement vs NFR-11/12.
- 8.6 Accessibility pass (keyboard, contrast, screen-reader labels).
- 8.7 Installer build (Tauri NSIS/MSI + PyInstaller backend); clean-machine install test; uninstall leaves no stray processes.
- 8.8 Full regression run; documented results.

**Done when:** all earlier suites pass; red-team suite passes; installer works on a clean Windows profile; known issues listed honestly.
**Needs approval:** code-signing purchase (optional).

---

## Phase 9 – Real-world website integration
**Steps**
- 9.1 You choose the target (e.g. BMTC student pass); I review the site's terms/robots and flag concerns.
- 9.2 **Read-only dry run** (inspect + map; no typing, no submit).
- 9.3 Filling dry run up to the review page, **no submission**.
- 9.4 Handle real-world login/CAPTCHA/OTP by handoff only.
- 9.5 Real submission only if **you** explicitly decide, with approval gate and verification.

**Done when:** assistant reaches the review stage on the real site reliably; every blocker handled by pause-and-ask; nothing submitted without your approval.
**Needs approval:** each real site; any real submission.

---

## Phase 10 – Local AI & expansion
- **10A Desktop automation:** pywinauto/UIA inspector, `uia_*` tools, screen-observation fallback, per-app allow-list, approval for risky actions. Tested on Notepad/Calculator/File Explorer first.
- **10B Local models:** Ollama adapter, capability check, quality comparison vs cloud on the labelled field set; privacy mode (no cloud).
- **10C New task types:** email assistance, file organization (previews + approval before any move/delete), repetitive browser tasks, other form domains (scholarships, EPFO, jobs) – each its own mini-phase with tests.

**Done when (each):** own test suite + approval gates; no regression in earlier suites.

---

## Cross-phase rules
- Documentation update at the end of **every step**; full handoff at the end of **every phase**.
- A phase cannot start until the previous phase is **VERIFIED** and you approve.
- Delivered at each phase end: project zip, updated docs, concise handoff summary.
