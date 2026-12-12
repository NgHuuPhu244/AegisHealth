# Khởi chạy đồng thời cả 3 dịch vụ trên 1 máy (mỗi dịch vụ 1 cửa sổ PowerShell riêng để dễ theo dõi log)
$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$VenvPython = Join-Path $RepoRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $VenvPython)) {
    throw "Chưa có .venv. Hãy chạy .\scripts\setup.ps1 trước."
}

Write-Host "[AegisHealth] Đang khởi động 3 dịch vụ trên 1 máy..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $PSScriptRoot "start_ehr.ps1")
Start-Sleep -Seconds 2
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $PSScriptRoot "start_gateway.ps1")
Start-Sleep -Seconds 2
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $PSScriptRoot "start_frontend.ps1")

Write-Host ""
Write-Host "Đã mở 3 cửa sổ dịch vụ:" -ForegroundColor Green
Write-Host "  • Web Portal (EHR + SOC): http://localhost:5173"
Write-Host "  • AI Security Gateway:    http://localhost:8000/docs"
Write-Host "  • EHR Core API:           http://localhost:8001/docs"
