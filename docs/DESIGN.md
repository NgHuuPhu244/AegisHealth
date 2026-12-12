# Thiết kế Kiến trúc Kỹ thuật — AegisHealth

## 1. Mục tiêu & Nguyên tắc thiết kế
- **Bối cảnh:** Dự án thực tập tốt nghiệp nhóm 3 thành viên (3 máy tính độc lập), xây dựng hệ thống Hồ sơ Y tế điện tử (EHR) tích hợp AI phát hiện tấn công phân quyền API sát với thực tế vận hành.
- **Chống "lý thuyết suông":**
  - Mọi yêu cầu API đều đi qua luồng HTTP thật (từ Web Portal, `curl`, Postman, Burp Suite hoặc Python Red-Team Script).
  - Xác thực JWT thật, CSDL quan hệ SQLite thật, phân quyền RBAC/ABAC thật.
  - AI Security Gateway tách rời hoàn toàn khỏi EHR Core qua giao tiếp HTTP (không đọc chung file DB) để chạy được trên **1 máy lẫn 3 máy qua mạng LAN**.
  - Cơ chế AI lõi chạy **100% nội bộ (offline)** bằng scikit-learn + Explainable AI (không phụ thuộc API key bên ngoài khi bảo vệ đồ án).

## 2. Kiến trúc tách lớp 3 phân hệ
1. **`services/ehr-core` (Port 8001):**
   - Quản lý Khoa phòng (`departments`), Người dùng & Ca trực (`users`), Bệnh nhân (`patients`), Phân công Bác sĩ–Bệnh nhân (`doctor_patient_assignments`), Hồ sơ bệnh án (`medical_records`), Kết quả xét nghiệm (`lab_results`), Đơn thuốc (`prescriptions`), Cấu hình lỗ hổng thực nghiệm (`lab_security_config`).
   - Cung cấp **Internal Context API** (`/internal/context/...`) bảo vệ bằng `X-Internal-Service-Key` cho phép AI Gateway tra cứu ngữ cảnh bệnh viện (khoa, ca trực, chủ sở hữu bệnh án, danh sách bệnh nhân phụ trách) mà không cần chạm file DB của EHR Core.
   - Có **Lab Security Config** bật/tắt lỗi thực tế (`vuln_bola_records`, `vuln_bfla_endpoints`, `vuln_bopla_mass_assignment`) để so sánh trực tiếp giữa kịch bản *EHR bị lỗi lập trình phân quyền* trước và sau khi bật Aegis AI Active Defense.

2. **`services/ai-gateway` (Port 8000):**
   - Đứng làm **HTTP Reverse Proxy** duy nhất tiếp nhận toàn bộ API `/api/v1/*` và chuyển tiếp sang `EHR_CORE_URL`.
   - Kiểm tra JWT chữ ký, thời hạn và danh sách token đã bị thu hồi (`revoked_tokens`).
   - Gọi `Internal Context API` (kèm TTL Cache 30 giây) để làm giàu ngữ cảnh cho từng request.
   - **Sliding-Window Feature Extractor (60s):** Tính vector 18 đặc trưng hành vi theo từng `(user_id, client_ip)` trong cửa sổ trượt 60 giây.
   - **Hybrid Detection Engine:**
     - *Chặng 1 (Foundation — hiện tại):* Bộ chấm điểm rủi ro theo ngữ cảnh y tế + hành vi cửa sổ trượt (đã đầy đủ interface & vector 18 đặc trưng).
     - *Chặng 2 (ML Upgrade):* Cắm mô hình **Isolation Forest** (unsupervised anomaly score) + **Random Forest / Gradient Boosting** (supervised multi-class classification) đã huấn luyện trong `ml/` vào cùng interface `RiskEngine`, cộng thêm Explainable AI tính đóng góp từng đặc trưng.
   - **Policy Enforcement:**
     - `MONITOR`: Cho request đi tiếp sang EHR Core, ghi log `security_soc.db` và bắn cảnh báo real-time qua WebSocket.
     - `ENFORCE`: Chặn `403 Forbidden` khi `risk_score >= BLOCK_THRESHOLD`, tự động thu hồi JWT (`revoked_tokens`) khi `risk_score >= AUTO_REVOKE_THRESHOLD`.

3. **`frontend` (Port 5173) & `attack-lab`:**
   - Giao diện React + Vite + Tailwind gồm 2 không gian: **Cổng Hồ sơ Y tế (EHR)** và **Trung tâm Giám sát SOC AI** kết nối WebSocket `/ws/telemetry`.
   - Hỗ trợ đổi địa chỉ IP Gateway trực tiếp trên giao diện (phục vụ demo 3 máy LAN).
   - `attack-lab/run_scenarios.py` cho phép Máy 3 bắn các kịch bản tấn công HTTP thật tới bất kỳ địa chỉ Gateway nào.

## 3. Bốn nhóm tấn công trọng tâm (OWASP API Security Top 10)
| Mã | Tên tấn công | Kịch bản thực tế trên EHR | Vì sao AI cần thiết |
| :--- | :--- | :--- | :--- |
| **BOLA_IDOR** | API1: Broken Object Level Authorization | Bệnh nhân `bn.an` dùng JWT thật đổi ID sang `/api/v1/records/2..10` hoặc `/api/v1/lab-results/2..10` | Bắt ngay cả khi dev bỏ sót kiểm tra ownership trên endpoint cũ |
| **BFLA** | API5: Broken Function Level Authorization | Bệnh nhân/Điều dưỡng gọi `GET /api/v1/admin/export-records` hoặc `POST /api/v1/prescriptions` | Phát hiện hành vi dò quyền hàm (endpoint probing) lặp lại dù bị 403 hay lọt qua lỗi cấu hình |
| **BOPLA** | API3: Broken Object Property Level Authorization | Chèn trường nhạy cảm (`role`, `department_id`, `assigned_doctor_id`, `status`, `is_verified`) vào body `PATCH` | Phát hiện payload tampering với các trường đặc quyền bất thường |
| **INSIDER_ABUSE** | Lạm dụng quyền hợp lệ (Nội gián) | Bác sĩ có JWT hợp lệ cào liên tiếp hồ sơ bệnh nhân ngoài khoa / ngoài danh sách phụ trách / ngoài ca trực | **RBAC tĩnh 100% cho qua** — chỉ AI phân tích hành vi chuỗi & ngữ cảnh mới phát hiện |

## 4. Lộ trình 4 chặng cho nhóm 3 người
- **Chặng 1 (Đã dựng làm nền):** Thông luồng 3 dịch vụ, Auth JWT thật, seed dữ liệu bệnh viện, Internal Context API, Reverse Proxy + 18 đặc trưng + Baseline Risk Engine, WebSocket SOC Feed, EHR UI, script cài & chạy đa máy LAN + Docker Compose.
- **Chặng 2:** Thành viên 1 mở rộng nghiệp vụ EHR & audit; Thành viên 2 xây `ml/generate_dataset.py` + `ml/train_models.py` (Isolation Forest + Random Forest với Group Split) và nạp model vào Gateway; Thành viên 3 mở rộng giao diện chi tiết bệnh án, xét nghiệm, kê đơn & bộ lọc SOC.
- **Chặng 3:** Trang AI Model Analytics (Confusion Matrix, ROC-AUC, Precision/Recall/F1, Feature Importance), Red-Team Lab ngay trên Web + Postman Collection + hướng dẫn Burp Suite, (tùy chọn) Gemini Incident Summary.
- **Chặng 4:** Thực nghiệm đo hiệu năng & độ trễ trên 3 máy LAN, tổng hợp số liệu & biểu đồ đưa vào báo cáo thực tập tốt nghiệp.
