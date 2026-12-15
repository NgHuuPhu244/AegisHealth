from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from ..deps import get_current_user, get_db
from ..models import Department, DoctorPatientAssignment, Patient, User
from ..schemas import (
    AdminUserCreate,
    AdminUserOut,
    AdminUserPatch,
    AssignmentCreate,
    AssignmentOut,
)
from ..security import hash_password

router = APIRouter(prefix="/api/v1/admin", tags=["hospital-admin"])


def _require_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role != "ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Quản trị viên (ADMIN) mới có quyền quản trị nhân sự và phân công bệnh viện.",
        )
    return current_user


def _serialize_admin_user(db: Session, user: User) -> AdminUserOut:
    dept_name = user.department.name if user.department else None
    assigned_count = 0
    if user.role == "DOCTOR":
        assigned_count = (
            db.scalar(
                select(func.count(DoctorPatientAssignment.id)).where(
                    DoctorPatientAssignment.doctor_user_id == user.id
                )
            )
            or 0
        )
    return AdminUserOut(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        department_id=user.department_id,
        department_name=dept_name,
        shift_start_hour=user.shift_start_hour,
        shift_end_hour=user.shift_end_hour,
        is_active=user.is_active,
        assigned_patient_count=assigned_count,
        created_at=user.created_at,
    )


def _serialize_assignment(db: Session, row: DoctorPatientAssignment) -> AssignmentOut:
    doc = db.scalar(select(User).options(joinedload(User.department)).where(User.id == row.doctor_user_id))
    pt = db.scalar(select(Patient).options(joinedload(Patient.department)).where(Patient.id == row.patient_id))
    return AssignmentOut(
        id=row.id,
        doctor_user_id=row.doctor_user_id,
        doctor_name=doc.full_name if doc else f"Doctor #{row.doctor_user_id}",
        doctor_email=doc.email if doc else "",
        doctor_department_name=doc.department.name if (doc and doc.department) else None,
        patient_id=row.patient_id,
        patient_code=pt.patient_code if pt else f"BN-{row.patient_id:03d}",
        patient_name=pt.full_name if pt else f"Patient #{row.patient_id}",
        patient_department_name=pt.department.name if (pt and pt.department) else None,
    )


@router.get("/users", response_model=list[AdminUserOut])
def list_hospital_users(
    _admin: User = Depends(_require_admin),
    db: Session = Depends(get_db),
):
    users = db.scalars(select(User).options(joinedload(User.department)).order_by(User.id)).all()
    return [_serialize_admin_user(db, u) for u in users]


@router.post("/users", response_model=AdminUserOut, status_code=status.HTTP_201_CREATED)
def create_staff_user(
    payload: AdminUserCreate,
    _admin: User = Depends(_require_admin),
    db: Session = Depends(get_db),
):
    """Admin cấp tài khoản nhân sự y tế mới (DOCTOR / NURSE / ADMIN) kèm khoa & ca trực ABAC."""
    role = payload.role.strip().upper()
    if role not in {"DOCTOR", "NURSE", "ADMIN"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vai trò nhân sự phải là DOCTOR, NURSE hoặc ADMIN.",
        )
    if payload.shift_end_hour <= payload.shift_start_hour:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Giờ kết thúc ca trực phải lớn hơn giờ bắt đầu.",
        )

    clean_email = payload.email.strip().lower()
    if "@" not in clean_email or "." not in clean_email.split("@")[-1]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Địa chỉ email không hợp lệ.")
    if db.scalar(select(User).where(User.email == clean_email)) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email nhân sự này đã tồn tại.")

    dept_id = payload.department_id
    if role in {"DOCTOR", "NURSE"}:
        if dept_id is None or db.get(Department, dept_id) is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Bác sĩ và Điều dưỡng bắt buộc phải thuộc một chuyên khoa hợp lệ.",
            )
    elif dept_id is not None and db.get(Department, dept_id) is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Chuyên khoa không tồn tại.")

    user = User(
        email=clean_email,
        password_hash=hash_password(payload.password),
        full_name=payload.full_name.strip(),
        role=role,
        department_id=dept_id,
        shift_start_hour=payload.shift_start_hour,
        shift_end_hour=payload.shift_end_hour,
        is_active=True,
    )
    db.add(user)
    db.commit()
    loaded = db.scalar(select(User).options(joinedload(User.department)).where(User.id == user.id))
    assert loaded is not None
    return _serialize_admin_user(db, loaded)


@router.patch("/users/{user_id}", response_model=AdminUserOut)
def update_hospital_user(
    user_id: int,
    payload: AdminUserPatch,
    admin: User = Depends(_require_admin),
    db: Session = Depends(get_db),
):
    """Cập nhật khoa công tác, khung giờ ca trực ABAC hoặc khóa/mở tài khoản nhân sự."""
    user = db.scalar(select(User).options(joinedload(User.department)).where(User.id == user_id))
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy tài khoản.")

    if payload.is_active is False and user.id == admin.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Không thể tự khóa chính tài khoản Quản trị viên đang đăng nhập.",
        )

    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    if payload.department_id is not None:
        if db.get(Department, payload.department_id) is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Chuyên khoa không tồn tại.")
        user.department_id = payload.department_id

    next_start = payload.shift_start_hour if payload.shift_start_hour is not None else user.shift_start_hour
    next_end = payload.shift_end_hour if payload.shift_end_hour is not None else user.shift_end_hour
    if next_end <= next_start:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Giờ kết thúc ca trực phải lớn hơn giờ bắt đầu.",
        )
    user.shift_start_hour = next_start
    user.shift_end_hour = next_end

    if payload.is_active is not None:
        user.is_active = payload.is_active

    db.commit()
    loaded = db.scalar(select(User).options(joinedload(User.department)).where(User.id == user.id))
    assert loaded is not None
    return _serialize_admin_user(db, loaded)


@router.get("/assignments", response_model=list[AssignmentOut])
def list_assignments(
    _admin: User = Depends(_require_admin),
    db: Session = Depends(get_db),
):
    rows = db.scalars(select(DoctorPatientAssignment).order_by(DoctorPatientAssignment.id)).all()
    return [_serialize_assignment(db, r) for r in rows]


@router.post("/assignments", response_model=AssignmentOut, status_code=status.HTTP_201_CREATED)
def create_assignment(
    payload: AssignmentCreate,
    _admin: User = Depends(_require_admin),
    db: Session = Depends(get_db),
):
    """Phân công Bác sĩ phụ trách / hội chẩn Bệnh nhân (đồng bộ ngữ cảnh ABAC ngay với AI Gateway)."""
    doc = db.get(User, payload.doctor_user_id)
    if doc is None or doc.role != "DOCTOR":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Tài khoản được chọn không phải Bác sĩ.")
    pt = db.get(Patient, payload.patient_id)
    if pt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bệnh nhân.")

    existing = db.scalar(
        select(DoctorPatientAssignment).where(
            DoctorPatientAssignment.doctor_user_id == doc.id,
            DoctorPatientAssignment.patient_id == pt.id,
        )
    )
    if existing is not None:
        return _serialize_assignment(db, existing)

    row = DoctorPatientAssignment(doctor_user_id=doc.id, patient_id=pt.id)
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_assignment(db, row)


@router.delete("/assignments/{assignment_id}")
def delete_assignment(
    assignment_id: int,
    _admin: User = Depends(_require_admin),
    db: Session = Depends(get_db),
):
    row = db.get(DoctorPatientAssignment, assignment_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bản ghi phân công.")
    db.delete(row)
    db.commit()
    return {"deleted": True, "id": assignment_id}
