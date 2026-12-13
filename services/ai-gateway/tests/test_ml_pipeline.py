from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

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
from gateway_app.main import create_gateway_app
from generate_dataset import generate_dataset
from train_models import train_and_evaluate

SHARED_SECRET = "test-ml-jwt-secret-key-at-least-32-bytes"
SHARED_INTERNAL_KEY = "test-ml-internal-key"


def test_dataset_matches_18_feature_schema():
    schema = json.loads((ML_ROOT / "feature_schema.json").read_text(encoding="utf-8"))
    expected_features = [f["name"] for f in schema["features"]]
    df = generate_dataset(seed=7, scale=0.1)
    assert list(df.columns) == ["session_id", "scenario", "label", *expected_features]
    assert set(df["label"].unique()) == set(schema["classes"])
    assert len(df) > 1000


def test_ml_training_and_live_gateway_inference(tmp_path: Path):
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
    assert (reports_dir / "confusion_matrix.png").exists()
    assert (reports_dir / "roc_curves.png").exists()
    assert (reports_dir / "feature_importance.png").exists()
    assert (reports_dir / "model_comparison.png").exists()

    # Đảm bảo mô hình đạt hiệu năng cao trên tập test tách theo session (GroupShuffleSplit)
    assert metrics["primary_model"]["macro_f1"] >= 0.92
    assert metrics["primary_model"]["roc_auc_ovr_macro"] >= 0.96
    assert metrics["isolation_forest_binary_roc_auc"] >= 0.85

    # Kiểm chứng Gateway nạp đúng ML Ensemble thật và chạy inference < 100ms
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
        default_security_mode="ENFORCE",
        alert_threshold=50.0,
        block_threshold=75.0,
        auto_revoke_threshold=90.0,
        cors_allow_origins=["*"],
        ml_model_path=str(model_joblib),
        ml_metrics_path=str(reports_dir / "metrics.json"),
    )
    gw_app = create_gateway_app(settings=gw_settings, ehr_transport=httpx.ASGITransport(app=ehr_app))

    with TestClient(gw_app) as client:
        health = client.get("/gateway/health").json()
        assert health["model_engine"] == "ml-ensemble-iforest-rf"

        ml_metrics_res = client.get("/gateway/ml-metrics")
        assert ml_metrics_res.status_code == 200
        assert ml_metrics_res.json()["available"] is True
        assert ml_metrics_res.json()["primary_model"]["macro_f1"] >= 0.92

        reload_res = client.post("/gateway/reload-model")
        assert reload_res.status_code == 200
        assert reload_res.json()["reloaded"] is True

        # 1. Normal Doctor xem nhanh tuần tự 2 bệnh án phụ trách (#1 -> #2) trong ca trực -> NORMAL / ALLOW
        doc_token = client.post(
            "/api/v1/auth/login", json={"email": "bs.minh@aegishealth.vn", "password": "Aegis@123"}
        ).json()["access_token"]
        t0 = time.perf_counter()
        ok1 = client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {doc_token}", "X-Demo-Hour": "10"})
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        assert ok1.status_code == 200
        assert ok1.headers["X-Aegis-Class"] == "NORMAL"
        assert ok1.headers["X-Aegis-Decision"] == "ALLOW"
        assert elapsed_ms < 250.0

        time.sleep(0.35)
        ok2 = client.get("/api/v1/records/2", headers={"Authorization": f"Bearer {doc_token}", "X-Demo-Hour": "10"})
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

        # 3. Insider Doctor (BS. Hùng Khoa Nhi cào hồ sơ Khoa Tâm thần lúc 02:00 sáng) -> BLOCK
        insider_token = client.post(
            "/api/v1/auth/login", json={"email": "bs.hung@aegishealth.vn", "password": "Aegis@123"}
        ).json()["access_token"]
        ins = client.get(
            "/api/v1/records/8",
            headers={"Authorization": f"Bearer {insider_token}", "X-Demo-Hour": "2"},
        )
        assert ins.status_code == 403
        assert ins.json()["predicted_class"] == "INSIDER_ABUSE"
