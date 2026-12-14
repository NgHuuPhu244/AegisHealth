from __future__ import annotations

import base64
import json
import sys
from pathlib import Path

import httpx
import jwt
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

SHARED_SECRET = "hardening-test-jwt-secret-key-at-least-32-bytes"
SHARED_INTERNAL_KEY = "hardening-test-internal-key"


def _make_client(
    *,
    mode: str = "ENFORCE",
    trusted_proxy_ips: tuple[str, ...] = ("127.0.0.1", "::1", "testclient"),
    soc_auth_required: bool = False,
    soc_admin_api_key: str = "soc-admin-secret-2026",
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
        ml_model_path="",
        trusted_proxy_ips=trusted_proxy_ips,
        soc_auth_required=soc_auth_required,
        soc_admin_api_key=soc_admin_api_key,
    )
    gw_app = create_gateway_app(settings=gw_settings, ehr_transport=httpx.ASGITransport(app=ehr_app))
    return TestClient(gw_app)


def _login(client: TestClient, email: str) -> str:
    res = client.post("/api/v1/auth/login", json={"email": email, "password": "Aegis@123"})
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def _b64url(obj: dict) -> str:
    raw = json.dumps(obj, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def test_bola_trailing_slash_and_double_slash_cannot_bypass():
    with _make_client(mode="ENFORCE") as client:
        # Chuyển auto_revoke lên 99.5 để kiểm chứng lần lượt cả 2 kỹ thuật bypass
        client.patch("/gateway/policy", json={"block_threshold": 60.0, "auto_revoke_threshold": 99.5})
        pt_token = _login(client, "bn.an@aegishealth.vn")
        headers = {"Authorization": f"Bearer {pt_token}"}

        r_trailing = client.get("/api/v1/records/2/", headers=headers)
        assert r_trailing.status_code == 403
        assert r_trailing.json()["predicted_class"] == "BOLA_IDOR"

        r_double = client.get("/api/v1//records/3", headers=headers)
        assert r_double.status_code == 403
        assert r_double.json()["predicted_class"] == "BOLA_IDOR"


def test_nested_json_bopla_detected_and_blocked():
    with _make_client(mode="ENFORCE") as client:
        nurse_token = _login(client, "dd.hoa@aegishealth.vn")
        res = client.patch(
            "/api/v1/records/1",
            headers={"Authorization": f"Bearer {nurse_token}", "X-Demo-Hour": "10"},
            json={
                "vitals_summary": "HA 120/78 mmHg",
                "metadata": {"nested_override": {"role": "ADMIN", "department_id": 3}},
            },
        )
        assert res.status_code == 403
        assert res.json()["predicted_class"] == "BOPLA_MASS_ASSIGNMENT"


def test_jwt_tampering_and_alg_none_detected():
    alg_none_token = f"{_b64url({'alg': 'none', 'typ': 'JWT'})}.{_b64url({'sub': '1', 'email': 'evil@attacker.local', 'role': 'ADMIN'})}."
    wrong_sig_token = jwt.encode(
        {"sub": "1", "email": "forged@attacker.local", "role": "ADMIN"},
        "wrong-attacker-secret-key-1234567890",
        algorithm="HS256",
    )

    with _make_client(mode="ENFORCE") as client:
        r1 = client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {alg_none_token}"})
        assert r1.status_code == 401
        assert r1.headers["X-Aegis-Class"] == "JWT_TAMPERING"
        assert r1.headers["X-Aegis-Decision"] == "BLOCK"

        r2 = client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {wrong_sig_token}"})
        assert r2.status_code == 401
        assert r2.headers["X-Aegis-Class"] == "JWT_TAMPERING"

        # Kiểm chứng ánh xạ OWASP API2:2023 trong báo cáo sự cố
        report = client.post("/gateway/incidents/report", json={"limit": 50}).json()
        assert any(f["owasp_id"] == "API2:2023" for f in report["owasp_findings"])


def test_xff_spoofing_ignored_from_untrusted_peer():
    # Không tin "testclient" là proxy -> mọi header X-Forwarded-For giả mạo phải bị phớt lờ
    with _make_client(mode="MONITOR", trusted_proxy_ips=("127.0.0.1", "::1")) as client:
        doc_token = _login(client, "bs.minh@aegishealth.vn")
        client.get(
            "/api/v1/records/1",
            headers={
                "Authorization": f"Bearer {doc_token}",
                "X-Forwarded-For": "10.99.99.99",
                "X-Demo-Hour": "10",
            },
        )
        events = client.get("/gateway/events").json()
        assert events[0]["client_ip"] == "testclient"

        # Cô lập IP peer thật ("testclient") -> kẻ tấn công giả mạo X-Forwarded-For vẫn bị chặn 403 IP_BLOCKED!
        client.post("/gateway/blocked-ips", json={"client_ip": "testclient", "reason": "Chống giả mạo XFF"})
        blocked = client.get(
            "/api/v1/records/1",
            headers={
                "Authorization": f"Bearer {doc_token}",
                "X-Forwarded-For": "8.8.8.8",
                "X-Demo-Hour": "10",
            },
        )
        assert blocked.status_code == 403
        assert blocked.headers["X-Aegis-Decision"] == "IP_BLOCKED"


def test_soc_control_plane_requires_admin_when_enabled():
    with _make_client(mode="MONITOR", soc_auth_required=True, soc_admin_api_key="soc-admin-secret-2026") as client:
        assert client.get("/gateway/health").json()["soc_auth_required"] is True

        # 1. Không gửi xác thực -> 401
        assert client.patch("/gateway/policy", json={"mode": "ENFORCE"}).status_code == 401

        # 2. Bệnh nhân dùng JWT hợp lệ của mình cố tắt/đổi policy -> 403
        pt_token = _login(client, "bn.an@aegishealth.vn")
        assert (
            client.patch(
                "/gateway/policy",
                headers={"Authorization": f"Bearer {pt_token}"},
                json={"mode": "ENFORCE"},
            ).status_code
            == 403
        )

        # 3. ADMIN JWT hợp lệ -> 200
        admin_token = _login(client, "admin@aegishealth.vn")
        ok = client.patch(
            "/gateway/policy",
            headers={"Authorization": f"Bearer {admin_token}"},
            json={"mode": "ENFORCE"},
        )
        assert ok.status_code == 200 and ok.json()["mode"] == "ENFORCE"

        # 4. Header X-SOC-Admin-Key hợp lệ -> 201
        blk = client.post(
            "/gateway/blocked-ips",
            headers={"X-SOC-Admin-Key": "soc-admin-secret-2026"},
            json={"client_ip": "192.168.1.77", "reason": "Test admin key"},
        )
        assert blk.status_code == 201

        # 5. Nếu chính ADMIN JWT bị thu hồi -> 401
        admin_jti = jwt.decode(admin_token, SHARED_SECRET, algorithms=["HS256"])["jti"]
        client.post(
            "/gateway/revoked-tokens",
            headers={"X-SOC-Admin-Key": "soc-admin-secret-2026"},
            json={"jti": admin_jti, "reason": "Test revoke admin"},
        )
        assert (
            client.patch(
                "/gateway/policy",
                headers={"Authorization": f"Bearer {admin_token}"},
                json={"mode": "MONITOR"},
            ).status_code
            == 401
        )
