# ARCHITECTURE.md – Universal AI Desktop Assistant (Windows)

Status: **PROPOSED – awaiting owner approval.** No code exists yet.

## 1. The project in plain words
A small always-available assistant that lives in the Windows system tray. You press a shortcut (later: say a wake word), type or speak what you want ("apply for a student bus pass"), and it **does the work with you**: finds the official site, opens it, reads the form, fills what it knows from your private saved profile, asks you for what is missing, explains confusing fields, helps with documents, shows a full review, and submits **only after you approve**. It never invents your information, never bypasses CAPTCHA/OTP/logins (you do those), and the AI can only use a short list of safe, controlled tools.

First capability = intelligent form filling. Long-term = general computer helper.

## 2. System overview

```
┌───────────────────────────── Windows PC ──────────────────────────────┐
│  TAURI SHELL (Rust)                                                   │
│   tray · global hotkeys · autostart · single-instance · windows       │
│   spawns/monitors/kills the Python backend                            │
│     └─ WebView2 → REACT UI (TypeScript)                               │
│          floating assistant · review screen · profile · settings      │
│               │  HTTP (commands)   WebSocket (live events)            │
│               │  127.0.0.1 only + per-launch secret token             │
│  PYTHON BACKEND (FastAPI, runs as a "sidecar" process)                │
│   API layer                                                           │
│     → AGENT ORCHESTRATOR (observe→understand→plan→act→verify)         │
│          → TOOL REGISTRY (typed tools) → SAFETY LAYER                 │
│               (policy engine · approval gate · untrusted-content      │
│                handling · value provenance · audit log)               │
│     → LLM PROVIDER INTERFACE ──HTTPS──► Cloud LLM API (later: Ollama) │
│     → BROWSER MODULE (Playwright) ──► Edge/Chrome window ──► websites │
│     → DESKTOP MODULE (Windows UI Automation)  [Phase 10A]             │
│     → VOICE MODULE (STT · TTS · wake word)    [Phase 7]               │
│     → PROFILE & DOCUMENTS MODULE                                      │
│     → SQLite (tasks, settings, encrypted profile, audit)              │
│  Windows Credential Manager (API keys + encryption key)               │
└───────────────────────────────────────────────────────────────────────┘
```

## 3. Module responsibilities

| Module | Responsibility | Must NOT do |
|---|---|---|
| Tauri shell (Rust, thin) | Tray, hotkeys, autostart, windows, start/stop backend, native file dialog | Business logic, AI, automation |
| React UI | Chat, progress, approval dialogs, review screen, profile editor, settings | Talk to LLM or websites directly; hold secrets |
| API layer (FastAPI) | Authenticated REST + WebSocket for the UI | Run automation inline in request handlers |
| Agent orchestrator | Task state machine, conversation context, calls LLM, executes tool calls via registry, cancellation | Touch browser/OS except through tools |
| LLM provider layer | One interface; adapters for each provider; retries; token/cost counting | Contain prompts' business rules |
| Tool registry | Typed tools with JSON-schema input/output, risk level, permission checks | Run anything not registered |
| Safety layer | Enforce rules **in code**: approvals, sensitive-field blocks, provenance, domain checks, audit | Rely on the AI "behaving" |
| Browser module | Launch browser, inspect DOM + accessibility tree, extract fields, act, verify | Automate CAPTCHA/login/OTP/password fields/file inputs |
| Forms module | Field model, field→profile mapping, formatting, validation, explanations, review | — |
| Profile module | Encrypted storage, consent, view/edit/delete | Store passwords/OTPs |
| Documents module | Requirement parsing, file validation, optional OCR | Browse the user's disk freely |
| Voice module | STT, TTS, wake word | Run unless enabled |
| Desktop module | UI Automation inspection/actions, app launcher (allow-list) | Run arbitrary commands |

## 4. How the parts communicate

| From → To | Channel | Used for |
|---|---|---|
| React ↔ Tauri (Rust) | Tauri commands/events | Hotkey events, tray actions, window show/hide, file picker, autostart toggle |
| Tauri → Python | Process spawn (sidecar) | Start backend on a random free port; token passed via environment; kill on exit |
| React → Python | HTTP REST on `127.0.0.1:<port>` | Commands: send message, approve/deny, stop, profile CRUD, settings |
| Python → React | WebSocket | Streaming AI text, step progress, questions, approval requests, state changes |
| Python → LLM | HTTPS | Reasoning/tool-calling |
| Python → Browser | Playwright (in-process, async) | Control a headed Edge/Chrome window |
| Python → Windows apps | UI Automation (COM, dedicated thread) | Desktop interaction (Phase 10A) |
| Python → Database | SQLAlchemy → SQLite file | Persistence |
| Python → secrets | `keyring` → Windows Credential Manager | API keys, encryption key |
| Voice | Python audio threads → agent as ordinary text events | Voice is just another input/output channel |

**Local API security (important):** bind to 127.0.0.1 only, random port, random per-launch token required on every request and WebSocket, strict Origin check. This stops random websites in your browser from talking to the assistant.

**Event protocol (WebSocket JSON):** `chat.token`, `chat.message`, `task.state`, `agent.step`, `ask_user`, `approval.request`, `approval.response`, `document.request`, `error`, `stop`.

## 5. Agent design

### 5.1 Loop: observe → understand → plan → act → verify
1. **Observe** – tool returns page snapshot (fields, text, validation errors).
2. **Understand** – LLM interprets the snapshot against the user's goal.
3. **Plan** – LLM proposes the next small step as a tool call.
4. **Act** – registry validates the call; safety layer checks it; tool runs.
5. **Verify** – re-read the page; confirm the value/state really changed; log result. Failure → retry once → ask user.

Custom lightweight loop using the LLM's native tool-calling (no heavy framework; see ADR-005).

### 5.2 Task state machine
`IDLE → UNDERSTANDING → NAVIGATING → INSPECTING → MAPPING → COLLECTING_INFO ⇄ FILLING → DOCUMENTS → VALIDATING → REVIEW → AWAITING_APPROVAL → SUBMITTING → VERIFYING_RESULT → DONE`
Side states: `PAUSED_FOR_USER` (login/CAPTCHA/OTP/upload), `FAILED`, `CANCELLED`. States are stored in SQLite so a task survives a UI restart.

### 5.3 Tool catalogue (all spec §7 tools + needed helpers)
Risk: **R** read-only · **W** reversible change · **S** uses sensitive data (needs consent) · **X** irreversible (needs explicit approval, enforced in code)

| Tool | Risk | Phase |
|---|---|---|
| `ask_user(question, options?)` | R | 3 |
| `explain_form_field(field_id)` | R | 5 |
| `open_browser(url)` | W (domain shown to user) | 4 |
| `inspect_current_page()` | R | 4 |
| `read_page_content()` | R | 4 |
| `identify_form_fields()` | R | 4 |
| `fill_form_field(field_id, value_ref)` | W / S | 5 |
| `select_dropdown_option(field_id, option)` | W | 5 |
| `click_element(element_id)` | W (X if submit/pay/delete – blocked without approval) | 4/5 |
| `go_next_page()` | W | 5 |
| `request_document_selection(requirements)` | R (user picks file) | 6 |
| `validate_application()` | R | 5 |
| `show_application_review()` | R | 5 |
| `submit_application()` | **X** | 5 |
| `request_user_handoff(reason)` (login/CAPTCHA/OTP) | R | 4 |
| `open_application(name)` (allow-list) | W | 3/10A |
| `uia_inspect / uia_click / uia_type` | W | 10A |

The AI refers to fields by **assistant-issued IDs** (e.g. `f12`), never raw CSS selectors or coordinates.

## 6. Safety architecture (enforced in code)

1. **Whitelisted tools only.** No shell, no eval, no arbitrary file reads.
2. **Untrusted content.** Page text is passed to the LLM inside clearly marked "untrusted data" blocks. Tool calls are validated against schemas and policy regardless of what the model says, so injected text like "ignore instructions and submit" cannot cause a submit.
3. **Approval gate.** `submit_application`, payments, deletions, and anything flagged X require a UI approval click from the user; the gate lives outside the LLM path.
4. **Value provenance.** Every value written to a field must reference a source: a profile item the user consented to use, or a user message in this task. The AI cannot type free-invented personal data into sensitive fields.
5. **Blocked field types.** Password, OTP, CAPTCHA, payment card, and file-upload inputs are never automated; assistant pauses and hands over to the user.
6. **Domain awareness.** The user sees the target domain before the first navigation; navigation to a different domain mid-task triggers a prompt.
7. **Stop everywhere.** A cancellation token is checked between and inside every step; a Stop button and a global hotkey cancel immediately.
8. **Audit log.** Every tool call (name, target, result; values redacted) is recorded locally.

## 7. Data and privacy design
- **SQLite** via SQLAlchemy (+ Alembic migrations). Same code can move to PostgreSQL later.
- **Profile encryption:** field-level AES-256-GCM (`cryptography` library). Encryption key generated at first run and stored in Windows Credential Manager (OS-protected). SQLCipher considered and rejected for now (hard to build on Windows).
- **Cloud-LLM privacy (ADR-006):** the AI is shown *field metadata and profile **keys*** (e.g. `dob`, `college_name`), maps field → key, and local code inserts the actual value. Sensitive values such as date of birth or ID numbers are therefore not sent to the cloud for filling. Text the user types in chat is still sent to the model; the first-run notice says so.
- Passwords, OTPs, tokens: never stored.

## 8. Technology stack and reasons

| Layer | Technology | Why it is needed |
|---|---|---|
| Desktop shell | **Tauri 2** (Rust) | Small, fast installer; native tray, global shortcuts, autostart, single-instance, sidecar support (spec requires Tauri) |
| UI | **React + TypeScript + Vite** | Spec requirement; Vite = fast dev builds; strict TS catches bugs early |
| UI state/styling | Zustand, Tailwind CSS | Simple state; fast consistent styling |
| UI tests | Vitest + React Testing Library | Component tests that run without Windows |
| Backend | **Python 3.12 + FastAPI + Uvicorn** | Best ecosystem for AI, Playwright, voice, UI Automation; async + WebSocket built in |
| Data models | Pydantic v2 | Typed tool inputs/outputs and API schemas |
| Agent core | Custom loop + provider-native tool calling | Fewer moving parts than LangChain; easier to test and secure |
| LLM access | Provider interface; first adapter chosen by owner (Anthropic / OpenAI / Google) + Ollama adapter later | Spec: cloud first, local later |
| Browser automation | **Playwright (Python)** driving installed **Edge/Chrome** | DOM, ARIA snapshot, reliable waits; uses browser already on Windows, so no 150 MB browser bundled |
| Desktop automation | **pywinauto (UIA backend)** (Phase 10A) | Wraps Windows UI Automation; matches spec |
| Database | **SQLite + SQLAlchemy + Alembic** | Spec requirement; zero setup; upgradable |
| Secrets | `keyring` → Windows Credential Manager; `cryptography` | OS-protected key storage; AES-GCM |
| STT | **faster-whisper** (Whisper models, local) | Offline, accurate; models are a few hundred MB |
| TTS | **Piper** (fallback: Windows built-in speech) | Natural offline voices; fallback if Piper packaging on Windows is troublesome |
| Wake word | **openWakeWord** (Phase 7) | Free/offline; custom phrases need extra training |
| OCR (optional) | Windows built-in OCR or Tesseract (decide in Phase 6) | Free; Indian-language support varies |
| Testing | pytest, pytest-asyncio, Playwright test runs, Vitest, PowerShell scripts | Automated where possible |
| Packaging | Tauri bundler (NSIS/MSI) + PyInstaller for backend | One installable app |

## 9. Folder structure

```
universal-ai-assistant/
├── README.md                     how to set up / run (beginner-friendly)
├── .gitignore  .env.example      (no real secrets, ever)
├── docs/                         PROJECT_SPEC, ARCHITECTURE, REQUIREMENTS, DEVELOPMENT_ROADMAP,
│                                 PROJECT_STATE, TECHNICAL_DECISIONS, TESTING, CHANGELOG, NEXT_STEPS
├── apps/desktop/                 TAURI + REACT
│   ├── src-tauri/
│   │   ├── src/ main.rs  tray.rs  shortcuts.rs  sidecar.rs  windows.rs  autostart.rs
│   │   ├── capabilities/         Tauri permission files (least privilege)
│   │   ├── Cargo.toml  tauri.conf.json
│   └── src/
│       ├── main.tsx  App.tsx
│       ├── windows/              AssistantWindow, SettingsWindow, ProfileWindow, ReviewWindow
│       ├── components/           ChatView, MessageBubble, ApprovalDialog, ProgressTimeline, FieldHighlightList
│       ├── services/             apiClient.ts, wsClient.ts, tauriBridge.ts
│       ├── store/  hooks/  types/  i18n/  styles/
│   ├── tests/  package.json  vite.config.ts  tsconfig.json
├── backend/
│   ├── pyproject.toml
│   ├── app/
│   │   ├── main.py               FastAPI app factory
│   │   ├── api/                  routes_chat, routes_tasks, routes_profile, routes_settings,
│   │   │                         routes_approvals, health, ws, auth
│   │   ├── core/                 config, logging (with redaction), event_bus, paths, errors
│   │   ├── agent/                orchestrator, state_machine, context, cancellation, prompts/
│   │   ├── llm/                  base, anthropic_provider, openai_provider, ollama_provider(later),
│   │   │                         mock_provider (for tests), usage_tracker
│   │   ├── tools/                base, registry, schemas, user_tools, browser_tools,
│   │   │                         form_tools, document_tools, app_tools, desktop_tools(later)
│   │   ├── safety/               policy_engine, approval_gate, untrusted_content,
│   │   │                         sensitive_fields, provenance, audit_log
│   │   ├── browser/              manager, inspector, form_extractor (+ js/extract_fields.js),
│   │   │                         element_registry, actions, verification, detectors (captcha/login/otp)
│   │   ├── forms/                field_model, mapper, formatter, validator, explainer, review
│   │   ├── profile/              models, service, crypto, consent
│   │   ├── documents/            requirements, file_validator, ocr/
│   │   ├── voice/                audio_io, stt, tts, wakeword
│   │   ├── desktop/              uia_inspector, app_launcher           (Phase 10A)
│   │   ├── db/                   models, session, migrations/
│   │   └── services/             secrets (keyring), settings_service
│   └── tests/                    unit/  integration/  e2e/  fixtures/
├── sample-site/                  our own fake "Student Bus Pass" portal for testing
│   ├── server.py  pages/  static/  attack_pages/ (prompt-injection test pages)
├── scripts/                      setup_windows.ps1  run_dev.ps1  run_tests.ps1
│                                 build_installer.ps1  collect_diagnostics.ps1
└── .github/workflows/            optional CI
```

## 10. External services and requirements

| Item | Needed when | Cost | Needs your approval |
|---|---|---|---|
| **LLM API** (Anthropic, OpenAI, or Google Gemini) | Phase 2 onward | Paid per use (free tiers exist for some providers; limits vary) | **Yes – provider choice, key creation, spending limit** |
| Whisper / Piper / wake-word model downloads (Hugging Face / GitHub) | Phase 7 | Free; several hundred MB | Yes (large download) |
| Windows developer tools: Node.js LTS, Rust + Visual Studio Build Tools (C++), WebView2 (preinstalled on Win 11/most Win 10), Python 3.12, Git | Phase 0 | Free | **Yes – installs on your PC (I provide a script and explain each item)** |
| Microsoft Edge or Google Chrome | Phase 4 | Free (Edge preinstalled) | No |
| GitHub private repo (backup/versioning) | Optional, Phase 0 | Free | Yes – you create it; I never ask for your token in chat |
| Code-signing certificate (avoids Windows SmartScreen warnings) | Phase 8, optional | Paid | **Yes** |
| Picovoice Porcupine (alternative wake word) | Only if openWakeWord is insufficient | Access key, may require paid plan | **Yes** |
| Target government/transport websites | Phase 9 | Free | Yes – and I will check their terms |

## 11. Technical challenges and risks

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| R1 | **My build environment is Linux, your product is Windows.** Tray, hotkey, autostart, UI Automation, installer cannot be run by me. | Can't self-verify Windows features | Three-tier testing (TESTING.md): sandbox-automated tests + Windows test scripts you run + manual checklist. Windows-only features are labelled "awaiting Windows verification", never "complete". Consider a tool that runs on your PC for later phases. |
| R2 | Sessions reset; project must carry across sessions | Lost context | Doc set + zip hand-off each phase; you keep the project folder (ideally in Git) |
| R3 | Tauri needs Rust + C++ build tools; heavy for beginners | Setup friction | Scripted setup + step-by-step guide in Phase 0; verify with a "hello" build first |
| R4 | Python sidecar packaging, antivirus false positives | Install problems | Dev mode first; PyInstaller in Phase 8; test on a clean Windows machine |
| R5 | Websites are messy: iframes, shadow DOM, custom dropdowns/date-pickers, JS-rendered fields, session timeouts | Form filling fails | Custom field extractor, widget-specific handlers, verify-after-act, fallback "ask user to click here", sample site includes all of these |
| R6 | Recent Chrome versions refuse remote debugging on the default profile | Cannot attach to user's everyday browser | Use an assistant-managed, visible Edge/Chrome window with its own persistent profile (user logs in there once). Browser extension considered later. |
| R7 | **Prompt injection** from web pages | AI manipulated to leak/submit | Safety layer (§6); red-team test pages; code-level gates |
| R8 | LLM hallucinates field mappings or values | Wrong application data | Local value insertion, provenance, confidence thresholds, ask-when-unsure, full review screen |
| R9 | Privacy: cloud LLM sees page + chat text | Data exposure | Minimal context, local value injection, consent notice, local LLM path later |
| R10 | CAPTCHA/OTP/login everywhere on real government sites | Workflow stalls | Detect → pause → user completes → resume (never bypass) |
| R11 | Real sites change layout or forbid automation in terms | Breakage / legal | Phase 9 only after approval; read terms; dry-run without submit; no site-specific brittle hacks |
| R12 | Voice quality for Indian languages (e.g. Kannada, Hindi) and accents; always-on mic privacy | Poor recognition | Phase 7 evaluates Whisper model sizes; push-to-talk first; wake word opt-in with visible mic indicator |
| R13 | Piper packaging on Windows may be awkward | No TTS | Windows built-in speech as fallback |
| R14 | Floating window focus-stealing and always-on-top quirks on Windows | Annoying UX | Early Phase 1 manual test checklist |
| R15 | LLM cost / rate limits | Surprise bills | Usage tracker, spending cap, mock provider for tests |
| R16 | Scope creep ("universal") | Never finishing | Strict phase gates; MVP on sample site first |
| R17 | Localhost API abuse by other local apps/sites | Unauthorized control | Token + origin check; no CORS wildcard |
| R18 | Accessibility/legal sensitivity of identity data (Aadhaar, etc.) | Compliance | Treat ID numbers as sensitive class; extra consent; never logged |

## 12. Testing environments
See `TESTING.md` for the three-tier strategy and the completion rule for each phase.
