<#
.SYNOPSIS
Runs TypeScript checks, production frontend build, Python pytest suite, and checks for orphan sidecar processes.
#>
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

Write-Host "1/3 Running TypeScript lint & frontend build..." -ForegroundColor Cyan
Push-Location $root
npm run lint
npm run build
Pop-Location

Write-Host "`n2/3 Running Python backend tests..." -ForegroundColor Cyan
$backendDir = Join-Path $root "backend"
$venvPy = Join-Path $backendDir ".venv\Scripts\python.exe"
$py = if (Test-Path $venvPy) { $venvPy } else { "python" }
Push-Location $backendDir
& $py -m pytest -v
Pop-Location

Write-Host "`n3/3 Checking for stray assistant backend processes..." -ForegroundColor Cyan
$stray = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*uvicorn*app.main:app*" }
if ($stray) {
    Write-Host "[WARN] Found running uvicorn app.main:app process(es):" -ForegroundColor Yellow
    $stray | Select-Object ProcessId, CommandLine | Format-Table -AutoSize
} else {
    Write-Host "[OK]   No orphan backend processes running." -ForegroundColor Green
}

Write-Host "`nAll automated Windows checks completed." -ForegroundColor Green
