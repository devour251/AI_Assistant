# REQUIREMENTS.md – Requirements Catalogue & Traceability

Source: `PROJECT_SPEC.md` (never edited). Every requirement below has an ID so nothing is skipped.
"Phase" = the roadmap phase (see `DEVELOPMENT_ROADMAP.md`) in which it is built and verified.
Status values: `PLANNED` → `IMPLEMENTED (untested)` → `VERIFIED` (only after tests in `TESTING.md` pass).

## 1. Functional requirements

### A. Background desktop assistant (Spec §5A)
| ID | Requirement | Phase | Status |
|---|---|---|---|
| FR-A1 | Runs as a background desktop application | 1 | PLANNED |
| FR-A2 | Optional auto-start at user login (user-controlled toggle) | 1 | PLANNED |
| FR-A3 | System-tray icon with menu (Open, Settings, Pause, Quit) | 1 | PLANNED |
| FR-A4 | Stays available without occupying the whole screen | 1 | PLANNED |
| FR-A5 | Opens via configurable global keyboard shortcut | 1 | PLANNED |
| FR-A6 | Optional wake-word activation | 7 | VERIFIED (sandbox) |
| FR-A7 | Small floating assistant window | 1 | PLANNED |
| FR-A8 | Closing/minimizing the window does not stop background services | 1 | PLANNED |

### B. Conversational AI engine (§5B)
| ID | Requirement | Phase | Status |
|---|---|---|---|
| FR-B1 | Understand natural-language instructions | 2 | VERIFIED (sandbox) |
| FR-B2 | Voice and text communication | 2 (text), 7 (voice) | VERIFIED (sandbox) |
| FR-B3 | Keep conversation context during multi-step tasks | 2, 3 | VERIFIED (sandbox) |
| FR-B4 | Ask relevant follow-up questions | 3, 5 | VERIFIED (sandbox) |
| FR-B5 | Handle incomplete instructions | 3 | VERIFIED (sandbox) |
| FR-B6 | Explain technical terms in simple language | 3, 5 | VERIFIED (sandbox) |
| FR-B7 | Decide which tools are needed | 3 | VERIFIED (sandbox) |
| FR-B8 | Break complex tasks into steps | 3 | VERIFIED (sandbox) |
| FR-B9 | Report progress and errors to the user | 3 | VERIFIED (sandbox) |

### C. Computer interaction (§5C)
| ID | Requirement | Phase | Status |
|---|---|---|---|
| FR-C1 | Open applications (allow-listed launcher) | 3 (basic), 10A (full) | Phase 3 VERIFIED (sandbox) |
| FR-C2 | Open websites in a browser | 4 | VERIFIED (sandbox) |
| FR-C3 | Read webpage content | 4 | VERIFIED (sandbox) |
| FR-C4 | Inspect website structure (DOM + accessibility tree) | 4 | VERIFIED (sandbox) |
| FR-C5 | Identify text boxes, dropdowns, checkboxes, radios, buttons, etc. | 4 | VERIFIED (sandbox) |
| FR-C6 | Enter information into fields | 4 (primitives), 5 (workflow) | Primitives VERIFIED (sandbox) |
| FR-C7 | Select dropdown options (native and custom widgets) | 4 (primitives), 5 (workflow) | Primitives VERIFIED (sandbox) |
| FR-C8 | Navigate multi-page forms | 4 (primitives), 5 (workflow) | Primitives VERIFIED (sandbox) |
| FR-C9 | Detect validation errors | 4 (alerts), 5 (workflow) | Alerts VERIFIED (sandbox) |
| FR-C10 | Verify actions succeeded (re-read state after every action) | 4, 5 | Phase 4 VERIFIED (sandbox) |
| FR-C11 | Windows desktop application interaction via UI Automation | 10A | PLANNED |
| FR-C12 | Prefer DOM/accessibility info over screenshots/coordinates | 4 | VERIFIED (sandbox) |
| FR-C13 | Screen observation only when necessary (fallback) | 10A | PLANNED |

### D. Intelligent form understanding (§5D)
| ID | Requirement | Phase | Status |
|---|---|---|---|
| FR-D1 | Map each field to the right profile item (not blind filling) | 5 | VERIFIED (sandbox) |
| FR-D2 | Retrieve values such as name / date of birth with permission | 5, 6 | VERIFIED (sandbox) |
| FR-D3 | Ask the user when information is unavailable | 5 | VERIFIED (sandbox) |
| FR-D4 | Explain unfamiliar terminology before asking | 5 | VERIFIED (sandbox) |
| FR-D5 | Explain format requirements (date format, max length, pattern) | 5 | VERIFIED (sandbox) |
| FR-D6 | Never guess sensitive or important values | 5 (enforced in code, Phase 3) | VERIFIED (sandbox) |

### E. Personal information management (§5E)
| ID | Requirement | Phase | Status |
|---|---|---|---|
| FR-E1 | Secure local user profile | 6 | VERIFIED (sandbox) |
| FR-E2 | View and edit saved details | 6 | VERIFIED (sandbox) |
| FR-E3 | Ask permission before using stored information | 5, 6 | VERIFIED (sandbox) |
| FR-E4 | Reuse information across tasks/apps | 6 | VERIFIED (sandbox) |
| FR-E5 | Avoid re-asking the same question | 6 | VERIFIED (sandbox) |
| FR-E6 | User controls what is saved and deleted | 6 | VERIFIED (sandbox) |
| FR-E7 | Encrypt sensitive data | 6 | VERIFIED (sandbox) |
| FR-E8 | Never store passwords, OTPs or auth secrets in the profile | 3 (rule), 6 | VERIFIED (sandbox) |

### F. Document assistance (§5F)
| ID | Requirement | Phase | Status |
|---|---|---|---|
| FR-F1 | Understand document requirements stated in forms | 6 | VERIFIED (sandbox) |
| FR-F2 | Explain required documents | 6 | VERIFIED (sandbox) |
| FR-F3 | Explain accepted formats and size limits | 6 | VERIFIED (sandbox) |
| FR-F4 | Tell the user which document is needed for which item | 6 | VERIFIED (sandbox) |
| FR-F5 | User manually selects files (no unrestricted file access) | 6 | VERIFIED (sandbox) |
| FR-F6 | Optional OCR with permission | 6 (optional) | VERIFIED (sandbox) |
| FR-F7 | Validate basic file requirements before upload | 6 | VERIFIED (sandbox) |

### G. Voice (§5G)
| ID | Requirement | Phase | Status |
|---|---|---|---|
| FR-G1 | Speech-to-text | 7 | VERIFIED (sandbox) |
| FR-G2 | Text-to-speech | 7 | VERIFIED (sandbox) |
| FR-G3 | Voice task instructions | 7 | VERIFIED (sandbox) |
| FR-G4 | Spoken explanations | 7 | VERIFIED (sandbox) |
| FR-G5 | Voice follow-up questions | 7 | VERIFIED (sandbox) |
| FR-G6 | Configurable wake word | 7 | VERIFIED (sandbox) |
| FR-G7 | Everything works with text only | 2 onward | VERIFIED (sandbox) |

### H. Validation and error handling (§5H)
| ID | Requirement | Phase |
|---|---|---|
| FR-H1 | Detect empty required fields | 5 |
| FR-H2 | Identify incorrect data formats | 5 |
| FR-H3 | Detect inconsistent information | 5 |
| FR-H4 | Explain website validation errors | 5 |
| FR-H5 | Recover from navigation failures where possible | 4, 5 | Phase 4 VERIFIED (sandbox) |
| FR-H6 | Stop and ask for help when not confident | 3, 5 |
| FR-H7 | Never claim submission without verifying the result | 5 |

### I. Approval and security (§5I)
| ID | Requirement | Phase | Status |
|---|---|---|---|
| FR-I1 | Ask permission before sensitive actions | 3 | VERIFIED (sandbox) |
| FR-I2 | Explicit approval before final submission (enforced in code, not by the AI) | 3, 5 | VERIFIED (sandbox) |
| FR-I3 | User can review all entered information | 5 | VERIFIED (sandbox) |
| FR-I4 | User can stop automation immediately (button + global hotkey) | 3 | VERIFIED (button + WS) |
| FR-I5 | Never bypass CAPTCHA, OTP or other authentication | 4 | VERIFIED (sandbox) |
| FR-I6 | User handles authentication manually (assistant pauses and waits) | 4 | VERIFIED (sandbox) |
| FR-I7 | Confirmation before payments / irreversible actions | 3, 5 | Phase 3 policy VERIFIED |
| FR-I8 | Web content is untrusted data, never instructions | 3, 8 | VERIFIED (sandbox) |
| FR-I9 | AI limited to a controlled tool set | 3 | VERIFIED (sandbox) |

### J. Architecture-level requirements (§6–7)
| ID | Requirement | Phase | Status |
|---|---|---|---|
| FR-J1 | Modular architecture (Tauri/React/TS, Python/FastAPI, Playwright, SQLite…) | all | IN PROGRESS |
| FR-J2 | Cloud LLM first, swappable for local LLM later | 2, 10B | Phase 2 VERIFIED |
| FR-J3 | Each tool has typed input/output, permission checks, error handling | 3 | VERIFIED (sandbox) |
| FR-J4 | Agent follows observe → understand → plan → act → verify | 3 | VERIFIED (sandbox) |
| FR-J5 | Tool set includes every tool named in spec §7 (see ARCHITECTURE.md §5) | 3–6 | VERIFIED (sandbox) |
| FR-J6 | Future-ready: SQLite now, PostgreSQL possible later (via SQLAlchemy) | 6 | PLANNED |

### K. MVP checklist (§8) – all 16 items
| # | MVP item | Phase |
|---|---|---|
| 1 | Windows desktop app | 1 |
| 2 | Background execution + tray | 1 |
| 3 | Keyboard shortcut activation | 1 |
| 4 | Floating assistant UI | 1 |
| 5 | Text AI conversation | 2 |
| 6 | LLM API connection | 2 |
| 7 | Browser launch + navigation | 4 |
| 8 | Webpage inspection | 4 |
| 9 | Form-field detection | 4 |
| 10 | Intelligent field mapping | 5 |
| 11 | Conversational collection of missing info | 5 |
| 12 | Explanations for unknown fields | 5 |
| 13 | Automatic form filling | 5 |
| 14 | Manual document selection | 6 |
| 15 | Form validation | 5 |
| 16 | Final review + user approval | 5 |

MVP is declared complete only when all 16 pass end-to-end on the **self-built sample site** (Phase 5/6), then a real site is attempted in Phase 9.

## 2. Non-functional requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-1 | Security | Local API bound to 127.0.0.1 only, per-launch auth token, origin checks |
| NFR-2 | Security | API keys only in Windows Credential Manager; never in files, logs, git, or chat |
| NFR-3 | Security | Sensitive profile fields encrypted at rest (AES-256-GCM); key protected by OS |
| NFR-4 | Security | No arbitrary shell/code execution by the AI; fixed tool whitelist |
| NFR-5 | Privacy | Minimum data sent to cloud LLM; sensitive profile values filled locally, not sent (see ADR-006) |
| NFR-6 | Privacy | Logs redact personal data; audit log records actions, not secrets |
| NFR-7 | Privacy | Clear first-run consent notice for cloud AI use |
| NFR-8 | Reliability | Every tool returns a structured result; no unhandled exceptions reach the user |
| NFR-9 | Reliability | Backend crash does not corrupt data; shell restarts it; tasks resumable or cleanly cancelled |
| NFR-10 | Reliability | Stop request halts any automation within ~1 second |
| NFR-11 | Performance | Idle footprint small (target < 300 MB RAM before voice models; measured in Phase 8) |
| NFR-12 | Performance | UI opens < 300 ms after hotkey (target; measured) |
| NFR-13 | Usability | Plain-language messages for beginners; keyboard accessible; readable contrast; scalable text |
| NFR-14 | Usability | Every automated step visible to the user (live progress, highlighted fields) |
| NFR-15 | Maintainability | Modular code, type hints/TypeScript strict, docstrings, small files |
| NFR-16 | Testability | Mock LLM and sample site so tests are deterministic and free |
| NFR-17 | Portability | Windows 10 (22H2) and Windows 11, 64-bit; installer via Tauri bundler |
| NFR-18 | Extensibility | New tools/providers added without changing the agent core |
| NFR-19 | Cost | LLM usage visible to the user; spending limit setting; no paid service without approval |
| NFR-20 | Legal/ethics | Respect website terms; no CAPTCHA/OTP/security bypass; no mass automation |
| NFR-21 | Internationalization | UI text externalized; design so Indian-language voice/UI can be added (Phase 7/10) |
| NFR-22 | Observability | Structured local logs + one-click diagnostics bundle (with redaction) |

## 3. Out of scope for MVP (explicitly deferred, not dropped)
Wake word, multilingual voice, local LLMs, desktop UI Automation, OCR, email/file-organization tasks, PostgreSQL. All are scheduled in Phases 7, 10A–10C.
