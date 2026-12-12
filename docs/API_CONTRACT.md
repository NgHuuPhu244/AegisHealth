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
| `GET` | `/api/v1/auth/me` | Trả thông tin người dùng hiện tại + ngữ cảnh khoa/ca trực | Đã đăng nhập |
| `GET` | `/api/v1/patients` | Danh sách bệnh nhân trong phạm vi quyền (hoặc toàn bộ nếu bật lỗ hổng) | `DOCTOR`, `NURSE`, `ADMIN`, `PATIENT` (chỉ chính mình) |
| `GET` | `/api/v1/records` | Danh sách bệnh án trong phạm vi quyền | Đã đăng nhập |
| `GET` | `/api/v1/records/{record_id}` | Chi tiết 1 hồ sơ bệnh án *(điểm kiểm thử BOLA & Insider)* | Chủ sở hữu / Bác sĩ phụ trách / Điều dưỡng cùng khoa / Admin |
| `PATCH` | `/api/v1/records/{record_id}` | Cập nhật ghi chú / sinh hiệu *(điểm kiểm thử BOPLA / Mass Assignment)* | `DOCTOR`, `NURSE`, `ADMIN` |
| `GET` | `/api/v1/lab-results/{result_id}` | Chi tiết kết quả xét nghiệm *(điểm kiểm thử BOLA)* | Chủ sở hữu / Bác sĩ / Điều dưỡng / Admin |
| `POST` | `/api/v1/prescriptions` | Kê đơn thuốc *(điểm kiểm thử BFLA)* | `DOCTOR`, `ADMIN` |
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
| `GET` | `/gateway/health` | Trạng thái Gateway + kết nối tới `EHR_CORE_URL` + chế độ hiện tại |
| `GET` / `PATCH` | `/gateway/policy` | Đọc / đổi `mode` (`MONITOR` \| `ENFORCE`), `alert_threshold`, `block_threshold`, `auto_revoke_threshold` |
| `GET` | `/gateway/events?limit=50` | Lấy lịch sử sự kiện lưu lượng API & cảnh báo AI gần nhất |
| `DELETE` | `/gateway/events` | Xóa nhanh log cũ trước khi bắt đầu buổi demo |
| `GET` | `/gateway/stats` | Thống kê tổng request, số cảnh báo, số bị chặn, phân bố theo loại tấn công |
| `GET` / `POST` / `DELETE` | `/gateway/revoked-tokens` | Xem, thu hồi thủ công hoặc mở khóa JWT (`jti`) |
| `GET` / `PATCH` | `/gateway/lab-config` | Proxy sang EHR `/internal/lab-config` để bật/tắt cấu hình lỗ hổng ngay trên SOC |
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
    "risk_score": 92.5,
    "predicted_class": "BOLA_IDOR",
    "decision": "BLOCK_AND_REVOKE",
    "security_mode": "ENFORCE",
    "latency_ms": 14.2,
    "reasons": [
      "Truy cập hồ sơ của bệnh nhân khác (owner_mismatch=1)",
      "Mẫu quét ID tuần tự liên tiếp trong 60s"
    ],
    "features": { "...": "18 đặc trưng hành vi" }
  }
}
```
