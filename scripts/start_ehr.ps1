# Khởi chạy riêng EHR Core Service (Máy 1 — Port 8001)
$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$VenvPython = Join-Path $RepoRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $VenvPython)) {
    throw "Chưa có .venv. Hãy chạy .\scripts\setup.ps1 trước."
}
Set-Location (Join-Path $RepoRoot "services\ehr-core")
Write-Host "[AegisHealth] Starting EHR Core API on http://0.0.0.0:8001 ..." -ForegroundColor Cyan
& $VenvPython -m uvicorn ehr_app.main:app --host 0.0.0.0 --port 8001 --reload
