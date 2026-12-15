from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import desc, or_, select
from sqlalchemy.orm import Session, joinedload

from ..deps import get_current_user, get_db
from ..models import (
    Appointment,
    Department,
    DoctorPatientAssignment,
    LabSecurityConfig,
    MedicalRecord,
    Patient,
    User,
)
from ..schemas import (
    AppointmentCreate,
    AppointmentOut,
    AppointmentStatusPatch,
    AppointmentTriagePatch,
    DepartmentOut,
    DoctorOptionOut,
)

router = APIRouter(prefix="/api/v1", tags=["appointments"])


def _get_lab_config(db: Session) -> LabSecurityConfig:
    cfg = db.get(LabSecurityConfig, 1)
    if cfg is None:
        cfg = LabSecurityConfig(id=1)
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
    return cfg


def _serialize_appointment(ap: Appointment) -> AppointmentOut:
    return AppointmentOut(
        id=ap.id,
        patient_id=ap.patient_id,
        patient_code=ap.patient.patient_code,
        patient_name=ap.patient.full_name,
        patient_gender=ap.patient.gender,
        patient_dob=ap.patient.dob,
        patient_phone=ap.patient.phone,
        department_id=ap.department_id,
        department_name=ap.department.name,
        assigned_doctor_id=ap.assigned_doctor_id,
        assigned_doctor_name=ap.assigned_doctor.full_name if ap.assigned_doctor else None,
        triage_nurse_id=ap.triage_nurse_id,
        triage_nurse_name=ap.triage_nurse.full_name if ap.triage_nurse else None,
        medical_record_id=ap.medical_record_id,
        reason=ap.reason,
        preferred_date=ap.preferred_date,
        priority=ap.priority,
        triage_vitals=ap.triage_vitals,
        triage_notes=ap.triage_notes,
        status=ap.status,
        created_at=ap.created_at,
        updated_at=ap.updated_at,
    )


def _load_appointment(db: Session, appointment_id: int) -> Appointment | None:
    return db.scalar(
        select(Appointment)
        .options(
            joinedload(Appointment.patient),
            joinedload(Appointment.department),
            joinedload(Appointment.assigned_doctor),
            joinedload(Appointment.triage_nurse),
        )
        .where(Appointment.id == appointment_id)
    )


@router.get("/departments", response_model=list[DepartmentOut])
def list_departments(
    _current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = db.scalars(select(Department).order_by(Department.id)).all()
    return [DepartmentOut(id=d.id, code=d.code, name=d.name) for d in rows]


@router.get("/doctors", response_model=list[DoctorOptionOut])
def list_doctors(
    department_id: int | None = Query(default=None, ge=1),
    _current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Danh sách bác sĩ đang hoạt động (dùng khi Điều dưỡng chuyển bệnh nhân sàng lọc hoặc Admin phân công)."""
    stmt = (
        select(User)
        .options(joinedload(User.department))
        .where(User.role == "DOCTOR", User.is_active.is_(True))
        .order_by(User.id)
    )
    if department_id is not None:
        stmt = stmt.where(User.department_id == department_id)
    docs = db.scalars(stmt).all()
    return [
        DoctorOptionOut(
            id=d.id,
            full_name=d.full_name,
            email=d.email,
            department_id=d.department_id,
            department_name=d.department.name if d.department else None,
            shift_start_hour=d.shift_start_hour,
            shift_end_hour=d.shift_end_hour,
        )
        for d in docs
    ]


@router.get("/appointments", response_model=list[AppointmentOut])
def list_appointments(
    status_filter: str | None = Query(default=None, alias="status"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Danh sách lịch khám & hàng đợi lâm sàng theo vai trò."""
    stmt = (
        select(Appointment)
        .options(
            joinedload(Appointment.patient),
            joinedload(Appointment.department),
            joinedload(Appointment.assigned_doctor),
            joinedload(Appointment.triage_nurse),
        )
        .order_by(desc(Appointment.id))
    )
    if current_user.role == "PATIENT":
        own_patient = db.scalar(select(Patient).where(Patient.user_id == current_user.id))
        if own_patient is None:
            return []
        stmt = stmt.where(Appointment.patient_id == own_patient.id)
    elif current_user.role == "NURSE" and current_user.department_id is not None:
        stmt = stmt.where(Appointment.department_id == current_user.department_id)
    elif current_user.role == "DOCTOR":
        conds = [Appointment.assigned_doctor_id == current_user.id]
        if current_user.department_id is not None:
            conds.append(Appointment.department_id == current_user.department_id)
        stmt = stmt.where(or_(*conds))

    if status_filter and status_filter.strip():
        stmt = stmt.where(Appointment.status == status_filter.strip().upper())

    rows = db.scalars(stmt).all()
    return [_serialize_appointment(ap) for ap in rows]


@router.post("/appointments", response_model=AppointmentOut, status_code=status.HTTP_201_CREATED)
def create_appointment(
    payload: AppointmentCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Bệnh nhân tự đặt lịch khám hoặc Điều dưỡng/Bác sĩ/Admin tiếp nhận trực tiếp tại quầy."""
    dept = db.get(Department, payload.department_id)
    if dept is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy chuyên khoa đã chọn.")

    if current_user.role == "PATIENT":
        own_patient = db.scalar(select(Patient).where(Patient.user_id == current_user.id))
        if own_patient is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Tài khoản chưa gắn hồ sơ bệnh nhân.")
        if payload.patient_id is not None and payload.patient_id != own_patient.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bệnh nhân chỉ được đăng ký lịch khám cho chính mình.",
            )
        target_patient = own_patient
    else:
        if payload.patient_id is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Vui lòng chọn bệnh nhân.")
        target_patient = db.get(Patient, payload.patient_id)
        if target_patient is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bệnh nhân.")

    ap = Appointment(
        patient_id=target_patient.id,
        department_id=dept.id,
        reason=payload.reason.strip(),
        preferred_date=payload.preferred_date.strip(),
        priority="NORMAL",
        status="WAITING",
    )
    db.add(ap)
    db.commit()
    loaded = _load_appointment(db, ap.id)
    assert loaded is not None
    return _serialize_appointment(loaded)


@router.patch("/appointments/{appointment_id}/triage", response_model=AppointmentOut)
def triage_appointment(
    appointment_id: int,
    payload: AppointmentTriagePatch,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Điều dưỡng / Bác sĩ tiếp nhận sàng lọc, đo sinh hiệu ban đầu và chuyển bệnh nhân sang phòng khám."""
    lab_cfg = _get_lab_config(db)
    if current_user.role not in {"NURSE", "DOCTOR", "ADMIN"} and not lab_cfg.vuln_bfla_endpoints:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Điều dưỡng, Bác sĩ hoặc Quản trị viên mới được thực hiện sàng lọc Triage.",
        )

    ap = _load_appointment(db, appointment_id)
    if ap is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy lượt khám.")
    if ap.status in {"COMPLETED", "CANCELLED"}:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Lượt khám đã hoàn tất hoặc đã hủy.")

    priority = payload.priority.strip().upper()
    if priority not in {"NORMAL", "URGENT"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="priority phải là NORMAL hoặc URGENT.")

    if payload.assigned_doctor_id is not None:
        doc = db.get(User, payload.assigned_doctor_id)
        if doc is None or doc.role != "DOCTOR" or not doc.is_active:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Bác sĩ được chọn không hợp lệ.")
        ap.assigned_doctor_id = doc.id
        existing_assign = db.scalar(
            select(DoctorPatientAssignment).where(
                DoctorPatientAssignment.doctor_user_id == doc.id,
                DoctorPatientAssignment.patient_id == ap.patient_id,
            )
        )
        if existing_assign is None:
            db.add(DoctorPatientAssignment(doctor_user_id=doc.id, patient_id=ap.patient_id))

    ap.triage_nurse_id = current_user.id
    ap.triage_vitals = payload.triage_vitals.strip()
    ap.triage_notes = payload.triage_notes.strip() if payload.triage_notes else None
    ap.priority = priority
    ap.status = "TRIAGED"
    db.commit()

    refreshed = _load_appointment(db, ap.id)
    assert refreshed is not None
    return _serialize_appointment(refreshed)


@router.patch("/appointments/{appointment_id}/status", response_model=AppointmentOut)
def update_appointment_status(
    appointment_id: int,
    payload: AppointmentStatusPatch,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Cập nhật trạng thái lượt khám: Bác sĩ nhận khám (IN_EXAM), hoàn tất gắn bệnh án (COMPLETED) hoặc hủy (CANCELLED)."""
    ap = _load_appointment(db, appointment_id)
    if ap is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy lượt khám.")

    next_status = payload.status.strip().upper()
    if next_status not in {"IN_EXAM", "COMPLETED", "CANCELLED"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Trạng thái lượt khám không hợp lệ.")

    if current_user.role == "PATIENT":
        own_patient = db.scalar(select(Patient).where(Patient.user_id == current_user.id))
        if own_patient is None or ap.patient_id != own_patient.id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền thao tác lịch khám này.")
        if next_status != "CANCELLED" or ap.status != "WAITING":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bệnh nhân chỉ có thể hủy lịch khám khi đang ở trạng thái chờ tiếp nhận (WAITING).",
            )
    elif current_user.role == "NURSE":
        if next_status != "CANCELLED":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Chỉ Bác sĩ hoặc Quản trị viên mới chuyển lượt khám sang Đang khám / Hoàn tất.",
            )
    else:
        if current_user.role == "DOCTOR":
            if ap.assigned_doctor_id is None:
                ap.assigned_doctor_id = current_user.id
            existing_assign = db.scalar(
                select(DoctorPatientAssignment).where(
                    DoctorPatientAssignment.doctor_user_id == current_user.id,
                    DoctorPatientAssignment.patient_id == ap.patient_id,
                )
            )
            if existing_assign is None:
                db.add(DoctorPatientAssignment(doctor_user_id=current_user.id, patient_id=ap.patient_id))

        if payload.medical_record_id is not None:
            rec = db.get(MedicalRecord, payload.medical_record_id)
            if rec is None or rec.patient_id != ap.patient_id:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Hồ sơ bệnh án gắn kèm không hợp lệ.")
            ap.medical_record_id = rec.id

    ap.status = next_status
    db.commit()
    refreshed = _load_appointment(db, ap.id)
    assert refreshed is not None
    return _serialize_appointment(refreshed)
