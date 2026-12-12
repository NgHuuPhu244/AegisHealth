# Khởi chạy riêng AI Security Gateway (Máy 2 — Port 8000)
$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$VenvPython = Join-Path $RepoRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $VenvPython)) {
    throw "Chưa có .venv. Hãy chạy .\scripts\setup.ps1 trước."
}
Set-Location (Join-Path $RepoRoot "services\ai-gateway")
Write-Host "[AegisHealth] Starting AI Security Gateway on http://0.0.0.0:8000 ..." -ForegroundColor Cyan
& $VenvPython -m uvicorn gateway_app.main:app --host 0.0.0.0 --port 8000 --reload
