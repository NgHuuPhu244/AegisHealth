# AegisHealth — Pipeline Nghiên cứu & Huấn luyện AI/ML (`ml/`)

Thư mục này thuộc phạm vi phụ trách của **Phú (nhánh `phu` — AI Security Gateway & ML)**.

## Kiến trúc AI Hybrid (100% offline bằng scikit-learn)
1. **Sliding-Window Feature Extractor (18 đặc trưng chuẩn hóa):** Định nghĩa tại [feature_schema.json](feature_schema.json), dùng đồng nhất giữa [generate_dataset.py](generate_dataset.py) và [window_tracker.py](../services/ai-gateway/gateway_app/window_tracker.py) để tránh *train/serving skew*.
2. **Tầng Unsupervised (`IsolationForest`):** Huấn luyện chỉ trên các phiên `NORMAL` để chấm điểm bất thường hành vi `0–100` (có khả năng phát hiện mẫu tấn công lạ/zero-day).
3. **Tầng Supervised (`RandomForestClassifier`):** Phân loại 5 lớp:
   - `NORMAL`
   - `BOLA_IDOR`
   - `BFLA`
   - `BOPLA_MASS_ASSIGNMENT`
   - `INSIDER_ABUSE`
4. **Đối chứng thực nghiệm chống Data Leakage:** Chia train/test theo `GroupShuffleSplit(session_id, test_size=0.20)` và so sánh giữa **Random Forest**, **HistGradientBoosting** và **Logistic Regression**.

## Cách chạy huấn luyện & xuất biểu đồ báo cáo

```powershell
# Cài thư viện ML (nếu chưa cài)
.\.venv\Scripts\python.exe -m pip install -r ml\requirements.txt

# 1. Sinh dataset hành vi (~24.000+ mẫu theo phiên)
.\.venv\Scripts\python.exe ml\generate_dataset.py --seed 42

# 2. Huấn luyện, đánh giá (5-Fold GroupKFold CV + Zero-Day) & xuất model + metrics.json + 4 biểu đồ PNG
.\.venv\Scripts\python.exe ml\train_models.py --seed 42

# 3. Chạy Ablation Study (so sánh 10 đặc trưng tĩnh vs 8 cửa sổ trượt 60s vs 18 Hybrid)
.\.venv\Scripts\python.exe ml\ablation_study.py --seed 42

# 4. Đo Benchmark hiệu năng P50/P95/P99 & throughput (khi EHR Core và AI Gateway đang chạy)
.\.venv\Scripts\python.exe ml\benchmark_gateway.py --ehr-url http://127.0.0.1:8001 --gateway-url http://127.0.0.1:8000 --requests 80

# 5. Tự động tổng hợp toàn bộ bảng số liệu báo cáo thực tập (docs/PHU_EXPERIMENT_SUMMARY.md)
.\.venv\Scripts\python.exe ml\generate_report_tables.py

# 6. Human-in-the-Loop Retrain: gộp mẫu thật đã gắn nhãn trong SOC DB (MySQL/SQLite) và hot-reload Gateway
.\.venv\Scripts\python.exe ml\train_models.py --seed 42 --include-soc-db --reload-gateway http://127.0.0.1:8000
```

### Đầu ra tự động
- `ml/models/aegis_ensemble.joblib` — Gói model Ensemble nạp trực tiếp vào AI Security Gateway (`ml-ensemble-iforest-rf`).
- `ml/reports/metrics.json` — Toàn bộ chỉ số Precision, Recall, F1-score, ROC-AUC, đánh giá **Zero-Day Unseen Attacks**, Confusion Matrix, Feature Importance (cung cấp qua `GET /gateway/ml-metrics`).
- `ml/reports/benchmark.json` — Số liệu benchmark P50/P95/P99 & Throughput (cung cấp qua `GET /gateway/benchmark`).
- 5 biểu đồ độ phân giải cao trong `ml/reports/` (Gateway phục vụ trực tiếp qua `GET /gateway/ml-charts/{chart_name}`): `confusion_matrix.png`, `roc_curves.png`, `feature_importance.png`, `model_comparison.png`, `latency_benchmark.png`.
