from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import (
    Appointment,
    Department,
    DoctorPatientAssignment,
    LabResult,
    LabSecurityConfig,
    MedicalRecord,
    Patient,
    Prescription,
    User,
)
from .security import hash_password

DEFAULT_DEMO_PASSWORD = "Aegis@123"


def _seed_sample_appointments_if_empty(db: Session) -> None:
    if db.scalar(select(Appointment).limit(1)) is not None:
        return
    p1 = db.get(Patient, 1)
    p4 = db.get(Patient, 4)
    if p1 is None or p4 is None:
        return
    samples = [
        Appointment(
            patient_id=p4.id,
            department_id=p4.department_id,
            assigned_doctor_id=None,
            triage_nurse_id=None,
            reason="Khám định kỳ hở van hai lá, đôi lúc hồi hộp nhẹ cuối ngày.",
            preferred_date="2026-12-16",
            priority="NORMAL",
            status="WAITING",
        ),
        Appointment(
            patient_id=p1.id,
            department_id=p1.department_id,
            assigned_doctor_id=2 if db.get(User, 2) is not None else None,
            triage_nurse_id=5 if db.get(User, 5) is not None else None,
            reason="Đo huyết áp tại nhà sáng nay tăng 146/90 mmHg, hơi đau đầu vùng gáy.",
            preferred_date="2026-12-15",
            priority="URGENT",
            triage_vitals="HA 146/90 mmHg | Mạch 82 l/p | SpO2 98% | Nhiệt độ 36.7 °C | Nhịp thở 18 l/p",
            triage_notes="Đã sàng lọc sinh hiệu tại quầy Điều dưỡng, ưu tiên chuyển BS. Trần Quang Minh.",
            status="TRIAGED",
        ),
    ]
    db.add_all(samples)
    db.commit()


def seed_database(db: Session) -> None:
    """Khởi tạo dữ liệu bệnh viện mẫu thực tế (idempotent — chỉ tạo nếu DB đang trống)."""
    existing_dept = db.scalar(select(Department).limit(1))
    if existing_dept is not None:
        if db.get(LabSecurityConfig, 1) is None:
            db.add(LabSecurityConfig(id=1))
            db.commit()
        _seed_sample_appointments_if_empty(db)
        return

    # 1. Khoa phòng
    depts = [
        Department(id=1, code="CARD", name="Khoa Tim mạch"),
        Department(id=2, code="PED", name="Khoa Nhi"),
        Department(id=3, code="PSYCH", name="Khoa Tâm thần"),
        Department(id=4, code="SURG", name="Khoa Ngoại tổng hợp"),
    ]
    db.add_all(depts)
    db.flush()

    pw_hash = hash_password(DEFAULT_DEMO_PASSWORD)

    # 2. Tài khoản người dùng (4 vai trò bệnh viện thực tế)
    users = [
        User(
            id=1,
            email="admin@aegishealth.vn",
            password_hash=pw_hash,
            full_name="Nguyễn Hữu Phú (Quản trị & SOC)",
            role="ADMIN",
            department_id=None,
            shift_start_hour=0,
            shift_end_hour=24,
        ),
        User(
            id=2,
            email="bs.minh@aegishealth.vn",
            password_hash=pw_hash,
            full_name="BS. Trần Quang Minh",
            role="DOCTOR",
            department_id=1,
            shift_start_hour=7,
            shift_end_hour=19,
        ),
        User(
            id=3,
            email="bs.hung@aegishealth.vn",
            password_hash=pw_hash,
            full_name="BS. Lê Văn Hùng",
            role="DOCTOR",
            department_id=2,
            shift_start_hour=7,
            shift_end_hour=19,
        ),
        User(
            id=4,
            email="bs.lan@aegishealth.vn",
            password_hash=pw_hash,
            full_name="BS. Phạm Thị Lan",
            role="DOCTOR",
            department_id=3,
            shift_start_hour=8,
            shift_end_hour=17,
        ),
        User(
            id=5,
            email="dd.hoa@aegishealth.vn",
            password_hash=pw_hash,
            full_name="ĐD. Võ Thị Hoa",
            role="NURSE",
            department_id=1,
            shift_start_hour=7,
            shift_end_hour=19,
        ),
        User(
            id=6,
            email="bn.an@aegishealth.vn",
            password_hash=pw_hash,
            full_name="Nguyễn Văn An",
            role="PATIENT",
            department_id=1,
            shift_start_hour=0,
            shift_end_hour=24,
        ),
        User(
            id=7,
            email="bn.binh@aegishealth.vn",
            password_hash=pw_hash,
            full_name="Trần Thị Bình",
            role="PATIENT",
            department_id=1,
            shift_start_hour=0,
            shift_end_hour=24,
        ),
    ]
    db.add_all(users)
    db.flush()

    # 3. 12 Bệnh nhân phân bổ ở 4 khoa
    patients_data = [
        (1, "BN-001", "Nguyễn Văn An", "1986-04-12", "Nam", "0901-112-001", "079086***101", 1, 6),
        (2, "BN-002", "Trần Thị Bình", "1979-09-23", "Nữ", "0901-112-002", "079179***102", 1, 7),
        (3, "BN-003", "Lê Hoàng Cường", "1968-11-04", "Nam", "0901-112-003", "079068***103", 1, None),
        (4, "BN-004", "Phạm Minh Dung", "1991-02-17", "Nữ", "0901-112-004", "079191***104", 1, None),
        (5, "BN-005", "Bé Hoàng Gia Bảo", "2019-06-08", "Nam", "0902-223-005", "079219***105", 2, None),
        (6, "BN-006", "Bé Đặng Ngọc Hân", "2021-01-19", "Nữ", "0902-223-006", "079321***106", 2, None),
        (7, "BN-007", "Bé Bùi Tuấn Kiệt", "2017-10-30", "Nam", "0902-223-007", "079217***107", 2, None),
        (8, "BN-008", "Đỗ Thanh Lâm", "1994-07-15", "Nam", "0903-334-008", "079094***108", 3, None),
        (9, "BN-009", "Ngô Thị Mai", "1989-12-03", "Nữ", "0903-334-009", "079189***109", 3, None),
        (10, "BN-010", "Vũ Quốc Nam", "1997-05-22", "Nam", "0903-334-010", "079097***110", 3, None),
        (11, "BN-011", "Trịnh Thị Oanh", "1975-08-14", "Nữ", "0904-445-011", "079175***111", 4, None),
        (12, "BN-012", "Hồ Đức Phúc", "1983-03-27", "Nam", "0904-445-012", "079083***112", 4, None),
    ]
    patients = [
        Patient(
            id=pid,
            patient_code=code,
            full_name=name,
            dob=dob,
            gender=gender,
            phone=phone,
            national_id_masked=nid,
            department_id=dept_id,
            user_id=uid,
        )
        for pid, code, name, dob, gender, phone, nid, dept_id, uid in patients_data
    ]
    db.add_all(patients)
    db.flush()

    # 4. Phân công Bác sĩ — Bệnh nhân phụ trách
    assignments = [
        # BS. Minh (Khoa Tim mạch) phụ trách BN 1..4
        DoctorPatientAssignment(doctor_user_id=2, patient_id=1),
        DoctorPatientAssignment(doctor_user_id=2, patient_id=2),
        DoctorPatientAssignment(doctor_user_id=2, patient_id=3),
        DoctorPatientAssignment(doctor_user_id=2, patient_id=4),
        # BS. Hùng (Khoa Nhi) phụ trách BN 5..7
        DoctorPatientAssignment(doctor_user_id=3, patient_id=5),
        DoctorPatientAssignment(doctor_user_id=3, patient_id=6),
        DoctorPatientAssignment(doctor_user_id=3, patient_id=7),
        # BS. Lan (Khoa Tâm thần) phụ trách BN 8..10
        DoctorPatientAssignment(doctor_user_id=4, patient_id=8),
        DoctorPatientAssignment(doctor_user_id=4, patient_id=9),
        DoctorPatientAssignment(doctor_user_id=4, patient_id=10),
        # Ngoại khoa (BN 11..12 tạm phân BS. Minh hội chẩn)
        DoctorPatientAssignment(doctor_user_id=2, patient_id=11),
    ]
    db.add_all(assignments)

    # 5. 12 Hồ sơ bệnh án
    records_data = [
        (1, 1, 1, 2, "I10", "Tăng huyết áp nguyên phát độ 2", "Theo dõi huyết áp buổi sáng, đáp ứng tốt với Amlodipine 5mg.", "HA 138/86 mmHg | Mạch 76 l/p | SpO2 98%", "NORMAL"),
        (2, 2, 1, 2, "I48.0", "Rung nhĩ cơn kịch phát", "Bệnh nhân hồi hộp nhẹ khi gắng sức, chỉ định theo dõi Holter ECG 24h.", "HA 124/78 mmHg | Mạch 92 l/p | SpO2 97%", "NORMAL"),
        (3, 3, 1, 2, "I25.1", "Bệnh tim thiếu máu cục bộ mạn", "Sau đặt stent LAD 6 tháng, tiếp tục kháng kết tập tiểu cầu kép.", "HA 130/80 mmHg | Mạch 68 l/p | SpO2 98%", "NORMAL"),
        (4, 4, 1, 2, "I34.0", "Hở van hai lá mức độ nhẹ", "Siêu âm tim ổn định, tái khám định kỳ sau 3 tháng.", "HA 116/72 mmHg | Mạch 74 l/p | SpO2 99%", "NORMAL"),
        (5, 5, 2, 3, "J21.9", "Viêm tiểu phế quản cấp ở trẻ nhỏ", "Ho đàm nhẹ, không co kéo cơ hô hấp, khí dung nước muối sinh lý.", "Nhiệt 37.6°C | Mạch 112 l/p | SpO2 97%", "NORMAL"),
        (6, 6, 2, 3, "J03.9", "Viêm amidan cấp mủ", "Sốt 2 ngày, đáp ứng hạ sốt Paracetamol, bù dịch đường uống.", "Nhiệt 38.1°C | Mạch 118 l/p | SpO2 98%", "NORMAL"),
        (7, 7, 2, 3, "J45.0", "Hen phế quản dị ứng kiểm soát tốt", "Duy trì dự phòng, hướng dẫn phụ huynh theo dõi lưu lượng đỉnh.", "Nhiệt 36.8°C | Mạch 94 l/p | SpO2 99%", "NORMAL"),
        (8, 8, 3, 4, "F32.1", "Giai đoạn trầm cảm mức độ vừa", "HỒ SƠ BẢO MẬT CAO: Đang trị liệu tâm lý kết hợp SSRI liều thấp, không ghi nhận ý định tự hại.", "HA 118/74 mmHg | Mạch 78 l/p | Giấc ngủ 5h/đêm", "RESTRICTED"),
        (9, 9, 3, 4, "F41.1", "Rối loạn lo âu lan tỏa", "HỒ SƠ BẢO MẬT CAO: Đáp ứng tốt với CBT tuần thứ 6, giảm cơn hoảng loạn.", "HA 122/76 mmHg | Mạch 84 l/p | Giấc ngủ 6h/đêm", "RESTRICTED"),
        (10, 10, 3, 4, "F51.0", "Rối loạn giấc ngủ không thực tổn", "HỒ SƠ BẢO MẬT CAO: Đánh giá stress công việc kéo dài, chỉnh vệ sinh giấc ngủ.", "HA 120/78 mmHg | Mạch 72 l/p | SpO2 99%", "RESTRICTED"),
        (11, 11, 4, 2, "K35.8", "Hậu phẫu nội soi ruột thừa ngày 3", "Vết mổ khô, không sốt, bắt đầu ăn cháo loãng.", "HA 120/75 mmHg | Nhiệt 36.9°C | Mạch 78 l/p", "NORMAL"),
        (12, 12, 4, None, "K80.2", "Sỏi túi mật không biến chứng", "Hội chẩn phẫu thuật nội soi cắt túi mật chương trình tuần tới.", "HA 128/82 mmHg | Nhiệt 36.7°C | Mạch 74 l/p", "NORMAL"),
    ]
    records = [
        MedicalRecord(
            id=rid,
            patient_id=pid,
            department_id=dept_id,
            assigned_doctor_id=doc_id,
            icd10_code=icd,
            diagnosis=diag,
            clinical_notes=notes,
            vitals_summary=vitals,
            sensitivity_level=sens,
        )
        for rid, pid, dept_id, doc_id, icd, diag, notes, vitals, sens in records_data
    ]
    db.add_all(records)

    # 6. Kết quả xét nghiệm
    labs = [
        LabResult(
            id=i,
            patient_id=i,
            department_id=records_data[i - 1][2],
            test_name="Lipid máu toàn phần" if i <= 4 else ("CRP định lượng" if i <= 7 else "Cortisol huyết thanh sáng"),
            result_value="LDL 3.1 mmol/L" if i <= 4 else ("14.2 mg/L" if i <= 7 else "465 nmol/L"),
            reference_range="< 2.6 mmol/L" if i <= 4 else ("< 5.0 mg/L" if i <= 7 else "138–635 nmol/L"),
            interpretation="Cần điều chỉnh chế độ ăn & theo dõi định kỳ" if i <= 4 else "Theo dõi lâm sàng theo phác đồ khoa",
        )
        for i in range(1, 13)
    ]
    db.add_all(labs)

    # 7. Đơn thuốc mẫu
    prescriptions = [
        Prescription(id=1, patient_id=1, doctor_user_id=2, medication_name="Amlodipine 5mg", dosage="1 viên/ngày", instructions="Uống sau ăn sáng."),
        Prescription(id=2, patient_id=2, doctor_user_id=2, medication_name="Bisoprolol 2.5mg", dosage="1 viên/ngày", instructions="Theo dõi nhịp tim trước khi uống."),
        Prescription(id=3, patient_id=5, doctor_user_id=3, medication_name="NaCl 0.9% khí dung", dosage="2 lần/ngày", instructions="Khí dung sáng - tối 10 phút."),
        Prescription(id=4, patient_id=8, doctor_user_id=4, medication_name="Sertraline 50mg", dosage="0.5 viên/ngày", instructions="Uống cố định buổi sáng, tái khám sau 2 tuần."),
    ]
    db.add_all(prescriptions)

    # 8. Lab Security Config mặc định bật lỗ hổng thực nghiệm để đối chứng Monitor vs Enforce
    db.add(
        LabSecurityConfig(
            id=1,
            vuln_bola_records=True,
            vuln_bfla_endpoints=True,
            vuln_bopla_mass_assignment=True,
        )
    )
    db.commit()
    _seed_sample_appointments_if_empty(db)
