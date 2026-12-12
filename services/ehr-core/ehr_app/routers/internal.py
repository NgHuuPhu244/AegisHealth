from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..deps import get_db, require_internal_service_key
from ..models import (
    Department,
    DoctorPatientAssignment,
    LabResult,
    LabSecurityConfig,
    MedicalRecord,
    Patient,
    User,
)
from ..schemas import (
    LabSecurityConfigOut,
    LabSecurityConfigPatch,
    ResourceContextOut,
    UserContextOut,
)

router = APIRouter(
    prefix="/internal",
    tags=["internal-context"],
    dependencies=[Depends(require_internal_service_key)],
)


@router.get("/context/user/{user_id}", response_model=UserContextOut)
def get_user_context(user_id: int, db: Session = Depends(get_db)):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy user.")

    dept_name = None
    if user.department_id is not None:
        dept = db.get(Department, user.department_id)
        dept_name = dept.name if dept else None

    patient = db.scalar(select(Patient).where(Patient.user_id == user.id))
    assigned_ids = list(
        db.scalars(
            select(DoctorPatientAssignment.patient_id).where(DoctorPatientAssignment.doctor_user_id == user.id)
        ).all()
    )
    return UserContextOut(
        user_id=user.id,
        role=user.role,
        department_id=user.department_id,
        department_name=dept_name,
        patient_id=patient.id if patient else None,
        shift_start_hour=user.shift_start_hour,
        shift_end_hour=user.shift_end_hour,
        assigned_patient_ids=assigned_ids,
    )


@router.get("/context/resource/{resource_type}/{resource_id}", response_model=ResourceContextOut)
def get_resource_context(resource_type: str, resource_id: int, db: Session = Depends(get_db)):
    if resource_type == "record":
        rec = db.get(MedicalRecord, resource_id)
        if rec is None:
            return ResourceContextOut(exists=False, resource_type=resource_type, resource_id=resource_id)
        patient = db.get(Patient, rec.patient_id)
        assigned_docs = list(
            db.scalars(
                select(DoctorPatientAssignment.doctor_user_id).where(
                    DoctorPatientAssignment.patient_id == rec.patient_id
                )
            ).all()
        )
        return ResourceContextOut(
            exists=True,
            resource_type=resource_type,
            resource_id=resource_id,
            owner_patient_id=rec.patient_id,
            owner_user_id=patient.user_id if patient else None,
            department_id=rec.department_id,
            assigned_doctor_ids=assigned_docs,
            sensitivity_level=rec.sensitivity_level,
        )

    if resource_type == "lab_result":
        lab = db.get(LabResult, resource_id)
        if lab is None:
            return ResourceContextOut(exists=False, resource_type=resource_type, resource_id=resource_id)
        patient = db.get(Patient, lab.patient_id)
        assigned_docs = list(
            db.scalars(
                select(DoctorPatientAssignment.doctor_user_id).where(
                    DoctorPatientAssignment.patient_id == lab.patient_id
                )
            ).all()
        )
        return ResourceContextOut(
            exists=True,
            resource_type=resource_type,
            resource_id=resource_id,
            owner_patient_id=lab.patient_id,
            owner_user_id=patient.user_id if patient else None,
            department_id=lab.department_id,
            assigned_doctor_ids=assigned_docs,
        )

    if resource_type == "patient":
        patient = db.get(Patient, resource_id)
        if patient is None:
            return ResourceContextOut(exists=False, resource_type=resource_type, resource_id=resource_id)
        assigned_docs = list(
            db.scalars(
                select(DoctorPatientAssignment.doctor_user_id).where(
                    DoctorPatientAssignment.patient_id == patient.id
                )
            ).all()
        )
        return ResourceContextOut(
            exists=True,
            resource_type=resource_type,
            resource_id=resource_id,
            owner_patient_id=patient.id,
            owner_user_id=patient.user_id,
            department_id=patient.department_id,
            assigned_doctor_ids=assigned_docs,
        )

    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="resource_type không hợp lệ.")


@router.get("/lab-config", response_model=LabSecurityConfigOut)
def get_lab_config(db: Session = Depends(get_db)):
    cfg = db.get(LabSecurityConfig, 1)
    if cfg is None:
        cfg = LabSecurityConfig(id=1)
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
    return LabSecurityConfigOut(
        vuln_bola_records=cfg.vuln_bola_records,
        vuln_bfla_endpoints=cfg.vuln_bfla_endpoints,
        vuln_bopla_mass_assignment=cfg.vuln_bopla_mass_assignment,
    )


@router.patch("/lab-config", response_model=LabSecurityConfigOut)
def patch_lab_config(payload: LabSecurityConfigPatch, db: Session = Depends(get_db)):
    cfg = db.get(LabSecurityConfig, 1)
    if cfg is None:
        cfg = LabSecurityConfig(id=1)
        db.add(cfg)
    if payload.vuln_bola_records is not None:
        cfg.vuln_bola_records = payload.vuln_bola_records
    if payload.vuln_bfla_endpoints is not None:
        cfg.vuln_bfla_endpoints = payload.vuln_bfla_endpoints
    if payload.vuln_bopla_mass_assignment is not None:
        cfg.vuln_bopla_mass_assignment = payload.vuln_bopla_mass_assignment
    db.commit()
    db.refresh(cfg)
    return LabSecurityConfigOut(
        vuln_bola_records=cfg.vuln_bola_records,
        vuln_bfla_endpoints=cfg.vuln_bfla_endpoints,
        vuln_bopla_mass_assignment=cfg.vuln_bopla_mass_assignment,
    )
