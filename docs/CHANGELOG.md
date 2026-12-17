# CHANGELOG.md

Format: newest first.

## [0.7.0] - 2026-12-17 — Phase 7: Voice Interaction
### Added
- `server/voice/` (`types.ts`, `noiseFilter.ts`, `providers.ts`, `wakeWord.ts`) & `backend/app/voice/` (`types.py`, `noise_filter.py`, `engine.py`, `wake_word.py`): Modular local-first `VoiceEngineRegistry` supporting `local` (Web Speech + local acoustic gating), `gemini` (`gemini-3.5-transcribe` STT & `gemini-3.8-flash-lite-tts` TTS via `v1beta`), and deterministic `mock` adapters.
- Acoustic Noise & Quality Filtering: WAV PCM parsing and spectral/RMS analysis rejecting silent clips, clipped distortion, stationary broadband noise (`noiseFloor`, `snrDb`, `hfNoiseRatio`), filler/unclear speech, and low-confidence transcripts with structured retry error codes.
- Optional Configurable Wake-Word Detection: Off by default (`wakeWordEnabled: false`), configurable `wakeWordPhrase` validation, trailing command extraction (`POST /api/voice/wake-word/evaluate`), and auto-disablement when assistant is paused or microphone permission is revoked.
- `server.ts` & `backend/app/api/` (`routes_voice.py`, `routes_settings.py`, `health.py`, `sqlite_store.py`): Added `GET /api/voice/providers`, `POST /api/voice/transcribe` (enforcing `403 mic_permission_required`), `POST /api/voice/speak`, and `POST /api/voice/wake-word/evaluate`, plus 9 persisted voice/wake-word settings and service version `0.7.0` (Phase 7).
- `apps/desktop/src/`: Added `services/voiceService.ts` (`DesktopVoiceController` with `getUserMedia`, Web Audio `AnalyserNode` FFT metering, PCM WAV encoding, Web `SpeechRecognition`, interruptible `speechSynthesis`/audio playback, and continuous wake-word monitor), `components/VoiceControlBar.tsx`, and **Text | Voice** switching, **Stop Speaking** barge-in, **Allow Microphone** gating, live visual equalizer feedback, per-message Read Aloud buttons, and Voice/Wake-Word Settings in `ChatView.tsx`, `TaskView.tsx`, `SettingsView.tsx`, `assistantStore.ts`, `apiClient.ts`, and `types/assistant.ts`.
- `tests/run_phase7_tests.mjs` & `backend/tests/test_voice_phase7_stdlib.py`: Verified noise/silence/clipping/filler rejection, `403` mic permission enforcement, `stop speaking` barge-in, spoken Chat + multi-step Bus Pass Playwright E2E orchestration, Text|Voice parity, wake-word detection/command extraction, and Python parity.

## [0.6.0] - 2026-12-17 — Phase 6: Secure User Profiles & Document Assistance
### Added
- `server/profile/` (`types.ts`, `vault.ts`) & `backend/app/profile/` (`types.py`, `vault.py`): Local encrypted profile vault (`AES-256-GCM` with per-key AAD in Node; `HMAC-SHA256-CTR` in Python stdlib), standard profile catalog (`identity`, `academic`, `contact`, `financial`), custom non-secret fields, default masking (`Reveal`/`Mask`), and strict camelCase/snake_case secret rejection (`password`, `pin`, `otp`, `cvv`, `apiKey`, tokens).
- `server/documents/` (`types.ts`, `requirements.ts`, `vault.ts`, `ocr.ts`) & `backend/app/documents/` (`requirements.py`, `vault.py`): Portal & DOM `<input type="file">` document checklists, plain-language requirement explanations, format & size limit checks, restricted manual file selection (magic-byte verification, sanitized basenames, `vault_docs/` path confinement), and permission-gated OCR (`extract_document_info` via local text parser or Gemini Vision with human review before saving).
- `server/tools/profileDocTools.ts`, `backend/app/tools/profile_doc_tools.py`, `server/safety/policy.ts`, `backend/app/safety/policy.py`: Added `read_user_profile`, `extract_document_info`, and `attach_selected_document` tools with labels-only permission prompts and secret exclusion checks.
- `server/agent/formRunner.ts` & `backend/app/agent/form_runner.py`: Added once-per-task `read_user_profile` permission request when saved fields exist, automatic non-re-asking profile reuse (`user_profile` provenance), live `documentChecklist` updates, and `attach_selected_document` upload binding (plus `/scholarship-step2.html` `#bonafideFile` `<input type="file">`).
- `server.ts` & `backend/app/api/routes_profile.py`: Exposed authenticated `/api/profile`, `/api/profile/field`, `/api/profile/field/:key`, `/api/documents`, `/api/documents/requirements`, `/api/documents/select`, `/api/documents/:id/ocr`, and `/api/documents/:id` endpoints; bumped service version to `0.6.0` (Phase 6).
- `apps/desktop/src/`: Added `ProfileView.tsx`, **Profile** tab in `TitleBar.tsx`, document checklist & **Save Details to Profile** actions in `TaskView.tsx`, and profile/document/OCR state in `assistantStore.ts` & `apiClient.ts`.
- `tests/run_phase6_tests.mjs` & `backend/tests/test_profile_docs_phase6_stdlib.py`: Verified disk encryption (zero plaintext leakage), secret blocking, validation/traversal rejection, OCR 403 permission gate, profile permission deny-vs-allow Playwright E2E flow, and Merit Scholarship file attachment.

## [0.5.0] - 2026-12-16 — Phase 5: Intelligent Form Understanding & Verified Auto-Fill
### Added
- `server/forms/` & `backend/app/forms/`: Semantic portal catalog (`student-bus-pass`, `merit-scholarship`, `library-membership`), plain-language field explainer (`explain_form_field`), confidence-gated non-guessing field mapper (`mapper.ts`/`mapper.py`), format validator (`validator.ts`/`validator.py`), and sample portals (`scholarship.html`, `scholarship-step2.html`, `library.html`) alongside `index.html`.
- `server/agent/formRunner.ts` & `backend/app/agent/form_runner.py`: End-to-end dynamic multi-page form filling loop (`OBSERVE → INSPECT → EXPLAIN → ASK → FILL → VERIFY → REVIEW → SUBMIT`), live review editing (`edit_field` / `POST /api/tasks/:id/edit-field`), and hard `SafetyPolicyEngine` final-submission block (`AWAITING_SUBMISSION_APPROVAL` → `submit_application`).
- `tests/run_phase5_tests.mjs` & `backend/tests/test_forms_phase5_stdlib.py`: Verified multi-portal Playwright E2E form filling, validation recovery, live edit during review, and cancellation without submission.

## [0.4.0] - 2026-12-16 — Phase 4: Safe Browser Automation & Webpage Inspection
### Added
- `server/browser/` (`types.ts`, `inspector.ts`, `manager.ts`) & `backend/app/browser/` (`types.py`, `inspector.py`, `manager.py`): Playwright browser session management (headed `msedge`/`chromium` on Windows, headless Chromium fallback in Linux sandbox), DOM + accessibility tree inspection across main pages, same-origin iframes, and open Shadow DOM roots, post-action verification, login/CAPTCHA/OTP blocker detection, and automatic blocked-refusal for `password`/`captcha`/`cvv`/`otp`/`pin` inputs.
- `server/tools/browserTools.ts` & `backend/app/tools/browser_tools.py`: Upgraded `open_browser` and added 7 browser tools (`navigate_to`, `get_page_summary`, `inspect_form_fields`, `click_element`, `fill_form_field`, `select_dropdown_option`, `close_browser`) bringing the controlled registry to 12 validated tools.
- `server/sample-portal/router.ts`: Built local deterministic test website (`/sample-portal/index.html`, `/sample-portal/step2.html`, `/sample-portal/confirmation.html`, `/sample-portal/edge-cases.html`, `/sample-portal/iframe-child.html`, `/sample-portal/captcha-demo.html`, `/sample-portal/injection-demo.html`) with explicit 404 handling for missing routes.
- `server/agent/` & `backend/app/agent/`: Updated planner & orchestrator to generate and execute live browser-inspection/interaction plans against `/sample-portal/*`, emit `browser.status` updates, and pause safely when authentication/CAPTCHA blockers are encountered.
- `server.ts` & `backend/app/api/routes_tasks.py`: Added `/api/browser/status`, `/api/browser/close`, WebSocket `browser.status` events, and mounted `/sample-portal`.
- `apps/desktop/src/`: Updated `TaskView.tsx`, `assistantStore.ts`, `apiClient.ts`, `wsClient.ts`, and `types/assistant.ts` with a live **Browser Session** card, security blocker banner, collapsible detected form fields viewer, **Close Browser** button, and sample portal quick prompt.
- `backend/requirements.txt`: Added `playwright>=1.49.0`.
- `tests/run_phase4_tests.mjs` & `backend/tests/test_browser_phase4_stdlib.py`: End-to-end Playwright browser tool + orchestrator + API tests (iframe, Shadow DOM, native select, custom `[role="combobox"]`, validation alerts, 404/network error recovery, CAPTCHA/password refusal, and prompt-injection wrapping).

### Fixed
- Added explicit 404 middleware in `server/sample-portal/router.ts` so missing `/sample-portal/*` pages do not fall through to the SPA fallback in production builds.
- Excluded navigation links (`category === 'link'`) and tightened explicit challenge phrase matching in security blocker detection so Step 1 navbar links to `captcha-demo.html` do not trigger false CAPTCHA blockers.
- Added `resetTaintedPage()` recovery in TS & Python `BrowserManager` to prevent async `chrome-error://chromewebdata/` commits from interrupting subsequent navigations after a failed URL load.
- Tightened sensitive field blocking (`password|passcode|captcha|cvv|\botp\b|\bpin\b`) and `data-ua-el-id` descriptor resolution when `fill_form_field` targets `#captchaCode` or similar IDs.
- Isolated `tests/run_phase3_tests.mjs` orchestrator tests with `createDefaultToolRegistry()` so non-Phase-4 unit plans do not launch Chromium against non-existent external URLs.

## [0.3.0] - 2026-12-16 — Phase 3: AI Agent Orchestration & Controlled Tool System
### Added
- `server/safety/` & `backend/app/safety/`: Deterministic `SafetyPolicyEngine`, URL scheme/metadata-IP validation, desktop app allow-list (`notepad`, `calculator`, `explorer`, `edge`, `chrome`, `paint`), untrusted external content wrapper (`<untrusted_external_data>`), prompt-injection signal detection, and audit logging.
- `server/tools/` & `backend/app/tools/`: `ToolRegistry` enforcing registration, abort checks, input schema validation, exception containment, and output schema validation across 5 tools (`open_browser`, `open_application`, `ask_user`, `explain_information`, `report_task_status`).
- `server/agent/` & `backend/app/agent/`: Structured `TaskPlanner` (Gemini JSON-schema planning with 15s timeout + deterministic mock planner) and `AgentOrchestrator` implementing `OBSERVE → UNDERSTAND → PLAN → REQUEST PERMISSION → ACT → VERIFY`, state persistence, bounded error recovery, and immediate `AbortController` cancellation.
- `server.ts` & `backend/app/api/routes_tasks.py`: Added `/api/tools`, `/api/tasks/current`, `/api/audit`, `/api/tasks/run`, `/api/tasks/:id/approve`, `/api/tasks/:id/respond`, `/api/tasks/:id/stop`, and live WebSocket `task.updated` / `agent.phase` / `audit.logged` / `stop` events.
- `apps/desktop/src/`: Added `TaskView.tsx`, **Tasks** tab in `TitleBar.tsx`, and store/API/WS task controls with live 6-stage indicator, Allow/Deny permission gates, `ask_user` prompts, explanation cards, Emergency Stop button, and audit drawer.
- `tests/run_phase3_tests.mjs` & `backend/tests/test_agent_phase3_stdlib.py`: Independent unit tests for all 5 tools, multi-step bus-pass workflow, permission denial recovery, mid-task stop cancellation, blocked dangerous commands, and prompt-injection defense.

## [0.2.0] - 2026-12-16 — Phase 2: Conversational AI Integration
### Added
- `server/llm/`: Modular provider interface (`base.ts`, `types.ts`, `registry.ts`, `prompts.ts`) with `GeminiProvider` (`@google/genai` Interactions API `stream: true`), `OpenAICompatibleProvider`, `AnthropicProvider`, and `MockProvider`.
- `backend/app/llm/`: Matching Python provider abstraction (`base.py`, `prompts.py`, `gemini_provider.py`, `openai_provider.py`, `mock_provider.py`, `registry.py`) and updated `requirements.txt` / `pyproject.toml` with `google-genai`.
- `server.ts` & `backend/app/api/routes_chat.py`: Added `/api/providers`, `/api/chat/stream` (SSE streaming + abort cancellation), `/api/usage/reset`, Cloud AI consent gating, token budget guardrails, and server-side multi-turn context retention.
- `apps/desktop/src/`: Upgraded `ChatView`, `SettingsView`, `apiClient`, and `assistantStore` with live streaming replies, Thinking indicator, Stop generating button, inline error recovery with Retry, Cloud AI notice banner, provider/model selector, and token usage counter (zero API key UI inputs).
- `tests/run_phase2_tests.mjs` & `backend/tests/test_llm_phase2_stdlib.py`: Automated tests for normal conversation, follow-ups, context retention, invalid API key, quota exceeded, network failure, provider failure, consent gate, and secret boundary checks.
- `.env.example`: Documented optional `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `ANTHROPIC_API_KEY` server environment variables.

### Fixed
- Fixed SSE client-disconnect abort listener in `server.ts` (`res.on('close')` instead of `req.on('close')`) so streaming deltas are not aborted prematurely.
- Fixed empty `api_key` override handling in `backend/app/llm/gemini_provider.py` and case-insensitive name extraction in `backend/app/llm/mock_provider.py`.

## [0.1.0] - 2026-12-16 — Phase 1: Desktop Application Foundation
### Added
- Tauri v2 desktop shell, React floating UI, Express/WebSocket preview server, Python FastAPI backend core, and Windows scripts.
