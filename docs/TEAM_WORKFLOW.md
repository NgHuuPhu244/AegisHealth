# Quy trình Làm việc Nhóm (3 Thành viên) & Demo 3 Máy Mạng LAN

## 1. Quy trình Git cho 3 máy (Bạn, An, Đạt)

> **Lưu ý về Git:** Repository này dùng định dạng SHA-256 trên GitHub, hãy đảm bảo cả 3 máy cài **Git >= 2.42** (`git --version`) và chỉ cần chạy `git clone https://github.com/NgHuuPhu244/AegisHealth.git`.

1. **Tạo nhánh riêng cho từng thành viên (không code trực tiếp lên `main`):**
   - Thành viên 1 (EHR Core): `git checkout -b feat/ehr-core`
   - Thành viên 2 (AI Gateway & ML): `git checkout -b feat/ai-gateway`
   - Thành viên 3 (Frontend & Red-Team): `git checkout -b feat/frontend-redteam`
2. **Đồng bộ hàng ngày trước khi code:**
   ```powershell
   git fetch origin
   git merge origin/main
   ```
3. **Trước khi tạo Pull Request về `main`, bắt buộc chạy kiểm thử:**
   ```powershell
   .\.venv\Scripts\pytest.exe services/ehr-core/tests services/ai-gateway/tests -v
   cd frontend; npm run build
   ```

---

## 2. Cấu hình Demo 3 Máy trên cùng mạng LAN (Wi-Fi / Hotspot)

### Bước 1: Kiểm tra địa chỉ IP LAN của Máy 1 và Máy 2
Mở PowerShell trên từng máy và chạy:
```powershell
(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -notlike '*Loopback*' -and $_.IPAddress -notlike '169.254.*' }).IPAddress
```
Ví dụ kết quả:
- **Máy 1 (EHR Core Server):** `192.168.1.10`
- **Máy 2 (AI Security Gateway + SOC Dashboard):** `192.168.1.20`
- **Máy 3 (Attacker / Người dùng):** `192.168.1.30`

### Bước 2: Mở cổng Firewall Windows (chỉ cần chạy 1 lần bằng PowerShell Run as Administrator)
- Trên **Máy 1 (EHR Core)** mở cổng `8001`:
  ```powershell
  New-NetFirewallRule -DisplayName "AegisHealth EHR Core 8001" -Direction Inbound -Protocol TCP -LocalPort 8001 -Action Allow
  ```
- Trên **Máy 2 (AI Gateway + Frontend)** mở cổng `8000` và `5173`:
  ```powershell
  New-NetFirewallRule -DisplayName "AegisHealth Gateway 8000" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow
  New-NetFirewallRule -DisplayName "AegisHealth Frontend 5173" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow
  ```

### Bước 3: Khởi động từng máy
1. **Máy 1 (EHR Core):**
   - Đảm bảo `.env` có cùng `JWT_SECRET` và `INTERNAL_SERVICE_KEY` với Máy 2.
   - Chạy: `.\scripts\start_ehr.ps1`
2. **Máy 2 (AI Gateway + Web SOC):**
   - Trong `.env`, đặt `EHR_CORE_URL=http://192.168.1.10:8001` (thay bằng IP thật của Máy 1).
   - Mở 2 cửa sổ PowerShell chạy:
     - `.\scripts\start_gateway.ps1`
     - `.\scripts\start_frontend.ps1`
   - Kiểm tra kết nối giữa Máy 2 và Máy 1: `.\scripts\check_health.ps1`
   - Mở trình duyệt chiếu lên hội đồng: `http://localhost:5173` (chuyển sang tab **SOC Giám sát AI**).
3. **Máy 3 (Attacker / Bệnh nhân / Bác sĩ nội gián):**
   - Mở trình duyệt tới `http://192.168.1.20:5173` để thao tác như người dùng bình thường.
   - Hoặc mở PowerShell / Postman / Burp Suite bắn tấn công trực tiếp vào `http://192.168.1.20:8000`:
     ```powershell
     .\.venv\Scripts\python.exe attack-lab\run_scenarios.py --target http://192.168.1.20:8000 --scenario bola
     .\.venv\Scripts\python.exe attack-lab\run_scenarios.py --target http://192.168.1.20:8000 --scenario bfla
     .\.venv\Scripts\python.exe attack-lab\run_scenarios.py --target http://192.168.1.20:8000 --scenario bopla
     .\.venv\Scripts\python.exe attack-lab\run_scenarios.py --target http://192.168.1.20:8000 --scenario insider
     ```
   - Trên màn hình SOC của Máy 2 sẽ hiện **đúng IP `192.168.1.30`** của Máy 3, điểm rủi ro AI, lý do gắn cờ và trạng thái chặn/thu hồi token theo thời gian thực.
