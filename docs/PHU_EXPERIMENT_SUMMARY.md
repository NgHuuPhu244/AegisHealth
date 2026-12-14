# Tổng hợp Kết quả Thực nghiệm AI Security Gateway & Machine Learning — AegisHealth

> *Tài liệu được sinh tự động từ kết quả thực nghiệm thật (`metrics.json`, `ablation_study.json`, `benchmark.json`) vào `2026-12-14 06:43 UTC` — dùng trực tiếp cho Chương Thực nghiệm & Đánh giá trong Báo cáo Thực tập Tốt nghiệp (Phú).* 

## 1. Quy mô Tập dữ liệu & Phương pháp Chống Rò rỉ Dữ liệu

- **Tổng số mẫu (API requests):** `23,343` mẫu thuộc **`2,760` phiên làm việc độc lập** (`session_id`).
- **Chiến lược chia tập:** `GroupShuffleSplit(session_id, test_size=0.20) + 5-Fold GroupKFold CV` (tập Train: `18,660` mẫu / `2,208` phiên; tập Test hoàn toàn chưa từng thấy: `4,683` mẫu / `552` phiên).
- **Độ trung thực dữ liệu:** Mô phỏng qua đúng thuật toán cửa sổ trượt 60s của `window_tracker.py` (zero train/serving skew), bao gồm cả nhiễu lâm sàng tự nhiên (bác sĩ đi buồng duyệt tuần tự bệnh nhân phụ trách, hội chẩn chéo khoa, điều dưỡng chuyển khoa/bấm nhầm quyền).

| Nhãn lớp (Class) | Số lượng mẫu | Tỷ lệ (%) |
| :--- | ---: | ---: |
| `NORMAL` | 12,869 | 55.13% |
| `BOLA_IDOR` | 2,541 | 10.89% |
| `BFLA` | 2,499 | 10.71% |
| `BOPLA_MASS_ASSIGNMENT` | 2,379 | 10.19% |
| `INSIDER_ABUSE` | 3,055 | 13.09% |

## 2. Kết quả Phân loại theo từng Lớp (Random Forest trên Tập Test)

| Lớp tấn công / Bình thường | Precision | Recall | F1-Score | Support (mẫu Test) |
| :--- | :---: | :---: | :---: | ---: |
| `NORMAL` | 100.00% | 99.89% | **99.94%** | 2,619 |
| `BOLA_IDOR` | 100.00% | 100.00% | **100.00%** | 511 |
| `BFLA` | 99.79% | 100.00% | **99.90%** | 478 |
| `BOPLA_MASS_ASSIGNMENT` | 100.00% | 100.00% | **100.00%** | 492 |
| `INSIDER_ABUSE` | 99.66% | 100.00% | **99.83%** | 583 |
| **Tổng hợp (Macro / Weighted)** | **99.89%** | **99.98%** | **99.93%** | **4,683** |

## 3. So sánh Thuật toán & Kiểm định 5-Fold GroupKFold Cross-Validation

| Mô hình | Accuracy | Macro Precision | Macro Recall | Macro-F1 | ROC-AUC (Macro OvR) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Random Forest | 99.94% | 99.89% | 99.98% | **99.93%** | 1.0000 |
| HistGradientBoosting | 99.91% | 99.88% | 99.94% | **99.91%** | 1.0000 |
| Logistic Regression | 99.15% | 98.80% | 99.56% | **99.17%** | 0.9999 |

### Kết quả kiểm định chéo 5-Fold GroupKFold (`mean ± std`)

| Mô hình | Accuracy (5-Fold) | Macro-F1 (5-Fold) | Weighted-F1 (5-Fold) | ROC-AUC (5-Fold) |
| :--- | :---: | :---: | :---: | :---: |
| Random Forest | 99.91% ± 0.02% | **99.91% ± 0.02%** | 99.91% ± 0.02% | 1.0000 ± 0.0000 |
| HistGradientBoosting | 99.91% ± 0.03% | **99.91% ± 0.03%** | 99.91% ± 0.03% | 1.0000 ± 0.0000 |

## 4. Nghiên cứu Loại trừ Đặc trưng — Ablation Study (5-Fold GroupKFold)

Thực nghiệm loại trừ từng nhóm đặc trưng để chứng minh giá trị của **cửa sổ trượt hành vi 60 giây** khi kết hợp cùng ngữ cảnh bệnh viện:

| Bộ đặc trưng | Số đặc trưng | Macro-F1 (mean ± std) | F1 `INSIDER_ABUSE` | F1 `BOLA_IDOR` | Recall `NORMAL` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Chỉ ngữ cảnh tĩnh (10 đặc trưng) | 10 | **95.72% ± 0.19%** | **83.75%** | 100.00% | 92.31% |
| Chỉ cửa sổ trượt 60s (8 đặc trưng) | 8 | **91.86% ± 0.09%** | **95.73%** | 100.00% | 85.21% |
| Đầy đủ Hybrid (18 đặc trưng) | 18 | **99.91% ± 0.02%** | **99.79%** | 100.00% | 99.86% |

> **Nhận xét:** Kết hợp cửa sổ trượt 60s giúp F1 trên lớp nội gián `INSIDER_ABUSE` tăng **`+16.04%`** so với chỉ xét ngữ cảnh tĩnh đơn lẻ trên từng request.

## 5. Đánh giá Phát hiện Tấn công Zero-Day bằng Isolation Forest (Unsupervised)

- **Normal-vs-Known-Attack ROC-AUC (Unsupervised):** `0.9224`
- **Zero-Day Unseen Attacks ROC-AUC:** **`0.9686`** (Detection Rate tại ngưỡng `78.0`: **`94.78%`**).

| Kịch bản Zero-Day chưa có trong tập train | Số mẫu đánh giá | Điểm bất thường TB (/100) | Tỷ lệ phát hiện (≥ 78) |
| :--- | ---: | :---: | :---: |
| `COMPROMISED_ADMIN_SCRAPE` | 623 | 88.33 | **90.37%** |
| `API_ENDPOINT_FUZZING_BURST` | 526 | 100.00 | **100.00%** |

## 6. Benchmark Hiệu năng & Độ trễ AI Security Gateway (MySQL Laragon)

- **Môi trường đo:** Engine `ml-ensemble-iforest-rf` · EHR DB `mysql` · SOC DB `mysql`.
- **Chi phí độ trễ cộng thêm của lớp AI (P50 Overhead):** **`+22.88 ms`** *(đã tối ưu đặt `n_jobs=1` lúc single-row inference, giảm suy luận thuần ML từ `32.71 ms` xuống `12.95 ms`)*. 

| Luồng đo thực tế | P50 (ms) | P95 (ms) | P99 (ms) | Throughput (req/s) |
| :--- | :---: | :---: | :---: | :---: |
| Gọi thẳng EHR Core (Baseline) | 3.01 | 4.05 | 4.81 | 315.3 |
| Qua AI Gateway (Normal ALLOW) | 25.89 | 29.13 | 32.64 | 38.1 |
| Qua AI Gateway (Attack BLOCK inline) | 20.82 | 23.10 | 23.77 | 48.1 |
| Suy luận thuần ML Ensemble (RF + IForest) | 12.95 | 14.26 | 15.16 | 78.0 |

## 7. Danh sách Biểu đồ PNG đã xuất sẵn (trong `ml/reports/` & phục vụ qua `/gateway/ml-charts/{name}`)
- `confusion_matrix.png` — Ma trận nhầm lẫn 5 lớp (Group Split)
- `roc_curves.png` — Đường cong ROC đa lớp One-vs-Rest
- `feature_importance.png` — Top 12 đặc trưng hành vi quan trọng nhất
- `model_comparison.png` — Đối chứng Random Forest vs HistGradientBoosting vs Logistic Regression
- `ablation_study.png` — Kết quả Ablation Study (10 Static vs 8 Window vs 18 Hybrid)
- `latency_benchmark.png` — Biểu đồ độ trễ P50 / P95 / P99 của AI Security Gateway
