# Khởi chạy riêng Frontend Portal (Port 5173 — mở host 0.0.0.0 cho mạng LAN)
$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location (Join-Path $RepoRoot "frontend")
Write-Host "[AegisHealth] Starting Web Portal on http://0.0.0.0:5173 ..." -ForegroundColor Cyan
& npm run dev -- --host 0.0.0.0 --port 5173
