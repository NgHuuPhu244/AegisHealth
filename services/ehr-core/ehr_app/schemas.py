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


class RegisterRequest(BaseModel):
    """Đăng ký tài khoản Bệnh nhân mới (tự bỏ qua trường thừa để bảo vệ vai trò PATIENT)."""

    model_config = ConfigDict(extra="ignore")

    full_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=160)
    password: str = Field(min_length=6, max_length=128)
    phone: str = Field(default="0900-000-000", max_length=32)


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
    department_id: int
    department_name: str | None = None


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


class RecordPatchRequest(BaseModel):
    """Cho phép trường bổ sung (extra='allow') để mô phỏng và phát hiện BOPLA/Mass Assignment thật."""

    model_config = ConfigDict(extra="allow")

    clinical_notes: str | None = None
    vitals_summary: str | None = None
    diagnosis: str | None = None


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
    doctor_user_id: int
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
