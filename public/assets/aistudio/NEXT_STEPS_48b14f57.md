# NEXT_STEPS.md

**For the next session, read PROJECT_STATE.md first, then this file.**

## Immediate (owner)
1. Review ARCHITECTURE.md and DEVELOPMENT_ROADMAP.md.
2. Reply with approval, or with changes. Specifically confirm:
   - Plan and ADRs approved (yes/changes).
   - Phase 0 addition approved.
   - Windows version (10 or 11) and OK to install: Git, Node.js LTS, Rust, Visual Studio Build Tools (C++), Python 3.12 (WebView2 is usually already present).
   - How you will keep the project between sessions (private GitHub repo or a folder with zip backups).
3. Not needed yet: LLM provider / API key (Phase 2).

## Next development session (after approval) – Phase 0
- 0.1 Write beginner-friendly setup guide + `scripts/setup_windows.ps1` (check-only first; installs only with your OK).
- 0.2 Create repository skeleton and `.gitignore` (secrets blocked).
- 0.3 Backend skeleton with `/health` + pytest.
- 0.4 Frontend skeleton with Vitest.
- 0.5 Tauri hello window (you run it on Windows and report).
- 0.6 `run_tests.ps1` + `collect_diagnostics.ps1`.
- End of phase: update all docs, deliver zip + handoff summary.

## Do not do yet
Any feature code beyond Phase 0; any paid service; any real-website automation.
