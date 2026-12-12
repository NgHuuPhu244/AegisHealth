# AegisHealth — Pipeline Nghiên cứu & Huấn luyện AI/ML (`ml/`)

Thư mục này thuộc phạm vi phụ trách của **Thành viên 2 (AI Gateway & ML)**.

## Kiến trúc AI Hybrid (Chạy 100% offline trên máy)
1. **Sliding-Window Feature Extractor (18 đặc trưng chuẩn hóa):** Định nghĩa chính thức trong `feature_schema.json`, dùng đồng nhất giữa lúc huấn luyện (`ml/`) và lúc suy luận thời gian thực (`services/ai-gateway/app/window_tracker.py`).
2. **Tầng Unsupervised (`IsolationForest`):** Huấn luyện chỉ trên lưu lượng hành vi bệnh viện bình thường để phát hiện bất thường mới chưa từng xuất hiện trong tập nhãn (zero-day anomaly).
3. **Tầng Supervised (`RandomForestClassifier` / `HistGradientBoostingClassifier`):** Phân loại chính xác 5 lớp:
   - `NORMAL`
   - `BOLA_IDOR`
   - `BFLA`
   - `BOPLA_MASS_ASSIGNMENT`
   - `INSIDER_ABUSE`
4. **Nguyên tắc đánh giá chống Data Leakage:** Chia train/test theo `GroupShuffleSplit` trên `session_id` / `user_id` để đảm bảo cửa sổ trượt của cùng một phiên không nằm đồng thời ở cả tập train và tập test.

## Kế hoạch Chặng 2 (sẽ triển khai tiếp trên nhánh `feat/ai-gateway`)
- `generate_dataset.py`: Sinh 20.000+ request từ hàng trăm phiên hành vi bình thường (có nhiễu hội chẩn tự nhiên) + 4 lớp tấn công (cả burst nhanh lẫn low-and-slow).
- `train_models.py`: Huấn luyện, lưu model `.joblib`, xuất `metrics.json` (Precision, Recall, F1-score, ROC-AUC) và biểu đồ `confusion_matrix.png`, `feature_importance.png`.
- Nạp model `.joblib` vào `services/ai-gateway/app/detector.py` (tự động fallback về Baseline Context Engine nếu chưa có file model).
