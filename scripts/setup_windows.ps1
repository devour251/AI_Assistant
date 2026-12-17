<#
.SYNOPSIS
Checks Windows toolchain prerequisites and optionally prepares the Python backend virtual environment.
Never installs global system packages without explicit user confirmation.
#>
param(
    [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"
Write-Host "=== Universal AI Assistant — Windows Setup Check ===" -ForegroundColor Cyan

$tools = @(
    @{ Name = "Git"; Cmd = "git"; Hint = "winget install Git.Git" },
    @{ Name = "Node.js"; Cmd = "node"; Hint = "winget install OpenJS.NodeJS.LTS" },
    @{ Name = "Rust (cargo)"; Cmd = "cargo"; Hint = "https://rustup.rs" },
    @{ Name = "Python 3.11+"; Cmd = "python"; Hint = "winget install Python.Python.3.12" }
)

$missing = @()
foreach ($t in $tools) {
    $found = Get-Command $t.Cmd -ErrorAction SilentlyContinue
    if ($found) {
        $ver = & $t.Cmd --version 2>$null | Select-Object -First 1
        Write-Host "[OK]   $($t.Name): $ver" -ForegroundColor Green
    } else {
        Write-Host "[MISS] $($t.Name) — Install via: $($t.Hint)" -ForegroundColor Yellow
        $missing += $t.Name
    }
}

if ($CheckOnly) {
    if ($missing.Count -gt 0) { exit 1 }
    exit 0
}

if ($missing.Count -gt 0) {
    Write-Host "`nPlease install the missing tools above, then re-run this script." -ForegroundColor Red
    exit 1
}

$root = Split-Path -Parent $PSScriptRoot
Write-Host "`nInstalling frontend Node dependencies..." -ForegroundColor Cyan
Push-Location $root
npm install
Pop-Location

Write-Host "`nCreating Python virtual environment in backend\.venv..." -ForegroundColor Cyan
$backendDir = Join-Path $root "backend"
Push-Location $backendDir
if (-not (Test-Path ".venv")) {
    python -m venv .venv
}
& ".\.venv\Scripts\python.exe" -m pip install --upgrade pip
& ".\.venv\Scripts\python.exe" -m pip install -r requirements.txt
Pop-Location

Write-Host "`nSetup complete! Run .\scripts\run_dev.ps1 to launch the desktop app." -ForegroundColor Green
