#!/usr/bin/env python3
"""
AegisHealth — Công cụ đo Benchmark hiệu năng & độ trễ AI Security Gateway (P50 / P95 / P99 & Throughput).

So sánh trực tiếp 4 đường đo thực tế:
1. Gọi thẳng EHR Core (không có AI Gateway — baseline).
2. Đi qua AI Security Gateway (lưu lượng NORMAL — ALLOW, gồm ML Ensemble + ghi log DB + forward EHR).
3. Đi qua AI Security Gateway (lưu lượng ATTACK — BLOCK inline trước khi chạm EHR).
4. Chi phí suy luận thuần của mô hình AI Ensemble (Isolation Forest + Random Forest) tách khỏi mạng/DB.

Xuất kết quả:
- `ml/reports/benchmark.json` (được Gateway phục vụ qua `GET /gateway/benchmark`)
- `ml/reports/latency_benchmark.png` (biểu đồ P50 / P95 / P99 đưa trực tiếp vào báo cáo thực tập)
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
import matplotlib
import numpy as np

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[1]
ML_DIR = REPO_ROOT / "ml"
GW_DIR = REPO_ROOT / "services" / "ai-gateway"
EHR_DIR = REPO_ROOT / "services" / "ehr-core"
for p in (str(GW_DIR), str(EHR_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from gateway_app.detector import HybridRiskEngine  # noqa: E402

DEFAULT_REPORTS_DIR = ML_DIR / "reports"
DEFAULT_MODEL_PATH = ML_DIR / "models" / "aegis_ensemble.joblib"


def _summarize_ms(samples_ms: list[float], elapsed_sec: float) -> dict[str, float | int]:
    arr = np.asarray(samples_ms, dtype=np.float64)
    return {
        "requests": int(len(arr)),
        "min_ms": round(float(np.min(arr)), 2),
        "mean_ms": round(float(np.mean(arr)), 2),
        "p50_ms": round(float(np.percentile(arr, 50)), 2),
        "p95_ms": round(float(np.percentile(arr, 95)), 2),
        "p99_ms": round(float(np.percentile(arr, 99)), 2),
        "max_ms": round(float(np.max(arr)), 2),
        "throughput_rps": round(float(len(arr) / max(elapsed_sec, 1e-6)), 1),
    }


def _benchmark_pure_ml(model_path: Path, iterations: int = 300) -> dict[str, Any]:
    engine = HybridRiskEngine(ml_model_path=str(model_path))
    sample_features = {
        "role_code": 3,
        "http_method_write": 0,
        "is_sensitive_endpoint": 1,
        "is_admin_or_privileged_endpoint": 0,
        "role_endpoint_mismatch": 0,
        "owner_mismatch": 0,
        "unassigned_patient_access": 1,
        "cross_department_access": 1,
        "off_shift_access": 1,
        "suspicious_body_field_count": 0,
        "req_count_60s": 7,
        "unique_resource_ids_60s": 6,
        "sequential_id_ratio_60s": 0.8,
        "owner_mismatch_ratio_60s": 0.0,
        "cross_dept_ratio_60s": 0.85,
        "unassigned_ratio_60s": 0.85,
        "error_4xx_ratio_60s": 0.0,
        "avg_inter_request_ms_60s": 280.0,
    }
    # Warm-up
    for _ in range(10):
        engine.evaluate(features=sample_features, role="DOCTOR", path="/api/v1/records/8")

    latencies: list[float] = []
    t_start = time.perf_counter()
    for _ in range(iterations):
        t0 = time.perf_counter()
        engine.evaluate(features=sample_features, role="DOCTOR", path="/api/v1/records/8")
        latencies.append((time.perf_counter() - t0) * 1000.0)
    total_sec = time.perf_counter() - t_start
    return {
        "model_engine": engine.model_engine,
        **_summarize_ms(latencies, total_sec),
    }


def _save_latency_chart(results: dict[str, Any], out_path: Path) -> None:
    labels = [
        "Gọi thẳng\nEHR Core",
        "AI Gateway\n(Normal ALLOW)",
        "AI Gateway\n(Attack BLOCK)",
        "Suy luận thuần\nML Ensemble",
    ]
    keys = ["direct_ehr", "gateway_normal_allow", "gateway_attack_block", "pure_ml_inference"]
    p50 = [results[k]["p50_ms"] for k in keys]
    p95 = [results[k]["p95_ms"] for k in keys]
    p99 = [results[k]["p99_ms"] for k in keys]

    x = np.arange(len(labels))
    w = 0.25
    fig, ax = plt.subplots(figsize=(8.6, 5.0))
    b1 = ax.bar(x - w, p50, w, label="P50 (Trung vị)", color="#0f766e")
    b2 = ax.bar(x, p95, w, label="P95", color="#d97706")
    b3 = ax.bar(x + w, p99, w, label="P99", color="#dc2626")

    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=9)
    ax.set_ylabel("Độ trễ (ms)")
    ax.set_title("Benchmark độ trễ P50 / P95 / P99 — AegisHealth AI Security Gateway", pad=12)
    ax.grid(axis="y", linestyle="--", alpha=0.4)
    top_val = max(p99) if p99 else 10.0
    ax.set_ylim(0, top_val * 1.25)
    ax.legend(loc="upper right", framealpha=0.95)

    for bars in (b1, b2, b3):
        for bar in bars:
            h = bar.get_height()
            ax.text(bar.get_x() + bar.get_width() / 2, h + top_val * 0.015, f"{h:.1f}", ha="center", va="bottom", fontsize=7.5)

    fig.tight_layout()
    fig.savefig(out_path, dpi=160)
    plt.close(fig)


def run_live_benchmark(
    *,
    ehr_url: str,
    gateway_url: str,
    requests_per_suite: int = 80,
    model_path: Path = DEFAULT_MODEL_PATH,
    reports_dir: Path = DEFAULT_REPORTS_DIR,
) -> dict[str, Any]:
    with httpx.Client(base_url=ehr_url.rstrip("/"), timeout=10.0) as ehr_client, httpx.Client(
        base_url=gateway_url.rstrip("/"), timeout=10.0
    ) as gw_client:
        health = gw_client.get("/gateway/health").json()
        # Lưu policy ban đầu để khôi phục sau khi đo xong
        orig_policy = gw_client.get("/gateway/policy").json()

        # Đăng nhập bệnh nhân xem đúng hồ sơ của mình (normal 24/7 không phụ thuộc ca trực) & điều dưỡng (attack BFLA)
        normal_token = ehr_client.post(
            "/api/v1/auth/login", json={"email": "bn.an@aegishealth.vn", "password": "Aegis@123"}
        ).json()["access_token"]
        nurse_token = ehr_client.post(
            "/api/v1/auth/login", json={"email": "dd.hoa@aegishealth.vn", "password": "Aegis@123"}
        ).json()["access_token"]

        doc_headers = {"Authorization": f"Bearer {normal_token}"}
        nurse_headers = {"Authorization": f"Bearer {nurse_token}"}

        # Đặt ENFORCE và nâng auto_revoke_threshold tạm lên 99.5 để đo chính xác N request BLOCK (không bị 401 revoke giữa chừng)
        gw_client.patch(
            "/gateway/policy",
            json={"mode": "ENFORCE", "block_threshold": 75.0, "auto_revoke_threshold": 99.5},
        )

        # Warm-up
        for _ in range(5):
            ehr_client.get("/api/v1/records/1", headers=doc_headers)
            gw_client.get("/api/v1/records/1", headers=doc_headers)

        # 1. Direct EHR Core
        direct_ms: list[float] = []
        t_start = time.perf_counter()
        for _ in range(requests_per_suite):
            t0 = time.perf_counter()
            r = ehr_client.get("/api/v1/records/1", headers=doc_headers)
            assert r.status_code == 200
            direct_ms.append((time.perf_counter() - t0) * 1000.0)
        direct_summary = _summarize_ms(direct_ms, time.perf_counter() - t_start)

        # 2. Gateway Normal ALLOW
        normal_ms: list[float] = []
        t_start = time.perf_counter()
        for _ in range(requests_per_suite):
            t0 = time.perf_counter()
            r = gw_client.get("/api/v1/records/1", headers=doc_headers)
            assert r.status_code == 200
            normal_ms.append((time.perf_counter() - t0) * 1000.0)
        normal_summary = _summarize_ms(normal_ms, time.perf_counter() - t_start)

        # 3. Gateway Attack BLOCK inline (BFLA Admin Export bởi NURSE)
        block_ms: list[float] = []
        t_start = time.perf_counter()
        for _ in range(requests_per_suite):
            t0 = time.perf_counter()
            r = gw_client.get("/api/v1/admin/export-records", headers=nurse_headers)
            assert r.status_code == 403
            block_ms.append((time.perf_counter() - t0) * 1000.0)
        block_summary = _summarize_ms(block_ms, time.perf_counter() - t_start)

        # Khôi phục policy gốc
        gw_client.patch("/gateway/policy", json=orig_policy)

    # 4. Pure ML Inference
    pure_ml_summary = _benchmark_pure_ml(model_path=model_path, iterations=max(200, requests_per_suite * 2))

    overhead_p50 = round(float(normal_summary["p50_ms"]) - float(direct_summary["p50_ms"]), 2)
    payload: dict[str, Any] = {
        "benchmarked_at": datetime.now(timezone.utc).isoformat(),
        "environment": {
            "ehr_url": ehr_url,
            "gateway_url": gateway_url,
            "model_engine": health.get("model_engine"),
            "ehr_db_backend": (health.get("ehr_info") or {}).get("database_backend"),
            "soc_db_backend": health.get("database_backend"),
        },
        "gateway_overhead_p50_ms": overhead_p50,
        "direct_ehr": direct_summary,
        "gateway_normal_allow": normal_summary,
        "gateway_attack_block": block_summary,
        "pure_ml_inference": pure_ml_summary,
    }

    reports_dir.mkdir(parents=True, exist_ok=True)
    (reports_dir / "benchmark.json").write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    _save_latency_chart(payload, reports_dir / "latency_benchmark.png")
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Benchmark AegisHealth AI Security Gateway latency & throughput")
    parser.add_argument("--ehr-url", default="http://127.0.0.1:8001")
    parser.add_argument("--gateway-url", default="http://127.0.0.1:8000")
    parser.add_argument("--requests", type=int, default=80, help="Số request đo cho mỗi kịch bản")
    args = parser.parse_args()

    res = run_live_benchmark(
        ehr_url=args.ehr_url,
        gateway_url=args.gateway_url,
        requests_per_suite=args.requests,
    )
    print("=== AEGISHEALTH GATEWAY BENCHMARK (P50 / P95 / P99) ===")
    for key, title in [
        ("direct_ehr", "Direct EHR Core (Baseline)"),
        ("gateway_normal_allow", "AI Gateway (Normal ALLOW)"),
        ("gateway_attack_block", "AI Gateway (Attack BLOCK)"),
        ("pure_ml_inference", "Pure ML Ensemble Inference"),
    ]:
        s = res[key]
        print(
            f"  {title:<28}: P50={s['p50_ms']:>6.2f} ms | P95={s['p95_ms']:>6.2f} ms | "
            f"P99={s['p99_ms']:>6.2f} ms | RPS={s['throughput_rps']:>6.1f} req/s"
        )
    print(f"  -> Chi phí cộng thêm của AI Gateway (P50 overhead): +{res['gateway_overhead_p50_ms']:.2f} ms")
    print(f"  -> Đã lưu: {DEFAULT_REPORTS_DIR / 'benchmark.json'} & latency_benchmark.png")


if __name__ == "__main__":
    main()
