# Phân công Nhiệm vụ 3 Thành viên, Nhánh Git & Demo 3 Máy LAN

Tài liệu này chia rõ **nhiệm vụ, thư mục sở hữu, nhánh Git và tiêu chí hoàn thành (DoD)** cho 3 thành viên (**Phú, An, Đạt**) để code song song trên 3 máy mà hạn chế tối đa xung đột (merge conflict).

> **Lưu ý về phân vai:** Bảng dưới gợi ý phân công mặc định (3 bạn có thể hoán đổi vai cho nhau theo thế mạnh trước khi bắt đầu, miễn mỗi người giữ cố định **1 nhánh + 1 vùng thư mục**).

---

## 1. Bảng Phân nhánh Git & Thư mục Sở hữu

| Thành viên (Gợi ý) | Vai trò | Nhánh Git làm việc | Thư mục được phép sửa chính | Không sửa chéo |
| :--- | :--- | :--- | :--- | :--- |
| **Phú** *(Team Lead)* | **AI Security Gateway & Machine Learning** | `feat/ai-gateway` | `services/ai-gateway/`, `ml/` | Không sửa sâu `services/ehr-core/` và `frontend/` |
| **An** | **Backend EHR Core, CSDL MySQL & Hạ tầng** | `feat/ehr-core` | `services/ehr-core/`, `scripts/`, `docker-compose.yml` | Không sửa `ml/` và `frontend/` |
| **Đạt** | **Frontend Portal, SOC Dashboard & Red-Team** | `feat/frontend-redteam` | `frontend/`, `attack-lab/` | Không sửa logic backend & ML |

> **Quy tắc vàng chống Conflict Git:**
> 1. **Tuyệt đối không code trực tiếp trên `main`.** Mọi PR/merge về `main` phải qua kiểm thử (`pytest` + `npm run build`).
> 2. Nếu cần đổi cấu trúc JSON API chung → cập nhật trước vào [docs/API_CONTRACT.md](API_CONTRACT.md) và báo cả nhóm cùng `git pull` trước khi sửa code.
> 3. Cuối mỗi tuần (hoặc xong mỗi đầu việc lớn), tạo Pull Request từ nhánh riêng vào `main`, sau đó 2 bạn còn lại kéo `main` về nhánh của mình.

---

## 2. Chi tiết Nhiệm vụ từng Thành viên (Chặng 2 → Chặng 4)

### Thành viên 1 — Phú | Nhánh `feat/ai-gateway` (AI Security Gateway & ML)
**Mục tiêu:** Biến lớp AI từ bộ chấm điểm nền (baseline) thành **mô hình Machine Learning thực thụ có số liệu thực nghiệm** cho báo cáo thực tập.

- [ ] **ML Dataset (`ml/generate_dataset.py`):** Sinh tập dữ liệu hành vi truy cập API y tế sát thực tế (tối thiểu 20.000 dòng, khớp đúng 18 đặc trưng trong [ml/feature_schema.json](../ml/feature_schema.json)), gồm lưu lượng bình thường (có nhiễu hội chẩn tự nhiên) + 4 lớp tấn công (`BOLA_IDOR`, `BFLA`, `BOPLA_MASS_ASSIGNMENT`, `INSIDER_ABUSE`, gồm cả tấn công nhanh và chậm *low-and-slow*).
- [ ] **ML Training & Evaluation (`ml/train_models.py`):**
  - Chia train/test theo **Group Split (`session_id`)** để tránh data leakage.
  - Huấn luyện kết hợp **Isolation Forest** (unsupervised anomaly score) + **Random Forest / Gradient Boosting** (phân loại 5 lớp).
  - Xuất tự động `ml/models/aegis_ensemble.joblib`, `ml/reports/metrics.json` (Precision, Recall, F1-score, ROC-AUC từng lớp) và biểu đồ PNG (`confusion_matrix.png`, `roc_curve.png`, `feature_importance.png`).
- [ ] **Tích hợp Model vào Gateway (`services/ai-gateway/gateway_app/detector.py`):** Nạp `aegis_ensemble.joblib` chạy inference real-time (< 30ms), xuất đóng góp từng đặc trưng (Explainable AI) và thêm API `GET /gateway/ml-metrics` trả số liệu mô hình cho Frontend.
- [ ] **Tối ưu & Kiểm thử:** Viết thêm unit test trong `services/ai-gateway/tests/`, đo độ trễ trung bình Gateway khi bật ML thật.
- [ ] **Vai trò lúc bảo vệ:** Vận hành **Máy 2 (AI Security Gateway)**, trình bày 18 đặc trưng hành vi, kết quả thực nghiệm ML và ca bắt nội gián.

---

### Thành viên 2 — An | Nhánh `feat/ehr-core` (EHR Core Backend, MySQL & Hạ tầng)
**Mục tiêu:** Hoàn thiện nghiệp vụ Hồ sơ Y tế điện tử thực tế và tối ưu CSDL MySQL (Laragon) + cấu hình chạy ổn định trên 3 máy LAN.

- [ ] **Mở rộng dữ liệu bệnh viện (`services/ehr-core/ehr_app/seed.py`):** Tăng quy mô seed lên 40–50 bệnh nhân thực tế ở 4–5 khoa, đầy đủ kết quả xét nghiệm, đơn thuốc, lịch sử khám và phân công ca trực sáng/tối.
- [ ] **Mở rộng API nghiệp vụ (`services/ehr-core/ehr_app/routers/`):**
  - API danh sách & chi tiết xét nghiệm (`GET /api/v1/lab-results`, `POST /api/v1/lab-results`).
  - API danh sách đơn thuốc theo bệnh nhân (`GET /api/v1/prescriptions`), lịch sử chỉnh sửa bệnh án (`record_audit_logs`).
  - API quản lý phân công bác sĩ–bệnh nhân (dành cho `ADMIN`, dùng làm thêm endpoint kiểm thử BFLA).
- [ ] **Chuẩn hóa MySQL (Laragon) & Bảo mật EHR:**
  - Tối ưu index trên MySQL (`patient_id`, `department_id`, `email`), viết script backup/reset dữ liệu demo nhanh (`scripts/reset_demo_db.ps1`).
  - Hoàn thiện so sánh hai trạng thái trên EHR: *có lỗ hổng thực nghiệm* vs *đã vá chặt RBAC/ABAC* (nhưng vẫn chứng minh nội gián vượt được RBAC).
- [ ] **Kiểm thử & Hạ tầng:** Bổ sung unit test trong `services/ehr-core/tests/`, kiểm tra chạy sạch cả bằng `.venv` + Laragon lẫn `docker compose`.
- [ ] **Vai trò lúc bảo vệ:** Vận hành **Máy 1 (EHR Core + MySQL Laragon)**, trình bày thiết kế CSDL y tế, cơ chế JWT/RBAC và bản chất các lỗ hổng OWASP API Top 10.

---

### Thành viên 3 — Đạt | Nhánh `feat/frontend-redteam` (Web Portal, SOC & Red-Team)
**Mục tiêu:** Hoàn thiện trải nghiệm trực quan trên giao diện Bệnh án + SOC và bộ kịch bản tấn công thực tế thuyết phục hội đồng.

- [ ] **Nâng cấp Cổng Hồ sơ Y tế (`frontend/src/components/EhrWorkspace.tsx`):**
  - Thêm tab xem **Kết quả xét nghiệm**, **Đơn thuốc**, form **Cập nhật sinh hiệu** (cho Điều dưỡng) và form **Kê đơn thuốc** (cho Bác sĩ).
  - Bộ lọc bệnh án theo khoa, mức độ bảo mật (`NORMAL` / `RESTRICTED`) và tìm kiếm bệnh nhân.
- [ ] **Nâng cấp Trung tâm SOC AI (`frontend/src/components/SocWorkspace.tsx`):**
  - Bộ lọc bảng sự kiện theo loại tấn công (`BOLA`, `BFLA`, `BOPLA`, `INSIDER`), theo IP nguồn, theo quyết định (`ALLOW`/`ALERT`/`BLOCK`).
  - Thêm tab **Phân tích Mô hình AI (ML Analytics)**: hiển thị bảng Precision/Recall/F1, Confusion Matrix, Feature Importance lấy từ `/gateway/ml-metrics`.
  - Thêm tab **Red-Team Lab trực quan**: nút chạy nhanh các chuỗi tấn công thật + hiển thị sẵn lệnh `curl` để copy chạy demo.
- [ ] **Bộ công cụ tấn công ngoài (`attack-lab/`):**
  - Tạo **Postman Collection** (`attack-lab/AegisHealth_Attacks.postman_collection.json`) cho đủ 4 nhóm tấn công.
  - Viết hướng dẫn kịch bản tấn công bằng **Burp Suite Repeater/Intruder** (`attack-lab/BURP_GUIDE.md`) để trình diễn live từ Máy 3.
- [ ] **Kiểm thử tích hợp 3 máy LAN:** Dẫn dắt buổi chạy thử 3 máy thực tế, ghi nhận ảnh chụp màn hình/video dự phòng cho báo cáo.
- [ ] **Vai trò lúc bảo vệ:** Điều khiển **Máy 3 (Attacker)** bắn tấn công sống bằng Burp Suite / Postman / `attack-lab` qua mạng LAN và trình diễn tương tác trên màn hình SOC/EHR.

---

## 3. Lệnh Git từng Thành viên chạy ngay trên máy mình

> **Lưu ý:** Repo dùng định dạng SHA-256 trên GitHub, cả 3 máy cần **Git >= 2.42** (`git --version`).

### Bước 1: Clone & cài đặt lần đầu (cả 3 máy)
```powershell
git clone https://github.com/NgHuuPhu244/AegisHealth.git
cd AegisHealth
.\scripts\setup.ps1
```

### Bước 2: Chuyển đúng nhánh của mình (3 nhánh đã tạo sẵn trên GitHub)
- **Phú (AI Gateway & ML):**
  ```powershell
  git checkout -b feat/ai-gateway origin/feat/ai-gateway
  ```
- **An (EHR Core & MySQL):**
  ```powershell
  git checkout -b feat/ehr-core origin/feat/ehr-core
  ```
- **Đạt (Frontend & Red-Team):**
  ```powershell
  git checkout -b feat/frontend-redteam origin/feat/frontend-redteam
  ```

### Bước 3: Quy trình code & đẩy code hằng ngày
```powershell
# 1. Cập nhật code mới nhất từ main trước khi làm
git fetch origin
git merge origin/main

# 2. Sau khi code xong, chạy kiểm thử bắt buộc
.\.venv\Scripts\pytest.exe services/ehr-core/tests services/ai-gateway/tests -v
cd frontend; npm run build; cd ..

# 3. Commit và push lên đúng nhánh của mình
git add -A
git commit -m "feat(<scope>): <mô tả ngắn gọn>"
git push origin HEAD
```

---

## 4. Cấu hình Demo 3 Máy trên cùng mạng LAN (Wi-Fi / Hotspot)

### Bước 1: Kiểm tra địa chỉ IP LAN của Máy 1 và Máy 2
Mở PowerShell trên từng máy và chạy:
```powershell
(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -notlike '*Loopback*' -and $_.IPAddress -notlike '169.254.*' }).IPAddress
```
Ví dụ kết quả:
- **Máy 1 — An (EHR Core + MySQL Laragon):** `192.168.1.10`
- **Máy 2 — Phú (AI Security Gateway + SOC Dashboard):** `192.168.1.20`
- **Máy 3 — Đạt (Attacker / Người dùng):** `192.168.1.30`

### Bước 2: Mở cổng Firewall Windows (chạy 1 lần bằng PowerShell Run as Administrator)
- Trên **Máy 1 (EHR Core)** mở cổng `8001` *(tuyệt đối KHÔNG mở cổng 3306 MySQL ra LAN)*:
  ```powershell
  New-NetFirewallRule -DisplayName "AegisHealth EHR Core 8001" -Direction Inbound -Protocol TCP -LocalPort 8001 -Action Allow
  ```
- Trên **Máy 2 (AI Gateway + Frontend)** mở cổng `8000` và `5173`:
  ```powershell
  New-NetFirewallRule -DisplayName "AegisHealth Gateway 8000" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow
  New-NetFirewallRule -DisplayName "AegisHealth Frontend 5173" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow
  ```

### Bước 3: Khởi động từng máy
1. **Máy 1 (EHR Core + MySQL Laragon):**
   - Bật Laragon (`Start All`), bật `EHR_DATABASE_URL=mysql+pymysql://root:@127.0.0.1:3306/aegis_ehr` trong `.env`.
   - Đảm bảo `.env` có cùng `JWT_SECRET` và `INTERNAL_SERVICE_KEY` với Máy 2.
   - Chạy: `.\scripts\start_ehr.ps1`
2. **Máy 2 (AI Gateway + Web SOC):**
   - Trong `.env`, đặt `EHR_CORE_URL=http://192.168.1.10:8001` (thay bằng IP thật của Máy 1).
   - Chạy `.\scripts\start_gateway.ps1` và `.\scripts\start_frontend.ps1`.
   - Kiểm tra kết nối giữa Máy 2 và Máy 1: `.\scripts\check_health.ps1`.
   - Mở `http://localhost:5173` chiếu màn hình **Trung tâm SOC AI** lên hội đồng.
3. **Máy 3 (Attacker / Người dùng thật):**
   - Mở trình duyệt tới `http://192.168.1.20:5173` hoặc bắn tấn công thật vào `http://192.168.1.20:8000`:
     ```powershell
     .\.venv\Scripts\python.exe attack-lab\run_scenarios.py --target http://192.168.1.20:8000 --scenario all
     ```
   - Trên SOC của Máy 2 sẽ hiện **đúng IP `192.168.1.30`** của Máy 3, phân loại AI, điểm rủi ro và chặn/thu hồi JWT theo thời gian thực.
