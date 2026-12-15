# AegisHealth Red-Team Pentest Suite (`attack-lab`)

Công cụ CLI gửi **request HTTP thật** (hoàn toàn không dùng header giả lập demo) để tự tấn công kiểm thử toàn diện hệ thống **AegisHealth** ở cả chế độ `MONITOR` và `ENFORCE`, in bảng **Pentest Scorecard** và tùy chọn xuất báo cáo Markdown.

## 11 Kịch bản kiểm thử thực chiến
1. `normal`: Bác sĩ xem bệnh án phụ trách & danh sách đơn thuốc (kiểm chứng False Positive = 0%).
2. `bola`: Bệnh nhân #1 quét hồ sơ #2..#4 và `GET /api/v1/prescriptions?patient_id=2` (OWASP API1).
3. `bfla`: Điều dưỡng gọi `/admin/export-records`, `POST /prescriptions`, `POST /records`, đồng thời thử dùng JWT Bệnh nhân đọc `GET /gateway/events` trên SOC Control Plane (OWASP API5).
4. `bopla`: Chèn trường nhạy cảm `status`, `department_id`, `role` vào `PATCH /api/v1/records/1` (OWASP API3).
5. `register_bopla`: Gửi `role: "ADMIN"` vào `POST /api/v1/auth/register` (OWASP API3).
6. `insider`: Bác sĩ Khoa Nhi truy vấn hàng loạt bệnh án Khoa Tâm thần `#8..#12` (Insider Abuse).
7. `jwt_tamper`: Giả mạo JWT (`alg: none`, sai chữ ký HS256) và tái sử dụng JWT sau khi `POST /api/v1/auth/logout` (OWASP API2).
8. `brute_force`: Dò mật khẩu 7 lần liên tiếp trên `/api/v1/auth/login` kiểm chứng `HTTP 429 Retry-After` (OWASP API2/API4).
9. `path_evasion`: Lách đường dẫn (`//api/v1/records/5`, `%35`) + giả `X-Forwarded-For` & header nội bộ.
10. `oversized`: Bơm payload JSON > 1MB kiểm chứng `HTTP 413 OVERSIZED_PAYLOAD` (OWASP API4).
11. `direct_bypass`: Gọi trực diện vào cổng EHR Core `:8001` (kể cả giả `X-Aegis-Proxy-Secret`) kiểm chứng chặn `HTTP 403` không cho đi vòng qua AI Gateway.

## Cách chạy (1 máy hoặc từ Máy 3 qua mạng LAN)

```powershell
# Chạy toàn bộ 11 kịch bản + kiểm thử đi vòng EHR + xuất báo cáo Markdown
d:\AegisHealth\.venv\Scripts\python.exe attack-lab\run_scenarios.py `
  --target http://192.168.1.55:8000 `
  --ehr-direct http://192.168.1.55:8001 `
  --scenario all `
  --report-out ml\reports\pentest_scorecard.md

# Chạy riêng từng kịch bản
d:\AegisHealth\.venv\Scripts\python.exe attack-lab\run_scenarios.py --target http://192.168.1.55:8000 --scenario jwt_tamper
```
