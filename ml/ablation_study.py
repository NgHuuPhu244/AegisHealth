#!/usr/bin/env python3
"""
AegisHealth — Nghiên cứu Loại trừ Đặc trưng (Ablation Study) bằng 5-Fold GroupKFold CV.

Chứng minh định lượng vai trò của từng nhóm đặc trưng:
1. Static Request Context Only (10 đặc trưng đơn lẻ trên từng request — tương đương kiểm tra ngữ cảnh tĩnh).
2. Sliding-Window Behavioral Only (8 đặc trưng chuỗi hành vi trong cửa sổ trượt 60 giây).
3. Full Hybrid Features (đầy đủ 18 đặc trưng kết hợp Ngữ cảnh + Cửa sổ trượt 60s).

Xuất:
- `ml/reports/ablation_study.json` (được Gateway phục vụ qua `GET /gateway/ablation`)
- `ml/reports/ablation_study.png` (biểu đồ so sánh Macro-F1, Insider F1 và Normal Recall)
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import matplotlib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, f1_score, recall_score
from sklearn.model_selection import GroupKFold

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from generate_dataset import DEFAULT_OUT as DEFAULT_DATASET_PATH, generate_dataset  # noqa: E402

ML_DIR = Path(__file__).resolve().parent
SCHEMA_PATH = ML_DIR / "feature_schema.json"
DEFAULT_REPORTS_DIR = ML_DIR / "reports"

STATIC_FEATURES = [
    "role_code",
    "http_method_write",
    "is_sensitive_endpoint",
    "is_admin_or_privileged_endpoint",
    "role_endpoint_mismatch",
    "owner_mismatch",
    "unassigned_patient_access",
    "cross_department_access",
    "off_shift_access",
    "suspicious_body_field_count",
]

WINDOW_FEATURES = [
    "req_count_60s",
    "unique_resource_ids_60s",
    "sequential_id_ratio_60s",
    "owner_mismatch_ratio_60s",
    "cross_dept_ratio_60s",
    "unassigned_ratio_60s",
    "error_4xx_ratio_60s",
    "avg_inter_request_ms_60s",
]


def _save_ablation_chart(variants: list[dict[str, Any]], out_path: Path) -> None:
    labels = [v["short_label"] for v in variants]
    macro_f1 = [v["macro_f1_mean"] * 100.0 for v in variants]
    insider_f1 = [v["per_class_f1"]["INSIDER_ABUSE"] * 100.0 for v in variants]
    bola_f1 = [v["per_class_f1"]["BOLA_IDOR"] * 100.0 for v in variants]

    x = np.arange(len(labels))
    w = 0.25
    fig, ax = plt.subplots(figsize=(8.6, 5.0))
    b1 = ax.bar(x - w, macro_f1, w, label="Macro-F1 tổng thể (%)", color="#0f766e")
    b2 = ax.bar(x, insider_f1, w, label="F1 Nội gián (INSIDER_ABUSE)", color="#dc2626")
    b3 = ax.bar(x + w, bola_f1, w, label="F1 BOLA/IDOR", color="#2563eb")

    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=9)
    ax.set_ylabel("F1-score (%)")
    ax.set_title("Ablation Study (5-Fold GroupKFold): So sánh nhóm đặc trưng AI", pad=12)
    min_val = min(macro_f1 + insider_f1 + bola_f1)
    ax.set_ylim(max(0, min_val - 12), 104.0)
    ax.grid(axis="y", linestyle="--", alpha=0.4)
    ax.legend(loc="lower right", framealpha=0.95)

    for bars in (b1, b2, b3):
        for bar in bars:
            h = bar.get_height()
            ax.text(bar.get_x() + bar.get_width() / 2, h + 0.5, f"{h:.1f}%", ha="center", va="bottom", fontsize=8)

    fig.tight_layout()
    fig.savefig(out_path, dpi=160)
    plt.close(fig)


def run_ablation_study(
    *,
    dataset_path: Path = DEFAULT_DATASET_PATH,
    reports_dir: Path = DEFAULT_REPORTS_DIR,
    seed: int = 42,
    n_splits: int = 5,
) -> dict[str, Any]:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    classes: list[str] = list(schema["classes"])

    if not dataset_path.exists():
        df = generate_dataset(seed=seed, scale=1.0)
        dataset_path.parent.mkdir(parents=True, exist_ok=True)
        df.to_csv(dataset_path, index=False)
    else:
        df = pd.read_csv(dataset_path)

    y_all = df["label"].to_numpy()
    groups = df["session_id"].to_numpy()
    gkf = GroupKFold(n_splits=n_splits)

    feature_sets = [
        ("static_only", "Chỉ ngữ cảnh tĩnh\n(10 đặc trưng)", STATIC_FEATURES),
        ("window_only", "Chỉ cửa sổ trượt 60s\n(8 đặc trưng)", WINDOW_FEATURES),
        ("full_hybrid_18", "Đầy đủ Hybrid\n(18 đặc trưng)", STATIC_FEATURES + WINDOW_FEATURES),
    ]

    variants: list[dict[str, Any]] = []
    for key, short_label, cols in feature_sets:
        x_sub = df[cols].to_numpy(dtype=np.float64)
        accs: list[float] = []
        macro_f1s: list[float] = []
        normal_recalls: list[float] = []
        per_class_f1_folds: dict[str, list[float]] = {c: [] for c in classes}

        for tr_idx, te_idx in gkf.split(x_sub, y_all, groups=groups):
            clf = RandomForestClassifier(
                n_estimators=120,
                max_depth=18,
                min_samples_leaf=2,
                class_weight="balanced_subsample",
                random_state=seed,
                n_jobs=-1,
            )
            clf.fit(x_sub[tr_idx], y_all[tr_idx])
            pred = clf.predict(x_sub[te_idx])
            accs.append(float(accuracy_score(y_all[te_idx], pred)))
            macro_f1s.append(float(f1_score(y_all[te_idx], pred, average="macro", zero_division=0)))
            f1_per_cls = f1_score(y_all[te_idx], pred, labels=classes, average=None, zero_division=0)
            for idx_c, cls_name in enumerate(classes):
                per_class_f1_folds[cls_name].append(float(f1_per_cls[idx_c]))
            rec_per_cls = recall_score(y_all[te_idx], pred, labels=classes, average=None, zero_division=0)
            normal_recalls.append(float(rec_per_cls[classes.index("NORMAL")]))

        variants.append(
            {
                "variant": key,
                "short_label": short_label,
                "feature_count": len(cols),
                "features": cols,
                "accuracy_mean": round(float(np.mean(accs)), 4),
                "accuracy_std": round(float(np.std(accs)), 4),
                "macro_f1_mean": round(float(np.mean(macro_f1s)), 4),
                "macro_f1_std": round(float(np.std(macro_f1s)), 4),
                "normal_recall_mean": round(float(np.mean(normal_recalls)), 4),
                "per_class_f1": {
                    cls_name: round(float(np.mean(vals)), 4) for cls_name, vals in per_class_f1_folds.items()
                },
            }
        )

    static_ins = variants[0]["per_class_f1"]["INSIDER_ABUSE"]
    full_ins = variants[2]["per_class_f1"]["INSIDER_ABUSE"]
    payload: dict[str, Any] = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "cv_strategy": f"{n_splits}-Fold GroupKFold(session_id)",
        "total_samples": int(len(df)),
        "total_sessions": int(df["session_id"].nunique()),
        "insider_f1_gain_over_static": round(full_ins - static_ins, 4),
        "variants": variants,
    }

    reports_dir.mkdir(parents=True, exist_ok=True)
    (reports_dir / "ablation_study.json").write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    _save_ablation_chart(variants, reports_dir / "ablation_study.png")
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Run 5-Fold GroupKFold Ablation Study for AegisHealth")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--splits", type=int, default=5)
    args = parser.parse_args()

    res = run_ablation_study(seed=args.seed, n_splits=args.splits)
    print("=== AEGISHEALTH ABLATION STUDY (5-FOLD GROUPKFOLD) ===")
    for v in res["variants"]:
        print(
            f"  {v['variant']:<16} ({v['feature_count']:>2} features): "
            f"Macro-F1={v['macro_f1_mean']:.4f} ± {v['macro_f1_std']:.4f} | "
            f"INSIDER-F1={v['per_class_f1']['INSIDER_ABUSE']:.4f} | "
            f"BOLA-F1={v['per_class_f1']['BOLA_IDOR']:.4f} | "
            f"NORMAL-Recall={v['normal_recall_mean']:.4f}"
        )
    print(f"  -> Mức tăng F1 trên lớp INSIDER_ABUSE khi thêm cửa sổ trượt 60s: +{res['insider_f1_gain_over_static'] * 100:.2f}%")
    print(f"  -> Đã lưu: {DEFAULT_REPORTS_DIR / 'ablation_study.json'} & ablation_study.png")


if __name__ == "__main__":
    main()
