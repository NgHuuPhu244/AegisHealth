from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import Settings
from ..deps import get_app_settings, get_current_user, get_db
from ..models import Department, Patient, User
from ..schemas import LoginRequest, LoginResponse, UserSummary
from ..security import create_access_token, verify_password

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


@router.get("/me", response_model=UserSummary)
def get_me(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return _build_user_summary(db, current_user)
