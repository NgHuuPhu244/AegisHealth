# Kịch bản Trình diễn Bảo vệ Thực tập 3 Máy LAN (8 Phút) & Bộ Phản biện Hội đồng — AegisHealth

Tài liệu này là kịch bản thao tác chi tiết theo từng phút cho nhóm **3 thành viên (Phú, An, Đạt)** khi trình diễn trực tiếp trước Hội đồng / Giảng viên hướng dẫn, kèm **12 câu hỏi phản biện trọng tâm** bám sát số liệu thực nghiệm thật trong [PHU_EXPERIMENT_SUMMARY.md](PHU_EXPERIMENT_SUMMARY.md).

---

## 1. Sơ đồ Bố trí 3 Máy trước Giờ Bảo vệ (Chuẩn bị trước 10 phút)

| Máy | Thành viên | Dịch vụ chạy | Địa chỉ LAN ví dụ | Kiểm tra trước khi lên trình bày |
| :--- | :--- | :--- | :--- | :--- |
| **Máy 1** | **An** | Laragon MySQL (`3306` chỉ nội bộ `127.0.0.1`) + **EHR Core (`8001`)** | `192.168.1.10` | Mở sẵn HeidiSQL xem bảng `aegis_ehr.medical_records` & chạy `.\scripts\start_ehr.ps1` |
| **Máy 2** *(Chiếu máy chiếu)* | **Phú** | **AI Security Gateway (`8000`)** + **Frontend SOC (`5173`)** + MySQL `aegis_soc` | `192.168.1.20` | Đặt `EHR_CORE_URL=http://192.168.1.10:8001` trong `.env`; mở `http://localhost:5173` ở tab **Trung tâm SOC AI**, kiểm tra nhãn `WebSocket SOC: LIVE`, `EHR Core: CONNECTED`, `Engine: ml-ensemble-iforest-rf`, `DB: EHR:MYSQL / SOC:MYSQL`; bấm **Xóa log demo** |
| **Máy 3** | **Đạt** | Trình duyệt + PowerShell / Burp Suite / Postman | `192.168.1.30` | Test trước `.\scripts\check_health.ps1 -GatewayUrl http://192.168.1.20:8000` |

> **Phương án dự phòng:** Luôn quay sẵn 1 video màn hình chạy full 8 phút và giữ sẵn cấu hình `127.0.0.1` phòng trường hợp Wi-Fi phòng hội đồng chặn giao tiếp client-to-client (AP Isolation). Nếu Wi-Fi trường bật AP Isolation, chỉ cần phát **Mobile Hotspot từ điện thoại** cho 3 máy nối chung là thông LAN 100%!

---

## 2. Kịch bản Demo 8 Phút Từng Bước

### Phút 0:00 – 1:30 | Khởi động & Lưu lượng Bệnh viện Bình thường (`ALLOW`)
- **An (Máy 1):** Giới thiệu nhanh kiến trúc tách lớp — MySQL `aegis_ehr` chỉ mở nội bộ `127.0.0.1:3306`, không phơi cổng DB ra LAN; toàn bộ truy cập từ bên ngoài bắt buộc đi qua **AI Security Gateway** ở Máy 2.
- **Đạt (Máy 3):** Đăng nhập tài khoản **BS. Trần Quang Minh** (`bs.minh@aegishealth.vn`, Khoa Tim mạch) tại `http://192.168.1.20:5173` và mở nhanh liên tiếp 2 hồ sơ phụ trách `#1`, `#2`.
- **Phú (Máy 2 — màn chiếu SOC):** Chỉ rõ 2 dòng sự kiện hiện tức thì với **đúng IP thật `192.168.1.30`**, phân loại **`NORMAL`**, điểm rủi ro thấp (`4.0 – 10.8`), quyết định **`ALLOW`**, độ trễ ~20–25 ms. Nhấn mạnh: *bác sĩ đi buồng duyệt tuần tự bệnh nhân mình phụ trách hoàn toàn không bị báo nhầm*.

### Phút 1:30 – 3:00 | Chứng minh Rò rỉ Thật ở chế độ `MONITOR`
- **Phú (Máy 2):** Giữ chế độ **`MONITOR`** (chỉ quan sát, không chặn) và chỉ ra công tắc lỗ hổng EHR đang bật (mô phỏng lập trình viên bỏ sót kiểm tra ownership/role).
- **Đạt (Máy 3):** Chạy tấn công **BOLA / IDOR** thật bằng tài khoản Bệnh nhân #1 (`bn.an@aegishealth.vn`) quét hồ sơ `#2..#6`:
  ```powershell
  .\.venv\Scripts\python.exe attack-lab\run_scenarios.py --target http://192.168.1.20:8000 --scenario bola
  ```
- **Điểm nhấn trước hội đồng:** Máy 3 nhận `HTTP 200` (dữ liệu bệnh án người khác thực sự bị lộ!), đồng thời trên màn chiếu SOC của Máy 2 lập tức nhảy cảnh báo đỏ **`BOLA_IDOR` (`Risk 96–99`)**, bấm vào 1 dòng cho hội đồng xem **Top lý do Explainable AI** (*Random Forest >99% + Isolation Forest anomaly + `owner_mismatch=1` + `sequential_id_ratio`*).

### Phút 3:00 – 5:30 | Bật `ACTIVE DEFENSE (ENFORCE)` — Chặn Đứng 5 Kịch bản Tấn công
- **Phú (Máy 2):** Gạt chế độ sang **`ACTIVE DEFENSE`** ngay trên giao diện SOC.
- **Đạt (Máy 3):** Bắn lần lượt 4 nhóm tấn công chuẩn OWASP + Nội gián:
  ```powershell
  .\.venv\Scripts\python.exe attack-lab\run_scenarios.py --target http://192.168.1.20:8000 --scenario all
  ```
- **Phú (Máy 2) giải thích trực tiếp từng ca bị chặn trên màn chiếu:**
  1. **BOLA (`API1:2023`):** Chặn ngay `403` + tự động **thu hồi JWT (`BLOCK_AND_REVOKE`)** → các request sau bị `401 REVOKED_TOKEN` ngay cả khi quay lại xem hồ sơ của chính mình.
  2. **BFLA (`API5:2023`) & BOPLA (`API3:2023`):** Điều dưỡng gọi `GET /api/v1/admin/export-records` hoặc chèn `role/department_id/status` vào JSON (kể cả JSON lồng nhau) → chặn ngay `403`.
  3. **Nội gián — Điểm ăn tiền nhất (`INSIDER_ABUSE`):** BS. Lê Văn Hùng (Khoa Nhi, **JWT & vai trò `DOCTOR` hoàn toàn hợp lệ — RBAC tĩnh 100% cho qua!**) cào hồ sơ `RESTRICTED` Khoa Tâm thần lúc `02:00` sáng → AI phát hiện tổ hợp chéo khoa + ngoài danh sách phụ trách + ngoài ca trực → **`BLOCK_AND_REVOKE`**.

### Phút 5:30 – 7:00 | Thử thách Nâng cao: Chống Bypass, Zero-Day Lộ JWT Admin & Brute-Force
- **Đạt (Máy 3):** Chứng minh hệ thống không chỉ bắt "kịch bản đẹp" bằng 3 đòn kiểm thử khó:
  1. **Bypass URL bằng dấu `/` cuối:** `GET /api/v1/records/2/` → vẫn bị chuẩn hóa đường dẫn và chặn `403 BOLA_IDOR`.
  2. **Giả mạo JWT `alg: none` (cố tự phong `ADMIN`):** bị chặn `401` với nhãn **`JWT_TAMPERING`** (`OWASP API2:2023`).
  3. **Brute-Force đăng nhập (6 lần sai mật khẩu liên tiếp):** bị khóa **`HTTP 429 RATE_LIMITED`** kèm `Retry-After`.
  4. **Zero-Day (Lộ JWT `ADMIN` cào nhanh hồ sơ `#1..#12`):** RBAC tĩnh bỏ tay vì là `ADMIN`, nhưng tầng Unsupervised **Isolation Forest** phát hiện độ lệch hành vi cực cao và chặn **`ANOMALY_ZERO_DAY`**!
- **Phú (Máy 2):** Bấm cô lập IP Máy 3 (`POST /gateway/blocked-ips`) và gọi `POST /gateway/incidents/report` cho hội đồng xem **Báo cáo sự cố chuẩn OWASP API Top 10** được tổng hợp tự động.

### Phút 7:00 – 8:00 | Kết quả Thực nghiệm Khoa học & Kết luận
- **Phú (Máy 2):** Trình chiếu 3 biểu đồ chủ chốt từ `ml/reports/` (hoặc qua `/gateway/ml-charts/{name}`):
  - **Ablation Study (`ablation_study.png`):** Thêm cửa sổ trượt 60s nâng F1 nội gián từ **`83.75%` → `99.79%` (`+16.04%`)** và giảm tỷ lệ báo nhầm bác sĩ bình thường từ `7.7%` xuống `0.14%`.
  - **5-Fold GroupKFold CV & Confusion Matrix:** Macro-F1 **`99.91% ± 0.02%`**, Isolation Forest Zero-Day **ROC-AUC `0.9686`**.
  - **Benchmark hiệu năng (`latency_benchmark.png`):** Sau khi tối ưu `n_jobs=1` lúc single-row inference, chi phí cộng thêm của AI Gateway chỉ **`+22.88 ms`** (P50 tổng `25.89 ms`), đáp ứng mượt nhu cầu thời gian thực bệnh viện.

---

## 3. Bộ 12 Câu hỏi Phản biện Hội đồng & Gợi ý Trả lời Chuẩn Xác

1. **Hỏi: Đã có RBAC/ABAC ở Backend EHR rồi, tại sao còn cần AI phát hiện tấn công phân quyền?**
   - *Đáp:* Có 3 trường hợp RBAC tĩnh bó tay: *(1)* Dev bỏ sót kiểm tra ownership/role trên một endpoint mới/cũ (lỗi BOLA/BFLA thực tế xảy ra liên tục); *(2)* **Nội gián có quyền hợp lệ** (bác sĩ dùng JWT thật cào hàng loạt hồ sơ ngoài khoa/ngoài danh sách phụ trách — RBAC cho qua, chỉ AI hành vi theo cửa sổ trượt 60s mới bắt được); *(3)* **Lộ JWT `ADMIN`** cào dữ liệu tự động — Isolation Forest bắt được hành vi Zero-Day.
2. **Hỏi: Nếu kết quả Random Forest đạt >99%, liệu có bị rò rỉ dữ liệu (data leakage) hay tập dữ liệu quá dễ không?**
   - *Đáp:* Em đã chủ động áp dụng **2 biện pháp chặt**: *(1)* Chia tập hoàn toàn theo **`session_id` (`GroupShuffleSplit` + `5-Fold GroupKFold`)** để các mẫu trong cùng một cửa sổ trượt 60s không bao giờ nằm ở cả Train và Test; *(2)* Cố tình đưa nhiễu lâm sàng thật vào tập `NORMAL` (bác sĩ đi buồng duyệt tuần tự ID phụ trách, hội chẩn chéo khoa, điều dưỡng chuyển khoa/bấm nhầm nút). Kết quả Ablation Study chứng minh rõ: nếu không có cửa sổ trượt 60s, riêng ngữ cảnh tĩnh chỉ đạt **83.75%** F1 nội gián.
3. **Hỏi: Tại sao dùng kết hợp Isolation Forest + Random Forest thay vì chỉ dùng 1 mô hình, hoặc dùng LLM?**
   - *Đáp:* **Random Forest** (Supervised) phân loại chính xác 5 lớp tấn công đã biết với độ trễ cực thấp (~13 ms); **Isolation Forest** (Unsupervised, chỉ train trên `NORMAL`) bù đắp điểm mù cho các tấn công **Zero-Day chưa từng có nhãn** (đạt ROC-AUC `0.9686` trên kịch bản lộ JWT Admin & fuzzing). Còn LLM độ trễ vài giây không thể chặn inline, nên em chỉ đặt Gemini làm tùy chọn hỗ trợ tóm tắt báo cáo sự cố (`use_llm: true`), giữ lõi phòng thủ chạy 100% offline.
4. **Hỏi: Tại sao AI Gateway lại tách khỏi EHR Core và gọi Internal Context API thay vì đọc thẳng MySQL của EHR?**
   - *Đáp:* Đúng kiến trúc doanh nghiệp thực tế (tương tự Salt Security / Traceable AI): không cần sửa sâu mã nguồn bệnh viện cũ và không phơi cổng MySQL `3306` sang máy khác. AI Gateway lấy ngữ cảnh qua Internal Context API có khóa `X-Internal-Service-Key` + TTL Cache 30 giây nên vừa bảo mật vừa chạy được trên 3 máy qua mạng LAN.
5. **Hỏi: AI Gateway đứng chắn giữa có làm chậm hệ thống bệnh viện không?**
   - *Đáp:* Nhóm em đã viết `ml/benchmark_gateway.py` đo thực tế trên MySQL Laragon. Ban đầu gặp nút thắt `n_jobs=-1` của scikit-learn tốn `32.71 ms` do overhead threadpool; sau khi tối ưu đặt `n_jobs=1` lúc suy luận 1 mẫu, thời gian thuần ML giảm còn **`12.95 ms`** và tổng độ trễ P50 qua Gateway chỉ **`25.89 ms`** (cộng thêm `+22.88 ms` so với gọi thẳng EHR `3.01 ms`), hoàn toàn đạt chuẩn real-time.
6. **Hỏi: Nếu bác sĩ trực cấp cứu ban đêm cần xem gấp 1 hồ sơ ngoài khoa thì AI có chặn nhầm ảnh hưởng tính mạng bệnh nhân không?**
   - *Đáp:* Hệ thống thiết kế theo ngưỡng phân tầng (`ALERT ≥ 50`, `BLOCK ≥ 75`, `AUTO_REVOKE ≥ 90`) và tập huấn luyện có kịch bản hội chẩn hợp lệ. Bác sĩ xem đơn lẻ 1 ca đúng tốc độ người thật chỉ ở mức thấp hoặc `ALERT` (giám sát) chứ không chặn ngay; chỉ khi hành vi lặp lại bất thường/cào hàng loạt mới vượt ngưỡng `BLOCK`. Ngoài ra có vòng lặp **Human-in-the-Loop** (`PATCH /gateway/events/{id}/feedback` + `--include-soc-db`) để SOC hiệu chỉnh ca báo nhầm và huấn luyện lại model, hot-reload không gián đoạn.
7. **Hỏi: Kẻ tấn công thêm dấu `/` cuối (`/api/v1/records/2/`), lồng JSON BOPLA hay gửi giả `X-Forwarded-For` để vượt chặn IP thì sao?**
   - *Đáp:* Nhóm em đã kiểm toán và vá trực tiếp trong Chặng 4: *(1)* Chuẩn hóa URL bằng `canonicalize_api_path()` trước khi phân tích; *(2)* Quét đệ quy JSON sâu 6 cấp cho BOPLA; *(3)* Chỉ tin `X-Forwarded-For` từ `TRUSTED_PROXY_IPS`, còn kết nối trực tiếp LAN khóa cứng theo IP socket thật; *(4)* Toàn bộ 5 kịch bản chống bypass đều có unit test tự động trong `test_hardening.py`.
8. **Hỏi: Nếu kẻ tấn công gọi thẳng vào `/gateway/policy` để tắt `ACTIVE DEFENSE` thì sao?**
   - *Đáp:* Toàn bộ endpoint ghi của SOC Control Plane (`/gateway/policy`, `/gateway/blocked-ips`, `/gateway/revoked-tokens`, `/gateway/lab-config`...) đã có lớp bảo vệ `require_soc_admin_if_enabled` — khi bật `SOC_AUTH_REQUIRED=true` sẽ bắt buộc `ADMIN JWT` chưa bị thu hồi hoặc `X-SOC-Admin-Key`.
9. **Hỏi: Nếu kẻ tấn công vượt qua AI Gateway bằng cách gọi thẳng cổng `8001` của EHR Core trên Máy 1?**
   - *Đáp:* Trong triển khai thực tế (và trong `docker-compose.yml` của dự án), EHR Core chỉ nằm trong mạng nội bộ và Firewall Máy 1 chỉ cho phép duy nhất IP của Máy 2 (AI Gateway) kết nối tới cổng `8001` — mọi client bên ngoài không thể chạm trực tiếp EHR Core.
10. **Hỏi: Kẻ tấn công thử dò mật khẩu ở `/api/v1/auth/login` hay sửa `alg: none` trong JWT thì hệ thống có bắt không?**
    - *Đáp:* Có. Gateway có `LoginBruteForceGuard` chặn **`HTTP 429` (`BRUTE_FORCE_LOGIN`)** theo cửa sổ trượt 60s cho cả cặp `(IP, email)` lẫn chống password spraying theo IP; đồng thời `_inspect_jwt()` bắt ngay JWT sai chữ ký hoặc `alg: none` với nhãn **`JWT_TAMPERING`** (`risk 95.0`).
11. **Hỏi: Dữ liệu huấn luyện là dữ liệu mô phỏng, khi triển khai bệnh viện thật có dùng được không?**
    - *Đáp:* Nhóm em thiết kế **2 cơ chế để chuyển sang vận hành thật**: *(1)* Bộ sinh dữ liệu đi qua đúng công thức cửa sổ trượt 60s của Gateway (`zero train/serving skew`); *(2)* Hệ thống có sẵn chế độ **`MONITOR` (Shadow Mode)** để chạy ngầm thu log bệnh viện thật vào MySQL `aegis_soc`, xuất CSV / gắn nhãn thực tế qua `/gateway/events/{id}/feedback`, rồi chạy `train_models.py --include-soc-db --reload-gateway` để thích nghi với phân bố lưu lượng bệnh viện thật.
12. **Hỏi: Hạn chế hiện tại và hướng phát triển tiếp theo của đề tài?**
    - *Đáp:* Hiện tại trạng thái cửa sổ trượt 60s lưu trên RAM của 1 node AI Gateway (phù hợp quy mô 1 phòng khám/bệnh viện vừa); hướng mở rộng thực tế là chuyển cửa sổ trượt & danh sách `revoked_tokens`/`blocked_ips` sang **Redis Cluster** để chạy nhiều replica Gateway chịu tải cao, bổ sung thêm **SHAP/TreeExplainer** chi tiết và tích hợp **SIEM/ELK**.
