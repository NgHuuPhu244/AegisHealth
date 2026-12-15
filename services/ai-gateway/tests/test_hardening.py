from __future__ import annotations

import base64
import json
import sys
from pathlib import Path

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from starlette.websockets import WebSocketDisconnect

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
    login_max_failures_60s: int = 5,
    alert_webhook_url: str = "",
    webhook_transport: httpx.AsyncBaseTransport | None = None,
    clock_hour: int = 10,
    max_request_body_bytes: int = 1_048_576,
    security_log_path: str = "",
    require_gateway_proxy: bool = False,
    register_max_per_window: int = 5,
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
        require_gateway_proxy=require_gateway_proxy,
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
        login_max_failures_60s=login_max_failures_60s,
        login_lockout_seconds=60,
        register_max_per_window=register_max_per_window,
        register_window_seconds=600,
        alert_webhook_url=alert_webhook_url,
        alert_webhook_min_risk=90.0,
        max_request_body_bytes=max_request_body_bytes,
        security_log_path=security_log_path,
    )
    gw_app = create_gateway_app(
        settings=gw_settings,
        ehr_transport=httpx.ASGITransport(app=ehr_app),
        webhook_transport=webhook_transport,
        clock_hour_fn=lambda: clock_hour,
    )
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
            headers={"Authorization": f"Bearer {nurse_token}"},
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


def test_login_bruteforce_rate_limited_429_and_owasp_reported():
    with _make_client(mode="ENFORCE", login_max_failures_60s=4) as client:
        for attempt in range(4):
            r = client.post(
                "/api/v1/auth/login",
                json={"email": "admin@aegishealth.vn", "password": f"wrong-{attempt}"},
            )
            assert r.status_code == 401

        # Lần thứ 5 vượt ngưỡng -> AI Gateway chặn ngay HTTP 429 kèm Retry-After
        blocked = client.post(
            "/api/v1/auth/login",
            json={"email": "admin@aegishealth.vn", "password": "wrong-again"},
        )
        assert blocked.status_code == 429
        assert blocked.headers["X-Aegis-Class"] == "BRUTE_FORCE_LOGIN"
        assert blocked.headers["X-Aegis-Decision"] == "RATE_LIMITED"
        assert int(blocked.headers["Retry-After"]) >= 1

        # Báo cáo OWASP ghi nhận API2:2023 cho BRUTE_FORCE_LOGIN
        rep = client.post("/gateway/incidents/report", json={"limit": 50}).json()
        assert any(f["attack_class"] == "BRUTE_FORCE_LOGIN" and f["owasp_id"] == "API2:2023" for f in rep["owasp_findings"])

        # Xóa log demo -> đồng thời reset khóa brute-force để đăng nhập bình thường lại
        client.delete("/gateway/events")
        ok = client.post(
            "/api/v1/auth/login",
            json={"email": "admin@aegishealth.vn", "password": "Aegis@123"},
        )
        assert ok.status_code == 200


def test_critical_alert_webhook_dispatched_async_without_blocking():
    received_payloads: list[dict] = []

    def mock_webhook_handler(request: httpx.Request) -> httpx.Response:
        received_payloads.append(json.loads(request.content.decode("utf-8")))
        return httpx.Response(204)

    transport = httpx.MockTransport(mock_webhook_handler)
    with _make_client(
        mode="ENFORCE",
        alert_webhook_url="https://discord.com/api/webhooks/123456/demo-token",
        webhook_transport=transport,
    ) as client:
        assert client.get("/gateway/health").json()["alert_webhook_enabled"] is True

        # Gửi JWT giả mạo (risk=95.0 >= 90) -> kích hoạt gửi webhook bất đồng bộ định dạng Discord
        alg_none = f"{_b64url({'alg': 'none', 'typ': 'JWT'})}.{_b64url({'sub': '1', 'role': 'ADMIN'})}."
        res = client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {alg_none}"})
        assert res.status_code == 401
        assert len(received_payloads) >= 1
        assert "AegisHealth SOC CRITICAL" in received_payloads[0]["content"]
        assert "JWT_TAMPERING" in received_payloads[0]["content"]

    # Ngay cả khi Webhook server bị lỗi 500, luồng xử lý request của AI Gateway vẫn không bị lỗi
    failing_transport = httpx.MockTransport(lambda _req: httpx.Response(500))
    with _make_client(
        mode="ENFORCE",
        alert_webhook_url="https://soc.internal/webhook",
        webhook_transport=failing_transport,
    ) as client:
        alg_none = f"{_b64url({'alg': 'none', 'typ': 'JWT'})}.{_b64url({'sub': '1', 'role': 'ADMIN'})}."
        res = client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {alg_none}"})
        assert res.status_code == 401


def test_x_demo_hour_header_is_ignored_in_production():
    """Giả sử đồng hồ thật của máy chủ là 02:00 sáng: kẻ tấn công gửi header X-Demo-Hour: 10 KHÔNG thể qua mặt off_shift_access."""
    with _make_client(mode="ENFORCE", clock_hour=2) as client:
        doc_token = _login(client, "bs.hung@aegishealth.vn")
        res = client.get(
            "/api/v1/records/8",
            headers={
                "Authorization": f"Bearer {doc_token}",
                "X-Demo-Hour": "10",
                "X-Internal-Service-Key": "spoofed-key",
                "X-Aegis-Decision": "ALLOW",
            },
        )
        assert res.status_code == 403
        assert res.json()["predicted_class"] == "INSIDER_ABUSE"

        events = client.get("/gateway/events", params={"predicted_class": "INSIDER_ABUSE"}).json()
        assert len(events) >= 1
        assert events[0]["features"]["off_shift_access"] == 1


def test_oversized_body_rejected_413_and_phi_headers_enforced():
    """Body vượt ngưỡng tối đa bị từ chối 413; mọi phản hồi PHI luôn gắn đầy đủ header bảo mật và Cache-Control: no-store."""
    with _make_client(mode="ENFORCE", clock_hour=10, max_request_body_bytes=512) as client:
        doc_token = _login(client, "bs.minh@aegishealth.vn")
        headers = {"Authorization": f"Bearer {doc_token}"}

        # 1. Phản hồi bệnh án hợp lệ phải gắn đầy đủ header chống cache PHI & bảo mật HTTP
        ok = client.get("/api/v1/records/1", headers=headers)
        assert ok.status_code == 200
        assert ok.headers["Cache-Control"] == "no-store"
        assert ok.headers["Pragma"] == "no-cache"
        assert ok.headers["X-Content-Type-Options"] == "nosniff"
        assert ok.headers["X-Frame-Options"] == "DENY"
        assert ok.headers["Referrer-Policy"] == "no-referrer"

        # 2. Gửi payload vượt quá 512 bytes -> bị chặn ngay 413 OVERSIZED_PAYLOAD
        huge_body = {"vitals_summary": "A" * 1024}
        rejected = client.patch("/api/v1/records/1", headers=headers, json=huge_body)
        assert rejected.status_code == 413
        assert rejected.headers["X-Aegis-Class"] == "OVERSIZED_PAYLOAD"
        assert rejected.headers["X-Content-Type-Options"] == "nosniff"
        assert rejected.headers["Cache-Control"] == "no-store"


def test_audit_hash_chain_detects_direct_db_tampering(tmp_path: Path):
    """Chuỗi băm SHA-256 hợp lệ khi vận hành thật, ghi đúng JSONL, và bắt chính xác dòng bị sửa trực tiếp bằng SQL."""
    log_file = tmp_path / "aegis_security.jsonl"
    with _make_client(mode="ENFORCE", clock_hour=10, security_log_path=str(log_file)) as client:
        assert client.get("/gateway/health").json()["security_log_enabled"] is True

        doc_token = _login(client, "bs.minh@aegishealth.vn")
        pt_token = _login(client, "bn.an@aegishealth.vn")
        client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {doc_token}"})
        client.get("/api/v1/records/3", headers={"Authorization": f"Bearer {pt_token}"})

        # 1. Chuỗi băm nguyên vẹn trước khi có can thiệp trái phép
        clean = client.get("/gateway/audit/verify").json()
        assert clean["valid"] is True
        assert clean["checked_events"] >= 4
        assert clean["broken_event_ids"] == []
        assert clean["latest_hash"] is not None

        # 2. Kiểm chứng file JSONL đã ghi sự kiện cảnh báo/chặn kèm event_hash
        lines = [line for line in log_file.read_text(encoding="utf-8").splitlines() if line.strip()]
        assert len(lines) >= 1
        parsed_line = json.loads(lines[-1])
        assert parsed_line["predicted_class"] == "BOLA_IDOR"
        assert parsed_line["event_hash"]

        # 3. Giả lập kẻ tấn công đột nhập DB chạy SQL UPDATE để che giấu vết BOLA
        bola_ev_id = client.get("/gateway/events", params={"predicted_class": "BOLA_IDOR"}).json()[0]["id"]
        with client.app.state.soc_engine.begin() as conn:
            conn.execute(
                text("UPDATE security_events SET risk_score = 0.0, decision = 'ALLOW' WHERE id = :eid"),
                {"eid": bola_ev_id},
            )

        tampered = client.get("/gateway/audit/verify").json()
        assert tampered["valid"] is False
        assert bola_ev_id in tampered["broken_event_ids"]


def test_active_sessions_snapshot_reflects_live_window():
    """Endpoint /gateway/sessions/active phản ánh đúng các actor đang hoạt động trong cửa sổ trượt 60s."""
    with _make_client(mode="MONITOR", clock_hour=10) as client:
        pt_token = _login(client, "bn.an@aegishealth.vn")
        doc_token = _login(client, "bs.minh@aegishealth.vn")

        client.get("/api/v1/records/2", headers={"Authorization": f"Bearer {pt_token}"})
        client.get("/api/v1/records/3", headers={"Authorization": f"Bearer {pt_token}"})
        client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {doc_token}"})

        snap = client.get("/gateway/sessions/active").json()
        assert snap["window_seconds"] == 60.0
        assert snap["active_actor_count"] >= 2

        by_email = {a["user_email"]: a for a in snap["actors"] if a["user_email"]}
        assert "bn.an@aegishealth.vn" in by_email
        assert by_email["bn.an@aegishealth.vn"]["req_count_60s"] == 2
        assert by_email["bn.an@aegishealth.vn"]["unique_resource_ids_60s"] == 2
        assert by_email["bn.an@aegishealth.vn"]["owner_mismatch_ratio_60s"] == 1.0
        assert "bs.minh@aegishealth.vn" in by_email
        assert by_email["bs.minh@aegishealth.vn"]["req_count_60s"] == 1


def test_soc_read_endpoints_and_websocket_require_admin_when_enabled():
    """Khi bật SOC_AUTH_REQUIRED=true, cả endpoint ĐỌC SOC lẫn WebSocket /ws/telemetry đều chặn PATIENT/ẩn danh."""
    with _make_client(mode="MONITOR", soc_auth_required=True, soc_admin_api_key="soc-admin-secret-2026") as client:
        pt_token = _login(client, "bn.an@aegishealth.vn")
        admin_token = _login(client, "admin@aegishealth.vn")

        # Ẩn danh & PATIENT bị từ chối trên toàn bộ endpoint đọc nhạy cảm
        for path in (
            "/gateway/events",
            "/gateway/events/export.csv",
            "/gateway/stats",
            "/gateway/sessions/active",
            "/gateway/audit/verify",
            "/gateway/policy",
        ):
            assert client.get(path).status_code == 401
            assert client.get(path, headers={"Authorization": f"Bearer {pt_token}"}).status_code == 403
            assert client.get(path, headers={"Authorization": f"Bearer {admin_token}"}).status_code == 200

        # WebSocket không token hoặc token PATIENT bị đóng mã 1008 Policy Violation
        with pytest.raises(WebSocketDisconnect) as exc_anon:
            with client.websocket_connect("/ws/telemetry"):
                pass
        assert exc_anon.value.code == 1008

        with pytest.raises(WebSocketDisconnect) as exc_pt:
            with client.websocket_connect(f"/ws/telemetry?token={pt_token}"):
                pass
        assert exc_pt.value.code == 1008

        # WebSocket với ADMIN JWT kết nối thành công
        with client.websocket_connect(f"/ws/telemetry?token={admin_token}") as ws:
            ws.send_text("ping")


def test_logout_and_change_password_revoke_old_jwt_immediately():
    """POST /api/v1/auth/logout và /change-password thu hồi ngay JWT cũ trên AI Gateway."""
    with _make_client(mode="ENFORCE", clock_hour=10) as client:
        # 1. Logout thu hồi ngay jti -> dùng lại ăn 401 REVOKED_TOKEN
        doc_token = _login(client, "bs.minh@aegishealth.vn")
        lo = client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {doc_token}"})
        assert lo.status_code == 200
        assert lo.json()["logged_out"] is True

        replay = client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {doc_token}"})
        assert replay.status_code == 401
        assert replay.headers["X-Aegis-Decision"] == "REVOKED_TOKEN"

        # 2. Change-password thu hồi jti cũ và cấp JWT mới hoạt động bình thường
        pt_token = _login(client, "bn.an@aegishealth.vn")
        cp = client.post(
            "/api/v1/auth/change-password",
            headers={"Authorization": f"Bearer {pt_token}"},
            json={"current_password": "Aegis@123", "new_password": "PatientNewPass@2026"},
        )
        assert cp.status_code == 200, cp.text
        new_token = cp.json()["access_token"]

        old_use = client.get("/api/v1/records", headers={"Authorization": f"Bearer {pt_token}"})
        assert old_use.status_code == 401
        assert old_use.headers["X-Aegis-Decision"] == "REVOKED_TOKEN"

        new_use = client.get("/api/v1/records", headers={"Authorization": f"Bearer {new_token}"})
        assert new_use.status_code == 200


def test_register_clean_allowed_bopla_blocked_and_spam_rate_limited():
    """Đăng ký bệnh nhân sạch phải ALLOW ở ENFORCE mode; chèn role=ADMIN bị chặn BOPLA; spam vượt ngưỡng ăn 429."""
    with _make_client(mode="ENFORCE", clock_hour=10, register_max_per_window=2) as client:
        # 1. Chèn role=ADMIN -> chặn ngay 403 BOPLA_MASS_ASSIGNMENT
        evil = client.post(
            "/api/v1/auth/register",
            json={
                "full_name": "Evil User",
                "email": "evil.reg@gmail.com",
                "password": "Password@123",
                "role": "ADMIN",
            },
        )
        assert evil.status_code == 403
        assert evil.headers["X-Aegis-Class"] == "BOPLA_MASS_ASSIGNMENT"

        # 2. Hai lượt đăng ký sạch -> 201 ALLOW (không False Positive trong ENFORCE mode)
        for i in range(2):
            ok = client.post(
                "/api/v1/auth/register",
                json={
                    "full_name": f"Bệnh Nhân Mới {i}",
                    "email": f"clean.pt.{i}@gmail.com",
                    "password": "Password@123",
                },
            )
            assert ok.status_code == 201, ok.text
            assert ok.headers["X-Aegis-Decision"] == "ALLOW"

        # 3. Lượt thứ 3 trong cửa sổ -> 429 REGISTER_ABUSE
        spam = client.post(
            "/api/v1/auth/register",
            json={
                "full_name": "Spam Account",
                "email": "clean.pt.spam@gmail.com",
                "password": "Password@123",
            },
        )
        assert spam.status_code == 429
        assert spam.headers["X-Aegis-Class"] == "REGISTER_ABUSE"


def test_gateway_proxy_secret_boundary_and_query_patient_bola():
    """EHR bật REQUIRE_GATEWAY_PROXY vẫn chạy trơn tru qua Gateway, và Gateway bắt BOLA trên ?patient_id=."""
    with _make_client(mode="ENFORCE", clock_hour=10, require_gateway_proxy=True) as client:
        pt_token = _login(client, "bn.an@aegishealth.vn")
        headers = {"Authorization": f"Bearer {pt_token}"}

        # Lưu lượng hợp lệ đi qua Gateway (tự chèn X-Aegis-Proxy-Secret) -> 200 OK
        own = client.get("/api/v1/prescriptions", headers=headers)
        assert own.status_code == 200

        # Bệnh nhân #1 gọi GET /api/v1/prescriptions?patient_id=2 -> Gateway bắt BOLA_IDOR!
        bola = client.get("/api/v1/prescriptions?patient_id=2", headers=headers)
        assert bola.status_code == 403
        assert bola.headers["X-Aegis-Class"] == "BOLA_IDOR"


def test_closed_loop_hospital_workflow_zero_false_positives_and_bfla_blocks():
    """Ở chế độ ENFORCE: luồng Đặt lịch -> Triage -> Lập bệnh án -> Xét nghiệm -> Chốt bệnh án đạt 0% False Positive, còn tấn công BOLA/BFLA bị chặn ngay."""
    with _make_client(mode="ENFORCE", clock_hour=10) as client:
        # Nâng ngưỡng auto_revoke lên 99.5 để test tuần tự nhiều mũi tấn công bằng cùng 1 phiên bệnh nhân
        client.patch("/gateway/policy", json={"auto_revoke_threshold": 99.5})

        pt_h = {"Authorization": f"Bearer {_login(client, 'bn.an@aegishealth.vn')}"}
        nurse_h = {"Authorization": f"Bearer {_login(client, 'dd.hoa@aegishealth.vn')}"}
        doc_h = {"Authorization": f"Bearer {_login(client, 'bs.minh@aegishealth.vn')}"}

        # 1. Bệnh nhân đặt lịch hợp lệ (có department_id trong body) -> 201 ALLOW (0% False Positive BOPLA)
        ap_res = client.post(
            "/api/v1/appointments",
            headers=pt_h,
            json={"department_id": 1, "preferred_date": "2026-12-22", "reason": "Khám tim mạch định kỳ"},
        )
        assert ap_res.status_code == 201, ap_res.text
        assert ap_res.headers["X-Aegis-Decision"] == "ALLOW"
        ap_id = ap_res.json()["id"]

        # 2. Bệnh nhân cố BOLA đặt lịch hộ patient_id=2 -> bị Gateway chặn 403 BOLA_IDOR
        bola_ap = client.post(
            "/api/v1/appointments",
            headers=pt_h,
            json={"patient_id": 2, "department_id": 1, "preferred_date": "2026-12-22", "reason": "BOLA"},
        )
        assert bola_ap.status_code == 403
        assert bola_ap.headers["X-Aegis-Class"] == "BOLA_IDOR"

        # 3. Bệnh nhân cố leo thang đặc quyền BFLA vào Triage, Lab Results, Finalize & Admin Users -> 403 BFLA
        bfla_triage = client.patch(
            f"/api/v1/appointments/{ap_id}/triage",
            headers=pt_h,
            json={"triage_vitals": "HA 120/80", "priority": "URGENT"},
        )
        assert bfla_triage.status_code == 403
        assert bfla_triage.headers["X-Aegis-Class"] == "BFLA"

        bfla_lab = client.post(
            "/api/v1/lab-results",
            headers=pt_h,
            json={
                "patient_id": 1,
                "test_name": "CRP",
                "result_value": "1.0",
                "reference_range": "<5",
                "interpretation": "Fake",
            },
        )
        assert bfla_lab.status_code == 403
        assert bfla_lab.headers["X-Aegis-Class"] == "BFLA"

        bfla_fin = client.post("/api/v1/records/1/finalize", headers=pt_h)
        assert bfla_fin.status_code == 403
        assert bfla_fin.headers["X-Aegis-Class"] == "BFLA"

        bfla_admin = client.post(
            "/api/v1/admin/users",
            headers=pt_h,
            json={
                "full_name": "Hacker",
                "email": "hacker@evil.vn",
                "password": "Password@123",
                "role": "ADMIN",
                "shift_start_hour": 0,
                "shift_end_hour": 24,
            },
        )
        assert bfla_admin.status_code == 403
        assert bfla_admin.headers["X-Aegis-Class"] == "BFLA"

        # 4. Điều dưỡng Triage hợp lệ (có assigned_doctor_id) & nhập xét nghiệm -> ALLOW
        tri = client.patch(
            f"/api/v1/appointments/{ap_id}/triage",
            headers=nurse_h,
            json={
                "triage_vitals": "HA 130/82 mmHg | Mạch 76 l/p | SpO2 99%",
                "priority": "NORMAL",
                "assigned_doctor_id": 2,
            },
        )
        assert tri.status_code == 200, tri.text
        assert tri.headers["X-Aegis-Decision"] == "ALLOW"

        lab_ok = client.post(
            "/api/v1/lab-results",
            headers=nurse_h,
            json={
                "patient_id": 1,
                "test_name": "Công thức máu (CBC)",
                "result_value": "WBC 7.2 G/L",
                "reference_range": "4.0–10.0 G/L",
                "interpretation": "Trong giới hạn bình thường",
            },
        )
        assert lab_ok.status_code == 201, lab_ok.text
        assert lab_ok.headers["X-Aegis-Decision"] == "ALLOW"

        # 5. Bác sĩ hoàn tất lượt khám (có status trong body) & chốt bệnh án -> ALLOW
        done = client.patch(
            f"/api/v1/appointments/{ap_id}/status",
            headers=doc_h,
            json={"status": "COMPLETED", "medical_record_id": 1},
        )
        assert done.status_code == 200, done.text
        assert done.headers["X-Aegis-Decision"] == "ALLOW"

        fin_ok = client.post("/api/v1/records/1/finalize", headers=doc_h)
        assert fin_ok.status_code == 200, fin_ok.text
        assert fin_ok.headers["X-Aegis-Decision"] == "ALLOW"


def test_dynamic_abac_zero_second_cache_invalidation_on_assignment():
    """Admin gán hoặc thu hồi phân công Bác sĩ – Bệnh nhân -> AI Gateway xóa cache ABAC trong 0 giây, nhận diện ngay lập tức."""
    with _make_client(mode="MONITOR", clock_hour=10) as client:
        doc_h = {"Authorization": f"Bearer {_login(client, 'bs.minh@aegishealth.vn')}"}
        admin_h = {"Authorization": f"Bearer {_login(client, 'admin@aegishealth.vn')}"}

        # 1. Làm ấm bộ nhớ đệm context cache của bs.minh (Tim mạch) trên bệnh án #1
        warm = client.get("/api/v1/records/1", headers=doc_h)
        assert warm.status_code == 200

        # Trước khi gán: bs.minh truy cập bệnh án #5 (Thần kinh) -> unassigned_patient_access = 1
        before = client.get("/api/v1/records/5", headers=doc_h)
        assert before.status_code == 200
        ev_before = client.get("/gateway/events", params={"limit": 1}).json()[0]
        assert ev_before["features"]["unassigned_patient_access"] == 1

        # 2. Admin gán bs.minh (#2) hội chẩn bệnh nhân #5 -> Gateway tự động xóa context cache (0 giây!)
        assigned = client.post(
            "/api/v1/admin/assignments",
            headers=admin_h,
            json={"doctor_user_id": 2, "patient_id": 5},
        )
        assert assigned.status_code == 201, assigned.text
        assert assigned.headers["X-Aegis-Decision"] == "ALLOW"
        assign_id = assigned.json()["id"]

        # Ngay lập tức (không chờ 30s TTL): bs.minh xem lại bệnh án #5 -> unassigned_patient_access = 0!
        after_assign = client.get("/api/v1/records/5", headers=doc_h)
        assert after_assign.status_code == 200
        ev_assigned = client.get("/gateway/events", params={"limit": 1}).json()[0]
        assert ev_assigned["features"]["unassigned_patient_access"] == 0

        # 3. Admin thu hồi phân công -> Gateway xóa cache tức thì -> unassigned_patient_access trở lại 1 ngay!
        revoked = client.delete(f"/api/v1/admin/assignments/{assign_id}", headers=admin_h)
        assert revoked.status_code == 200
        assert revoked.headers["X-Aegis-Decision"] == "ALLOW"

        after_revoke = client.get("/api/v1/records/5", headers=doc_h)
        assert after_revoke.status_code == 200
        ev_revoked = client.get("/gateway/events", params={"limit": 1}).json()[0]
        assert ev_revoked["features"]["unassigned_patient_access"] == 1


def test_patient_chart_endpoint_allowed_for_owner_and_blocks_bola_at_gateway():
    """AI Gateway cho phép ALLOW (0% FP) khi bác sĩ/bệnh nhân mở đúng trang hồ sơ, và chặn cứng 403 BOLA_IDOR khi bệnh nhân đọc trang người khác."""
    with _make_client(mode="ENFORCE", clock_hour=10) as client:
        doc_h = {"Authorization": f"Bearer {_login(client, 'bs.minh@aegishealth.vn')}"}
        pt_h = {"Authorization": f"Bearer {_login(client, 'bn.an@aegishealth.vn')}"}

        # 1. Bác sĩ mở trang bệnh nhân phụ trách (#1) -> 200 ALLOW
        doc_ok = client.get("/api/v1/patients/1/chart", headers=doc_h)
        assert doc_ok.status_code == 200, doc_ok.text
        assert doc_ok.headers["X-Aegis-Decision"] == "ALLOW"

        # 2. Bệnh nhân #1 mở trang chính mình -> 200 ALLOW
        pt_ok = client.get("/api/v1/patients/1/chart", headers=pt_h)
        assert pt_ok.status_code == 200, pt_ok.text
        assert pt_ok.headers["X-Aegis-Decision"] == "ALLOW"

        # 3. Bệnh nhân #1 cố mở trang BN #2 -> AI Gateway chặn ngay 403 BOLA_IDOR!
        pt_bola = client.get("/api/v1/patients/2/chart", headers=pt_h)
        assert pt_bola.status_code == 403
        assert pt_bola.headers["X-Aegis-Class"] == "BOLA_IDOR"


def test_gateway_patient_self_profile_normal_and_bopla_block():
    """AI Gateway cho phép bệnh nhân tự cập nhật thông tin cá nhân hợp lệ (ALLOW, 0% FP) và chặn 403 BOPLA nếu chèn trường đặc quyền."""
    with _make_client(mode="ENFORCE", clock_hour=10) as client:
        client.patch("/gateway/policy", json={"auto_revoke_threshold": 99.5})
        pt_h = {"Authorization": f"Bearer {_login(client, 'bn.an@aegishealth.vn')}"}

        # 1. Payload whitelist sạch -> 200 ALLOW (NORMAL)
        ok_res = client.patch(
            "/api/v1/patients/me",
            headers=pt_h,
            json={
                "phone": "0901-222-333",
                "allergies": "Penicillin (nổi mề đay toàn thân năm 2021)",
            },
        )
        assert ok_res.status_code == 200, ok_res.text
        assert ok_res.headers["X-Aegis-Decision"] == "ALLOW"
        assert ok_res.headers["X-Aegis-Class"] == "NORMAL"

        # 2. Chèn trường đặc quyền role / department_id -> AI Gateway chặn ngay 403 BOPLA_MASS_ASSIGNMENT!
        bopla_res = client.patch(
            "/api/v1/patients/me",
            headers=pt_h,
            json={"phone": "0901-222-333", "role": "ADMIN", "department_id": 3},
        )
        assert bopla_res.status_code == 403
        assert bopla_res.headers["X-Aegis-Class"] == "BOPLA_MASS_ASSIGNMENT"


def test_gateway_cdss_allows_assigned_doctor_and_blocks_patient_bfla():
    """AI Gateway cho phép bác sĩ phụ trách chạy CDSS (ALLOW 0% FP) và chặn 403 BFLA khi Bệnh nhân cố gọi /cdss."""
    with _make_client(mode="ENFORCE", clock_hour=10) as client:
        doc_h = {"Authorization": f"Bearer {_login(client, 'bs.minh@aegishealth.vn')}"}
        pt_h = {"Authorization": f"Bearer {_login(client, 'bn.an@aegishealth.vn')}"}

        # 1. Bác sĩ phụ trách gọi GET & POST /patients/1/cdss -> 200 ALLOW (NORMAL)
        ok_get = client.get("/api/v1/patients/1/cdss", headers=doc_h)
        assert ok_get.status_code == 200, ok_get.text
        assert ok_get.headers["X-Aegis-Decision"] == "ALLOW"
        assert ok_get.headers["X-Aegis-Class"] == "NORMAL"

        ok_post = client.post(
            "/api/v1/patients/1/cdss",
            headers=doc_h,
            json={"use_llm": False, "draft_medication": "Amoxicillin 500mg"},
        )
        assert ok_post.status_code == 200, ok_post.text
        assert ok_post.headers["X-Aegis-Decision"] == "ALLOW"

        # 2. Bệnh nhân cố gọi /patients/1/cdss -> AI Gateway chặn cứng 403 BFLA!
        pt_bfla = client.get("/api/v1/patients/1/cdss", headers=pt_h)
        assert pt_bfla.status_code == 403
        assert pt_bfla.headers["X-Aegis-Class"] == "BFLA"






