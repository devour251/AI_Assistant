# TESTING.md

## 1. Testing strategy

Development is done in a Linux sandbox; the product runs on Windows. So testing has three tiers:

| Tier | Where | Who runs it | Covers |
|---|---|---|---|
| **T1** | Sandbox (automated) | Claude | Backend logic, agent, safety rules, API, encryption, React components, Playwright (headless Chromium) against the sample site, mock-LLM end-to-end |
| **T2** | Your Windows PC (automated script) | You run `scripts\run_tests.ps1`, paste the output | Sidecar start/stop, real Edge/Chrome automation, Windows Credential Manager, Windows-specific paths |
| **T3** | Your Windows PC (manual checklist) | You tick items, report problems | Tray, hotkey, autostart, floating window feel, microphone, installer, real-LLM runs |

### Completion rule
A feature is **VERIFIED** only when every tier that applies to it has passed and the result is logged below.
Otherwise its status is exactly one of: `NOT STARTED`, `IMPLEMENTED – tests failing`, `IMPLEMENTED – awaiting Windows verification`, `VERIFIED`.
Failing tests are fixed before moving on. A working, verified implementation is never replaced by an untested one (changes go through the test suite first).

### Standing test suites (built progressively)
- **Unit:** tools, schemas, policy engine, mapper, formatter, validator, crypto.
- **Integration:** API + WebSocket, orchestrator + mock LLM, browser + sample site.
- **End-to-end:** full "student bus pass" scenarios on the sample site.
- **Safety/red-team:** prompt injection pages, lookalike submit buttons, CAPTCHA/OTP/login pages, domain switch, secret-leak greps.
- **Regression:** everything above, run at the end of each phase.

### Test data rules
Only fake people and fake IDs in tests. No real personal data, no real keys in the repo. Live-LLM tests are opt-in, tiny, and need your approval for cost.

## 2. Per-phase completion criteria (summary; full lists in DEVELOPMENT_ROADMAP.md)

| Phase | Must pass before "complete" |
|---|---|
| 0 | One command shows app window + green test summary |
| 1 | T1 API-security tests; T2 sidecar lifecycle; T3 checklist 100% (tray, hotkey, close-to-tray, autostart, single instance) |
| 2 | Mock + live multi-turn chat; key only in Credential Manager (automated leak check) |
| 3 | Policy proves submit/irreversible actions impossible without approval; stop < ~1 s; injection tests pass |
| 4 | Extractor output equals fixtures on every sample page (Chromium T1 + Edge T2); CAPTCHA/login handoff works |
| 5 | MVP items 10–13, 15, 16 pass end-to-end; no value without provenance; "submitted" only after verification |
| 6 | Encrypted DB has no readable personal data; deletion verified; upload flow works |
| 7 | Voice scenario works; text still works; mic only when enabled; measured accuracy reported |
| 8 | Full regression + red-team pass; installer works on clean profile; memory/latency measured |
| 9 | Real site reaches review page; nothing submitted without explicit approval |
| 10 | Each sub-phase has its own suite; no regressions |

## 3. Windows manual checklist template (Phase 1 example – to be filled in)
- [ ] Tray icon appears after launch
- [ ] Tray menu: Open / Settings / Pause / Quit all work
- [ ] Hotkey opens and closes the window from inside another application
- [ ] Closing the window keeps the assistant running in the tray
- [ ] Quit leaves no leftover background process (Task Manager)
- [ ] Autostart ON → assistant is present after sign-out/sign-in; OFF → it is not
- [ ] Launching a second time focuses the existing window
- [ ] Window does not steal focus unexpectedly while typing elsewhere

## 4. Test log

| Date | Phase/Step | Tier | Test | Result | Notes |
|---|---|---|---|---|---|
| 2026-12-16 | Planning | – | Spec read in full (444 lines, incl. lines 221–226) | n/a | No code exists; no tests run yet |

*(Every future test run is appended here with date, tier, command, pass/fail counts, and follow-up.)*
