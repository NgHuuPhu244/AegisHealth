# ============================================================
# AegisHealth — Script cài đặt tự động cho Windows (3 máy)
# Không yêu cầu Docker. Tự tìm Python 3.10+, tạo .venv, cài pip & npm.
# ============================================================
$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

function Resolve-RealPython {
    # 1. Ưu tiên py launcher
    $pyCmd = Get-Command py -ErrorAction SilentlyContinue
    if ($pyCmd) {
        try {
            $exe = (& py -3 -c "import sys; print(sys.executable)" 2>$null).Trim()
            if ($exe -and (Test-Path $exe) -and ($exe -notlike "*WindowsApps*")) {
                return $exe
            }
        } catch {}
    }

    # 2. Thử python trong PATH (bỏ qua stub Microsoft Store ở WindowsApps)
    $pythonCmd = Get-Command python -ErrorAction SilentlyContinue
    if ($pythonCmd -and ($pythonCmd.Source -notlike "*WindowsApps*")) {
        return $pythonCmd.Source
    }

    # 3. Tìm trong thư mục cài Python phổ biến của người dùng Windows
    $candidates = Get-ChildItem -Path "$env:LOCALAPPDATA\Python","$env:LOCALAPPDATA\Programs\Python" -Filter "python.exe" -Recurse -Depth 2 -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty FullName
    foreach ($c in $candidates) {
        if (Test-Path $c) { return $c }
    }

    throw "Không tìm thấy Python 3.10+. Vui lòng cài Python từ https://www.python.org/downloads/ rồi chạy lại .\scripts\setup.ps1"
}

Write-Host "==> [1/4] Kiểm tra Python & Node.js..." -ForegroundColor Cyan
$PythonExe = Resolve-RealPython
$PyVer = & $PythonExe --version
Write-Host "    Python: $PyVer ($PythonExe)" -ForegroundColor Green

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
    throw "Không tìm thấy Node.js. Vui lòng cài Node.js 20+ từ https://nodejs.org/"
}
Write-Host "    Node.js: $(& node --version) | npm: $(& npm --version)" -ForegroundColor Green

Write-Host "==> [2/4] Tạo môi trường ảo .venv và cài đặt thư viện Python..." -ForegroundColor Cyan
$VenvPython = Join-Path $RepoRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $VenvPython)) {
    & $PythonExe -m venv (Join-Path $RepoRoot ".venv")
}
& $VenvPython -m pip install --upgrade pip --quiet
& $VenvPython -m pip install -r (Join-Path $RepoRoot "services\ehr-core\requirements.txt") -r (Join-Path $RepoRoot "services\ai-gateway\requirements.txt")

Write-Host "==> [3/4] Tạo file .env mặc định nếu chưa có..." -ForegroundColor Cyan
$EnvFile = Join-Path $RepoRoot ".env"
if (-not (Test-Path $EnvFile)) {
    Copy-Item (Join-Path $RepoRoot ".env.example") $EnvFile
    Write-Host "    Đã tạo .env từ .env.example" -ForegroundColor Green
} else {
    Write-Host "    Giữ nguyên file .env hiện có." -ForegroundColor Yellow
}

Write-Host "==> [4/4] Cài đặt dependencies cho Frontend (React + Vite)..." -ForegroundColor Cyan
Push-Location (Join-Path $RepoRoot "frontend")
try {
    & npm install
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "HOÀN TẤT CÀI ĐẶT AEGISHEALTH!" -ForegroundColor Green
Write-Host "  - Chạy cả 3 dịch vụ trên 1 máy: .\scripts\start_all.ps1"
Write-Host "  - Chạy tách máy LAN:            .\scripts\start_ehr.ps1 | .\scripts\start_gateway.ps1 | .\scripts\start_frontend.ps1"
Write-Host "  - Chạy kiểm thử tự động:        .\.venv\Scripts\pytest.exe services/ehr-core/tests services/ai-gateway/tests -v"
