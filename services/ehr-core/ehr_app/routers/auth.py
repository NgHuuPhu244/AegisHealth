from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import Settings
from ..deps import get_app_settings, get_current_user, get_db
from ..models import Department, MedicalRecord, Patient, User
from ..schemas import ChangePasswordRequest, LoginRequest, LoginResponse, RegisterRequest, UserSummary
from ..security import create_access_token, hash_password, verify_password

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _build_user_summary(db: Session, user: User) -> UserSummary:
    dept_name = None
    if user.department_id is not None:
        dept = db.get(Department, user.department_id)
        dept_name = dept.name if dept else None
    patient = db.scalar(select(Patient).where(Patient.user_id == user.id))
    return UserSummary(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        department_id=user.department_id,
        department_name=dept_name,
        patient_id=patient.id if patient else None,
        shift_start_hour=user.shift_start_hour,
        shift_end_hour=user.shift_end_hour,
    )


@router.post("/login", response_model=LoginResponse)
def login(
    payload: LoginRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    user = db.scalar(select(User).where(User.email == payload.email.strip().lower()))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Email hoặc mật khẩu không đúng.")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Tài khoản đã bị khóa.")

    summary = _build_user_summary(db, user)
    token = create_access_token(
        user_id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        department_id=user.department_id,
        patient_id=summary.patient_id,
        secret=settings.jwt_secret,
        algorithm=settings.jwt_algorithm,
        expire_minutes=settings.jwt_expire_minutes,
    )
    return LoginResponse(access_token=token, user=summary)


@router.post("/register", response_model=LoginResponse, status_code=status.HTTP_201_CREATED)
def register_patient(
    payload: RegisterRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    """Đăng ký tự phục vụ dành riêng cho Bệnh nhân (luôn khóa cứng vai trò PATIENT ở phía máy chủ)."""
    clean_email = payload.email.strip().lower()
    if "@" not in clean_email or "." not in clean_email.split("@")[-1]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Địa chỉ email không hợp lệ.")

    existing = db.scalar(select(User).where(User.email == clean_email))
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email này đã được đăng ký trong hệ thống.")

    default_dept = db.scalar(select(Department).order_by(Department.id))
    if default_dept is None:
        default_dept = Department(code="GENERAL", name="Khoa Khám bệnh")
        db.add(default_dept)
        db.flush()

    user = User(
        email=clean_email,
        password_hash=hash_password(payload.password),
        full_name=payload.full_name.strip(),
        role="PATIENT",
        department_id=default_dept.id,
        shift_start_hour=0,
        shift_end_hour=24,
        is_active=True,
    )
    db.add(user)
    db.flush()

    patient_count = (db.scalar(select(func.count(Patient.id))) or 0) + 1
    patient_code = f"BN-{patient_count:03d}"
    while db.scalar(select(Patient).where(Patient.patient_code == patient_code)) is not None:
        patient_count += 1
        patient_code = f"BN-{patient_count:03d}"

    patient = Patient(
        patient_code=patient_code,
        full_name=payload.full_name.strip(),
        dob="2000-01-01",
        gender="Khác",
        phone=(payload.phone or "0900-000-000").strip(),
        national_id_masked="***-***-0000",
        department_id=default_dept.id,
        user_id=user.id,
    )
    db.add(patient)
    db.flush()

    intake_record = MedicalRecord(
        patient_id=patient.id,
        department_id=default_dept.id,
        assigned_doctor_id=None,
        icd10_code="Z00.0",
        diagnosis="Hồ sơ khám sức khỏe tổng quát ban đầu",
        clinical_notes="Hồ sơ khởi tạo tự động khi bệnh nhân đăng ký qua Cổng Hồ sơ Y tế AegisHealth.",
        vitals_summary="HA 120/80 mmHg | Mạch 72 l/p | SpO2 99%",
        sensitivity_level="NORMAL",
        status="ACTIVE",
    )
    db.add(intake_record)
    db.commit()
    db.refresh(user)

    summary = _build_user_summary(db, user)
    token = create_access_token(
        user_id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        department_id=user.department_id,
        patient_id=summary.patient_id,
        secret=settings.jwt_secret,
        algorithm=settings.jwt_algorithm,
        expire_minutes=settings.jwt_expire_minutes,
    )
    return LoginResponse(access_token=token, user=summary)


@router.get("/me", response_model=UserSummary)
def get_me(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return _build_user_summary(db, current_user)


@router.post("/change-password", response_model=LoginResponse)
def change_password(
    payload: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    """Đổi mật khẩu an toàn và cấp JWT phiên mới (AI Gateway sẽ tự động thu hồi JWT cũ)."""
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mật khẩu hiện tại không chính xác.",
        )
    if payload.new_password == payload.current_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mật khẩu mới phải khác mật khẩu hiện tại.",
        )
    current_user.password_hash = hash_password(payload.new_password)
    db.commit()
    db.refresh(current_user)

    summary = _build_user_summary(db, current_user)
    token = create_access_token(
        user_id=current_user.id,
        email=current_user.email,
        full_name=current_user.full_name,
        role=current_user.role,
        department_id=current_user.department_id,
        patient_id=summary.patient_id,
        secret=settings.jwt_secret,
        algorithm=settings.jwt_algorithm,
        expire_minutes=settings.jwt_expire_minutes,
    )
    return LoginResponse(access_token=token, user=summary)
