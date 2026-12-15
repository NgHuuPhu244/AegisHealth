from __future__ import annotations

import json
import sys
import time
from collections.abc import Callable
from pathlib import Path

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text

REPO_ROOT = Path(__file__).resolve().parents[3]
EHR_ROOT = REPO_ROOT / "services" / "ehr-core"
GW_ROOT = REPO_ROOT / "services" / "ai-gateway"
ML_ROOT = REPO_ROOT / "ml"
for p in (str(EHR_ROOT), str(GW_ROOT), str(ML_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from ehr_app.config import Settings as EhrSettings
from ehr_app.database import Base as EhrBase
from ehr_app.main import create_app as create_ehr_app
from ehr_app.seed import seed_database
from gateway_app.config import GatewaySettings
from gateway_app.database import ensure_soc_schema_migrations
from gateway_app.main import create_gateway_app
from generate_dataset import generate_dataset
from train_models import train_and_evaluate

SHARED_SECRET = "test-ml-jwt-secret-key-at-least-32-bytes"
SHARED_INTERNAL_KEY = "test-ml-internal-key"


def _build_inprocess_ml_client(
    model_path: Path,
    reports_dir: Path,
    mode: str = "ENFORCE",
    clock_hour_fn: Callable[[], int] | None = None,
) -> TestClient:
    ehr_settings = EhrSettings(
        ehr_host="127.0.0.1",
        ehr_port=8001,
        ehr_db_path=":memory:",
        jwt_secret=SHARED_SECRET,
        jwt_algorithm="HS256",
        jwt_expire_minutes=60,
        internal_service_key=SHARED_INTERNAL_KEY,
        cors_allow_origins=["*"],
    )
    ehr_app = create_ehr_app(ehr_settings)
    EhrBase.metadata.create_all(bind=ehr_app.state.engine)
    with ehr_app.state.session_local() as db:
        seed_database(db)

    gw_settings = GatewaySettings(
        gateway_host="127.0.0.1",
        gateway_port=8000,
        ehr_core_url="http://ehr-core.local",
        soc_db_path=":memory:",
        jwt_secret=SHARED_SECRET,
        jwt_algorithm="HS256",
        internal_service_key=SHARED_INTERNAL_KEY,
        default_security_mode=mode,
        alert_threshold=50.0,
        block_threshold=75.0,
        auto_revoke_threshold=90.0,
        cors_allow_origins=["*"],
        ml_model_path=str(model_path),
        ml_metrics_path=str(reports_dir / "metrics.json"),
        ml_reports_dir=str(reports_dir),
    )
    gw_app = create_gateway_app(
        settings=gw_settings,
        ehr_transport=httpx.ASGITransport(app=ehr_app),
        clock_hour_fn=clock_hour_fn,
    )
    return TestClient(gw_app)


def test_dataset_matches_18_feature_schema():
    schema = json.loads((ML_ROOT / "feature_schema.json").read_text(encoding="utf-8"))
    expected_features = [f["name"] for f in schema["features"]]
    df = generate_dataset(seed=7, scale=0.1)
    assert list(df.columns) == ["session_id", "scenario", "label", *expected_features]
    assert set(df["label"].unique()) == set(schema["classes"])
    assert len(df) > 1000


def test_ml_training_zeroday_and_soc_analytics_end_to_end(tmp_path: Path):
    dataset_csv = tmp_path / "dataset.csv"
    model_joblib = tmp_path / "aegis_ensemble.joblib"
    reports_dir = tmp_path / "reports"

    metrics = train_and_evaluate(
        dataset_path=dataset_csv,
        model_out=model_joblib,
        reports_dir=reports_dir,
        seed=42,
        scale=0.25,
        regenerate_dataset=True,
    )

    assert model_joblib.exists()
    assert (reports_dir / "metrics.json").exists()
    for chart in ("confusion_matrix.png", "roc_curves.png", "feature_importance.png", "model_comparison.png"):
        assert (reports_dir / chart).exists()

    # Kiểm chứng hiệu năng Supervised & Zero-Day Unsupervised
    assert metrics["primary_model"]["macro_f1"] >= 0.92
    assert metrics["primary_model"]["roc_auc_ovr_macro"] >= 0.96
    assert metrics["isolation_forest_binary_roc_auc"] >= 0.85
    assert metrics["zero_day_evaluation"]["roc_auc"] >= 0.90
    assert metrics["zero_day_evaluation"]["detection_rate"] >= 0.80

    sim_clock = {"hour": 10}
    with _build_inprocess_ml_client(
        model_joblib, reports_dir, mode="ENFORCE", clock_hour_fn=lambda: sim_clock["hour"]
    ) as client:
        health = client.get("/gateway/health").json()
        assert health["model_engine"] == "ml-ensemble-iforest-rf"

        ml_metrics_res = client.get("/gateway/ml-metrics")
        assert ml_metrics_res.status_code == 200
        ml_body = ml_metrics_res.json()
        assert ml_body["available"] is True
        assert "confusion_matrix.png" in ml_body["available_charts"]
        assert ml_body["zero_day_evaluation"]["roc_auc"] >= 0.90

        # Kiểm chứng phục vụ ảnh PNG & chống truy cập tên file lạ
        img_res = client.get("/gateway/ml-charts/confusion_matrix.png")
        assert img_res.status_code == 200
        assert img_res.headers["content-type"] == "image/png"
        assert client.get("/gateway/ml-charts/secret.png").status_code == 404

        reload_res = client.post("/gateway/reload-model")
        assert reload_res.status_code == 200
        assert reload_res.json()["reloaded"] is True

        # 1. Normal Doctor xem nhanh tuần tự 2 bệnh án phụ trách (#1 -> #2) trong ca trực -> NORMAL / ALLOW
        doc_token = client.post(
            "/api/v1/auth/login", json={"email": "bs.minh@aegishealth.vn", "password": "Aegis@123"}
        ).json()["access_token"]
        t0 = time.perf_counter()
        ok1 = client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {doc_token}"})
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        assert ok1.status_code == 200
        assert ok1.headers["X-Aegis-Class"] == "NORMAL"
        assert ok1.headers["X-Aegis-Decision"] == "ALLOW"
        assert elapsed_ms < 250.0

        time.sleep(0.35)
        ok2 = client.get("/api/v1/records/2", headers={"Authorization": f"Bearer {doc_token}"})
        assert ok2.status_code == 200
        assert ok2.headers["X-Aegis-Class"] == "NORMAL"
        assert ok2.headers["X-Aegis-Decision"] == "ALLOW"

        # 2. Patient BOLA -> BLOCK với giải thích từ ML Ensemble
        pt_token = client.post(
            "/api/v1/auth/login", json={"email": "bn.an@aegishealth.vn", "password": "Aegis@123"}
        ).json()["access_token"]
        bola = client.get("/api/v1/records/3", headers={"Authorization": f"Bearer {pt_token}"})
        assert bola.status_code == 403
        assert bola.json()["predicted_class"] == "BOLA_IDOR"
        assert any("Random Forest" in r for r in bola.json()["reasons"])

        # 3. Insider Doctor (ngoài ca trực lúc 02:00) -> BLOCK
        sim_clock["hour"] = 2
        insider_token = client.post(
            "/api/v1/auth/login", json={"email": "bs.hung@aegishealth.vn", "password": "Aegis@123"}
        ).json()["access_token"]
        ins = client.get(
            "/api/v1/records/8",
            headers={"Authorization": f"Bearer {insider_token}"},
        )
        sim_clock["hour"] = 10
        assert ins.status_code == 403
        assert ins.json()["predicted_class"] == "INSIDER_ABUSE"

        # 4. Zero-Day: Tài khoản ADMIN bị lộ JWT cào tuần tự 1..12 ở tốc độ script (<50ms) -> Isolation Forest bắt ANOMALY_ZERO_DAY!
        admin_token = client.post(
            "/api/v1/auth/login", json={"email": "admin@aegishealth.vn", "password": "Aegis@123"}
        ).json()["access_token"]
        zd_caught = False
        for rid in range(1, 13):
            r = client.get(f"/api/v1/records/{rid}", headers={"Authorization": f"Bearer {admin_token}"})
            if r.status_code == 403 and r.json().get("predicted_class") == "ANOMALY_ZERO_DAY":
                zd_caught = True
                break
        assert zd_caught, "Isolation Forest phải phát hiện và chặn kịch bản Zero-Day lộ JWT Admin cào tuần tự!"

        # 5. Kiểm chứng bộ lọc SOC events + ml_details + analytics + export CSV
        bola_events = client.get("/gateway/events", params={"predicted_class": "BOLA_IDOR", "min_risk": 75}).json()
        assert len(bola_events) >= 1
        assert all(ev["predicted_class"] == "BOLA_IDOR" for ev in bola_events)
        assert "rf_probabilities" in bola_events[0]["ml_details"]
        assert "iforest_anomaly_score" in bola_events[0]["ml_details"]

        analytics = client.get("/gateway/analytics").json()
        assert analytics["analyzed_events"] >= 8
        assert len(analytics["top_attacking_ips"]) >= 1
        assert analytics["by_class"].get("BOLA_IDOR", 0) >= 1
        assert analytics["by_class"].get("ANOMALY_ZERO_DAY", 0) >= 1

        csv_res = client.get("/gateway/events/export.csv")
        assert csv_res.status_code == 200
        assert "text/csv" in csv_res.headers["content-type"]
        csv_text = csv_res.content.decode("utf-8-sig")
        assert "predicted_class" in csv_text
        assert "sequential_id_ratio_60s" in csv_text
        assert "BOLA_IDOR" in csv_text

        # 6. Human-in-the-Loop Feedback: SOC gắn nhãn xác nhận & hiệu chỉnh False Positive
        target_ev_id = bola_events[0]["id"]
        fb_res = client.patch(
            f"/gateway/events/{target_ev_id}/feedback",
            json={"analyst_label": "BOLA_IDOR", "analyst_note": "Xác nhận tấn công IDOR từ kịch bản kiểm thử"},
        )
        assert fb_res.status_code == 200
        assert fb_res.json()["analyst_label"] == "BOLA_IDOR"

        fb_summary = client.get("/gateway/feedback/summary").json()
        assert fb_summary["total_labeled"] == 1
        assert fb_summary["confirmed_attacks"] == 1

        # 7. Báo cáo sự cố chuẩn OWASP (offline 100%, không cần API key ngoài)
        rep = client.post("/gateway/incidents/report", json={"limit": 100, "use_llm": False})
        assert rep.status_code == 200
        rep_body = rep.json()
        assert rep_body["severity"] == "CRITICAL"
        assert rep_body["llm_enhanced"] is False
        assert any(f["owasp_id"] == "API1:2023" for f in rep_body["owasp_findings"])
        assert "Báo cáo Sự cố An toàn API" in rep_body["markdown_report"]

        # 8. Cô lập & gỡ chặn theo địa chỉ IP nguồn (chặn ngay cả khi dùng JWT bác sĩ hợp lệ mới)
        blk = client.post(
            "/gateway/blocked-ips",
            json={"client_ip": "192.168.1.99", "reason": "Máy 3 tấn công liên tục qua mạng LAN"},
        )
        assert blk.status_code == 201
        blocked_req = client.get(
            "/api/v1/records/1",
            headers={
                "Authorization": f"Bearer {doc_token}",
                "X-Forwarded-For": "192.168.1.99",
            },
        )
        assert blocked_req.status_code == 403
        assert blocked_req.headers["X-Aegis-Decision"] == "IP_BLOCKED"

        # Gỡ chặn IP -> bác sĩ truy cập lại bình thường
        unblk = client.delete("/gateway/blocked-ips/192.168.1.99")
        assert unblk.status_code == 200
        restored_req = client.get(
            "/api/v1/records/1",
            headers={
                "Authorization": f"Bearer {doc_token}",
                "X-Forwarded-For": "192.168.1.99",
            },
        )
        assert restored_req.status_code == 200


def test_feedback_retraining_merges_soc_db_rows(tmp_path: Path):
    """Kiểm chứng vòng lặp Human-in-the-Loop: đọc mẫu thật đã gắn nhãn từ SOC DB gộp vào tập train ML."""
    soc_db = tmp_path / "soc_feedback.db"
    soc_url = f"sqlite:///{soc_db.as_posix()}"

    ehr_settings = EhrSettings(
        ehr_host="127.0.0.1",
        ehr_port=8001,
        ehr_db_path=":memory:",
        jwt_secret=SHARED_SECRET,
        jwt_algorithm="HS256",
        jwt_expire_minutes=60,
        internal_service_key=SHARED_INTERNAL_KEY,
        cors_allow_origins=["*"],
    )
    ehr_app = create_ehr_app(ehr_settings)
    EhrBase.metadata.create_all(bind=ehr_app.state.engine)
    with ehr_app.state.session_local() as db:
        seed_database(db)

    gw_settings = GatewaySettings(
        gateway_host="127.0.0.1",
        gateway_port=8000,
        ehr_core_url="http://ehr-core.local",
        soc_db_path=str(soc_db),
        jwt_secret=SHARED_SECRET,
        jwt_algorithm="HS256",
        internal_service_key=SHARED_INTERNAL_KEY,
        default_security_mode="MONITOR",
        alert_threshold=50.0,
        block_threshold=75.0,
        auto_revoke_threshold=90.0,
        cors_allow_origins=["*"],
        ml_model_path="",
    )
    gw_app = create_gateway_app(settings=gw_settings, ehr_transport=httpx.ASGITransport(app=ehr_app))
    with TestClient(gw_app) as client:
        pt_token = client.post(
            "/api/v1/auth/login", json={"email": "bn.an@aegishealth.vn", "password": "Aegis@123"}
        ).json()["access_token"]
        client.get("/api/v1/records/2", headers={"Authorization": f"Bearer {pt_token}"})
        events = client.get("/gateway/events", params={"predicted_class": "BOLA_IDOR"}).json()
        assert len(events) >= 1
        client.patch(
            f"/gateway/events/{events[0]['id']}/feedback",
            json={"analyst_label": "BOLA_IDOR", "analyst_note": "Confirmed real BOLA"},
        )

    retrained = train_and_evaluate(
        dataset_path=tmp_path / "ds.csv",
        model_out=tmp_path / "model.joblib",
        reports_dir=tmp_path / "reports",
        seed=42,
        scale=0.15,
        regenerate_dataset=True,
        include_soc_db=True,
        soc_database_url=soc_url,
    )
    assert retrained["dataset"]["feedback_samples_merged"] >= 3


def test_idempotent_schema_migration_adds_ml_details_column(tmp_path: Path):
    db_file = tmp_path / "legacy_soc.db"
    engine = create_engine(f"sqlite:///{db_file.as_posix()}")
    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE security_events (id INTEGER PRIMARY KEY, client_ip VARCHAR(64), method VARCHAR(16), path VARCHAR(255))"
            )
        )
    assert "ml_details_json" not in {c["name"] for c in inspect(engine).get_columns("security_events")}

    ensure_soc_schema_migrations(engine)
    cols = {c["name"] for c in inspect(engine).get_columns("security_events")}
    assert {"ml_details_json", "analyst_label", "analyst_note", "prev_hash", "event_hash"}.issubset(cols)

    # Gọi lần 2 vẫn an toàn (idempotent)
    ensure_soc_schema_migrations(engine)
    engine.dispose()
