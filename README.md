# AegisHealth — Hệ thống Hồ sơ Y tế tích hợp AI phát hiện tấn công phân quyền API

**AegisHealth** là dự án nghiên cứu và triển khai thực tế hệ thống Hồ sơ Y tế điện tử (EHR) được bảo vệ bởi lớp **AI Security Gateway độc lập**, chuyên phát hiện và ngăn chặn các tấn công phân quyền API theo chuẩn **OWASP API Security Top 10 (2023)**:

- **API1 — BOLA / IDOR:** Truy cập trái phép hồ sơ bệnh án / xét nghiệm của bệnh nhân khác bằng JWT hợp lệ.
- **API5 — BFLA:** Leo thang chức năng, gọi trực tiếp API dành cho Bác sĩ hoặc Quản trị từ tài khoản Bệnh nhân/Điều dưỡng.
- **API3 — BOPLA / Mass Assignment:** Chèn trường nhạy cảm vào JSON body (`role`, `department_id`, `assigned_doctor_id`, `status`) để thao túng quyền hoặc dữ liệu khóa.
- **Insider Threat / Lạm dụng quyền hợp lệ:** Bác sĩ dùng tài khoản & JWT hợp lệ nhưng cào hàng loạt hồ sơ chéo khoa / không phụ trách / ngoài ca trực (RBAC tĩnh bỏ sót, AI hành vi phát hiện).

---

## Kiến trúc hệ thống (Chạy được trên 1 máy lẫn 3 máy mạng LAN)

```text
[Web Portal / curl / Postman / Burp Suite / Attack Lab]
                         │  HTTP + Bearer JWT (Port 8000)
                         ▼
┌────────────────────────────────────────────────────────────────┐
│  AEGIS AI SECURITY GATEWAY (services/ai-gateway — Port 8000)   │
│  • Reverse Proxy + JWT Verification & Revocation               │
│  • Context Client (HTTP + TTL Cache tới EHR Internal API)      │
│  • Sliding-Window 60s Feature Extractor (18 đặc trưng hành vi) │
│  • Hybrid Risk & ML Engine + Explainable Reasons               │
│  • Monitor Mode ↔ Active Defense Mode + WebSocket Live Feed    │
└────────────────────────┬───────────────────────────────────────┘
                         │  HTTP Forward + X-Internal-Service-Key
                         ▼
┌────────────────────────────────────────────────────────────────┐
│  EHR CORE API (services/ehr-core — Port 8001)                  │
│  • Bệnh nhân, Bệnh án, Kết quả xét nghiệm, Đơn thuốc, Khoa     │
│  • Auth JWT thật + SQLite DB + Internal Context API            │
│  • Lab Security Config (bật/tắt lỗ hổng thực nghiệm để đối chứng)
└────────────────────────────────────────────────────────────────┘
```

---

## Phân công nhóm 3 thành viên

| Vai trò | Thư mục sở hữu | Phạm vi chính |
| :--- | :--- | :--- |
| **Thành viên 1 — EHR Core & Hạ tầng** | `services/ehr-core/`, `docker-compose.yml`, `scripts/` | CSDL y tế, Auth JWT, API bệnh án/xét nghiệm/đơn thuốc, Internal Context API, Lab Config |
| **Thành viên 2 — AI Gateway & ML** | `services/ai-gateway/`, `ml/` | Reverse Proxy, 18 đặc trưng cửa sổ trượt, dataset & huấn luyện Isolation Forest + Random Forest, Explainable AI, Enforce/Revoke |
| **Thành viên 3 — Frontend & Red-Team** | `frontend/`, `attack-lab/` | Cổng Hồ sơ Y tế, SOC Dashboard real-time (WebSocket), giao diện Metrics ML, kịch bản tấn công `curl`/Postman/Burp/Python |

Xem chi tiết tại:
- Kiến trúc & lộ trình: [docs/DESIGN.md](docs/DESIGN.md)
- Hợp đồng API cho 3 người: [docs/API_CONTRACT.md](docs/API_CONTRACT.md)
- Quy trình Git & Demo 3 máy LAN: [docs/TEAM_WORKFLOW.md](docs/TEAM_WORKFLOW.md)

---

## Hướng dẫn cài đặt nhanh (Windows — Không cần Docker)

Yêu cầu trên mỗi máy: **Git (>= 2.42)**, **Python 3.10+**, **Node.js 20+**.

```powershell
# 1. Clone repo về máy
git clone https://github.com/NgHuuPhu244/AegisHealth.git
cd AegisHealth

# 2. Cài đặt tự động (tạo .venv, cài thư viện Python + Node, tạo file .env)
.\scripts\setup.ps1

# 3. Chạy cả 3 dịch vụ trên 1 máy (EHR 8001 + Gateway 8000 + Frontend 5173)
.\scripts\start_all.ps1
```

Sau khi chạy xong:
- **Web Portal (EHR + SOC):** http://localhost:5173
- **AI Security Gateway API & Docs:** http://localhost:8000/docs
- **EHR Core API & Docs:** http://localhost:8001/docs

### Sử dụng MySQL của Laragon (Khuyến nghị trên máy Windows đã cài Laragon)

Hệ thống hỗ trợ song song **MySQL (Laragon)** và **SQLite**:
- Nếu để trống `EHR_DATABASE_URL` / `SOC_DATABASE_URL` trong `.env` → tự chạy **SQLite** (không cần cài thêm gì).
- Nếu đã bật **Laragon (MySQL cổng 3306)** → mở file `.env` và bỏ dấu `#` ở 2 dòng:
  ```env
  EHR_DATABASE_URL=mysql+pymysql://root:@127.0.0.1:3306/aegis_ehr
  SOC_DATABASE_URL=mysql+pymysql://root:@127.0.0.1:3306/aegis_soc
  ```
  Khi khởi chạy, backend sẽ **tự động tạo 2 database `aegis_ehr` và `aegis_soc` (`utf8mb4`), tạo đầy đủ bảng và tự seed dữ liệu bệnh viện mẫu**. Mở **HeidiSQL** trong Laragon để xem bảng trực quan.

### Chạy bằng Docker (Tùy chọn cho máy đã cài Docker Desktop)

```powershell
Copy-Item .env.example .env
docker compose up --build
```

---

## Chạy phân tán trên 3 máy qua mạng LAN (Demo bảo vệ)

Giả sử 3 máy cùng nối chung 1 Wi-Fi/Hotspot:
- **Máy 1 (EHR Core):** IP `192.168.1.10` → chạy `.\scripts\start_ehr.ps1`
- **Máy 2 (AI Gateway + SOC):** IP `192.168.1.20` → sửa `EHR_CORE_URL=http://192.168.1.10:8001` trong `.env`, chạy `.\scripts\start_gateway.ps1` và `.\scripts\start_frontend.ps1`
- **Máy 3 (Attacker / Client):** Mở trình duyệt tới `http://192.168.1.20:5173` hoặc bắn kịch bản tấn công thật tới Gateway:

```powershell
.\.venv\Scripts\python.exe attack-lab\run_scenarios.py --target http://192.168.1.20:8000 --scenario all
```

*(Chi tiết mở Firewall Windows và kiểm tra kết nối xem tại [docs/TEAM_WORKFLOW.md](docs/TEAM_WORKFLOW.md).)*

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

## Chạy kiểm thử tự động

```powershell
.\.venv\Scripts\pytest.exe services/ehr-core/tests services/ai-gateway/tests -v
```
