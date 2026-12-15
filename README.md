# AegisHealth — Hệ thống Hồ sơ Y tế tích hợp AI phát hiện tấn công phân quyền API

**AegisHealth** là dự án nghiên cứu và triển khai thực tế hệ thống Hồ sơ Y tế điện tử (EHR) được bảo vệ bởi lớp **AI Security Gateway độc lập**, chuyên phát hiện và ngăn chặn các tấn công phân quyền & xác thực API theo chuẩn **OWASP API Security Top 10 (2023)**:

- **API1:2023 — BOLA / IDOR:** Truy cập trái phép hồ sơ bệnh án / xét nghiệm của bệnh nhân khác bằng JWT hợp lệ (kể cả biến thể lách URL `/records/2/`, `//records/2`, percent-encoding).
- **API2:2023 — Broken Authentication (`JWT_TAMPERING` & `BRUTE_FORCE_LOGIN`):** Phát hiện giả mạo chữ ký JWT / tấn công `alg:none` (`HTTP 401`) và chặn dò mật khẩu liên tiếp tại `/api/v1/auth/login` (`HTTP 429 Too Many Requests` + `Retry-After`).
- **API3:2023 — BOPLA / Mass Assignment:** Quét đệ quy cả JSON phẳng lẫn JSON lồng nhau tìm trường nhạy cảm (`role`, `department_id`, `assigned_doctor_id`, `status`, `is_active`, `sensitivity_level`).
- **API5:2023 — BFLA:** Leo thang chức năng, gọi trực tiếp API của Bác sĩ (`POST /prescriptions`) hoặc Quản trị (`GET /admin/export-records`) từ tài khoản không đủ quyền.
- **Insider Threat & Zero-Day Behavioral Anomalies:** Phát hiện bác sĩ nội gián cào dữ liệu chéo khoa / ngoài ca trực (`INSIDER_ABUSE`) và các kịch bản Zero-Day chưa từng có trong tập train (`ANOMALY_ZERO_DAY`, ví dụ lộ JWT Admin cào tuần tự hoặc fuzzing tốc độ cao) nhờ **Isolation Forest (Unsupervised)** kết hợp **Random Forest (Supervised)**.

---

## Kiến trúc hệ thống (Chạy độc lập 1 máy hoặc phân tán 3 máy LAN)

```text
[Web Portal / Burp Suite / Postman / curl / Attack Lab]
                         │  HTTP + Bearer JWT (Port 8000)
                         ▼
┌────────────────────────────────────────────────────────────────────────┐
│  AEGIS AI SECURITY GATEWAY (services/ai-gateway — Port 8000)           │
│  • Reverse Proxy Hardening: Path Canonicalization, Body Limit (1MB),   │
│    Strip Internal Headers, Trusted-Proxy XFF, HIPAA PHI No-Cache       │
│  • Auth Defense: JWT Tampering / alg:none, Revocation, Login 429 Guard │
│  • Context Client (HTTP + TTL Cache tới EHR Internal Context API)      │
│  • Sliding-Window 60s Feature Extractor (18 đặc trưng + Live Sessions) │
│  • Hybrid AI Ensemble (Random Forest + Isolation Forest Zero-Day)      │
│  • SOC Control Plane: SHA-256 Tamper-Evident Audit Chain, JSONL Log,   │
│    Human-in-the-Loop Feedback, OWASP Reports, Async Webhook, WebSocket │
└────────────────────────┬───────────────────────────────────────────────┘
                         │  HTTP Forward + X-Internal-Service-Key
                         ▼
┌────────────────────────────────────────────────────────────────────────┐
│  EHR CORE API (services/ehr-core — Port 8001)                          │
│  • Bệnh nhân, Bệnh án, Kết quả xét nghiệm, Đơn thuốc, Khoa             │
│  • Auth JWT thật + MySQL (Laragon) / SQLite + Internal Context API     │
└────────────────────────────────────────────────────────────────────────┘
```

---

## Các cập nhật & năng lực sản phẩm nổi bật

### 1. Hardening & Bảo mật chuẩn Sản phẩm Thật (`services/ai-gateway/`)
- **Không chèm cơ chế giả lập trong sản phẩm:** Đã gỡ bỏ hoàn toàn `X-Demo-Hour` khỏi tầng HTTP; kiểm tra ca trực (`off_shift_access`) luôn dùng đồng hồ thật của máy chủ.
- **Chống kỹ thuật bypass Reverse Proxy:** Chuẩn hóa đường dẫn (`canonicalize_api_path`), quét đệ quy BOPLA trong JSON lồng nhau, chỉ tin `X-Forwarded-For` từ `TRUSTED_PROXY_IPS`, cắt bỏ các header nội bộ giả mạo (`X-Internal-Service-Key`, `X-Aegis-*`), giới hạn payload (`MAX_REQUEST_BODY_BYTES=1MB` → `HTTP 413`).
- **Bảo vệ dữ liệu bệnh án (PHI / HIPAA):** Tự động gắn `Cache-Control: no-store`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` trên mọi phản hồi bệnh án.
- **Nhật ký kiểm toán chống sửa đổi (`Tamper-Evident Audit Hash Chain`):** Mỗi bản ghi trong `security_events` được băm liên kết `SHA-256` (`prev_hash` → `event_hash`); endpoint `GET /gateway/audit/verify` phát hiện ngay nếu có thao tác sửa hoặc xóa log trực tiếp trong MySQL/SQLite.
- **Giám sát sống & Log chuẩn SIEM:** Endpoint `GET /gateway/sessions/active` theo dõi trực tiếp hành vi các actor trong cửa sổ trượt 60s; file log bảo mật có cấu trúc xoay vòng tại `services/ai-gateway/logs/aegis_security.jsonl`; hỗ trợ Webhook cảnh báo tức thì (`ALERT_WEBHOOK_URL` — Discord / Slack / Generic JSON).
- **Bảo vệ Control Plane SOC & Phản ứng sự cố:** Hỗ trợ khóa mọi thao tác ghi trên `/gateway/*` bằng `SOC_AUTH_REQUIRED=true` (yêu cầu `ADMIN JWT` chưa thu hồi hoặc `X-SOC-Admin-Key`), cô lập IP nguồn (`/gateway/blocked-ips`), thu hồi JWT tự động/thủ công (`/gateway/revoked-tokens`), gắn nhãn Human-in-the-Loop (`/gateway/events/{id}/feedback`), xuất CSV (`/gateway/events/export.csv`) và tạo báo cáo sự cố OWASP (`/gateway/incidents/report`).

### 2. Kết quả Thực nghiệm AI/ML & Hiệu năng (Đo thật trên MySQL Laragon)

| Hạng mục thực nghiệm | Kết quả đạt được | Ghi chú |
| :--- | :--- | :--- |
| **Tập dữ liệu & Chống Data Leakage** | `23,343` mẫu / `2,760` phiên (`session_id`) | `GroupShuffleSplit` + `5-Fold GroupKFold` (0% trùng phiên) |
| **Random Forest (5-Fold GroupKFold)** | **Macro-F1 `99.91% ± 0.02%`** · ROC-AUC `1.0000` | Tập Test độc lập: Macro-F1 `99.93%` (`4,683` mẫu) |
| **Ablation Study (`INSIDER_ABUSE`)** | Static `83.75%` → Full 18-feature **`99.79%`** | Cửa sổ trượt 60s giúp tăng **`+16.04%` F1** nội gián |
| **Zero-Day Unseen Attacks (IForest)** | **ROC-AUC `0.9686`** · Detection Rate **`94.78%`** | `COMPROMISED_ADMIN_SCRAPE` (`90.37%`) & `FUZZING` (`100%`) |
| **Độ trễ AI Gateway (MySQL Laragon)** | Pure ML P50 **`12.95 ms`** · Gateway ALLOW P50 **`25.89 ms`** | Overhead `+22.88 ms` so với gọi thẳng EHR (`3.01 ms`) |
| **Kiểm thử tự động & CI** | **`25/25` `pytest` passed** + GitHub Actions CI | [ci.yml](.github/workflows/ci.yml) chạy `pytest` + `frontend build` |

*(Xem bảng số liệu đầy đủ và 6 biểu đồ thực nghiệm tại [docs/PHU_EXPERIMENT_SUMMARY.md](docs/PHU_EXPERIMENT_SUMMARY.md).)*

---

## Phân công nhóm 3 thành viên & Nhánh Git

| Thành viên | Nhánh Git | Thư mục sở hữu | Phạm vi chính |
| :--- | :--- | :--- | :--- |
| **An — EHR Core & Hạ tầng** | `feat/ehr-core` | `services/ehr-core/`, `docker-compose.yml`, `scripts/` | CSDL y tế MySQL/SQLite, Auth JWT, API bệnh án/xét nghiệm/đơn thuốc, Internal Context API |
| **Phú — Team Lead, AI Gateway & ML** | `phu` | `services/ai-gateway/`, `ml/`, `.github/`, `docs/` | Reverse Proxy Hardening, 18 đặc trưng cửa sổ trượt, Hybrid ML (RF + IForest), Audit Hash Chain, SOC APIs, CI |
| **Đạt — Frontend & Red-Team** | `feat/frontend-redteam` | `frontend/`, `attack-lab/` | Cổng Hồ sơ Y tế, SOC Dashboard real-time (WebSocket), giao diện Metrics ML, kịch bản kiểm thử tấn công |

Tài liệu kỹ thuật chi tiết:
- Kiến trúc & lộ trình: [docs/DESIGN.md](docs/DESIGN.md)
- Hợp đồng API đầy đủ (`EHR` + `SOC Control Plane`): [docs/API_CONTRACT.md](docs/API_CONTRACT.md)
- Quy trình Git & Demo 3 máy LAN: [docs/TEAM_WORKFLOW.md](docs/TEAM_WORKFLOW.md)
- Tổng hợp bảng số liệu thực nghiệm ML & Benchmark: [docs/PHU_EXPERIMENT_SUMMARY.md](docs/PHU_EXPERIMENT_SUMMARY.md)
- Kịch bản trình diễn 3 máy LAN & Phản biện hội đồng: [docs/DEFENSE_DEMO_SCRIPT.md](docs/DEFENSE_DEMO_SCRIPT.md)

---

## Hướng dẫn cài đặt & vận hành nhanh (Windows — Không cần Docker)

Yêu cầu trên mỗi máy: **Git (>= 2.42, hỗ trợ SHA-256 repo)**, **Python 3.10+**, **Node.js 20+**.

```powershell
# 1. Clone repo về máy
git clone https://github.com/NgHuuPhu244/AegisHealth.git
cd AegisHealth

# 2. Cài đặt tự động (tạo .venv, cài thư viện Python + Node, tạo file .env)
.\scripts\setup.ps1

# 3. Huấn luyện mô hình ML Ensemble (sinh ml/models/aegis_ensemble.joblib & biểu đồ báo cáo)
.\.venv\Scripts\python.exe ml\train_models.py

# 4. Chạy cả 3 dịch vụ trên 1 máy (EHR 8001 + Gateway 8000 + Frontend 5173)
.\scripts\start_all.ps1
```

Sau khi khởi chạy:
- **Web Portal (EHR + SOC):** http://localhost:5173
- **AI Security Gateway API & Docs:** http://localhost:8000/docs
- **EHR Core API & Docs:** http://localhost:8001/docs

### Sử dụng MySQL của Laragon (Khuyến nghị trên Windows)

Hệ thống hỗ trợ song song **MySQL (Laragon)** và **SQLite**, tự động migration schema khi nâng cấp:
- Để trống `EHR_DATABASE_URL` / `SOC_DATABASE_URL` trong `.env` → tự chạy **SQLite**.
- Bật **Laragon (MySQL cổng 3306)** và bỏ dấu `#` ở 2 dòng trong `.env`:
  ```env
  EHR_DATABASE_URL=mysql+pymysql://root:@127.0.0.1:3306/aegis_ehr
  SOC_DATABASE_URL=mysql+pymysql://root:@127.0.0.1:3306/aegis_soc
  ```
  Backend tự động tạo 2 database `aegis_ehr` và `aegis_soc` (`utf8mb4`), tạo/cập nhật toàn bộ bảng và seed dữ liệu bệnh viện mẫu.

### Chế độ Phòng thủ Chặt khi Tự Kiểm thử Xâm nhập (Pentest)

Để tự kiểm thử từ bên ngoài bằng **Burp Suite / Postman / `curl`** sát môi trường thực tế nhất, chỉnh `.env`:
```env
DEFAULT_SECURITY_MODE=ENFORCE
SOC_AUTH_REQUIRED=true
SOC_ADMIN_API_KEY=your-strong-soc-key
```
Sau đó theo dõi trực tiếp qua:
- `GET http://localhost:8000/gateway/sessions/active` (cửa sổ hành vi 60s đang tích lũy)
- `GET http://localhost:8000/gateway/audit/verify` (kiểm chứng chuỗi băm SHA-256 toàn vẹn log)
- `Get-Content services\ai-gateway\logs\aegis_security.jsonl -Wait` (luồng JSONL cảnh báo/chặn thời gian thực)

### Chạy bằng Docker (Tùy chọn)

```powershell
Copy-Item .env.example .env
docker compose up --build
```

---

## Chạy phân tán trên 3 máy qua mạng LAN

Giả sử 3 máy cùng nối chung 1 Wi-Fi/Hotspot:
- **Máy 1 (EHR Core — An):** IP `192.168.1.10` → chạy `.\scripts\start_ehr.ps1`
- **Máy 2 (AI Gateway + SOC — Phú):** IP `192.168.1.20` → sửa `EHR_CORE_URL=http://192.168.1.10:8001` trong `.env`, chạy `.\scripts\start_gateway.ps1` và `.\scripts\start_frontend.ps1`
- **Máy 3 (Attacker / Client — Đạt):** Mở trình duyệt tới `http://192.168.1.20:5173` hoặc bắn kiểm thử từ bên ngoài bằng Burp Suite / Postman / `curl` / `attack-lab\run_scenarios.py`.

---

## Tài khoản mẫu (Seed sẵn trong CSDL)

| Vai trò | Email | Mật khẩu | Ngữ cảnh bệnh viện |
| :--- | :--- | :--- | :--- |
| `ADMIN` (SOC) | `admin@aegishealth.vn` | `Aegis@123` | Quản trị & Giám sát an ninh |
| `DOCTOR` | `bs.minh@aegishealth.vn` | `Aegis@123` | Khoa Tim mạch (Ca 07:00–19:00, phụ trách BN 1–4) |
| `DOCTOR` | `bs.hung@aegishealth.vn` | `Aegis@123` | Khoa Nhi (Ca 07:00–19:00, phụ trách BN 5–7) |
| `DOCTOR` | `bs.lan@aegishealth.vn` | `Aegis@123` | Khoa Tâm thần (Ca 08:00–17:00, phụ trách BN 8–10) |
| `NURSE` | `dd.hoa@aegishealth.vn` | `Aegis@123` | Điều dưỡng Khoa Tim mạch (Ca 07:00–19:00) |
| `PATIENT` | `bn.an@aegishealth.vn` | `Aegis@123` | Bệnh nhân #1 (Nguyễn Văn An — Khoa Tim mạch) |
| `PATIENT` | `bn.binh@aegishealth.vn` | `Aegis@123` | Bệnh nhân #2 (Trần Thị Bình — Khoa Tim mạch) |

---

## Kiểm thử & Tái lập thực nghiệm ML

```powershell
# Chạy toàn bộ bộ kiểm thử tự động (EHR Core + AI Gateway + Hardening + ML Pipeline)
.\.venv\Scripts\pytest.exe services/ehr-core/tests services/ai-gateway/tests -v

# Chạy Ablation Study 5-Fold GroupKFold (sinh ml/reports/ablation_study.json & .png)
.\.venv\Scripts\python.exe ml\ablation_study.py

# Huấn luyện lại ML có gộp nhãn Human-in-the-Loop từ SOC DB và hot-reload vào Gateway
.\.venv\Scripts\python.exe ml\train_models.py --include-soc-db --reload-gateway

# Tổng hợp lại bảng số liệu thực nghiệm Markdown
.\.venv\Scripts\python.exe ml\generate_report_tables.py
```
