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


def test_closed_loop_appointment_triage_exam_lab_and_finalize():
    """Kiểm chứng khép kín M1 + M3: BN đặt lịch -> Điều dưỡng Triage -> Bác sĩ khám, lập bệnh án, nhập xét nghiệm & chốt khóa sửa."""
    with _make_test_client() as client:
        # Bật chế độ phòng thủ chặt ở EHR Core để kiểm chứng RBAC trực tiếp
        client.patch(
            "/internal/lab-config",
            headers={"X-Internal-Service-Key": "test-internal-key"},
            json={
                "vuln_bola_records": False,
                "vuln_bfla_endpoints": False,
                "vuln_bopla_mass_assignment": False,
            },
        )
        pt_token = _login(client, "bn.an@aegishealth.vn")
        nurse_token = _login(client, "dd.hoa@aegishealth.vn")
        doc_token = _login(client, "bs.minh@aegishealth.vn")
        admin_token = _login(client, "admin@aegishealth.vn")

        pt_h = {"Authorization": f"Bearer {pt_token}"}
        nurse_h = {"Authorization": f"Bearer {nurse_token}"}
        doc_h = {"Authorization": f"Bearer {doc_token}"}
        admin_h = {"Authorization": f"Bearer {admin_token}"}

        # 1. Danh mục khoa & bác sĩ
        depts = client.get("/api/v1/departments", headers=pt_h)
        assert depts.status_code == 200 and len(depts.json()) >= 3
        docs = client.get("/api/v1/doctors", headers=nurse_h)
        assert docs.status_code == 200 and len(docs.json()) >= 2

        # 2. Bệnh nhân đặt lịch khám Tim mạch (WAITING)
        created_ap = client.post(
            "/api/v1/appointments",
            headers=pt_h,
            json={
                "department_id": 1,
                "preferred_date": "2026-12-20",
                "reason": "Đau tức ngực nhẹ khi gắng sức và đo huyết áp tại nhà 150/95",
            },
        )
        assert created_ap.status_code == 201, created_ap.text
        ap = created_ap.json()
        assert ap["status"] == "WAITING"
        ap_id = ap["id"]

        # Bệnh nhân không được tự Triage hoặc nhập kết quả xét nghiệm
        assert (
            client.patch(
                f"/api/v1/appointments/{ap_id}/triage",
                headers=pt_h,
                json={"triage_vitals": "HA 120/80 mmHg", "priority": "URGENT"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/v1/lab-results",
                headers=pt_h,
                json={
                    "patient_id": 1,
                    "test_name": "CRP",
                    "result_value": "2.0 mg/L",
                    "reference_range": "< 5.0 mg/L",
                    "interpretation": "Bình thường",
                },
            ).status_code
            == 403
        )

        # 3. Điều dưỡng sàng lọc Triage + gắn Bác sĩ Minh (#2)
        triaged = client.patch(
            f"/api/v1/appointments/{ap_id}/triage",
            headers=nurse_h,
            json={
                "triage_vitals": "HA 152/94 mmHg | Mạch 88 l/p | SpO2 98% | Nhiệt độ 36.8°C",
                "priority": "URGENT",
                "triage_notes": "Bệnh nhân tỉnh táo, huyết áp cao cần ưu tiên phòng khám số 1.",
                "assigned_doctor_id": 2,
            },
        )
        assert triaged.status_code == 200, triaged.text
        assert triaged.json()["status"] == "TRIAGED"
        assert triaged.json()["priority"] == "URGENT"
        assert triaged.json()["assigned_doctor_id"] == 2

        # 4. Điều dưỡng nhập kết quả xét nghiệm cận lâm sàng
        lab = client.post(
            "/api/v1/lab-results",
            headers=nurse_h,
            json={
                "patient_id": 1,
                "test_name": "Lipid máu toàn phần",
                "result_value": "LDL 3.4 mmol/L",
                "reference_range": "LDL < 2.6 mmol/L",
                "interpretation": "Tăng LDL nhẹ",
            },
        )
        assert lab.status_code == 201, lab.text

        # 5. Bác sĩ tiếp nhận -> lập bệnh án -> hoàn tất lượt khám
        in_exam = client.patch(f"/api/v1/appointments/{ap_id}/status", headers=doc_h, json={"status": "IN_EXAM"})
        assert in_exam.status_code == 200 and in_exam.json()["status"] == "IN_EXAM"

        rec = client.post(
            "/api/v1/records",
            headers=doc_h,
            json={
                "patient_id": 1,
                "icd10_code": "I10",
                "diagnosis": "Tăng huyết áp vô căn cơn nhẹ",
                "vitals_summary": "HA 152/94 mmHg | Mạch 88 l/p | SpO2 98%",
                "clinical_notes": "S - Lý do khám: Đau ngực nhẹ.\nP - Kế hoạch: Điều chỉnh liều Amlodipine.",
            },
        )
        assert rec.status_code == 201, rec.text
        rec_id = rec.json()["id"]

        done_ap = client.patch(
            f"/api/v1/appointments/{ap_id}/status",
            headers=doc_h,
            json={"status": "COMPLETED", "medical_record_id": rec_id},
        )
        assert done_ap.status_code == 200
        assert done_ap.json()["status"] == "COMPLETED"
        assert done_ap.json()["medical_record_id"] == rec_id

        # 6. Chốt bệnh án (FINALIZED) -> Bác sĩ/Điều dưỡng sửa bị 409 Conflict; ADMIN vẫn có quyền hiệu chỉnh
        fin = client.post(f"/api/v1/records/{rec_id}/finalize", headers=doc_h)
        assert fin.status_code == 200
        assert fin.json()["status"] == "FINALIZED"

        locked_edit = client.patch(
            f"/api/v1/records/{rec_id}",
            headers=doc_h,
            json={"clinical_notes": "Cố sửa sau khi đã chốt"},
        )
        assert locked_edit.status_code == 409

        admin_edit = client.patch(
            f"/api/v1/records/{rec_id}",
            headers=admin_h,
            json={"clinical_notes": "Hiệu chỉnh hành chính bởi Quản trị viên"},
        )
        assert admin_edit.status_code == 200


def test_hospital_admin_staff_shifts_lock_and_assignments():
    """Kiểm chứng M2: Chỉ ADMIN được tạo nhân sự, sửa ca trực, khóa/mở tài khoản và gán/thu hồi phân công Bác sĩ–BN."""
    with _make_test_client() as client:
        doc_h = {"Authorization": f"Bearer {_login(client, 'bs.minh@aegishealth.vn')}"}
        admin_h = {"Authorization": f"Bearer {_login(client, 'admin@aegishealth.vn')}"}

        # Non-admin bị chặn 403 trên mọi route /api/v1/admin/*
        assert client.get("/api/v1/admin/users", headers=doc_h).status_code == 403
        assert client.get("/api/v1/admin/assignments", headers=doc_h).status_code == 403

        # Admin tạo bác sĩ mới kèm khung ca trực ABAC
        created_doc = client.post(
            "/api/v1/admin/users",
            headers=admin_h,
            json={
                "full_name": "BS. Lê Hoàng Nam",
                "email": "bs.nam@aegishealth.vn",
                "password": "DoctorPass@2026",
                "role": "DOCTOR",
                "department_id": 2,
                "shift_start_hour": 8,
                "shift_end_hour": 17,
            },
        )
        assert created_doc.status_code == 201, created_doc.text
        new_doc_id = created_doc.json()["id"]

        # Admin không thể tự khóa chính mình
        me_admin = client.get("/api/v1/auth/me", headers=admin_h).json()
        assert (
            client.patch(f"/api/v1/admin/users/{me_admin['id']}", headers=admin_h, json={"is_active": False}).status_code
            == 400
        )

        # Admin sửa ca trực & khóa bác sĩ mới -> bác sĩ bị khóa không thể login (403)
        patched = client.patch(
            f"/api/v1/admin/users/{new_doc_id}",
            headers=admin_h,
            json={"shift_start_hour": 6, "shift_end_hour": 14, "is_active": False},
        )
        assert patched.status_code == 200
        assert patched.json()["shift_start_hour"] == 6
        assert patched.json()["is_active"] is False

        assert (
            client.post("/api/v1/auth/login", json={"email": "bs.nam@aegishealth.vn", "password": "DoctorPass@2026"}).status_code
            == 403
        )

        # Mở khóa lại -> đăng nhập bình thường
        client.patch(f"/api/v1/admin/users/{new_doc_id}", headers=admin_h, json={"is_active": True})
        assert (
            client.post("/api/v1/auth/login", json={"email": "bs.nam@aegishealth.vn", "password": "DoctorPass@2026"}).status_code
            == 200
        )

        # Gán & thu hồi phân công Bác sĩ – Bệnh nhân
        assign = client.post(
            "/api/v1/admin/assignments",
            headers=admin_h,
            json={"doctor_user_id": new_doc_id, "patient_id": 1},
        )
        assert assign.status_code == 201, assign.text
        assign_id = assign.json()["id"]
        assert any(a["id"] == assign_id for a in client.get("/api/v1/admin/assignments", headers=admin_h).json())

        revoked = client.delete(f"/api/v1/admin/assignments/{assign_id}", headers=admin_h)
        assert revoked.status_code == 200
        assert not any(a["id"] == assign_id for a in client.get("/api/v1/admin/assignments", headers=admin_h).json())


def test_patient_chart_endpoint_returns_rich_soap_and_enforces_rbac():
    """Kiểm chứng GET /api/v1/patients/{id}/chart trả đủ thông tin y khoa, bệnh án SOAP 4 khối, xét nghiệm, đơn thuốc và chặn BOLA."""
    with _make_test_client() as client:
        client.patch(
            "/internal/lab-config",
            headers={"X-Internal-Service-Key": "test-internal-key"},
            json={"vuln_bola_records": False, "vuln_bfla_endpoints": False, "vuln_bopla_mass_assignment": False},
        )
        pt_h = {"Authorization": f"Bearer {_login(client, 'bn.an@aegishealth.vn')}"}
        doc_h = {"Authorization": f"Bearer {_login(client, 'bs.minh@aegishealth.vn')}"}

        # 1. Bác sĩ phụ trách mở trang bệnh nhân #1 -> trả đầy đủ nhóm máu, dị ứng, bệnh nền, SOAP, labs, rx, appointments
        chart = client.get("/api/v1/patients/1/chart", headers=doc_h)
        assert chart.status_code == 200, chart.text
        data = chart.json()
        assert data["patient"]["patient_code"] == "BN-001"
        assert data["patient"]["blood_type"] == "O+"
        assert "Penicillin" in data["patient"]["allergies"]
        assert "BS. Trần Quang Minh" in data["patient"]["assigned_doctor_names"]
        assert len(data["records"]) >= 1
        assert "[S - Lý do khám & Triệu chứng]" in data["records"][0]["clinical_notes"]
        assert "BMI" in data["records"][0]["vitals_summary"]
        assert len(data["lab_results"]) >= 3
        assert len(data["prescriptions"]) >= 1
        assert len(data["appointments"]) >= 1

        # 2. Bệnh nhân #1 xem trang chính mình OK, nhưng bị chặn 403 khi xem trang BN #2
        assert client.get("/api/v1/patients/1/chart", headers=pt_h).status_code == 200
        assert client.get("/api/v1/patients/2/chart", headers=pt_h).status_code == 403

        # 3. Bác sĩ Tim mạch bị chặn 403 khi mở trang bệnh nhân #8 (Khoa Tâm thần chưa phân công)
        assert client.get("/api/v1/patients/8/chart", headers=doc_h).status_code == 403


def test_patient_self_profile_update_and_rbac():
    """Bệnh nhân tự cập nhật thông tin cá nhân & khai báo dị ứng qua PATCH /api/v1/patients/me; Bác sĩ gọi bị chặn 403."""
    with _make_test_client() as client:
        pt_h = {"Authorization": f"Bearer {_login(client, 'bn.an@aegishealth.vn')}"}
        doc_h = {"Authorization": f"Bearer {_login(client, 'bs.minh@aegishealth.vn')}"}

        res = client.patch(
            "/api/v1/patients/me",
            headers=pt_h,
            json={
                "phone": "0909-888-777",
                "blood_type": "O+",
                "insurance_code": "DN479***9999",
                "allergies": "Penicillin, Hải sản vỏ cứng",
                "department_id": 3,
                "patient_code": "HACK-999",
            },
        )
        assert res.status_code == 200, res.text
        updated = res.json()
        assert updated["phone"] == "0909-888-777"
        assert updated["insurance_code"] == "DN479***9999"
        assert "Hải sản vỏ cứng" in updated["allergies"]
        # Whitelist bảo vệ: tuyệt đối không cho đổi department_id hay patient_code
        assert updated["department_id"] == 1
        assert updated["patient_code"] == "BN-001"

        # Xác nhận dữ liệu phản ánh ngay trên GET /patients/1/chart
        chart = client.get("/api/v1/patients/1/chart", headers=pt_h)
        assert chart.status_code == 200
        assert chart.json()["patient"]["phone"] == "0909-888-777"

        # Bác sĩ không được dùng endpoint tự cập nhật của Bệnh nhân
        doc_res = client.patch("/api/v1/patients/me", headers=doc_h, json={"phone": "0911-111-111"})
        assert doc_res.status_code == 403


def test_cdss_clinical_assistant_hazards_and_rbac():
    """Kiểm chứng Trợ lý Bệnh án CDSS: NEWS2, phát hiện dị ứng chéo Penicillin-Amoxicillin, LDL-C vượt ngưỡng & RBAC."""
    with _make_test_client() as client:
        client.patch(
            "/internal/lab-config",
            headers={"X-Internal-Service-Key": "test-internal-key"},
            json={"vuln_bola_records": False, "vuln_bfla_endpoints": False, "vuln_bopla_mass_assignment": False},
        )
        doc_h = {"Authorization": f"Bearer {_login(client, 'bs.minh@aegishealth.vn')}"}
        pt_h = {"Authorization": f"Bearer {_login(client, 'bn.an@aegishealth.vn')}"}

        # 1. Bác sĩ phụ trách gọi GET /patients/1/cdss -> trả điểm NEWS2 + cảnh báo LDL & Tim mạch
        res = client.get("/api/v1/patients/1/cdss", headers=doc_h)
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["patient_code"] == "BN-001"
        assert "news2" in body and len(body["news2"]["components"]) >= 4
        assert any(h["id"] == "lab-high-ldl" for h in body["hazards"])
        assert len(body["summary_bullets"]) >= 2

        # 2. Kiểm tra thuốc dự kiến Amoxicillin 500mg trên BN #1 (dị ứng Penicillin) -> phát hiện dị ứng chéo HIGH
        draft_res = client.post(
            "/api/v1/patients/1/cdss",
            headers=doc_h,
            json={"use_llm": False, "draft_medication": "Amoxicillin 500mg"},
        )
        assert draft_res.status_code == 200, draft_res.text
        draft_hazards = draft_res.json()["hazards"]
        assert any(h["id"] == "draft-allergy-conflict" and h["severity"] == "HIGH" for h in draft_hazards)

        # 3. Bệnh nhân gọi /cdss bị chặn 403 BFLA; Bác sĩ Tim mạch gọi BN #8 (chưa phân công) bị chặn 403
        assert client.get("/api/v1/patients/1/cdss", headers=pt_h).status_code == 403
        assert client.get("/api/v1/patients/8/cdss", headers=doc_h).status_code == 403







