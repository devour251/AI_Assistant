# TESTING.md

## 1. Testing strategy

Development is done in a Linux sandbox; the product runs on Windows. Testing has three tiers:

| Tier | Where | Who runs it | Covers |
|---|---|---|---|
| **T1** | Sandbox (automated) | Coding Agent | Backend logic, API auth, LLM provider adapters, streaming, context, error handling, React/TS compile & lint |
| **T2** | Your Windows PC (automated script) | You run `.\scripts\run_tests.ps1` | Tauri/Rust build, FastAPI `pytest` suite, sidecar lifecycle, zero orphan processes |
| **T3** | Your Windows PC (manual checklist) | You tick items, report issues | Native Windows tray, global hotkey, autostart, floating window feel, live chat UX |

---

## 2. Phase 1–4 Windows Manual Checklist (T3 — Awaiting Owner Run)
- [ ] Run `.\scripts\setup_windows.ps1` and `.\scripts\run_dev.ps1` without errors
- [ ] System tray icon, menu, global hotkey, close-to-tray, autostart, and clean Quit work on Windows
- [ ] Multi-turn conversation with Gemini works in the Windows Tauri app using `GEMINI_API_KEY` environment variable
- [ ] Tasks tab: Allow/Deny permission prompt opens allow-listed Windows apps (e.g. Notepad) and Stop Task halts active runs cleanly
- [ ] Phase 4 Browser Automation: Run `"Open sample bus pass portal and inspect form fields"` in **Tasks**, confirm Microsoft Edge/Chromium opens `/sample-portal/index.html`, inspect detected fields in the Browser Session panel, test multi-step navigation & filling on `/sample-portal/*`, verify CAPTCHA/login demo triggers a manual pause alert instead of bypassing, and verify **Close Browser** cleanly shuts down the browser session
- [ ] Phase 5 Form Auto-Fill: Run `"I want to apply for a student bus pass"`, verify conversational questions + explanation cards + validation recovery, review & edit a field on the Pre-Submission Review card, and confirm submission only happens on **Approve & Submit Application**
- [ ] Phase 6 Profile & Documents: Save profile fields in the **Profile** tab, verify sensitive values stay masked until **Reveal**, select a PDF/PNG/TXT file from disk, confirm OCR permission prompt + review-before-saving, and re-run `"I want to apply for a student bus pass"` to verify permission prompt + zero re-asking of saved profile fields
- [ ] Phase 7 Voice Interaction: Allow microphone permission in **Settings** or the **VoiceControlBar**, switch between **Text** and **Voice**, speak a question in Chat and a Bus Pass task command in Tasks, confirm live equalizer bars + interim caption + spoken TTS replies, interrupt mid-speech with **Stop Speaking** or `"stop speaking"`, verify background silence/noise shows a clean retry error, and optionally enable/test the configurable wake word

---

## 3. Test Log

| Date | Phase/Step | Tier | Test | Result | Notes |
|---|---|---|---|---|---|
| 2026-12-16 | Planning | – | Spec read in full | n/a | Baseline docs created |
| 2026-12-16 | Phase 1 | T1 | `npm run lint`, `npm run build`, Python `py_compile` & `unittest`, `run_sandbox_tests.mjs` | **PASS** | All Phase 1 checks passed (9/9 server tests, 2/2 Python unit tests) |
| 2026-12-16 | Phase 2 | T1 | `PYTHONPATH=backend python3 -m unittest backend/tests/test_stdlib_core.py backend/tests/test_llm_phase2_stdlib.py -v` | **PASS (5/5)** | Registry, context retention, error paths, missing key, SQLite usage & settings |
| 2026-12-16 | Phase 2 | T1 | `node tests/run_sandbox_tests.mjs` (Phase 1 regression) | **PASS (9/9)** | Auth, origin, health, chat, settings, WS ping |
| 2026-12-16 | Phase 2 | T1 | `node tests/run_phase2_tests.mjs` (Gemini error unit tests + SSE streaming/context/consent) | **PASS** | Mock & live Gemini 2-turn context verified (`LIVE_GEMINI_SMOKE_TEST_PASSED`) |
| 2026-12-16 | Phase 3 | T1 | `node tests/run_phase3_tests.mjs` (All 5 tools unit suite + E2E orchestrator) | **PASS** | Tool input/output validation, 6-stage multi-step flow, Allow/Deny, Stop Task, `powershell`/`file://`/metadata-IP blocks, prompt-injection isolation |
| 2026-12-16 | Phase 3 | T1 | `python3 -m py_compile` & `unittest` (`test_stdlib_core`, `test_llm_phase2_stdlib`, `test_agent_phase3_stdlib`) | **PASS (7/7)** | Full Python safety, tools, orchestrator, and Phase 1–2 regressions passed |
| 2026-12-16 | Phase 4 | T1 | `PLAYWRIGHT_HEADLESS=1 node --experimental-strip-types tests/run_phase4_tests.mjs` | **PASS** | Real Chromium Playwright browser suite: open, read wrapped page text, detect labels/placeholders/ARIA descriptions/options, fill text/date/email/checkbox/radio + native `<select>` + custom ARIA `[role="combobox"]`, Step 1→Step 2→Confirmation nav, iframe & open Shadow DOM fill, hidden/disabled/missing element errors, 404/unreachable URL recovery, password+CAPTCHA handoff refusal, prompt-injection detection, E2E orchestrator & `/api/browser/*` |
| 2026-12-16 | Phase 4 | T1 | Phase 1–3 Node regressions (`run_sandbox_tests.mjs`, `run_phase2_tests.mjs`, `run_phase3_tests.mjs`) | **PASS** | All Phase 1–3 automated checks green after Phase 4 changes |
| 2026-12-16 | Phase 4 | T1 | `python3 -m py_compile` & `unittest` (`test_stdlib_core`, `test_llm_phase2_stdlib`, `test_agent_phase3_stdlib`, `test_browser_phase4_stdlib`) | **PASS (8/8)** | Python 12-tool registry, browser schema/safety/handoff checks, and Phase 1–3 stdlib suites passed |
| 2026-12-16 | Phase 4 | T1 | `npm run build` (`vite build`) & `npm run lint` (`tsc --noEmit`) | **PASS** | Clean production bundle and zero TypeScript errors across frontend, server, and tests |
| 2026-12-17 | Phase 5 | T1 | `PLAYWRIGHT_HEADLESS=1 npx tsx tests/run_phase5_tests.mjs` | **PASS** | Unit + Playwright E2E across Bus Pass (2-step), Merit Scholarship (2-step), and City Library (single-page), format recovery, live review edit, and final-submit approval gate |
| 2026-12-17 | Phase 6 | T1 | `PLAYWRIGHT_HEADLESS=1 npx tsx tests/run_phase6_tests.mjs` | **PASS** | AES-256-GCM profile encryption (zero plaintext on disk), secret rejection (`password`/`otp`/`pin`/`cvv`/`apiKey`), CRUD, magic-byte & path-confinement validation, 403 OCR permission gate, profile permission deny-vs-allow Playwright E2E reuse, and PDF attachment in Merit Scholarship |
| 2026-12-17 | Phase 6 | T1 | `PYTHONPATH=backend python3 -m unittest discover -s backend/tests -p "test_*_stdlib.py" -v` | **PASS (12/12)** | Full Python Phase 2–6 stdlib tests (encrypted profile vault, document vault & OCR, profile reuse & attachment orchestrator, plus all regressions) |
| 2026-12-17 | Phase 6 | T1 | Phase 2–5 regressions (`run_phase2_tests.mjs`, `run_phase3_tests.mjs`, `run_phase4_tests.mjs`, `run_phase5_tests.mjs`) | **PASS** | All Phase 2–5 Node/Playwright automated suites verified passing alongside Phase 6 |
| 2026-12-17 | Phase 7 | T1 | `PLAYWRIGHT_HEADLESS=1 npx tsx tests/run_phase7_tests.mjs` | **PASS** | Acoustic noise/silence/clipping/filler rejection, `403 mic_permission_required` gating, TTS markdown cleanup, wake-word detection/command split, spoken Chat & multi-step Bus Pass Playwright E2E orchestration, **Stop Speaking** barge-in, and Text-only parity |
| 2026-12-17 | Phase 7 | T1 | `PYTHONPATH=backend python3 -m unittest discover -s backend/tests -p "test_*_stdlib.py" -v` | **PASS (16/16)** | Full Python Phase 2–7 stdlib suite (WAV noise gate, engine registry STT/TTS, wake word, settings/routes parity, plus Phases 2–6 regressions) |
| 2026-12-17 | Phase 7 | T1 | Phase 2–6 regressions (`run_phase2_tests.mjs` .. `run_phase6_tests.mjs`), `npm run build` & `npm run lint` | **PASS** | All Phase 2–7 Node/Playwright automated suites, production Vite bundle, and TypeScript check clean |
| 2026-12-17 | Phase 1–7 | T2/T3 | Windows Tauri native build, `pytest`, Playwright `msedge`, tray, hotkey, autostart, mic/TTS | **PENDING** | Requires Windows 10/11 host with Rust, WebView2, microphone, and Python venv |


