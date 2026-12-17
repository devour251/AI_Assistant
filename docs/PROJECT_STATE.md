# PROJECT_STATE.md

**Last updated:** 2026-12-17
**Current phase:** Phase 7 — Voice Interaction
**Overall status:** Phase 7 implemented and verified in sandbox (explicit opt-in microphone activation & persisted `micPermissionGranted` controls enforced on `POST /api/voice/transcribe`, local-first STT & TTS via `VoiceEngineRegistry` supporting `local`, Gemini `gemini-3.5-transcribe` / `gemini-3.8-flash-lite-tts`, and deterministic `mock` adapters, real acoustic silence/clipping/broadband noise filtering + unclear speech rejection, seamless **Text | Voice** mode switcher in Chat and Tasks with 100% text-only parity, immediate **Stop Speaking** barge-in & voice `"stop speaking"` interruption, live `AnalyserNode` FFT equalizer listening feedback, spoken auto-read Q&A/explanations/review prompts, and optional configurable wake-word activation off by default). All Phase 2–7 Node/Playwright E2E tests and 16/16 Python stdlib tests pass; native Windows Tauri/Edge/tray verification pending owner run on Windows PC.

## Completed (Phases 1–7 Verified in Sandbox)
- **Phase 1 Desktop & Service Foundation**:
  - Floating assistant UI (`apps/desktop/src/`), interactive tray preview, shortcut configurator, Light/Dark theme, always-on-top, pause/resume, WebSocket ping, SQLite/local persistence.
  - Windows Tauri v2 shell (`apps/desktop/src-tauri/`) implemented (awaiting native Windows verification).
- **Phase 2 Conversational AI Engine**:
  - Decoupled LLM Provider Interface & Registry (`server/llm/` and `backend/app/llm/`) supporting Google Gemini (`gemini-4-hydrogen`, `gemini-3.5-flash-lite`), OpenAI-Compatible, Anthropic Claude, and Offline Mock provider.
  - SSE streaming (`/api/chat/stream`), multi-turn context retention, token budget guardrails, Cloud AI consent, normalized error handling.
- **Phase 3 AI Agent Orchestration & Controlled Tool System**:
  - Controlled Tool Registry (`server/tools/`, `backend/app/tools/`), Safety Policy Engine (`server/safety/`, `backend/app/safety/`), 6-stage `OBSERVE → UNDERSTAND → PLAN → REQUEST PERMISSION → ACT → VERIFY` orchestrator (`server/agent/`, `backend/app/agent/`).
- **Phase 4 Safe Browser Automation & Webpage Inspection**:
  - Playwright browser session manager (`server/browser/`, `backend/app/browser/`) preferring Edge/Chromium on Windows with headless fallback in sandbox, DOM & accessibility extraction across main documents + same-origin iframes + open Shadow DOM, CAPTCHA/password/OTP handoff blockers, and prompt-injection isolation.
- **Phase 5 Intelligent Form Understanding & Verified Auto-Fill**:
  - Semantic portal catalog (`student-bus-pass`, `merit-scholarship`, `library-membership`), non-guessing confidence-gated field mapper (`server/forms/mapper.ts`, `backend/app/forms/mapper.py`), plain-language field explainer (`server/forms/explainer.ts`), live format validator (`server/forms/validator.ts`), multi-page dynamic form runner (`server/agent/formRunner.ts`, `backend/app/agent/form_runner.py`), and mandatory code-enforced Pre-Submission Review & Approval screen with live field editing and provenance tags before any submission.
- **Phase 6 Secure User Profiles & Document Assistance**:
  - Encrypted local profile vault (`AES-256-GCM` / `HMAC-SHA256-CTR`), camelCase/snake_case secret blocking, permission-gated `read_user_profile` reuse across single- and multi-page forms, portal & DOM document requirement checklists, restricted manual file selection + attachment, permission-gated OCR with human review before saving, and dedicated **Profile** tab.
- **Phase 7 Voice Interaction**:
  - **Modular Voice Engine Registry** (`server/voice/providers.ts`, `backend/app/voice/engine.py`): Cleanly separates `local` (Web SpeechRecognition + SpeechSynthesis + local WAV gating), `gemini` (`gemini-3.5-transcribe` STT & `gemini-3.8-flash-lite-tts` TTS via `v1beta`), and deterministic `mock` engines across `GET /api/voice/providers`, `POST /api/voice/transcribe`, and `POST /api/voice/speak`.
  - **Noise Filtering & Error Recovery** (`server/voice/noiseFilter.ts`, `backend/app/voice/noise_filter.py`): Evaluates duration (>=150ms), RMS silence gate, clipping ratio, stationary broadband HF roughness + SNR floor, and empty/filler/low-confidence transcripts (`422` structured error codes + UI retry banner).
  - **Explicit Microphone Permission Controls**: Persisted `micPermissionGranted` flag enforced with HTTP `403 mic_permission_required` on backend transcription, **Allow Microphone** / **Turn Off Mic** controls, and automatic wake-word deactivation on revoke.
  - **Text | Voice Mode, Barge-In & Visual Listening UI** (`apps/desktop/src/components/VoiceControlBar.tsx`, `services/voiceService.ts`, `ChatView.tsx`, `TaskView.tsx`, `SettingsView.tsx`): Segmented `Text | Voice` switcher with 100% text-only parity, live `AnalyserNode` FFT equalizer bars + interim caption while listening, automatic TTS playback of answers/questions/permissions/review summaries, per-message Read Aloud triggers, and immediate **Stop Speaking** / voice `"stop speaking"` / mic-tap barge-in interruption.
  - **Optional Configurable Wake-Word Activation** (`server/voice/wakeWord.ts`, `backend/app/voice/wake_word.py`): Off by default (`wakeWordEnabled: false`), configurable `wakeWordPhrase` with validation, inline command splitting via `POST /api/voice/wake-word/evaluate`, and automatic pause when assistant is paused or microphone permission is revoked.

## Implemented — Awaiting Windows Verification
- Tauri v2 Rust desktop shell (`apps/desktop/src-tauri/`), Windows `pytest` + Playwright (`msedge`/`chromium`), and native Windows tray/hotkey/autostart/microphone/speech checks on Windows 10/11 PC.

## Pending (Next Phases)
- **Phase 8**: Security Hardening & Stability Audit — **do not start until Phase 7 is approved by the owner**.
- Phases 8–10 per `DEVELOPMENT_ROADMAP.md`.

## Decisions Awaiting Owner
1. Test Phase 7 in **Settings**, **Chat**, and **Tasks**: grant microphone permission, switch between **Text** and **Voice**, speak a question or form-filling request, interrupt spoken TTS with **Stop Speaking** or the mic button, and optionally enable and test the configurable wake word.
2. Approve Phase 7 before starting **Phase 8: Security Hardening & Stability Audit**.
