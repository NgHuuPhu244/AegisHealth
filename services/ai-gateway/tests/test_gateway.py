from __future__ import annotations

import sys
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[3]
EHR_ROOT = REPO_ROOT / "services" / "ehr-core"
GW_ROOT = REPO_ROOT / "services" / "ai-gateway"
for p in (str(EHR_ROOT), str(GW_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from ehr_app.config import Settings as EhrSettings
from ehr_app.database import Base as EhrBase
from ehr_app.main import create_app as create_ehr_app
from ehr_app.seed import seed_database
from gateway_app.config import GatewaySettings
from gateway_app.main import create_gateway_app

SHARED_SECRET = "test-shared-jwt-secret-at-least-32-bytes"
SHARED_INTERNAL_KEY = "test-shared-internal-key"


def _make_gateway_with_inprocess_ehr(default_mode: str = "MONITOR", clock_hour: int = 10) -> TestClient:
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
        default_security_mode=default_mode,
        alert_threshold=50.0,
        block_threshold=75.0,
        auto_revoke_threshold=90.0,
        cors_allow_origins=["*"],
        ml_model_path="",
    )
    transport = httpx.ASGITransport(app=ehr_app)
    gw_app = create_gateway_app(settings=gw_settings, ehr_transport=transport, clock_hour_fn=lambda: clock_hour)
    return TestClient(gw_app)


def _login(client: TestClient, email: str) -> str:
    res = client.post("/api/v1/auth/login", json={"email": email, "password": "Aegis@123"})
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def test_gateway_health_and_normal_doctor_access():
    with _make_gateway_with_inprocess_ehr("ENFORCE") as client:
        health = client.get("/gateway/health")
        assert health.status_code == 200
        assert health.json()["ehr_reachable"] is True

        doc_token = _login(client, "bs.minh@aegishealth.vn")
        # Truy cập hồ sơ bệnh nhân #1 đúng phụ trách, trong giờ trực (10h)
        rec = client.get(
            "/api/v1/records/1",
            headers={"Authorization": f"Bearer {doc_token}"},
        )
        assert rec.status_code == 200
        assert rec.headers["X-Aegis-Decision"] == "ALLOW"
        assert rec.headers["X-Aegis-Class"] == "NORMAL"


def test_bola_detected_in_monitor_and_blocked_revoked_in_enforce():
    with _make_gateway_with_inprocess_ehr("MONITOR") as client:
        pt_token = _login(client, "bn.an@aegishealth.vn")
        headers = {"Authorization": f"Bearer {pt_token}"}

        # Monitor Mode: request đi qua EHR (lộ dữ liệu thật vì EHR bật lab vuln) nhưng AI gắn cờ BOLA_IDOR
        r2 = client.get("/api/v1/records/2", headers=headers)
        assert r2.status_code == 200
        assert r2.headers["X-Aegis-Class"] == "BOLA_IDOR"
        assert r2.headers["X-Aegis-Decision"] == "ALERT"

        # Chuyển sang Active Defense (ENFORCE)
        sw = client.patch("/gateway/policy", json={"mode": "ENFORCE"})
        assert sw.status_code == 200 and sw.json()["mode"] == "ENFORCE"

        # Quét tuần tự ID 3, 4 -> bị chặn inline và tự động thu hồi JWT khi vượt ngưỡng 90
        r3 = client.get("/api/v1/records/3", headers=headers)
        assert r3.status_code == 403
        assert r3.json()["predicted_class"] == "BOLA_IDOR"

        r4 = client.get("/api/v1/records/4", headers=headers)
        assert r4.status_code in {401, 403}

        # Kiểm tra nếu token đã bị thu hồi, thậm chí xem hồ sơ của chính mình cũng bị từ chối 401
        revoked_list = client.get("/gateway/revoked-tokens").json()
        assert len(revoked_list) >= 1
        r_own = client.get("/api/v1/records/1", headers=headers)
        assert r_own.status_code == 401


def test_bfla_and_bopla_blocked_in_enforce():
    with _make_gateway_with_inprocess_ehr("ENFORCE", clock_hour=10) as client:
        nurse_token = _login(client, "dd.hoa@aegishealth.vn")
        headers = {"Authorization": f"Bearer {nurse_token}"}

        # BFLA: Điều dưỡng gọi export toàn bộ hồ sơ của Admin và gọi API kê đơn của Bác sĩ
        bfla = client.get("/api/v1/admin/export-records", headers=headers)
        assert bfla.status_code == 403
        assert bfla.json()["predicted_class"] == "BFLA"

        bfla_rx = client.post(
            "/api/v1/prescriptions",
            headers=headers,
            json={
                "patient_id": 1,
                "medication_name": "Test Med",
                "dosage": "1 viên",
                "instructions": "Test BFLA",
            },
        )
        assert bfla_rx.status_code == 403
        assert bfla_rx.json()["predicted_class"] == "BFLA"

        # Bác sĩ hợp lệ kê đơn cho bệnh nhân -> NORMAL / ALLOW (201)
        doc_token = _login(client, "bs.minh@aegishealth.vn")
        doc_rx = client.post(
            "/api/v1/prescriptions",
            headers={"Authorization": f"Bearer {doc_token}"},
            json={
                "patient_id": 1,
                "medication_name": "Amlodipine 5mg",
                "dosage": "1 viên/ngày",
                "instructions": "Uống sau ăn sáng",
            },
        )
        assert doc_rx.status_code == 201
        assert doc_rx.headers["X-Aegis-Class"] == "NORMAL"
        assert doc_rx.headers["X-Aegis-Decision"] == "ALLOW"

        # BOPLA: Chèn trường nhạy cảm department_id & status vào PATCH
        bopla = client.patch(
            "/api/v1/records/1",
            headers=headers,
            json={"vitals_summary": "HA 120/80", "status": "FINALIZED", "department_id": 3},
        )
        assert bopla.status_code == 403
        assert bopla.json()["predicted_class"] == "BOPLA_MASS_ASSIGNMENT"


def test_insider_doctor_cross_department_off_shift_detected():
    with _make_gateway_with_inprocess_ehr("ENFORCE", clock_hour=2) as client:
        # BS. Hùng (Khoa Nhi) cào hồ sơ bảo mật cao Khoa Tâm thần lúc 02:00 sáng (ngoài ca trực)
        doc_token = _login(client, "bs.hung@aegishealth.vn")
        headers = {"Authorization": f"Bearer {doc_token}"}

        res = client.get("/api/v1/records/8", headers=headers)
        assert res.status_code == 403
        body = res.json()
        assert body["predicted_class"] == "INSIDER_ABUSE"
        assert body["risk_score"] >= 75.0


def test_gateway_mysql_url_override_detection():
    cfg = GatewaySettings(
        gateway_host="127.0.0.1",
        gateway_port=8000,
        ehr_core_url="http://127.0.0.1:8001",
        soc_db_path=":memory:",
        soc_database_url="mysql+pymysql://root:@127.0.0.1:3306/aegis_soc",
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
    assert cfg.database_url == "mysql+pymysql://root:@127.0.0.1:3306/aegis_soc"
    assert cfg.db_backend == "mysql"

