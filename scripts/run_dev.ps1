<#
.SYNOPSIS
Launches the Tauri + React + Python FastAPI desktop application on Windows in dev mode.
#>
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$tauriDir = Join-Path $root "apps\desktop\src-tauri"

Write-Host "Starting Universal AI Assistant (Windows Tauri + FastAPI Sidecar)..." -ForegroundColor Cyan
Push-Location $tauriDir
cargo tauri dev
Pop-Location
