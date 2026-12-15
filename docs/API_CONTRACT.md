# Hợp đồng API (API Contract) — AegisHealth

Tài liệu này cố định giao ước API giữa 3 phân hệ để 3 thành viên có thể phát triển song song trên 3 máy mà không phải chờ nhau.

---

## 1. Cấu trúc JWT Payload (Chuẩn dùng chung)
JWT ký bằng `HS256` với `JWT_SECRET` trong `.env`:
```json
{
  "sub": "2",
  "email": "bs.minh@aegishealth.vn",
  "full_name": "BS. Trần Quang Minh",
  "role": "DOCTOR",
  "department_id": 1,
  "patient_id": null,
  "jti": "9c3d4f1a-...",
  "iat": 1765560000,
  "exp": 1765588800
}
```
Các giá trị `role` hợp lệ: `PATIENT`, `NURSE`, `DOCTOR`, `ADMIN`.

---

## 2. EHR Public API (Mọi Client gọi qua AI Gateway `:8000/api/v1/...`)

| Method | Path | Mô tả | Vai trò hợp lệ |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/login` | Đăng nhập email + password, trả `access_token` và thông tin user | Công khai |
| `POST` | `/api/v1/auth/register` | Tự đăng ký tài khoản bệnh nhân (server luôn khóa cứng `role="PATIENT"`, tạo hồ sơ bệnh nhân & bệnh án khởi tạo, trả `201` + JWT; chặn BOPLA & rate-limit `429`) | Công khai |
| `POST` | `/api/v1/auth/logout` | Đăng xuất thật phía máy chủ — AI Gateway thu hồi ngay `jti` hiện tại vào `revoked_tokens` | Đã đăng nhập |
| `POST` | `/api/v1/auth/change-password` | Đổi mật khẩu an toàn, cấp JWT mới và AI Gateway tự động thu hồi `jti` cũ | Đã đăng nhập |
| `GET` | `/api/v1/auth/me` | Trả thông tin người dùng hiện tại + ngữ cảnh khoa/ca trực | Đã đăng nhập |
| `GET` | `/api/v1/patients` | Danh sách bệnh nhân trong phạm vi quyền (kèm nhóm máu, dị ứng, bệnh nền, BHYT, bác sĩ phụ trách) | `DOCTOR`, `NURSE`, `ADMIN`, `PATIENT` (chỉ chính mình) |
| `GET` | `/api/v1/patients/{patient_id}/chart` | Hồ sơ bệnh nhân tổng hợp đầy đủ (Nhân khẩu học + Bệnh án + Xét nghiệm + Đơn thuốc + Lịch khám) *(điểm kiểm thử BOLA & Insider)* | Chủ sở hữu / Bác sĩ phụ trách / Điều dưỡng cùng khoa / Admin |
| `GET` / `POST` | `/api/v1/patients/{patient_id}/cdss` | Trợ lý Bệnh án & Phát hiện Nguy cơ Tiềm ẩn (NEWS2, dị ứng chéo nhóm thuốc, trùng hoạt chất, bất thường xét nghiệm, biến chứng ICD-10; hỗ trợ tùy chọn `use_llm` & `draft_medication`) *(điểm kiểm thử BFLA & BOLA/Insider)* | `DOCTOR` (phụ trách), `NURSE` (cùng khoa), `ADMIN` |
| `PATCH` | `/api/v1/patients/me` | Bệnh nhân tự cập nhật 6 trường hành chính & khai báo dị ứng của bản thân (`phone`, `dob`, `gender`, `blood_type`, `insurance_code`, `allergies`; chặn BOPLA nếu chèn trường đặc quyền) | `PATIENT` |
| `GET` | `/api/v1/records` | Danh sách bệnh án trong phạm vi quyền | Đã đăng nhập |
| `POST` | `/api/v1/records` | Tạo hồ sơ bệnh án mới *(điểm kiểm thử BFLA)* | `DOCTOR`, `ADMIN` |
| `GET` | `/api/v1/records/{record_id}` | Chi tiết 1 hồ sơ bệnh án *(điểm kiểm thử BOLA & Insider)* | Chủ sở hữu / Bác sĩ phụ trách / Điều dưỡng cùng khoa / Admin |
| `PATCH` | `/api/v1/records/{record_id}` | Cập nhật ghi chú / sinh hiệu *(điểm kiểm thử BOPLA / Mass Assignment; trả `409` nếu bệnh án đã `FINALIZED` với non-ADMIN)* | `DOCTOR`, `NURSE`, `ADMIN` |
| `POST` | `/api/v1/records/{record_id}/finalize` | Chốt hồ sơ bệnh án (`ACTIVE` → `FINALIZED`), khóa chỉnh sửa theo quy chuẩn EMR *(điểm kiểm thử BFLA)* | `DOCTOR`, `ADMIN` |
| `GET` | `/api/v1/lab-results` | Danh sách kết quả xét nghiệm (hỗ trợ `?patient_id=`, kiểm thử BOLA) | Đã đăng nhập (theo phạm vi quyền) |
| `POST` | `/api/v1/lab-results` | Nhập kết quả xét nghiệm cận lâm sàng mới *(điểm kiểm thử BFLA)* | `DOCTOR`, `NURSE`, `ADMIN` |
| `GET` | `/api/v1/lab-results/{result_id}` | Chi tiết kết quả xét nghiệm *(điểm kiểm thử BOLA)* | Chủ sở hữu / Bác sĩ / Điều dưỡng cùng khoa / Admin |
| `GET` | `/api/v1/prescriptions` | Danh sách đơn thuốc lưu DB thật (hỗ trợ `?patient_id=`, kiểm thử BOLA) | Đã đăng nhập (theo phạm vi quyền) |
| `POST` | `/api/v1/prescriptions` | Kê đơn thuốc *(điểm kiểm thử BFLA)* | `DOCTOR`, `ADMIN` |
| `GET` | `/api/v1/departments` | Danh sách chuyên khoa bệnh viện | Đã đăng nhập |
| `GET` | `/api/v1/doctors` | Danh sách bác sĩ đang hoạt động (hỗ trợ `?department_id=`) | Đã đăng nhập |
| `GET` | `/api/v1/appointments` | Danh sách lịch khám & hàng đợi theo vai trò (`PATIENT` chỉ thấy của mình, `NURSE`/`DOCTOR` theo khoa hoặc phân công, `ADMIN` toàn viện) | Đã đăng nhập |
| `POST` | `/api/v1/appointments` | Đặt lịch khám bệnh (`WAITING`) — kiểm thử BOLA nếu bệnh nhân cố đặt hộ `patient_id` khác | Đã đăng nhập |
| `PATCH` | `/api/v1/appointments/{id}/triage` | Điều dưỡng đo sinh hiệu sàng lọc, đặt mức ưu tiên (`NORMAL`/`URGENT`), chuyển phòng Bác sĩ (`TRIAGED`) và tự động tạo phân công ABAC *(điểm kiểm thử BFLA)* | `NURSE`, `DOCTOR`, `ADMIN` |
| `PATCH` | `/api/v1/appointments/{id}/status` | Bác sĩ tiếp nhận (`IN_EXAM`), hoàn tất gắn bệnh án (`COMPLETED` + `medical_record_id`) hoặc bệnh nhân hủy lịch `WAITING` (`CANCELLED`) | Theo vai trò |
| `GET` / `POST` | `/api/v1/admin/users` | Xem toàn bộ tài khoản & cấp tài khoản nhân sự y tế (`DOCTOR`/`NURSE`/`ADMIN`) kèm khoa và ca trực ABAC *(điểm kiểm thử BFLA)* | `ADMIN` |
| `PATCH` | `/api/v1/admin/users/{user_id}` | Sửa chuyên khoa, khung giờ ca trực ABAC hoặc khóa/mở `is_active` (xóa cache AI Gateway ngay 0 giây) | `ADMIN` |
| `GET` / `POST` | `/api/v1/admin/assignments` | Xem & gán phân công Bác sĩ – Bệnh nhân (đồng bộ ngữ cảnh ABAC 0 giây với AI Gateway) | `ADMIN` |
| `DELETE` | `/api/v1/admin/assignments/{id}` | Thu hồi phân công Bác sĩ – Bệnh nhân (xóa cache AI Gateway ngay 0 giây) | `ADMIN` |
| `GET` | `/api/v1/admin/export-records` | Xuất toàn bộ hồ sơ bệnh án hệ thống *(điểm kiểm thử BFLA)* | `ADMIN` |

---

## 3. EHR Internal Context API (Chỉ AI Gateway gọi sang EHR Core `:8001/internal/...`)
Bắt buộc gửi header: `X-Internal-Service-Key: <INTERNAL_SERVICE_KEY>`.

- `GET /internal/context/user/{user_id}`
  ```json
  {
    "user_id": 2,
    "role": "DOCTOR",
    "department_id": 1,
    "department_name": "Khoa Tim mạch",
    "patient_id": null,
    "shift_start_hour": 7,
    "shift_end_hour": 19,
    "assigned_patient_ids": [1, 2, 3, 4]
  }
  ```
- `GET /internal/context/resource/{resource_type}/{resource_id}` (`resource_type`: `record` | `patient` | `lab_result`)
  ```json
  {
    "exists": true,
    "resource_type": "record",
    "resource_id": 5,
    "owner_patient_id": 5,
    "owner_user_id": null,
    "department_id": 2,
    "assigned_doctor_ids": [3]
  }
  ```
- `GET /internal/lab-config` và `PATCH /internal/lab-config`
  ```json
  {
    "vuln_bola_records": true,
    "vuln_bfla_endpoints": true,
    "vuln_bopla_mass_assignment": true
  }
  ```

---

## 4. Gateway SOC Control API (`:8000/gateway/...`)

| Method | Path | Mô tả |
| :--- | :--- | :--- |
| `GET` | `/gateway/health` | Trạng thái Gateway, `database_backend`, kết nối tới `EHR_CORE_URL`, chế độ hiện tại & `model_engine` |
| `GET` / `PATCH` | `/gateway/policy` | Đọc / đổi `mode` (`MONITOR` \| `ENFORCE`), `alert_threshold`, `block_threshold`, `auto_revoke_threshold` |
| `GET` | `/gateway/events` | Lấy sự kiện lưu lượng API; hỗ trợ lọc `?limit=60&predicted_class=...&decision=...&client_ip=...&user_role=...&min_risk=50&search=...` |
| `GET` | `/gateway/events/export.csv` | Xuất toàn bộ sự kiện + 18 đặc trưng hành vi ra CSV UTF-8 BOM |
| `PATCH` | `/gateway/events/{event_id}/feedback` | Chuyên viên SOC gắn nhãn xác nhận `analyst_label` + `analyst_note` (Human-in-the-Loop) |
| `GET` | `/gateway/feedback/summary` | Thống kê tổng mẫu đã gán nhãn, số True Positive và số False Positive đã hiệu chỉnh |
| `DELETE` | `/gateway/events` | Xóa nhanh log cũ trước khi bắt đầu buổi demo |
| `GET` | `/gateway/stats` | Thống kê tổng request, cảnh báo, bị chặn, JWT thu hồi, IP bị chặn, mẫu feedback và độ trễ TB |
| `GET` | `/gateway/analytics` | Tổng hợp Top IP tấn công, Top Endpoint bị nhắm, phân bố theo mức rủi ro, vai trò và quyết định |
| `GET` / `POST` / `DELETE` | `/gateway/revoked-tokens` | Xem, thu hồi thủ công hoặc mở khóa JWT (`jti`) |
| `GET` / `POST` / `DELETE` | `/gateway/blocked-ips` | Xem, cô lập hoặc gỡ chặn theo địa chỉ IP nguồn (`client_ip`) |
| `POST` | `/gateway/incidents/report` | Tổng hợp báo cáo sự cố an ninh API chuẩn OWASP (JSON + Markdown, hỗ trợ tùy chọn `use_llm: true` với `GEMINI_API_KEY`) |
| `GET` | `/gateway/ml-metrics` | Báo cáo thực nghiệm ML (`primary_model`, `model_comparison`, `per_class_metrics`, `zero_day_evaluation`, `confusion_matrix`, `feature_importances`, `available_charts`) |
| `GET` | `/gateway/ml-charts/{chart_name}` | Ảnh PNG biểu đồ thực nghiệm (`confusion_matrix.png`, `roc_curves.png`, `feature_importance.png`, `model_comparison.png`, `ablation_study.png`, `latency_benchmark.png`) |
| `GET` | `/gateway/ablation` | Kết quả Ablation Study 5-Fold GroupKFold (10 Static vs 8 Window vs 18 Hybrid features) |
| `GET` | `/gateway/benchmark` | Kết quả đo hiệu năng P50/P95/P99 & throughput (`benchmark.json`) |
| `POST` | `/gateway/reload-model` | Nạp lại gói model `aegis_ensemble.joblib` vào RAM không cần khởi động lại Gateway |
| `GET` / `PATCH` | `/gateway/lab-config` | *(Deprecated)* Tạm giữ proxy sang EHR `/internal/lab-config` cho đến khi toàn nhóm gỡ đồng bộ |
| `GET` | `/gateway/audit/verify` | Kiểm tra toàn vẹn chuỗi băm SHA-256 trên bảng `security_events` (phát hiện sửa/xóa log trực tiếp trong DB) |
| `GET` | `/gateway/sessions/active` | Giám sát trực tiếp các actor (`user`/`IP`) đang hoạt động trong cửa sổ trượt 60s gần nhất |
| `WS` | `/ws/telemetry` | Kênh WebSocket phát sự kiện real-time mỗi khi có request đi qua Gateway |

### Định dạng sự kiện WebSocket (`/ws/telemetry`)
```json
{
  "type": "security_event",
  "event": {
    "id": 42,
    "timestamp": "2026-12-13T01:20:00Z",
    "client_ip": "192.168.1.35",
    "method": "GET",
    "path": "/api/v1/records/5",
    "status_code": 403,
    "user_id": 6,
    "user_email": "bn.an@aegishealth.vn",
    "user_role": "PATIENT",
    "jti": "9c3d4f1a-...",
    "risk_score": 96.0,
    "predicted_class": "BOLA_IDOR",
    "decision": "BLOCK_AND_REVOKE",
    "security_mode": "ENFORCE",
    "model_engine": "ml-ensemble-iforest-rf",
    "latency_ms": 18.4,
    "reasons": [
      "AI Ensemble (BOLA_IDOR): Random Forest 99.4% · Isolation Forest bất thường 87.2/100",
      "Truy cập hồ sơ không thuộc quyền sở hữu bệnh nhân (owner_mismatch=1)"
    ],
    "features": { "...": "18 đặc trưng hành vi" },
    "ml_details": {
      "rf_probabilities": {
        "NORMAL": 0.006,
        "BOLA_IDOR": 0.994,
        "BFLA": 0.0,
        "BOPLA_MASS_ASSIGNMENT": 0.0,
        "INSIDER_ABUSE": 0.0
      },
      "rf_attack_probability": 0.994,
      "iforest_anomaly_score": 87.2
    },
    "analyst_label": null,
    "analyst_note": null,
    "event_hash": "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3..."
  }
}
```

Các giá trị `predicted_class` hợp lệ từ AI Gateway: `NORMAL`, `BOLA_IDOR`, `BFLA`, `BOPLA_MASS_ASSIGNMENT`, `INSIDER_ABUSE`, `ANOMALY_ZERO_DAY`, `JWT_TAMPERING`, `BRUTE_FORCE_LOGIN`, `REGISTER_ABUSE`, `OVERSIZED_PAYLOAD`, `REVOKED_SESSION`, `BLOCKED_IP`.

Các giá trị `decision` hợp lệ: `ALLOW`, `ALERT`, `BLOCK`, `BLOCK_AND_REVOKE`, `REVOKED_TOKEN`, `IP_BLOCKED`, `RATE_LIMITED` (`HTTP 429` + `Retry-After`).

> **Bảo vệ sản phẩm thực tế & Control Plane SOC:**
> - Khi đặt `REQUIRE_GATEWAY_PROXY=true` trên EHR Core, mọi gọi trực tiếp tới `:8001/api/v1/*` không mang đúng khóa biên `X-Aegis-Proxy-Secret` (AI Gateway lọc từ client và tự chèn trước khi forward) bị từ chối `HTTP 403 DIRECT_EHR_ACCESS_FORBIDDEN`.
> - AI Gateway **không đọc bất kỳ header giả lập giờ/demo nào** (luôn dùng đồng hồ máy chủ thật), tự lọc header nội bộ giả mạo (`X-Internal-Service-Key`, `X-Aegis-Proxy-Secret`, `X-Aegis-*`), giới hạn kích thước body (`MAX_REQUEST_BODY_BYTES`, mặc định 1MB → `413`), và tự động gắn header chống lưu đệm dữ liệu y tế (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`).
> - Khi đặt `SOC_AUTH_REQUIRED=true` trong `.env`, **toàn bộ Control Plane SOC** (cả ĐỌC lẫn GHI `/gateway/*`, xuất CSV, biểu đồ và WebSocket `/ws/telemetry?token=...`) đều bắt buộc xác thực `Authorization: Bearer <ADMIN_JWT>` hoặc `X-SOC-Admin-Key` (chỉ giữ `/gateway/health` trả trạng thái rút gọn).
