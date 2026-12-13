from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import Settings
from ..deps import get_app_settings, get_db
from ..models import LabSecurityConfig, MedicalRecord, Patient, User

router = APIRouter(tags=["health"])


@router.get("/health")
def health_check(
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    patient_count = db.scalar(select(func.count(Patient.id))) or 0
    record_count = db.scalar(select(func.count(MedicalRecord.id))) or 0
    user_count = db.scalar(select(func.count(User.id))) or 0
    lab_cfg = db.get(LabSecurityConfig, 1)
    return {
        "status": "ok",
        "service": "ehr-core",
        "database_backend": settings.db_backend,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "counts": {
            "users": user_count,
            "patients": patient_count,
            "medical_records": record_count,
        },
        "lab_config": {
            "vuln_bola_records": bool(lab_cfg.vuln_bola_records) if lab_cfg else True,
            "vuln_bfla_endpoints": bool(lab_cfg.vuln_bfla_endpoints) if lab_cfg else True,
            "vuln_bopla_mass_assignment": bool(lab_cfg.vuln_bopla_mass_assignment) if lab_cfg else True,
        },
    }
