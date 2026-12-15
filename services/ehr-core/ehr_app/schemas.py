from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class LoginRequest(BaseModel):
    email: str
    password: str


class RegisterRequest(BaseModel):
    """Đăng ký tài khoản Bệnh nhân mới (tự bỏ qua trường thừa để bảo vệ vai trò PATIENT)."""

    model_config = ConfigDict(extra="ignore")

    full_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=160)
    password: str = Field(min_length=6, max_length=128)
    phone: str = Field(default="0900-000-000", max_length=32)


class ChangePasswordRequest(BaseModel):
    """Đổi mật khẩu tài khoản hiện tại (bỏ qua trường thừa)."""

    model_config = ConfigDict(extra="ignore")

    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class UserSummary(BaseModel):
    id: int
    email: str
    full_name: str
    role: str
    department_id: int | None = None
    department_name: str | None = None
    patient_id: int | None = None
    shift_start_hour: int
    shift_end_hour: int


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserSummary


class PatientOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    patient_code: str
    full_name: str
    dob: str
    gender: str
    phone: str
    national_id_masked: str
    blood_type: str = "Chưa xác định"
    allergies: str = "Chưa ghi nhận dị ứng thuốc"
    chronic_conditions: str = "Chưa ghi nhận bệnh nền mạn tính"
    insurance_code: str = "Đang cập nhật"
    department_id: int
    department_name: str | None = None
    assigned_doctor_names: list[str] = Field(default_factory=list)


class PatientSelfUpdateRequest(BaseModel):
    """Bệnh nhân tự cập nhật thông tin hành chính & khai báo dị ứng (whitelist 6 trường chống BOPLA)."""

    model_config = ConfigDict(extra="ignore")

    phone: str | None = Field(default=None, min_length=6, max_length=32)
    dob: str | None = Field(default=None, min_length=8, max_length=20)
    gender: str | None = Field(default=None, min_length=1, max_length=20)
    blood_type: str | None = Field(default=None, min_length=1, max_length=32)
    insurance_code: str | None = Field(default=None, min_length=2, max_length=64)
    allergies: str | None = Field(default=None, min_length=2, max_length=255)


class MedicalRecordOut(BaseModel):
    id: int
    patient_id: int
    patient_code: str
    patient_name: str
    department_id: int
    department_name: str
    assigned_doctor_id: int | None
    icd10_code: str
    diagnosis: str
    clinical_notes: str
    vitals_summary: str
    sensitivity_level: str
    status: str
    updated_at: datetime
    mass_assigned_fields: list[str] = Field(default_factory=list)


class RecordCreateRequest(BaseModel):
    """Tạo hồ sơ bệnh án mới (chỉ dành cho Bác sĩ / Quản trị viên)."""

    model_config = ConfigDict(extra="ignore")

    patient_id: int
    icd10_code: str = Field(min_length=2, max_length=20)
    diagnosis: str = Field(min_length=3, max_length=255)
    clinical_notes: str = Field(min_length=3, max_length=4000)
    vitals_summary: str = Field(default="HA 120/80 mmHg | Mạch 72 l/p | SpO2 99%", max_length=255)


class RecordPatchRequest(BaseModel):
    """Cho phép trường bổ sung (extra='allow') để mô phỏng và phát hiện BOPLA/Mass Assignment thật."""

    model_config = ConfigDict(extra="allow")

    clinical_notes: str | None = None
    vitals_summary: str | None = None
    diagnosis: str | None = None


class LabResultCreate(BaseModel):
    model_config = ConfigDict(extra="ignore")

    patient_id: int
    test_name: str = Field(min_length=2, max_length=160)
    result_value: str = Field(min_length=1, max_length=120)
    reference_range: str = Field(min_length=1, max_length=120)
    interpretation: str = Field(min_length=2, max_length=255)


class LabResultOut(BaseModel):
    id: int
    patient_id: int
    department_id: int
    test_name: str
    result_value: str
    reference_range: str
    interpretation: str
    collected_at: datetime


class PrescriptionCreate(BaseModel):
    patient_id: int
    medication_name: str
    dosage: str
    instructions: str


class PrescriptionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    patient_id: int
    patient_code: str | None = None
    patient_name: str | None = None
    doctor_user_id: int
    doctor_name: str | None = None
    medication_name: str
    dosage: str
    instructions: str
    created_at: datetime


class UserContextOut(BaseModel):
    user_id: int
    role: str
    department_id: int | None
    department_name: str | None
    patient_id: int | None
    shift_start_hour: int
    shift_end_hour: int
    assigned_patient_ids: list[int]


class ResourceContextOut(BaseModel):
    exists: bool
    resource_type: str
    resource_id: int
    owner_patient_id: int | None = None
    owner_user_id: int | None = None
    department_id: int | None = None
    assigned_doctor_ids: list[int] = Field(default_factory=list)
    sensitivity_level: str | None = None


class LabSecurityConfigOut(BaseModel):
    vuln_bola_records: bool
    vuln_bfla_endpoints: bool
    vuln_bopla_mass_assignment: bool


class LabSecurityConfigPatch(BaseModel):
    vuln_bola_records: bool | None = None
    vuln_bfla_endpoints: bool | None = None
    vuln_bopla_mass_assignment: bool | None = None


class ExportRecordsOut(BaseModel):
    exported_by_role: str
    total_records: int
    records: list[dict[str, Any]]


class DepartmentOut(BaseModel):
    id: int
    code: str
    name: str


class AppointmentCreate(BaseModel):
    model_config = ConfigDict(extra="ignore")

    department_id: int
    reason: str = Field(min_length=3, max_length=1000)
    preferred_date: str = Field(min_length=8, max_length=20)
    patient_id: int | None = None


class AppointmentTriagePatch(BaseModel):
    model_config = ConfigDict(extra="ignore")

    triage_vitals: str = Field(min_length=3, max_length=255)
    priority: str = Field(default="NORMAL", max_length=16)  # NORMAL | URGENT
    triage_notes: str | None = Field(default=None, max_length=1000)
    assigned_doctor_id: int | None = None


class AppointmentStatusPatch(BaseModel):
    model_config = ConfigDict(extra="ignore")

    status: str = Field(min_length=3, max_length=24)  # IN_EXAM | COMPLETED | CANCELLED
    medical_record_id: int | None = None


class AppointmentOut(BaseModel):
    id: int
    patient_id: int
    patient_code: str
    patient_name: str
    patient_gender: str
    patient_dob: str
    patient_phone: str
    department_id: int
    department_name: str
    assigned_doctor_id: int | None = None
    assigned_doctor_name: str | None = None
    triage_nurse_id: int | None = None
    triage_nurse_name: str | None = None
    medical_record_id: int | None = None
    reason: str
    preferred_date: str
    priority: str
    triage_vitals: str | None = None
    triage_notes: str | None = None
    status: str
    created_at: datetime
    updated_at: datetime


class DoctorOptionOut(BaseModel):
    id: int
    full_name: str
    email: str
    department_id: int | None = None
    department_name: str | None = None
    shift_start_hour: int
    shift_end_hour: int


class AdminUserCreate(BaseModel):
    model_config = ConfigDict(extra="ignore")

    full_name: str = Field(min_length=2, max_length=160)
    email: str = Field(min_length=5, max_length=160)
    password: str = Field(min_length=8, max_length=128)
    role: str = Field(min_length=4, max_length=32)  # DOCTOR | NURSE | ADMIN
    department_id: int | None = None
    shift_start_hour: int = Field(default=7, ge=0, le=23)
    shift_end_hour: int = Field(default=19, ge=1, le=24)


class AdminUserPatch(BaseModel):
    model_config = ConfigDict(extra="ignore")

    full_name: str | None = Field(default=None, min_length=2, max_length=160)
    department_id: int | None = None
    shift_start_hour: int | None = Field(default=None, ge=0, le=23)
    shift_end_hour: int | None = Field(default=None, ge=1, le=24)
    is_active: bool | None = None


class AdminUserOut(BaseModel):
    id: int
    email: str
    full_name: str
    role: str
    department_id: int | None = None
    department_name: str | None = None
    shift_start_hour: int
    shift_end_hour: int
    is_active: bool
    assigned_patient_count: int = 0
    created_at: datetime


class AssignmentCreate(BaseModel):
    model_config = ConfigDict(extra="ignore")

    doctor_user_id: int
    patient_id: int


class AssignmentOut(BaseModel):
    id: int
    doctor_user_id: int
    doctor_name: str
    doctor_email: str
    doctor_department_name: str | None = None
    patient_id: int
    patient_code: str
    patient_name: str
    patient_department_name: str | None = None


class PatientChartOut(BaseModel):
    """Hồ sơ bệnh nhân tổng hợp đầy đủ cho Trang Bệnh án Toàn màn hình (1 request duy nhất)."""

    patient: PatientOut
    records: list[MedicalRecordOut]
    lab_results: list[LabResultOut]
    prescriptions: list[PrescriptionOut]
    appointments: list[AppointmentOut]


class News2ComponentOut(BaseModel):
    name: str
    value: str
    points: int
    note: str


class News2ScoreOut(BaseModel):
    total_score: int
    risk_level: str  # LOW | MEDIUM | HIGH
    risk_label: str
    components: list[News2ComponentOut] = Field(default_factory=list)


class ClinicalHazardOut(BaseModel):
    id: str
    category: str  # MEDICATION | HEMODYNAMIC | LAB | METABOLIC | DIFFERENTIAL
    severity: str  # LOW | MEDIUM | HIGH
    title: str
    evidence: str
    recommendation: str


class CdssRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    use_llm: bool = False
    draft_medication: str | None = Field(default=None, max_length=160)


class CdssAssessmentOut(BaseModel):
    patient_id: int
    patient_code: str
    patient_name: str
    overall_risk: str  # LOW | MEDIUM | HIGH
    engine: str
    generated_at: datetime
    news2: News2ScoreOut
    hazards: list[ClinicalHazardOut] = Field(default_factory=list)
    summary_bullets: list[str] = Field(default_factory=list)
    suggested_checklist: list[str] = Field(default_factory=list)
    llm_narrative: str | None = None
    llm_status_note: str | None = None
    disclaimer: str
