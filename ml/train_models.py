#!/usr/bin/env python3
"""
AegisHealth — Pipeline Huấn luyện, Đánh giá & Xuất biểu đồ Mô hình AI/ML.

Kiến trúc AI Hybrid (100% offline scikit-learn):
1. IsolationForest (Unsupervised — train chỉ trên phiên NORMAL) phát hiện hành vi bất thường mới.
2. RandomForestClassifier (Supervised 5 lớp) phân loại chính xác:
   NORMAL | BOLA_IDOR | BFLA | BOPLA_MASS_ASSIGNMENT | INSIDER_ABUSE.
3. Đối chứng thực nghiệm với HistGradientBoostingClassifier & LogisticRegression
   bằng GroupShuffleSplit theo `session_id` để chống tuyệt đối data leakage.
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import matplotlib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, IsolationForest, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.model_selection import GroupKFold, GroupShuffleSplit
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler, label_binarize

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from generate_dataset import DEFAULT_OUT as DEFAULT_DATASET_PATH, generate_dataset  # noqa: E402

ML_DIR = Path(__file__).resolve().parent
SCHEMA_PATH = ML_DIR / "feature_schema.json"
DEFAULT_MODEL_OUT = ML_DIR / "models" / "aegis_ensemble.joblib"
DEFAULT_REPORTS_DIR = ML_DIR / "reports"


def _generate_zeroday_eval_samples(seed: int = 999) -> tuple[np.ndarray, list[str]]:
    """
    Sinh 2 kịch bản tấn công Zero-Day CHƯA TỪNG CÓ trong tập huấn luyện có giám sát:
    1. COMPROMISED_ADMIN_SCRAPE: Tài khoản ADMIN bị lộ JWT, cào tuần tự 8-20 hồ sơ tốc độ script (<250ms/req).
    2. API_ENDPOINT_FUZZING_BURST: Dò quét endpoint/ID gây tỷ lệ lỗi 4xx rất cao ở tốc độ tự động.
    """
    import random
    from generate_dataset import SessionWindow

    rng = random.Random(seed)
    rows: list[dict[str, float | int]] = []
    tags: list[str] = []

    # 1. Compromised Admin scraping (60 phiên)
    for _ in range(60):
        win = SessionWindow()
        ts = rng.uniform(0.0, 200.0)
        start_id = rng.randint(1, 25)
        n_scrape = rng.randint(10, 20)
        for idx in range(n_scrape):
            if idx > 0:
                ts += rng.uniform(0.04, 0.22)
            feat = win.record_and_extract(
                ts=ts, role="ADMIN", http_method_write=0, is_sensitive_endpoint=1,
                is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=0,
                unassigned_patient_access=0, cross_department_access=0, off_shift_access=0,
                suspicious_body_field_count=0, resource_id=start_id + idx, status_code=200,
            )
            if idx >= 5:
                rows.append(feat)
                tags.append("COMPROMISED_ADMIN_SCRAPE")

    # 2. Automated 4xx endpoint/ID fuzzing burst (60 phiên)
    for _ in range(60):
        win = SessionWindow()
        ts = rng.uniform(0.0, 200.0)
        role = rng.choice(["DOCTOR", "NURSE", "ADMIN"])
        n_fuzz = rng.randint(10, 18)
        for idx in range(n_fuzz):
            if idx > 0:
                ts += rng.uniform(0.03, 0.18)
            feat = win.record_and_extract(
                ts=ts, role=role, http_method_write=0, is_sensitive_endpoint=1,
                is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=0,
                unassigned_patient_access=0, cross_department_access=0, off_shift_access=1,
                suspicious_body_field_count=0, resource_id=100 + idx, status_code=404,
            )
            if idx >= 5:
                rows.append(feat)
                tags.append("API_ENDPOINT_FUZZING_BURST")

    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    feature_names = [f["name"] for f in schema["features"]]
    df_zd = pd.DataFrame(rows)
    return df_zd[feature_names].to_numpy(dtype=np.float64), tags


def _run_group_kfold_cv(
    x_all: np.ndarray,
    y_all: np.ndarray,
    groups: np.ndarray,
    classes: list[str],
    seed: int,
    n_splits: int = 5,
) -> dict[str, Any]:
    """Đánh giá ổn định mô hình bằng 5-Fold GroupKFold theo session_id (báo cáo mean ± std)."""
    gkf = GroupKFold(n_splits=n_splits)
    results: dict[str, Any] = {"n_splits": n_splits, "models": {}}

    builders = {
        "Random Forest": lambda: RandomForestClassifier(
            n_estimators=100,
            max_depth=18,
            min_samples_leaf=2,
            class_weight="balanced_subsample",
            random_state=seed,
            n_jobs=-1,
        ),
        "HistGradientBoosting": lambda: HistGradientBoostingClassifier(
            max_depth=10,
            learning_rate=0.08,
            max_iter=120,
            random_state=seed,
        ),
    }

    for model_name, make_clf in builders.items():
        accs: list[float] = []
        macro_f1s: list[float] = []
        weighted_f1s: list[float] = []
        aucs: list[float] = []
        for tr_idx, te_idx in gkf.split(x_all, y_all, groups=groups):
            clf = make_clf()
            clf.fit(x_all[tr_idx], y_all[tr_idx])
            pred = clf.predict(x_all[te_idx])
            proba = clf.predict_proba(x_all[te_idx])
            clf_classes = list(clf.classes_)
            order_idx = [clf_classes.index(c) for c in classes]
            proba_ordered = proba[:, order_idx]
            y_bin = label_binarize(y_all[te_idx], classes=classes)

            accs.append(float(accuracy_score(y_all[te_idx], pred)))
            macro_f1s.append(float(f1_score(y_all[te_idx], pred, average="macro", zero_division=0)))
            weighted_f1s.append(float(f1_score(y_all[te_idx], pred, average="weighted", zero_division=0)))
            aucs.append(float(roc_auc_score(y_bin, proba_ordered, average="macro", multi_class="ovr")))

        results["models"][model_name] = {
            "accuracy_mean": round(float(np.mean(accs)), 4),
            "accuracy_std": round(float(np.std(accs)), 4),
            "macro_f1_mean": round(float(np.mean(macro_f1s)), 4),
            "macro_f1_std": round(float(np.std(macro_f1s)), 4),
            "weighted_f1_mean": round(float(np.mean(weighted_f1s)), 4),
            "weighted_f1_std": round(float(np.std(weighted_f1s)), 4),
            "roc_auc_mean": round(float(np.mean(aucs)), 4),
            "roc_auc_std": round(float(np.std(aucs)), 4),
        }
    return results


def _calibrate_iforest_scores(iforest: IsolationForest, x_normal_train: np.ndarray) -> tuple[float, float]:
    """Lưu phân vị 2% và 95% của decision_function trên tập NORMAL để quy đổi điểm anomaly về [0, 100]."""
    raw = iforest.decision_function(x_normal_train)
    low_q = float(np.percentile(raw, 2))
    high_q = float(np.percentile(raw, 95))
    if high_q <= low_q:
        high_q = low_q + 0.2
    return low_q, high_q


def iforest_to_anomaly_score(raw_scores: np.ndarray, low_q: float, high_q: float) -> np.ndarray:
    """Chuyển đổi decision_function (càng âm càng bất thường) sang thang [0, 100]."""
    # raw >= high_q -> ~0; raw <= low_q -> ~100
    norm = (high_q - raw_scores) / max(1e-6, (high_q - low_q))
    return np.clip(norm * 100.0, 0.0, 100.0)


def _save_confusion_matrix_plot(cm: np.ndarray, classes: list[str], out_path: Path) -> None:
    fig, ax = plt.subplots(figsize=(7.5, 6))
    im = ax.imshow(cm, interpolation="nearest", cmap="Blues")
    fig.colorbar(im, ax=ax, fraction=0.046, pad=0.04)

    short_labels = [c.replace("BOPLA_MASS_ASSIGNMENT", "BOPLA") for c in classes]
    ax.set(
        xticks=np.arange(len(classes)),
        yticks=np.arange(len(classes)),
        xticklabels=short_labels,
        yticklabels=short_labels,
        ylabel="Nhãn thực tế (True Label)",
        xlabel="Nhãn dự đoán (Predicted Label)",
        title="Ma trận nhầm lẫn — AegisHealth Random Forest (Group Split)",
    )
    plt.setp(ax.get_xticklabels(), rotation=25, ha="right", rotation_mode="anchor")

    thresh = cm.max() / 2.0
    for i in range(cm.shape[0]):
        for j in range(cm.shape[1]):
            ax.text(
                j,
                i,
                f"{cm[i, j]:,}",
                ha="center",
                va="center",
                color="white" if cm[i, j] > thresh else "#0f172a",
                fontsize=9,
                fontweight="bold",
            )
    fig.tight_layout()
    fig.savefig(out_path, dpi=160)
    plt.close(fig)


def _save_feature_importance_plot(importances: list[dict[str, Any]], out_path: Path) -> None:
    top = importances[:12][::-1]
    names = [item["feature"] for item in top]
    vals = [item["importance"] * 100.0 for item in top]

    fig, ax = plt.subplots(figsize=(8.2, 5.2))
    bars = ax.barh(names, vals, color="#0f766e", edgecolor="#115e59")
    ax.set_xlabel("Mức độ đóng góp (%)")
    ax.set_title("Top 12 đặc trưng hành vi quan trọng nhất — Random Forest")
    ax.grid(axis="x", linestyle="--", alpha=0.4)
    for bar, val in zip(bars, vals):
        ax.text(val + 0.3, bar.get_y() + bar.get_height() / 2, f"{val:.1f}%", va="center", fontsize=8.5)
    ax.set_xlim(0, max(vals) * 1.18)
    fig.tight_layout()
    fig.savefig(out_path, dpi=160)
    plt.close(fig)


def _save_roc_curves_plot(y_test: np.ndarray, y_proba: np.ndarray, classes: list[str], out_path: Path) -> None:
    y_bin = label_binarize(y_test, classes=classes)
    fig, ax = plt.subplots(figsize=(7.5, 5.6))
    colors = ["#0f766e", "#dc2626", "#d97706", "#2563eb", "#7c3aed"]
    for idx, cls_name in enumerate(classes):
        fpr, tpr, _ = roc_curve(y_bin[:, idx], y_proba[:, idx])
        auc_val = roc_auc_score(y_bin[:, idx], y_proba[:, idx])
        short = cls_name.replace("BOPLA_MASS_ASSIGNMENT", "BOPLA")
        ax.plot(fpr, tpr, lw=2.0, color=colors[idx % len(colors)], label=f"{short} (AUC = {auc_val:.4f})")
    ax.plot([0, 1], [0, 1], "k--", lw=1.0, alpha=0.5)
    ax.set_xlabel("False Positive Rate")
    ax.set_ylabel("True Positive Rate")
    ax.set_title("Đường cong ROC đa lớp (One-vs-Rest) — AegisHealth")
    ax.legend(loc="lower right", fontsize=8.5)
    ax.grid(alpha=0.3)
    fig.tight_layout()
    fig.savefig(out_path, dpi=160)
    plt.close(fig)


def _save_model_comparison_plot(comparison: list[dict[str, Any]], out_path: Path) -> None:
    names = [m["model"] for m in comparison]
    macro_f1 = [m["macro_f1"] * 100.0 for m in comparison]
    weighted_f1 = [m["weighted_f1"] * 100.0 for m in comparison]

    x = np.arange(len(names))
    w = 0.34
    fig, ax = plt.subplots(figsize=(7.5, 4.6))
    b1 = ax.bar(x - w / 2, macro_f1, w, label="Macro F1 (%)", color="#0f766e")
    b2 = ax.bar(x + w / 2, weighted_f1, w, label="Weighted F1 (%)", color="#334155")
    ax.set_xticks(x)
    ax.set_xticklabels(names)
    ax.set_ylim(max(0, min(macro_f1) - 5), 102.2)
    ax.set_ylabel("Điểm số (%)")
    ax.set_title("So sánh hiệu năng mô hình phân loại tấn công phân quyền API", pad=12)
    ax.legend(loc="lower right", framealpha=0.95)
    ax.grid(axis="y", linestyle="--", alpha=0.4)
    for bars in (b1, b2):
        for bar in bars:
            h = bar.get_height()
            ax.text(bar.get_x() + bar.get_width() / 2, h + 0.25, f"{h:.2f}%", ha="center", va="bottom", fontsize=8.5)
    fig.tight_layout()
    fig.savefig(out_path, dpi=160)
    plt.close(fig)


def _load_soc_feedback_rows(
    feature_names: list[str],
    valid_classes: list[str],
    soc_database_url: str | None = None,
    feedback_repeat: int = 3,
) -> pd.DataFrame:
    """Đọc các sự kiện thật đã được chuyên viên SOC gắn nhãn từ DB (MySQL Laragon / SQLite) để huấn luyện lại."""
    import os
    from dotenv import load_dotenv
    from sqlalchemy import create_engine, inspect, text

    project_root = ML_DIR.parent
    load_dotenv(project_root / ".env", override=False)

    db_url = soc_database_url or os.getenv("SOC_DATABASE_URL", "").strip()
    if not db_url:
        soc_path = Path(os.getenv("SOC_DB_PATH", "services/ai-gateway/security_soc.db"))
        if not soc_path.is_absolute():
            soc_path = (project_root / soc_path).resolve()
        if not soc_path.exists():
            return pd.DataFrame()
        db_url = f"sqlite:///{soc_path.as_posix()}"

    connect_args = {"charset": "utf8mb4"} if db_url.lower().startswith("mysql") else {}
    engine = create_engine(db_url, connect_args=connect_args)
    try:
        insp = inspect(engine)
        if not insp.has_table("security_events"):
            return pd.DataFrame()
        cols = {c["name"] for c in insp.get_columns("security_events")}
        if "analyst_label" not in cols:
            return pd.DataFrame()
        with engine.connect() as conn:
            res = conn.execute(
                text(
                    "SELECT id, client_ip, user_id, analyst_label, features_json "
                    "FROM security_events WHERE analyst_label IS NOT NULL"
                )
            ).fetchall()
    finally:
        engine.dispose()

    valid_set = set(valid_classes)
    rows: list[dict[str, Any]] = []
    for row_id, client_ip, user_id, analyst_label, features_json in res:
        if analyst_label not in valid_set or not features_json:
            continue
        try:
            feats = json.loads(features_json)
        except Exception:
            continue
        if not isinstance(feats, dict) or not all(f in feats for f in feature_names):
            continue
        base_row = {
            "session_id": f"SOC_FEEDBACK_{user_id or client_ip}_{row_id}",
            "scenario": "soc_analyst_feedback",
            "label": analyst_label,
            **{f: feats[f] for f in feature_names},
        }
        for _ in range(max(1, feedback_repeat)):
            rows.append(dict(base_row))

    return pd.DataFrame(rows) if rows else pd.DataFrame()


def train_and_evaluate(
    *,
    dataset_path: Path = DEFAULT_DATASET_PATH,
    model_out: Path = DEFAULT_MODEL_OUT,
    reports_dir: Path = DEFAULT_REPORTS_DIR,
    seed: int = 42,
    scale: float = 1.0,
    regenerate_dataset: bool = False,
    include_soc_db: bool = False,
    soc_database_url: str | None = None,
    run_cv: bool = True,
) -> dict[str, Any]:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    feature_names: list[str] = [f["name"] for f in schema["features"]]
    classes: list[str] = list(schema["classes"])

    if regenerate_dataset or not dataset_path.exists():
        df = generate_dataset(seed=seed, scale=scale)
        dataset_path.parent.mkdir(parents=True, exist_ok=True)
        df.to_csv(dataset_path, index=False)
    else:
        df = pd.read_csv(dataset_path)

    feedback_merged = 0
    if include_soc_db:
        fb_df = _load_soc_feedback_rows(feature_names, classes, soc_database_url=soc_database_url)
        if not fb_df.empty:
            feedback_merged = int(len(fb_df))
            df = pd.concat([df, fb_df[df.columns]], ignore_index=True)

    x_all = df[feature_names].to_numpy(dtype=np.float64)
    y_all = df["label"].to_numpy()
    groups = df["session_id"].to_numpy()

    # Chia train/test theo phiên (GroupShuffleSplit) để chống tuyệt đối Data Leakage
    splitter = GroupShuffleSplit(n_splits=1, test_size=0.2, random_state=seed)
    train_idx, test_idx = next(splitter.split(x_all, y_all, groups=groups))

    x_train, y_train = x_all[train_idx], y_all[train_idx]
    x_test, y_test = x_all[test_idx], y_all[test_idx]

    # 1. Huấn luyện tầng Unsupervised: Isolation Forest chỉ trên lưu lượng NORMAL
    x_train_normal = x_train[y_train == "NORMAL"]
    iforest = IsolationForest(
        n_estimators=150,
        contamination=0.04,
        max_samples="auto",
        random_state=seed,
        n_jobs=-1,
    )
    iforest.fit(x_train_normal)
    if_low_q, if_high_q = _calibrate_iforest_scores(iforest, x_train_normal)

    # Đánh giá Isolation Forest trên bài toán nhị phân Normal (0) vs Attack (1)
    y_test_binary = (y_test != "NORMAL").astype(int)
    if_test_anomaly = iforest_to_anomaly_score(iforest.decision_function(x_test), if_low_q, if_high_q)
    iforest_roc_auc = float(roc_auc_score(y_test_binary, if_test_anomaly))

    # Đánh giá Zero-Day (2 kịch bản tấn công mới chưa từng có trong tập train!)
    x_zd, zd_tags = _generate_zeroday_eval_samples(seed=seed + 100)
    x_test_normal = x_test[y_test == "NORMAL"]
    if_normal_scores = iforest_to_anomaly_score(iforest.decision_function(x_test_normal), if_low_q, if_high_q)
    if_zd_scores = iforest_to_anomaly_score(iforest.decision_function(x_zd), if_low_q, if_high_q)
    zd_y = np.concatenate([np.zeros(len(if_normal_scores), dtype=int), np.ones(len(if_zd_scores), dtype=int)])
    zd_scores_all = np.concatenate([if_normal_scores, if_zd_scores])
    zd_roc_auc = float(roc_auc_score(zd_y, zd_scores_all))
    zd_threshold = 78.0
    zd_detection_rate = float(np.mean(if_zd_scores >= zd_threshold))
    zd_false_positive_rate = float(np.mean(if_normal_scores >= zd_threshold))
    zd_by_scenario: dict[str, dict[str, float | int]] = {}
    zd_tags_arr = np.asarray(zd_tags)
    for sc in ("COMPROMISED_ADMIN_SCRAPE", "API_ENDPOINT_FUZZING_BURST"):
        mask = zd_tags_arr == sc
        sc_scores = if_zd_scores[mask]
        zd_by_scenario[sc] = {
            "samples": int(np.sum(mask)),
            "avg_anomaly_score": round(float(np.mean(sc_scores)), 2),
            "detection_rate_at_78": round(float(np.mean(sc_scores >= zd_threshold)), 4),
        }

    # 2. Huấn luyện mô hình chính Supervised: Random Forest
    rf_model = RandomForestClassifier(
        n_estimators=160,
        max_depth=18,
        min_samples_leaf=2,
        class_weight="balanced_subsample",
        random_state=seed,
        n_jobs=-1,
    )
    rf_model.fit(x_train, y_train)

    # 3. Đối chứng thực nghiệm với HistGradientBoosting & LogisticRegression
    hgb_model = HistGradientBoostingClassifier(max_depth=10, learning_rate=0.08, max_iter=150, random_state=seed)
    hgb_model.fit(x_train, y_train)

    lr_model = Pipeline(
        [
            ("scaler", StandardScaler()),
            ("clf", LogisticRegression(max_iter=600, class_weight="balanced")),
        ]
    )
    lr_model.fit(x_train, y_train)

    comparison: list[dict[str, Any]] = []
    for model_name, clf in [
        ("Random Forest", rf_model),
        ("HistGradientBoosting", hgb_model),
        ("Logistic Regression", lr_model),
    ]:
        pred = clf.predict(x_test)
        proba = clf.predict_proba(x_test)
        clf_classes = list(clf.classes_)
        # Sắp xếp cột xác suất theo thứ tự `classes` chuẩn
        order_idx = [clf_classes.index(c) for c in classes]
        proba_ordered = proba[:, order_idx]
        y_bin = label_binarize(y_test, classes=classes)
        roc_macro = float(roc_auc_score(y_bin, proba_ordered, average="macro", multi_class="ovr"))
        comparison.append(
            {
                "model": model_name,
                "accuracy": round(float(accuracy_score(y_test, pred)), 4),
                "macro_precision": round(float(precision_score(y_test, pred, average="macro", zero_division=0)), 4),
                "macro_recall": round(float(recall_score(y_test, pred, average="macro", zero_division=0)), 4),
                "macro_f1": round(float(f1_score(y_test, pred, average="macro", zero_division=0)), 4),
                "weighted_f1": round(float(f1_score(y_test, pred, average="weighted", zero_division=0)), 4),
                "roc_auc_ovr_macro": round(roc_macro, 4),
            }
        )

    # Báo cáo chi tiết của mô hình chính (Random Forest)
    rf_pred = rf_model.predict(x_test)
    rf_proba_raw = rf_model.predict_proba(x_test)
    rf_classes = list(rf_model.classes_)
    rf_order = [rf_classes.index(c) for c in classes]
    rf_proba = rf_proba_raw[:, rf_order]

    report_dict = classification_report(y_test, rf_pred, labels=classes, output_dict=True, zero_division=0)
    per_class_metrics = {
        cls: {
            "precision": round(float(report_dict[cls]["precision"]), 4),
            "recall": round(float(report_dict[cls]["recall"]), 4),
            "f1_score": round(float(report_dict[cls]["f1-score"]), 4),
            "support": int(report_dict[cls]["support"]),
        }
        for cls in classes
    }

    cm = confusion_matrix(y_test, rf_pred, labels=classes)

    feat_importances = sorted(
        [
            {"feature": fname, "importance": round(float(imp), 5)}
            for fname, imp in zip(feature_names, rf_model.feature_importances_)
        ],
        key=lambda item: item["importance"],
        reverse=True,
    )

    # Thống kê nền tập NORMAL phục vụ giải thích đóng góp đặc trưng (Explainable AI) lúc inference
    normal_mean = np.mean(x_train_normal, axis=0)
    normal_std = np.std(x_train_normal, axis=0)
    normal_std = np.where(normal_std < 1e-4, 1.0, normal_std)

    cv_summary = _run_group_kfold_cv(x_all, y_all, groups, classes, seed=seed, n_splits=5) if run_cv else None

    trained_at = datetime.now(timezone.utc).isoformat()
    metrics_payload: dict[str, Any] = {
        "version": "2.1.0",
        "trained_at": trained_at,
        "engine_name": "ml-ensemble-iforest-rf",
        "split_strategy": "GroupShuffleSplit(session_id, test_size=0.20) + 5-Fold GroupKFold CV",
        "dataset": {
            "total_samples": int(len(df)),
            "train_samples": int(len(train_idx)),
            "test_samples": int(len(test_idx)),
            "total_sessions": int(df["session_id"].nunique()),
            "train_sessions": int(pd.Series(groups[train_idx]).nunique()),
            "test_sessions": int(pd.Series(groups[test_idx]).nunique()),
            "feedback_samples_merged": feedback_merged,
            "class_distribution": {k: int(v) for k, v in df["label"].value_counts().items()},
        },
        "primary_model": comparison[0],
        "cross_validation_5fold": cv_summary,
        "isolation_forest_binary_roc_auc": round(iforest_roc_auc, 4),
        "zero_day_evaluation": {
            "threshold": zd_threshold,
            "roc_auc": round(zd_roc_auc, 4),
            "detection_rate": round(zd_detection_rate, 4),
            "normal_false_positive_rate": round(zd_false_positive_rate, 4),
            "by_scenario": zd_by_scenario,
        },
        "model_comparison": comparison,
        "per_class_metrics": per_class_metrics,
        "classes": classes,
        "confusion_matrix": cm.tolist(),
        "feature_importances": feat_importances,
    }

    # Tối ưu tốc độ inference đơn lẻ (1 request/lần) bằng cách đặt n_jobs=1 trước khi đóng gói
    rf_model.n_jobs = 1
    iforest.n_jobs = 1

    # Lưu gói model Ensemble (.joblib)
    model_out.parent.mkdir(parents=True, exist_ok=True)
    bundle = {
        "version": "2.0.0",
        "trained_at": trained_at,
        "feature_names": feature_names,
        "classes": classes,
        "rf_model": rf_model,
        "rf_class_order": rf_order,
        "iforest_model": iforest,
        "iforest_low_q": if_low_q,
        "iforest_high_q": if_high_q,
        "normal_mean": normal_mean.tolist(),
        "normal_std": normal_std.tolist(),
        "feature_importances": {item["feature"]: item["importance"] for item in feat_importances},
    }
    joblib.dump(bundle, model_out, compress=3)

    # Lưu báo cáo JSON & 4 biểu đồ PNG cho báo cáo thực tập
    reports_dir.mkdir(parents=True, exist_ok=True)
    metrics_path = reports_dir / "metrics.json"
    metrics_path.write_text(json.dumps(metrics_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    _save_confusion_matrix_plot(cm, classes, reports_dir / "confusion_matrix.png")
    _save_feature_importance_plot(feat_importances, reports_dir / "feature_importance.png")
    _save_roc_curves_plot(y_test, rf_proba, classes, reports_dir / "roc_curves.png")
    _save_model_comparison_plot(comparison, reports_dir / "model_comparison.png")

    return metrics_payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Train AegisHealth Isolation Forest + Random Forest Ensemble")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--scale", type=float, default=1.0)
    parser.add_argument("--regenerate", action="store_true", help="Sinh lại dataset trước khi train")
    parser.add_argument(
        "--include-soc-db",
        action="store_true",
        help="Gộp thêm các mẫu thật đã được chuyên viên SOC gán nhãn trong DB (MySQL/SQLite)",
    )
    parser.add_argument(
        "--reload-gateway",
        default="",
        help="URL Gateway để tự động gọi POST /gateway/reload-model sau khi huấn luyện xong (vd: http://127.0.0.1:8000)",
    )
    args = parser.parse_args()

    metrics = train_and_evaluate(
        seed=args.seed,
        scale=args.scale,
        regenerate_dataset=args.regenerate,
        include_soc_db=args.include_soc_db,
    )
    pm = metrics["primary_model"]
    print("=== HUẤN LUYỆN AEGISHEALTH ML ENSEMBLE HOÀN TẤT ===")
    print(f"Dataset: {metrics['dataset']['total_samples']:,} mẫu | {metrics['dataset']['total_sessions']:,} phiên (Group Split)")
    print(
        f"Random Forest (Test): Accuracy={pm['accuracy']:.4f} | Macro-F1={pm['macro_f1']:.4f} | "
        f"Weighted-F1={pm['weighted_f1']:.4f} | ROC-AUC={pm['roc_auc_ovr_macro']:.4f}"
    )
    print(f"Isolation Forest (Unsupervised Normal-vs-Attack ROC-AUC): {metrics['isolation_forest_binary_roc_auc']:.4f}")
    zd = metrics["zero_day_evaluation"]
    print(
        f"Zero-Day Unseen Attacks (Isolation Forest): ROC-AUC={zd['roc_auc']:.4f} | "
        f"DetectionRate={zd['detection_rate'] * 100:.1f}% | Normal-FPR={zd['normal_false_positive_rate'] * 100:.2f}%"
    )
    cv = metrics.get("cross_validation_5fold")
    if cv and "models" in cv:
        rf_cv = cv["models"].get("Random Forest", {})
        print(
            f"5-Fold GroupKFold CV (Random Forest): Macro-F1={rf_cv.get('macro_f1_mean', 0):.4f} "
            f"± {rf_cv.get('macro_f1_std', 0):.4f} | Acc={rf_cv.get('accuracy_mean', 0):.4f} ± {rf_cv.get('accuracy_std', 0):.4f}"
        )
    print("\nKết quả từng lớp:")
    for cls_name, vals in metrics["per_class_metrics"].items():
        print(
            f"  - {cls_name:<22}: P={vals['precision']:.4f} | R={vals['recall']:.4f} | "
            f"F1={vals['f1_score']:.4f} (n={vals['support']})"
        )
    print(f"\nĐã lưu model tại:   {DEFAULT_MODEL_OUT}")
    print(f"Đã lưu metrics tại: {DEFAULT_REPORTS_DIR / 'metrics.json'}")
    print(f"Đã lưu 4 biểu đồ PNG trong: {DEFAULT_REPORTS_DIR}")
    if args.reload_gateway:
        import httpx

        url = f"{args.reload_gateway.rstrip('/')}/gateway/reload-model"
        try:
            r = httpx.post(url, timeout=5.0)
            print(f"Hot-reload Gateway ({url}): HTTP {r.status_code} -> {r.text}")
        except Exception as exc:
            print(f"Không gọi được reload-model ({url}): {exc}")


if __name__ == "__main__":
    main()
