# Universal AI Desktop Assistant (Windows)

A modular, privacy-first Windows desktop assistant built with **Tauri v2 (Rust)**, **React + TypeScript + Tailwind CSS**, and a local **Python FastAPI** sidecar backend.

> **Current Stage**: **Phase 1 — Desktop Application & Background Functionality**
> Includes the floating assistant window, system-tray icon & menu, configurable global keyboard shortcut, close-to-tray background operation, login autostart toggle, local SQLite message history & settings, and authenticated local WebSocket/REST service. AI reasoning and browser automation will be added in Phases 2–4.

---

## Project Structure

- `docs/` — Product spec, architecture, roadmap, technical decisions, testing log, and handoff notes.
- `apps/desktop/src-tauri/` — Tauri v2 Rust desktop shell (tray, global hotkey, autostart, single-instance, Python sidecar supervisor).
- `apps/desktop/src/` — React + TypeScript floating assistant UI, settings panel, and unified Tauri/Web bridge.
- `backend/` — Local Python 3.11+ FastAPI service (`127.0.0.1`, per-launch bearer token, Origin validation, WebSocket `/ws`, SQLite store).
- `scripts/` — Windows PowerShell helpers (`setup_windows.ps1`, `run_dev.ps1`, `run_tests.ps1`).
- `server.ts` — Local Node/Express + WebSocket preview server for running & testing the interface directly in a browser environment.

---

## How to Launch on Windows (10 / 11)

1. **Check & install prerequisites** (Node.js LTS, Rust + Visual Studio C++ Build Tools, Python 3.11+, WebView2):
   ```powershell
   .\scripts\setup_windows.ps1
   ```
2. **Start the desktop application**:
   ```powershell
   .\scripts\run_dev.ps1
   ```
   *(Or install the Tauri CLI globally via `npm i -g @tauri-apps/cli` / `cargo install tauri-cli` and run `cargo tauri dev` inside `apps\desktop\src-tauri`.)*
3. **Run tests**:
   ```powershell
   .\scripts\run_tests.ps1
   ```

## Phase 1 Controls
- **Global Shortcut**: Default `Ctrl+Shift+Space` (configurable in **Settings** with conflict detection).
- **Close / Minimize**: Hides the floating window to the system tray while keeping the background service active.
- **System Tray Menu**: Open Assistant, Hide Window, Pause/Resume Background Service, Settings, Quit Assistant (terminates the backend sidecar cleanly).
