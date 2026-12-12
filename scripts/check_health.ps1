# Kiểm tra nhanh trạng thái kết nối giữa Gateway và EHR Core (hỗ trợ kiểm tra LAN)
param(
    [string]$GatewayUrl = "http://127.0.0.1:8000"
)
$ErrorActionPreference = "Continue"
Write-Host "Checking AegisHealth Gateway at $GatewayUrl/gateway/health ..." -ForegroundColor Cyan
try {
    $res = Invoke-RestMethod -Uri "$($GatewayUrl.TrimEnd('/'))/gateway/health" -TimeoutSec 5
    $res | ConvertTo-Json -Depth 5
} catch {
    Write-Host "KHÔNG KẾT NỐI ĐƯỢC TỚI GATEWAY: $_" -ForegroundColor Red
    exit 1
}
