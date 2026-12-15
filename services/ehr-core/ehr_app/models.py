from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Department(Base):
    __tablename__ = "departments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(160), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(256), nullable=False)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False)  # PATIENT | NURSE | DOCTOR | ADMIN
    department_id: Mapped[int | None] = mapped_column(ForeignKey("departments.id"), nullable=True)
    shift_start_hour: Mapped[int] = mapped_column(Integer, default=7)
    shift_end_hour: Mapped[int] = mapped_column(Integer, default=19)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    department: Mapped[Department | None] = relationship("Department")


class Patient(Base):
    __tablename__ = "patients"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    patient_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    dob: Mapped[str] = mapped_column(String(20), nullable=False)
    gender: Mapped[str] = mapped_column(String(16), nullable=False)
    phone: Mapped[str] = mapped_column(String(32), nullable=False)
    national_id_masked: Mapped[str] = mapped_column(String(32), nullable=False)
    blood_type: Mapped[str] = mapped_column(String(24), default="Chưa xác định", nullable=False)
    allergies: Mapped[str] = mapped_column(String(255), default="Chưa ghi nhận dị ứng thuốc", nullable=False)
    chronic_conditions: Mapped[str] = mapped_column(
        String(255), default="Chưa ghi nhận bệnh nền mạn tính", nullable=False
    )
    insurance_code: Mapped[str] = mapped_column(String(40), default="Đang cập nhật", nullable=False)
    department_id: Mapped[int] = mapped_column(ForeignKey("departments.id"), nullable=False)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), unique=True, nullable=True)

    department: Mapped[Department] = relationship("Department")


class DoctorPatientAssignment(Base):
    __tablename__ = "doctor_patient_assignments"
    __table_args__ = (UniqueConstraint("doctor_user_id", "patient_id", name="uq_doctor_patient"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    doctor_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), nullable=False, index=True)


class MedicalRecord(Base):
    __tablename__ = "medical_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), nullable=False, index=True)
    department_id: Mapped[int] = mapped_column(ForeignKey("departments.id"), nullable=False)
    assigned_doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    icd10_code: Mapped[str] = mapped_column(String(20), nullable=False)
    diagnosis: Mapped[str] = mapped_column(String(255), nullable=False)
    clinical_notes: Mapped[str] = mapped_column(Text, nullable=False)
    vitals_summary: Mapped[str] = mapped_column(String(255), nullable=False)
    sensitivity_level: Mapped[str] = mapped_column(String(32), default="NORMAL")  # NORMAL | RESTRICTED
    status: Mapped[str] = mapped_column(String(32), default="ACTIVE")  # ACTIVE | FINALIZED
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)

    patient: Mapped[Patient] = relationship("Patient")
    department: Mapped[Department] = relationship("Department")


class LabResult(Base):
    __tablename__ = "lab_results"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), nullable=False, index=True)
    department_id: Mapped[int] = mapped_column(ForeignKey("departments.id"), nullable=False)
    test_name: Mapped[str] = mapped_column(String(160), nullable=False)
    result_value: Mapped[str] = mapped_column(String(120), nullable=False)
    reference_range: Mapped[str] = mapped_column(String(120), nullable=False)
    interpretation: Mapped[str] = mapped_column(String(255), nullable=False)
    collected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class Prescription(Base):
    __tablename__ = "prescriptions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), nullable=False, index=True)
    doctor_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    medication_name: Mapped[str] = mapped_column(String(160), nullable=False)
    dosage: Mapped[str] = mapped_column(String(160), nullable=False)
    instructions: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class Appointment(Base):
    """Vòng đời lượt khám lâm sàng: WAITING (Bệnh nhân đặt) -> TRIAGED (Điều dưỡng sàng lọc) -> IN_EXAM -> COMPLETED."""

    __tablename__ = "appointments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), nullable=False, index=True)
    department_id: Mapped[int] = mapped_column(ForeignKey("departments.id"), nullable=False, index=True)
    assigned_doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    triage_nurse_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    medical_record_id: Mapped[int | None] = mapped_column(ForeignKey("medical_records.id"), nullable=True)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    preferred_date: Mapped[str] = mapped_column(String(20), nullable=False)
    priority: Mapped[str] = mapped_column(String(16), default="NORMAL")  # NORMAL | URGENT
    triage_vitals: Mapped[str | None] = mapped_column(String(255), nullable=True)
    triage_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(24), default="WAITING")  # WAITING | TRIAGED | IN_EXAM | COMPLETED | CANCELLED
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)

    patient: Mapped[Patient] = relationship("Patient")
    department: Mapped[Department] = relationship("Department")
    assigned_doctor: Mapped[User | None] = relationship("User", foreign_keys=[assigned_doctor_id])
    triage_nurse: Mapped[User | None] = relationship("User", foreign_keys=[triage_nurse_id])


class LabSecurityConfig(Base):
    """Công tắc mô phỏng các lỗi cấu hình phân quyền thực tế trong EHR Core để đối chứng."""

    __tablename__ = "lab_security_config"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    vuln_bola_records: Mapped[bool] = mapped_column(Boolean, default=True)
    vuln_bfla_endpoints: Mapped[bool] = mapped_column(Boolean, default=True)
    vuln_bopla_mass_assignment: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)
