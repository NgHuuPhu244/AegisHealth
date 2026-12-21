# AegisHealth — Hệ thống Hồ sơ Y tế Điện tử (EMR & Patient Portal) tích hợp AI Security Gateway

**AegisHealth** là hệ thống Hồ sơ Y tế điện tử hoàn chỉnh gồm **3 cổng độc lập** (*Cổng Y Bác sĩ EMR*, *Cổng Bệnh nhân*, *Trung tâm Giám sát An ninh SOC*) được bảo vệ bởi lớp **AI Security Gateway độc lập**, chuyên phát hiện và ngăn chặn các tấn công phân quyền & xác thực API theo chuẩn **OWASP API Security Top 10 (2023)** kết hợp **Trợ lý Lâm sàng AI (CDSS + Gemini)**:

- **API1:2023 — BOLA / IDOR:** Truy cập trái phép hồ sơ bệnh án, xét nghiệm, hành trình khám hoặc thanh toán của bệnh nhân khác bằng JWT hợp lệ (kể cả biến thể lách URL `/records/2/`, `//records/2`, percent-encoding).
- **API2:2023 — Broken Authentication (`JWT_TAMPERING` & `BRUTE_FORCE_LOGIN`):** Phát hiện giả mạo chữ ký JWT / tấn công `alg:none` (`HTTP 401`) và chặn dò mật khẩu liên tiếp tại `/api/v1/auth/login` (`HTTP 429 Too Many Requests` + `Retry-After`).
- **API3:2023 — BOPLA / Mass Assignment:** Quét đệ quy cả JSON phẳng lẫn JSON lồng nhau tìm trường nhạy cảm (`role`, `department_id`, `assigned_doctor_id`, `status`, `is_active`, `sensitivity_level`).
- **API5:2023 — BFLA:** Leo thang chức năng, gọi trực tiếp API của Bác sĩ (`POST /prescriptions`, `/steps/advance`, `/close`) hoặc Quản trị (`GET /admin/export-records`) từ tài khoản không đủ quyền.
- **Insider Threat & Zero-Day Behavioral Anomalies:** Phát hiện bác sĩ nội gián cào dữ liệu chéo khoa / ngoài ca trực (`INSIDER_ABUSE`) và các kịch bản Zero-Day chưa từng có trong tập huấn luyện (`ANOMALY_ZERO_DAY`) nhờ **Isolation Forest (Unsupervised)** kết hợp **Random Forest (Supervised)**.

---

## Kiến trúc hệ thống (Chạy độc lập 1 máy hoặc phân tán 3 máy LAN)

```text
[Patient Portal (Mobile-first) │ Clinical EMR Portal │ SOC Dashboard │ Attack Lab]
                                    │  HTTP + Bearer JWT + Idempotency-Key (Port 8000)
                                    ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│  AEGIS AI SECURITY GATEWAY (services/ai-gateway — Port 8000)                     │
│  • Reverse Proxy Hardening: Path Canonicalization, Body Limit (1MB),             │
│    Strip Internal Headers, Trusted-Proxy XFF, HIPAA PHI No-Cache                 │
│  • Auth Defense: JWT Tampering / alg:none, Revocation, Login 429 Guard           │
│  • Context Client (HTTP + TTL Cache tới EHR Internal Context API)                │
│  • Sliding-Window 60s Feature Extractor (18 đặc trưng + Live Sessions)           │
│  • Hybrid AI Ensemble (Random Forest + Isolation Forest Zero-Day)                │
│  • SOC Control Plane: SHA-256 Tamper-Evident Audit Chain, JSONL Log,             │
│    Human-in-the-Loop Feedback, OWASP Reports, Async Webhook, WebSocket           │
└───────────────────────────────────┬──────────────────────────────────────────────┘
                                    │  HTTP Forward + X-Internal-Service-Key
                                    ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│  EHR CORE API (services/ehr-core — Port 8001)                                    │
│  • Hồ sơ Bệnh án (SOAP, FINALIZED Read-Only, Addendum, Optimistic Locking 409)   │
│  • Đặt lịch chống trùng khung giờ (409 SLOT_CONFLICT) & Hành trình khám (Steps)  │
│  • Đơn thuốc điện tử (Kiểm tra dị ứng, Discontinue — không xóa vật lý), Lab      │
│  • Trợ lý Lâm sàng CDSS (NEWS2, Tương tác thuốc, Nguy cơ tiềm ẩn + Gemini AI)    │
│  • Break-Glass khẩn cấp + Danh mục ICD-10 & Thuốc server-side + Idempotency      │
│  • Auth JWT thật + MySQL (Laragon) / SQLite (Auto-Migration)                     │
└──────────────────────────────────────────────────────────────────────────────────┘
```

---

## Các năng lực & cập nhật nổi bật

### 1. Kiến trúc Frontend 3 Cổng Độc Lập (`frontend/src/`)
Tách cứng hoàn toàn 3 cổng bằng `React.lazy()` tại [App.tsx](frontend/src/App.tsx) (`0` import chéo giữa các cổng, dùng chung lõi tại `src/shared/*`):

- **Cổng Bệnh nhân (`src/portals/patient/` — `89.04 kB`, Mobile-first, vùng chạm `≥ 44px`):**
  - **Đặt lịch khám Wizard 3 bước (`PatientBookingWizard`):** Chọn Chuyên khoa / Bác sĩ → Chọn Ngày & Khung giờ còn trống từ server (`/api/v1/appointments/available-slots`) → Xác nhận (hiển thị rõ lỗi `409 SLOT_CONFLICT` nếu khung giờ vừa hết).
  - **Hành trình Khám tại viện (`PatientLiveJourney`):** Tự động cập nhật qua **Polling 20 giây** + nút *Làm mới*; ghim **Thẻ Hành Động Hiện Tại** (Phòng cần đến, Tầng, Chuyên khoa, *Số đang gọi / Số của bạn*); khi bước ở trạng thái `LOCKED_UNPAID`, hiện nút **"Thanh toán ngay"** (Sandbox) mở khóa tức thì sang `READY`.
  - **Hồ sơ sức khỏe & Đơn thuốc (`PatientHealthPortal`):** Chỉ công bố bệnh án đã chốt pháp lý (`FINALIZED`, hiện thông báo minh bạch nếu có hồ sơ đang khám dở); bảng đơn thuốc điện tử chia rõ 4 buổi **Sáng – Trưa – Chiều – Tối**; kết quả xét nghiệm kèm thanh khoảng tham chiếu trực quan.
- **Cổng Y Bác sĩ EMR (`src/portals/clinical/` — `287.89 kB`, Desktop Workspace):**
  - **Trang Hồ sơ Bệnh nhân tối ưu lâm sàng (`PatientChartPage`):**
    - **1 Unified Sticky Patient Header duy nhất (`~88px`):** Gộp gọn định danh, **Thẻ Dị Ứng nền đỏ chữ trắng nổi bật** (không giấu trong dropdown), 1 cụm CTA duy nhất (`+ Lập bệnh án · Kê đơn · Xét nghiệm · In`) và dải thông tin bệnh nền/BHYT.
    - **5 Tab chuyên biệt rạch ròi:** `Bệnh án` (SOAP gọn 1 màn hình kèm dải sinh hiệu tóm tắt 1 dòng, CDSS & xét nghiệm gần nhất) · `Sinh hiệu & Biểu đồ` (toàn màn hình 100%, lưới huyết áp ESC/WHO + 6 chỉ số + biểu đồ SVG diễn tiến huyết áp/nhịp tim + bảng đối chiếu mọi mốc đo Bệnh án/Triage) · `Đơn thuốc & Xét nghiệm` (2 cột 50/50) · `Trợ lý AI (CDSS)` · `Lịch sử khám`.
  - **Tiếp đón, Triage & Điều phối Lượt khám (`ClinicalQueueView`, `AdvanceStepModal`):** Tiếp nhận lịch hẹn, nhập sinh hiệu & tiền sử dị ứng, 2 nút điều phối trực tiếp sang Cổng Bệnh nhân (**"Hoàn tất bước & Chuyển phòng/Chỉ định tiếp"** và **"Đóng lượt khám"** nguyên tử).
  - **Lõi An toàn Lâm sàng & Bảo vệ PHI (`src/shared/hooks/`):**
    - **Idempotency-Key (UUID v4)** + khóa nút Submit khi đặt lịch, thanh toán, kê đơn, chuyển bước.
    - **Clinical State Machine:** Hồ sơ `FINALIZED` tự khóa `read-only`, chỉ cho lập **Phụ lục bất biến (Addendum)**; tuyệt đối không xóa vật lý bệnh án hay đơn thuốc (dùng trạng thái `DISCONTINUED`).
    - **Optimistic Locking (`version` → `409 Conflict`):** Mở `ConflictResolverModal` cho phép đối chiếu & hợp nhất dữ liệu mà không làm mất nội dung bác sĩ đang gõ.
    - **Auto-Save cách ly PHI (`useClinicalAutoSave`) & Idle Privacy Lock (`useIdlePrivacyLock`):** Lưu nháp theo khóa `user_id + record_id` ở `sessionStorage` và xóa sạch khi đăng xuất; tự phủ màn che bảo mật sau 10 phút không thao tác (chỉ bật cho nhân viên y tế, tắt cho Bệnh nhân).
    - **Cảnh báo 3 cấp độ + Break-Glass:** Validate ngưỡng sinh lý tức thì, tự tính tổng số lượng thuốc (`Sáng/Trưa/Chiều/Tối × Số ngày`), autocomplete server-side cho ICD-10 và Thuốc, Hard-Stop Modal chặn kê trúng thuốc dị ứng (bắt buộc nhập `override_reason`) và quy trình mở khóa khẩn cấp **Break-Glass** ghi Audit SOC.
- **Trung tâm SOC AI (`src/portals/soc/` — `100.76 kB`):** Giám sát WebSocket thời gian thực, Live Sessions 60s, Phân tích Mô hình ML, Xác minh Audit Hash Chain SHA-256, Cô lập IP, Thu hồi JWT và Báo cáo Sự cố OWASP.

### 2. Trợ lý Lâm sàng AI (CDSS + Google Gemini)
- Tự động tính điểm cảnh báo sớm **NEWS2** từ sinh hiệu mới nhất, phát hiện tương tác thuốc – dị ứng – bệnh nền – cận lâm sàng vượt ngưỡng và cảnh báo nguy cơ tiềm ẩn theo 3 mức độ (`HIGH / MEDIUM / LOW`).
- Hỗ trợ kích hoạt phân tích chuyên sâu bằng **Google Gemini API** trực tiếp từ Tab `Trợ lý AI (CDSS)` khi cấu hình `GEMINI_API_KEY` trong `.env`.

### 3. Hardening & Bảo mật AI Security Gateway (`services/ai-gateway/`)
- **Không chèn cơ chế giả lập trong sản phẩm:** Kiểm tra ca trực (`off_shift_access`) luôn dùng đồng hồ thật của máy chủ.
- **Chống kỹ thuật bypass Reverse Proxy:** Chuẩn hóa đường dẫn (`canonicalize_api_path`), quét đệ quy BOPLA trong JSON lồng nhau, chỉ tin `X-Forwarded-For` từ `TRUSTED_PROXY_IPS`, cắt header nội bộ giả mạo (`X-Internal-Service-Key`, `X-Aegis-*`), giới hạn payload (`1MB` → `HTTP 413`).
- **Bảo vệ dữ liệu bệnh án (PHI / HIPAA):** Gắn `Cache-Control: no-store`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.
- **Nhật ký kiểm toán chống sửa đổi (`Tamper-Evident Audit Hash Chain`):** Mỗi bản ghi `security_events` băm liên kết `SHA-256` (`prev_hash` → `event_hash`), xác minh toàn vẹn qua `GET /gateway/audit/verify`.
- **Đồng bộ luồng MVP với 0% False Positive:** Polling 20s `/patients/me/active-journey` và `/available-slots` đạt `ALLOW`, trong khi vẫn chặn chặt `BFLA` và `BOLA_IDOR` chéo bệnh nhân trên các endpoint hành trình & thanh toán.

### 4. Kết quả Thực nghiệm AI/ML, Hiệu năng & Kiểm thử (Đo thật trên MySQL Laragon)

| Hạng mục thực nghiệm | Kết quả đạt được | Ghi chú |
| :--- | :--- | :--- |
| **Tập dữ liệu & Chống Data Leakage** | `23,343` mẫu / `2,760` phiên (`session_id`) | `GroupShuffleSplit` + `5-Fold GroupKFold` (0% trùng phiên) |
| **Random Forest (5-Fold GroupKFold)** | **Macro-F1 `99.91% ± 0.02%`** · ROC-AUC `1.0000` | Tập Test độc lập: Macro-F1 `99.93%` (`4,683` mẫu) |
| **Ablation Study (`INSIDER_ABUSE`)** | Static `83.75%` → Full 18-feature **`99.79%`** | Cửa sổ trượt 60s tăng **`+16.04%` F1** phát hiện nội gián |
| **Zero-Day Unseen Attacks (IForest)** | **ROC-AUC `0.9686`** · Detection Rate **`94.78%`** | `COMPROMISED_ADMIN_SCRAPE` (`90.37%`) & `FUZZING` (`100%`) |
| **Độ trễ AI Gateway (MySQL Laragon)** | Pure ML P50 **`12.95 ms`** · Gateway ALLOW P50 **`25.89 ms`** | Overhead `+22.88 ms` so với gọi thẳng EHR (`3.01 ms`) |
| **Kiểm thử tự động & Build Gate** | **`55/55` `pytest` PASSED** · `tsc` & `vite build` `0` lỗi | `0` import chéo giữa 3 cổng · [ci.yml](.github/workflows/ci.yml) |

*(Xem bảng số liệu đầy đủ và 6 biểu đồ thực nghiệm tại [docs/PHU_EXPERIMENT_SUMMARY.md](docs/PHU_EXPERIMENT_SUMMARY.md).)*

---

## Phân công nhóm 3 thành viên & Nhánh Git

| Thành viên | Nhánh Git | Thư mục sở hữu | Phạm vi chính |
| :--- | :--- | :--- | :--- |
| **An — EHR Core & Hạ tầng** | `feat/ehr-core` / `annguyenthaian027-web-patch-1` | `services/ehr-core/`, `docker-compose.yml`, `scripts/` | CSDL y tế MySQL/SQLite, Auth JWT, hạ tầng Docker/MySQL, API bệnh án/xét nghiệm/đơn thuốc |
| **Phú — Team Lead, AI Gateway, ML & Tích hợp Hệ thống** | `phu` | `services/ai-gateway/`, `ml/`, `.github/`, `docs/`, `frontend/` | Reverse Proxy Hardening, 18 đặc trưng cửa sổ trượt, Hybrid ML (RF + IForest), Audit Hash Chain, SOC APIs, 2-Portal MVP & Clinical UX |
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

Sau khi khởi chạy (có thể truy cập bằng IP mạng LAN `192.168.x.x` hoặc `localhost`):
- **Web Portal (Patient + EMR + SOC):** `http://<IP_LAN>:5173` (ví dụ `http://192.168.1.55:5173`)
- **AI Security Gateway API & Docs:** `http://<IP_LAN>:8000/docs`
- **EHR Core API & Docs:** `http://<IP_LAN>:8001/docs`

### Sử dụng MySQL của Laragon & Trợ lý Gemini AI

Hệ thống hỗ trợ song song **MySQL (Laragon)** và **SQLite**, tự động migration schema (bao gồm bảng `encounter_steps`, `addendums`, `break_glass_grants`, `time_slot`, `version`) khi khởi động:
- Để trống `EHR_DATABASE_URL` / `SOC_DATABASE_URL` trong `.env` → tự chạy **SQLite**.
- Bật **Laragon (MySQL cổng 3306)** và cấu hình trong `.env`:
  ```env
  EHR_DATABASE_URL=mysql+pymysql://root:@127.0.0.1:3306/aegis_ehr
  SOC_DATABASE_URL=mysql+pymysql://root:@127.0.0.1:3306/aegis_soc
  # Tùy chọn bật phân tích chuyên sâu Gemini cho Trợ lý Lâm sàng (CDSS):
  GEMINI_API_KEY=your-gemini-api-key
  ```
  Backend tự động tạo 2 database `aegis_ehr` và `aegis_soc` (`utf8mb4`), tạo/cập nhật bảng và seed dữ liệu bệnh viện mẫu.

### Chế độ Phòng thủ Chặt khi Tự Kiểm thử Xâm nhập (Pentest)

Để tự kiểm thử từ bên ngoài bằng **Burp Suite / Postman / `curl`** sát môi trường thực tế nhất, chỉnh `.env`:
```env
DEFAULT_SECURITY_MODE=ENFORCE
SOC_AUTH_REQUIRED=true
SOC_ADMIN_API_KEY=your-strong-soc-key
```
Theo dõi trực tiếp qua:
- `GET http://<IP_LAN>:8000/gateway/sessions/active` (cửa sổ hành vi 60s đang tích lũy)
- `GET http://<IP_LAN>:8000/gateway/audit/verify` (kiểm chứng chuỗi băm SHA-256 toàn vẹn log)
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
| `PATIENT` | `bn.an@aegishealth.vn` | `Aegis@123` | Bệnh nhân #1 (Nguyễn Văn An — Khoa Tim mạch, dị ứng Penicillin) |
| `PATIENT` | `bn.binh@aegishealth.vn` | `Aegis@123` | Bệnh nhân #2 (Trần Thị Bình — Khoa Tim mạch) |

---

## Kiểm thử & Tái lập thực nghiệm ML

```powershell
# Chạy toàn bộ bộ kiểm thử tự động (55 test: EHR Core + Journey MVP + AI Gateway + Hardening + ML Pipeline)
.\.venv\Scripts\pytest.exe services/ehr-core/tests services/ai-gateway/tests -v

# Kiểm tra TypeScript & Build Frontend 3 cổng
Set-Location frontend; npx tsc --noEmit; npm run build; Set-Location ..

# Chạy Ablation Study 5-Fold GroupKFold (sinh ml/reports/ablation_study.json & .png)
.\.venv\Scripts\python.exe ml\ablation_study.py

# Huấn luyện lại ML có gộp nhãn Human-in-the-Loop từ SOC DB và hot-reload vào Gateway
.\.venv\Scripts\python.exe ml\train_models.py --include-soc-db --reload-gateway

# Tổng hợp lại bảng số liệu thực nghiệm Markdown
.\.venv\Scripts\python.exe ml\generate_report_tables.py
```
