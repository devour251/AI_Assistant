# TECHNICAL_DECISIONS.md

Format: decision · status · reason · alternatives rejected · consequences.
Status: **PROPOSED** until the owner approves; then **ACCEPTED**. Changing an ACCEPTED decision needs owner approval.

---
### ADR-001 Desktop shell: Tauri 2 (Rust) + React/TypeScript
**Status:** PROPOSED (required by spec)
**Why:** small installer, native tray/hotkey/autostart/single-instance, sidecar support, lower memory than Electron.
**Rejected:** Electron (heavier, not what the spec asks), pure Python GUI (poorer floating UI).
**Consequence:** needs Rust + C++ build tools on the dev machine; Rust code is kept thin (~OS glue only) so you never need to touch it.

### ADR-002 Backend: Python 3.12 + FastAPI as a sidecar process
**Status:** PROPOSED (required by spec)
**Why:** best libraries for AI, Playwright, speech, Windows UI Automation. Separate process keeps heavy/unstable work away from the UI and lets the shell restart it.
**Consequence:** must package with PyInstaller later (Phase 8).

### ADR-003 UI ↔ backend: localhost HTTP + WebSocket, token-protected
**Status:** PROPOSED
**Why:** simple, testable without Windows, streaming support. Token + Origin check prevent other websites/apps from controlling the assistant.
**Rejected:** Tauri IPC for everything (couples logic to Rust, harder to test), named pipes (harder for the WebView).

### ADR-004 Browser automation: Playwright driving installed Edge/Chrome with a dedicated persistent profile
**Status:** PROPOSED
**Why:** DOM + accessibility access, reliable waiting; no bundled browser; the window is visible so the user watches and handles login/CAPTCHA there; logins persist in the assistant's own profile.
**Rejected for MVP:** attaching to the user's everyday browser profile (recent Chrome versions block remote debugging on the default profile; also higher privacy risk); screenshot/coordinate clicking (fragile).
**Later:** optional browser extension (spec allows "where appropriate").

### ADR-005 Agent core: custom loop, provider-native tool calling, no LangChain/agent framework
**Status:** PROPOSED
**Why:** the safety model depends on exact control of every step; frameworks add hidden behaviour and dependencies; loop is small.
**Revisit if:** multi-agent complexity appears in Phase 10C.

### ADR-006 Privacy-preserving filling: AI maps fields to profile *keys*; local code inserts values
**Status:** PROPOSED
**Why:** sensitive values (date of birth, ID numbers, address) need not leave the PC for form filling; also removes an AI-hallucination path for values.
**Consequence:** mapper outputs `{field_id, profile_key, confidence}`; formatting (date formats etc.) done by local code. User-typed chat answers still go to the model; consent notice says so. Local-LLM mode (Phase 10B) removes this exposure.

### ADR-007 Storage: SQLite + SQLAlchemy/Alembic; field-level AES-256-GCM; key in Windows Credential Manager
**Status:** PROPOSED
**Why:** spec requires SQLite; same ORM allows PostgreSQL later; keyring gives OS-protected key storage.
**Rejected:** SQLCipher (difficult Windows build), plain JSON/files (insecure).

### ADR-008 Voice: faster-whisper (STT), Piper (TTS, Windows-speech fallback), openWakeWord
**Status:** PROPOSED (decide finally in Phase 7 after measuring on your PC)
**Why:** offline, free, privacy-friendly. Push-to-talk before wake word to avoid always-on microphone concerns.
**Risk:** Indian-language accuracy; model sizes; Piper Windows packaging.

### ADR-009 Desktop automation: pywinauto (UIA backend)
**Status:** PROPOSED (Phase 10A)
**Why:** direct wrapper over Windows UI Automation as the spec requires.
**Alternative:** `uiautomation` package; decide at 10A by prototype.

### ADR-010 Frontend libraries: Vite, Zustand, Tailwind, Vitest
**Status:** PROPOSED. Chosen for speed, small size, and strong typing/testing support.

### ADR-011 Testing strategy under a Linux build sandbox
**Status:** PROPOSED
**Context:** development happens in a Linux environment; the product targets Windows.
**Decision:** three tiers (T1 sandbox-automated, T2 Windows script run by owner, T3 manual checklist). A feature is **VERIFIED** only when every tier that applies to it has passed. Windows-only features are reported as "IMPLEMENTED – awaiting Windows verification", never "complete".
**Consequence:** owner must run test scripts and paste output at phase ends. Suggested for later phases: a development tool that runs directly on the owner's PC (e.g. Claude Code) could shorten this loop; to be evaluated together with the owner.

### ADR-012 Add Phase 0 (environment & foundation) before spec Phase 1
**Status:** PROPOSED – this is a roadmap addition requiring owner approval.
**Why:** toolchain installation and a verified empty skeleton are prerequisites to everything else.

### ADR-013 Session continuity via document set + project zip
**Status:** PROPOSED
**Context:** the working environment resets between tasks.
**Decision:** at the end of every step/phase, update docs and provide a zip; owner stores it (ideally in a private Git repo) and re-uploads it at the start of the next session. `PROJECT_STATE.md` and `NEXT_STEPS.md` are the first files read in any new session.

### ADR-014 Safety enforced in code, not prompts
**Status:** PROPOSED. Approval gates, blocked field types, provenance and tool whitelist are implemented in the safety layer and covered by automated tests; prompts are an additional, not primary, defence.

### ADR-015 Assistant never automates CAPTCHA, OTP, login credentials, payment cards, or file-upload dialogs
**Status:** PROPOSED (follows spec §5I). It pauses and hands control to the user.

### ADR-016 No paid service without written approval
**Status:** PROPOSED (follows owner rule 10). LLM provider, code-signing, wake-word vendor keys all require explicit approval first.
