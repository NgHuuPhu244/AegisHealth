from __future__ import annotations

import sys
from pathlib import Path

from fastapi.testclient import TestClient

EHR_SERVICE_ROOT = Path(__file__).resolve().parents[1]
if str(EHR_SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(EHR_SERVICE_ROOT))

from ehr_app.config import Settings
from ehr_app.main import create_app


def _make_test_client() -> TestClient:
    settings = Settings(
        ehr_host="127.0.0.1",
        ehr_port=8001,
        ehr_db_path=":memory:",
        jwt_secret="test-jwt-secret-key-at-least-32-bytes-long",
        jwt_algorithm="HS256",
        jwt_expire_minutes=60,
        internal_service_key="test-internal-key",
        cors_allow_origins=["*"],
    )
    return TestClient(create_app(settings))


def _login(client: TestClient, email: str, password: str = "Aegis@123") -> str:
    res = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def test_health_and_seed_counts():
    with _make_test_client() as client:
        res = client.get("/health")
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "ok"
        assert body["counts"]["patients"] == 12
        assert body["counts"]["medical_records"] == 12
        assert body["counts"]["users"] == 7


def test_jwt_login_and_me():
    with _make_test_client() as client:
        token = _login(client, "bs.minh@aegishealth.vn")
        me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert me.status_code == 200
        data = me.json()
        assert data["role"] == "DOCTOR"
        assert data["department_id"] == 1


def test_bola_toggle_changes_ehr_enforcement():
    with _make_test_client() as client:
        patient_token = _login(client, "bn.an@aegishealth.vn")
        headers = {"Authorization": f"Bearer {patient_token}"}

        # Mặc định bật lỗ hổng BOLA để đối chứng thực tế -> BN #1 đọc được hồ sơ #2
        leaked = client.get("/api/v1/records/2", headers=headers)
        assert leaked.status_code == 200
        assert leaked.json()["patient_id"] == 2

        # Tắt lỗ hổng BOLA qua Internal API -> EHR chặn 403
        patch = client.patch(
            "/internal/lab-config",
            headers={"X-Internal-Service-Key": "test-internal-key"},
            json={"vuln_bola_records": False},
        )
        assert patch.status_code == 200
        blocked = client.get("/api/v1/records/2", headers=headers)
        assert blocked.status_code == 403

        # Hồ sơ của chính mình vẫn xem được bình thường
        own = client.get("/api/v1/records/1", headers=headers)
        assert own.status_code == 200


def test_internal_context_api_requires_key_and_returns_context():
    with _make_test_client() as client:
        denied = client.get("/internal/context/user/2")
        assert denied.status_code == 403

        ok = client.get("/internal/context/user/2", headers={"X-Internal-Service-Key": "test-internal-key"})
        assert ok.status_code == 200
        ctx = ok.json()
        assert ctx["role"] == "DOCTOR"
        assert ctx["department_id"] == 1
        assert set(ctx["assigned_patient_ids"]) >= {1, 2, 3, 4}

        res_ctx = client.get(
            "/internal/context/resource/record/8",
            headers={"X-Internal-Service-Key": "test-internal-key"},
        )
        assert res_ctx.status_code == 200
        assert res_ctx.json()["department_id"] == 3
        assert res_ctx.json()["sensitivity_level"] == "RESTRICTED"


def test_mysql_database_url_override_and_backend_detection():
    mysql_settings = Settings(
        ehr_host="127.0.0.1",
        ehr_port=8001,
        ehr_db_path=":memory:",
        ehr_database_url="mysql+pymysql://root:@127.0.0.1:3306/aegis_ehr",
        jwt_secret="test-jwt-secret-key-at-least-32-bytes-long",
        jwt_algorithm="HS256",
        jwt_expire_minutes=60,
        internal_service_key="test-internal-key",
        cors_allow_origins=["*"],
    )
    assert mysql_settings.database_url == "mysql+pymysql://root:@127.0.0.1:3306/aegis_ehr"
    assert mysql_settings.db_backend == "mysql"

    sqlite_settings = Settings(
        ehr_host="127.0.0.1",
        ehr_port=8001,
        ehr_db_path=":memory:",
        jwt_secret="test-jwt-secret-key-at-least-32-bytes-long",
        jwt_algorithm="HS256",
        jwt_expire_minutes=60,
        internal_service_key="test-internal-key",
        cors_allow_origins=["*"],
    )
    assert sqlite_settings.db_backend == "sqlite"


def test_patient_self_registration_enforces_patient_role_and_rejects_duplicate():
    with _make_test_client() as client:
        reg = client.post(
            "/api/v1/auth/register",
            json={
                "full_name": "Phạm Thị Lan Anh",
                "email": "bn.lananh@aegishealth.vn",
                "password": "Password@123",
                "phone": "0912-345-678",
                "role": "ADMIN",  # Cố leo thang vai trò -> server bắt buộc khóa cứng PATIENT
            },
        )
        assert reg.status_code == 201, reg.text
        body = reg.json()
        assert body["user"]["role"] == "PATIENT"
        assert body["user"]["patient_id"] is not None

        # Bệnh nhân mới xem được ngay hồ sơ khởi tạo của chính mình
        recs = client.get("/api/v1/records", headers={"Authorization": f"Bearer {body['access_token']}"})
        assert recs.status_code == 200
        assert len(recs.json()) == 1

        # Đăng ký trùng email -> 409 Conflict
        dup = client.post(
            "/api/v1/auth/register",
            json={
                "full_name": "Trùng Email",
                "email": "bn.lananh@aegishealth.vn",
                "password": "Password@123",
            },
        )
        assert dup.status_code == 409


