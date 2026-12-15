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


def test_direct_ehr_access_blocked_when_require_gateway_proxy_enabled():
    cfg = Settings(
        ehr_host="127.0.0.1",
        ehr_port=8001,
        ehr_db_path=":memory:",
        jwt_secret="test-secret-key-ehr-at-least-32-bytes",
        jwt_algorithm="HS256",
        jwt_expire_minutes=60,
        internal_service_key="test-internal-key",
        cors_allow_origins=["*"],
        require_gateway_proxy=True,
    )
    app = create_app(cfg)
    with TestClient(app) as client:
        # Không có header X-Aegis-Proxy-Secret -> 403 cấm truy cập trực tiếp
        direct = client.post("/api/v1/auth/login", json={"email": "bs.minh@aegishealth.vn", "password": "Aegis@123"})
        assert direct.status_code == 403
        assert direct.json()["code"] == "DIRECT_EHR_ACCESS_FORBIDDEN"

        # Giả mạo header sai khóa -> 403
        forged = client.post(
            "/api/v1/auth/login",
            headers={"X-Aegis-Proxy-Secret": "wrong-secret"},
            json={"email": "bs.minh@aegishealth.vn", "password": "Aegis@123"},
        )
        assert forged.status_code == 403

        # Đi qua AI Gateway kèm khóa hợp lệ -> 200 OK
        proxied = client.post(
            "/api/v1/auth/login",
            headers={"X-Aegis-Proxy-Secret": "test-internal-key"},
            json={"email": "bs.minh@aegishealth.vn", "password": "Aegis@123"},
        )
        assert proxied.status_code == 200


def test_change_password_and_prescriptions_labs_create_record_rbac():
    with _make_test_client() as client:
        # Bật chế độ phòng thủ chặt ở EHR Core
        client.patch(
            "/internal/lab-config",
            headers={"X-Internal-Service-Key": "test-internal-key"},
            json={
                "vuln_bola_records": False,
                "vuln_bfla_endpoints": False,
                "vuln_bopla_mass_assignment": False,
            },
        )

        # 1. Bác sĩ tạo bệnh án mới & kê đơn thuốc -> lưu bền vững trong DB
        doc_token = _login(client, "bs.minh@aegishealth.vn")
        doc_headers = {"Authorization": f"Bearer {doc_token}"}

        new_rec = client.post(
            "/api/v1/records",
            headers=doc_headers,
            json={
                "patient_id": 1,
                "icd10_code": "I10",
                "diagnosis": "Theo dõi tăng huyết áp định kỳ",
                "clinical_notes": "Bệnh nhân đáp ứng tốt thuốc điều trị.",
                "vitals_summary": "HA 122/78 mmHg | Mạch 70 l/p | SpO2 99%",
            },
        )
        assert new_rec.status_code == 201, new_rec.text

        rx = client.post(
            "/api/v1/prescriptions",
            headers=doc_headers,
            json={
                "patient_id": 1,
                "medication_name": "Amlodipine 5mg",
                "dosage": "1 viên sáng",
                "instructions": "Uống sau ăn sáng hằng ngày",
            },
        )
        assert rx.status_code == 201, rx.text

        # Bệnh nhân #1 thấy ngay đơn thuốc bác sĩ vừa kê, nhưng bị chặn xem đơn/xét nghiệm của BN #2
        pt_token = _login(client, "bn.an@aegishealth.vn")
        pt_headers = {"Authorization": f"Bearer {pt_token}"}
        own_rx = client.get("/api/v1/prescriptions", headers=pt_headers)
        assert own_rx.status_code == 200
        assert any(item["medication_name"] == "Amlodipine 5mg" for item in own_rx.json())

        assert client.get("/api/v1/prescriptions?patient_id=2", headers=pt_headers).status_code == 403
        assert client.get("/api/v1/lab-results?patient_id=2", headers=pt_headers).status_code == 403

        # Điều dưỡng không được gọi POST /api/v1/records
        nurse_token = _login(client, "dd.hoa@aegishealth.vn")
        assert (
            client.post(
                "/api/v1/records",
                headers={"Authorization": f"Bearer {nurse_token}"},
                json={
                    "patient_id": 1,
                    "icd10_code": "J00",
                    "diagnosis": "Thử vượt quyền",
                    "clinical_notes": "Test BFLA",
                },
            ).status_code
            == 403
        )

        # 2. Đổi mật khẩu an toàn: sai mật khẩu cũ -> 400, đúng -> 200 + mật khẩu cũ hết dùng được
        bad_pwd = client.post(
            "/api/v1/auth/change-password",
            headers=pt_headers,
            json={"current_password": "WrongOldPassword", "new_password": "NewSecurePass@2026"},
        )
        assert bad_pwd.status_code == 400

        ok_pwd = client.post(
            "/api/v1/auth/change-password",
            headers=pt_headers,
            json={"current_password": "Aegis@123", "new_password": "NewSecurePass@2026"},
        )
        assert ok_pwd.status_code == 200
        assert ok_pwd.json()["access_token"]

        assert client.post("/api/v1/auth/login", json={"email": "bn.an@aegishealth.vn", "password": "Aegis@123"}).status_code == 401
        assert (
            client.post("/api/v1/auth/login", json={"email": "bn.an@aegishealth.vn", "password": "NewSecurePass@2026"}).status_code
            == 200
        )



