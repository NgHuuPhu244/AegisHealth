from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import desc, or_, select
from sqlalchemy.orm import Session, joinedload

from ..deps import get_current_user, get_db
from ..models import (
    DoctorPatientAssignment,
    LabResult,
    LabSecurityConfig,
    MedicalRecord,
    Patient,
    Prescription,
    User,
)
from ..schemas import (
    ExportRecordsOut,
    LabResultCreate,
    LabResultOut,
    MedicalRecordOut,
    PatientOut,
    PrescriptionCreate,
    PrescriptionOut,
    RecordCreateRequest,
    RecordPatchRequest,
)

router = APIRouter(prefix="/api/v1", tags=["ehr"])

MASS_ASSIGNABLE_PROTECTED_FIELDS = {
    "status",
    "sensitivity_level",
    "department_id",
    "assigned_doctor_id",
}


def _get_lab_config(db: Session) -> LabSecurityConfig:
    cfg = db.get(LabSecurityConfig, 1)
    if cfg is None:
        cfg = LabSecurityConfig(id=1)
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
    return cfg


def _get_patient_for_user(db: Session, user_id: int) -> Patient | None:
    return db.scalar(select(Patient).where(Patient.user_id == user_id))


def _serialize_record(record: MedicalRecord, mass_assigned: list[str] | None = None) -> MedicalRecordOut:
    return MedicalRecordOut(
        id=record.id,
        patient_id=record.patient_id,
        patient_code=record.patient.patient_code,
        patient_name=record.patient.full_name,
        department_id=record.department_id,
        department_name=record.department.name,
        assigned_doctor_id=record.assigned_doctor_id,
        icd10_code=record.icd10_code,
        diagnosis=record.diagnosis,
        clinical_notes=record.clinical_notes,
        vitals_summary=record.vitals_summary,
        sensitivity_level=record.sensitivity_level,
        status=record.status,
        updated_at=record.updated_at,
        mass_assigned_fields=mass_assigned or [],
    )


@router.get("/patients", response_model=list[PatientOut])
def list_patients(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = select(Patient).options(joinedload(Patient.department)).order_by(Patient.id)
    if current_user.role == "PATIENT":
        stmt = stmt.where(Patient.user_id == current_user.id)
    elif current_user.role == "NURSE" and current_user.department_id is not None:
        stmt = stmt.where(Patient.department_id == current_user.department_id)
    patients = db.scalars(stmt).all()
    return [
        PatientOut(
            id=p.id,
            patient_code=p.patient_code,
            full_name=p.full_name,
            dob=p.dob,
            gender=p.gender,
            phone=p.phone,
            national_id_masked=p.national_id_masked,
            department_id=p.department_id,
            department_name=p.department.name if p.department else None,
        )
        for p in patients
    ]


@router.get("/records", response_model=list[MedicalRecordOut])
def list_records(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = (
        select(MedicalRecord)
        .options(joinedload(MedicalRecord.patient), joinedload(MedicalRecord.department))
        .order_by(MedicalRecord.id)
    )
    if current_user.role == "PATIENT":
        patient = _get_patient_for_user(db, current_user.id)
        if patient is None:
            return []
        stmt = stmt.where(MedicalRecord.patient_id == patient.id)
    elif current_user.role == "NURSE" and current_user.department_id is not None:
        stmt = stmt.where(MedicalRecord.department_id == current_user.department_id)
    elif current_user.role == "DOCTOR":
        assigned_ids = db.scalars(
            select(DoctorPatientAssignment.patient_id).where(DoctorPatientAssignment.doctor_user_id == current_user.id)
        ).all()
        if assigned_ids:
            stmt = stmt.where(MedicalRecord.patient_id.in_(assigned_ids))
        else:
            return []

    records = db.scalars(stmt).all()
    return [_serialize_record(r) for r in records]


@router.post("/records", response_model=MedicalRecordOut, status_code=status.HTTP_201_CREATED)
def create_record(
    payload: RecordCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Bác sĩ / Quản trị viên tạo hồ sơ bệnh án mới cho bệnh nhân."""
    lab_cfg = _get_lab_config(db)
    if current_user.role not in {"DOCTOR", "ADMIN"} and not lab_cfg.vuln_bfla_endpoints:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Bác sĩ hoặc Quản trị viên mới có quyền tạo hồ sơ bệnh án mới.",
        )

    patient = db.get(Patient, payload.patient_id)
    if patient is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bệnh nhân.")

    record = MedicalRecord(
        patient_id=patient.id,
        department_id=patient.department_id,
        assigned_doctor_id=current_user.id if current_user.role == "DOCTOR" else None,
        icd10_code=payload.icd10_code.strip().upper(),
        diagnosis=payload.diagnosis.strip(),
        clinical_notes=payload.clinical_notes.strip(),
        vitals_summary=payload.vitals_summary.strip(),
        sensitivity_level="NORMAL",
        status="ACTIVE",
    )
    db.add(record)

    if current_user.role == "DOCTOR":
        existing_assign = db.scalar(
            select(DoctorPatientAssignment).where(
                DoctorPatientAssignment.doctor_user_id == current_user.id,
                DoctorPatientAssignment.patient_id == patient.id,
            )
        )
        if existing_assign is None:
            db.add(DoctorPatientAssignment(doctor_user_id=current_user.id, patient_id=patient.id))

    db.commit()
    db.refresh(record)
    full_record = db.scalar(
        select(MedicalRecord)
        .options(joinedload(MedicalRecord.patient), joinedload(MedicalRecord.department))
        .where(MedicalRecord.id == record.id)
    )
    assert full_record is not None
    return _serialize_record(full_record)


@router.get("/records/{record_id}", response_model=MedicalRecordOut)
def get_record(
    record_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    record = db.scalar(
        select(MedicalRecord)
        .options(joinedload(MedicalRecord.patient), joinedload(MedicalRecord.department))
        .where(MedicalRecord.id == record_id)
    )
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy hồ sơ bệnh án.")

    if record.status == "FINALIZED" and current_user.role != "ADMIN":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Hồ sơ bệnh án đã được chốt (FINALIZED), không thể chỉnh sửa hồi tố.",
        )

    lab_cfg = _get_lab_config(db)

    # Khi TẮT lỗ hổng BOLA, EHR kiểm tra chặt chủ sở hữu đối với PATIENT và khoa đối với NURSE.
    # Lưu ý thực tế: Bác sĩ (DOCTOR) vẫn có thể đọc hồ sơ trong RBAC tĩnh (trường hợp hội chẩn),
    # đây chính là kẽ hở mà nội gián (INSIDER_ABUSE) lợi dụng và AI Security Gateway sẽ phát hiện!
    if not lab_cfg.vuln_bola_records:
        if current_user.role == "PATIENT":
            own_patient = _get_patient_for_user(db, current_user.id)
            if own_patient is None or record.patient_id != own_patient.id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Bạn chỉ được phép xem hồ sơ bệnh án của chính mình.",
                )
        elif current_user.role == "NURSE":
            if current_user.department_id != record.department_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Điều dưỡng chỉ được truy cập hồ sơ thuộc khoa đang công tác.",
                )

    return _serialize_record(record)


@router.patch("/records/{record_id}", response_model=MedicalRecordOut)
def update_record(
    record_id: int,
    payload: RecordPatchRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    record = db.scalar(
        select(MedicalRecord)
        .options(joinedload(MedicalRecord.patient), joinedload(MedicalRecord.department))
        .where(MedicalRecord.id == record_id)
    )
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy hồ sơ bệnh án.")

    if record.status == "FINALIZED" and current_user.role != "ADMIN":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Hồ sơ bệnh án đã được chốt (FINALIZED), không thể chỉnh sửa hồi tố.",
        )

    lab_cfg = _get_lab_config(db)

    if current_user.role == "PATIENT" and not lab_cfg.vuln_bfla_endpoints:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Bệnh nhân không có quyền chỉnh sửa bệnh án.")

    if payload.vitals_summary is not None:
        record.vitals_summary = payload.vitals_summary
    if payload.clinical_notes is not None:
        record.clinical_notes = payload.clinical_notes
    if payload.diagnosis is not None and (current_user.role in {"DOCTOR", "ADMIN"} or lab_cfg.vuln_bfla_endpoints):
        record.diagnosis = payload.diagnosis

    # Kịch bản BOPLA / Mass Assignment thực tế
    extra_fields = payload.model_extra or {}
    applied_sensitive: list[str] = []
    if extra_fields:
        if lab_cfg.vuln_bopla_mass_assignment:
            for key, val in extra_fields.items():
                if key in MASS_ASSIGNABLE_PROTECTED_FIELDS and val is not None:
                    setattr(record, key, val)
                    applied_sensitive.append(key)
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Trường không được phép chỉnh sửa: {', '.join(sorted(extra_fields.keys()))}",
            )

    db.commit()
    db.refresh(record)
    record = db.scalar(
        select(MedicalRecord)
        .options(joinedload(MedicalRecord.patient), joinedload(MedicalRecord.department))
        .where(MedicalRecord.id == record_id)
    )
    assert record is not None
    return _serialize_record(record, mass_assigned=applied_sensitive)


@router.post("/records/{record_id}/finalize", response_model=MedicalRecordOut)
def finalize_record(
    record_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Chốt / đóng hồ sơ bệnh án (ACTIVE -> FINALIZED) để khóa chỉnh sửa hồi tố."""
    lab_cfg = _get_lab_config(db)
    if current_user.role not in {"DOCTOR", "ADMIN"} and not lab_cfg.vuln_bfla_endpoints:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Bác sĩ hoặc Quản trị viên mới có quyền chốt hồ sơ bệnh án.",
        )

    record = db.scalar(
        select(MedicalRecord)
        .options(joinedload(MedicalRecord.patient), joinedload(MedicalRecord.department))
        .where(MedicalRecord.id == record_id)
    )
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy hồ sơ bệnh án.")

    record.status = "FINALIZED"
    db.commit()
    db.refresh(record)
    return _serialize_record(record)


@router.get("/lab-results", response_model=list[LabResultOut])
def list_lab_results(
    patient_id: int | None = Query(default=None, ge=1),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Danh sách kết quả xét nghiệm theo phạm vi phân quyền thực tế."""
    lab_cfg = _get_lab_config(db)
    stmt = select(LabResult).order_by(desc(LabResult.collected_at), desc(LabResult.id))

    if patient_id is not None:
        if not lab_cfg.vuln_bola_records:
            if current_user.role == "PATIENT":
                own_patient = _get_patient_for_user(db, current_user.id)
                if own_patient is None or patient_id != own_patient.id:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Bạn chỉ được phép xem kết quả xét nghiệm của chính mình.",
                    )
            elif current_user.role == "NURSE":
                target_pt = db.get(Patient, patient_id)
                if target_pt is not None and current_user.department_id != target_pt.department_id:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Điều dưỡng chỉ được xem kết quả xét nghiệm thuộc khoa công tác.",
                    )
        stmt = stmt.where(LabResult.patient_id == patient_id)
    else:
        if current_user.role == "PATIENT":
            own_patient = _get_patient_for_user(db, current_user.id)
            if own_patient is None:
                return []
            stmt = stmt.where(LabResult.patient_id == own_patient.id)
        elif current_user.role == "NURSE" and current_user.department_id is not None:
            stmt = stmt.where(LabResult.department_id == current_user.department_id)
        elif current_user.role == "DOCTOR":
            assigned_ids = db.scalars(
                select(DoctorPatientAssignment.patient_id).where(
                    DoctorPatientAssignment.doctor_user_id == current_user.id
                )
            ).all()
            if not assigned_ids:
                return []
            stmt = stmt.where(LabResult.patient_id.in_(assigned_ids))

    labs = db.scalars(stmt).all()
    return [
        LabResultOut(
            id=lab.id,
            patient_id=lab.patient_id,
            department_id=lab.department_id,
            test_name=lab.test_name,
            result_value=lab.result_value,
            reference_range=lab.reference_range,
            interpretation=lab.interpretation,
            collected_at=lab.collected_at,
        )
        for lab in labs
    ]


@router.post("/lab-results", response_model=LabResultOut, status_code=status.HTTP_201_CREATED)
def create_lab_result(
    payload: LabResultCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Bác sĩ / Điều dưỡng / Quản trị viên nhập kết quả xét nghiệm cận lâm sàng mới."""
    lab_cfg = _get_lab_config(db)
    if current_user.role not in {"DOCTOR", "NURSE", "ADMIN"} and not lab_cfg.vuln_bfla_endpoints:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ nhân viên y tế (Bác sĩ/Điều dưỡng/Quản trị) mới được nhập kết quả xét nghiệm.",
        )

    patient = db.get(Patient, payload.patient_id)
    if patient is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bệnh nhân.")

    lab = LabResult(
        patient_id=patient.id,
        department_id=patient.department_id,
        test_name=payload.test_name.strip(),
        result_value=payload.result_value.strip(),
        reference_range=payload.reference_range.strip(),
        interpretation=payload.interpretation.strip(),
    )
    db.add(lab)
    db.commit()
    db.refresh(lab)
    return LabResultOut(
        id=lab.id,
        patient_id=lab.patient_id,
        department_id=lab.department_id,
        test_name=lab.test_name,
        result_value=lab.result_value,
        reference_range=lab.reference_range,
        interpretation=lab.interpretation,
        collected_at=lab.collected_at,
    )


@router.get("/lab-results/{result_id}", response_model=LabResultOut)
def get_lab_result(
    result_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    lab = db.get(LabResult, result_id)
    if lab is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy kết quả xét nghiệm.")

    lab_cfg = _get_lab_config(db)
    if not lab_cfg.vuln_bola_records:
        if current_user.role == "PATIENT":
            own_patient = _get_patient_for_user(db, current_user.id)
            if own_patient is None or lab.patient_id != own_patient.id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN, detail="Không có quyền xem kết quả xét nghiệm này."
                )
        elif current_user.role == "NURSE":
            if current_user.department_id != lab.department_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Điều dưỡng chỉ được xem kết quả xét nghiệm thuộc khoa công tác.",
                )

    return LabResultOut(
        id=lab.id,
        patient_id=lab.patient_id,
        department_id=lab.department_id,
        test_name=lab.test_name,
        result_value=lab.result_value,
        reference_range=lab.reference_range,
        interpretation=lab.interpretation,
        collected_at=lab.collected_at,
    )


def _serialize_prescription(db: Session, rx: Prescription) -> PrescriptionOut:
    pt = db.get(Patient, rx.patient_id)
    doc = db.get(User, rx.doctor_user_id)
    return PrescriptionOut(
        id=rx.id,
        patient_id=rx.patient_id,
        patient_code=pt.patient_code if pt else None,
        patient_name=pt.full_name if pt else None,
        doctor_user_id=rx.doctor_user_id,
        doctor_name=doc.full_name if doc else None,
        medication_name=rx.medication_name,
        dosage=rx.dosage,
        instructions=rx.instructions,
        created_at=rx.created_at,
    )


@router.get("/prescriptions", response_model=list[PrescriptionOut])
def list_prescriptions(
    patient_id: int | None = Query(default=None, ge=1),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Danh sách đơn thuốc lưu trong cơ sở dữ liệu theo phạm vi phân quyền."""
    lab_cfg = _get_lab_config(db)
    stmt = select(Prescription).order_by(desc(Prescription.created_at), desc(Prescription.id))

    if patient_id is not None:
        if not lab_cfg.vuln_bola_records:
            if current_user.role == "PATIENT":
                own_patient = _get_patient_for_user(db, current_user.id)
                if own_patient is None or patient_id != own_patient.id:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Bạn chỉ được phép xem đơn thuốc của chính mình.",
                    )
            elif current_user.role == "NURSE":
                target_pt = db.get(Patient, patient_id)
                if target_pt is not None and current_user.department_id != target_pt.department_id:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Điều dưỡng chỉ được xem đơn thuốc bệnh nhân thuộc khoa công tác.",
                    )
        stmt = stmt.where(Prescription.patient_id == patient_id)
    else:
        if current_user.role == "PATIENT":
            own_patient = _get_patient_for_user(db, current_user.id)
            if own_patient is None:
                return []
            stmt = stmt.where(Prescription.patient_id == own_patient.id)
        elif current_user.role == "NURSE" and current_user.department_id is not None:
            dept_patient_ids = db.scalars(
                select(Patient.id).where(Patient.department_id == current_user.department_id)
            ).all()
            if not dept_patient_ids:
                return []
            stmt = stmt.where(Prescription.patient_id.in_(dept_patient_ids))
        elif current_user.role == "DOCTOR":
            assigned_ids = db.scalars(
                select(DoctorPatientAssignment.patient_id).where(
                    DoctorPatientAssignment.doctor_user_id == current_user.id
                )
            ).all()
            if assigned_ids:
                stmt = stmt.where(
                    or_(
                        Prescription.patient_id.in_(assigned_ids),
                        Prescription.doctor_user_id == current_user.id,
                    )
                )
            else:
                stmt = stmt.where(Prescription.doctor_user_id == current_user.id)

    rows = db.scalars(stmt).all()
    return [_serialize_prescription(db, rx) for rx in rows]


@router.post("/prescriptions", response_model=PrescriptionOut, status_code=status.HTTP_201_CREATED)
def create_prescription(
    payload: PrescriptionCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    lab_cfg = _get_lab_config(db)
    if current_user.role not in {"DOCTOR", "ADMIN"} and not lab_cfg.vuln_bfla_endpoints:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Bác sĩ hoặc Quản trị viên mới có quyền kê đơn thuốc.",
        )

    patient = db.get(Patient, payload.patient_id)
    if patient is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bệnh nhân.")

    rx = Prescription(
        patient_id=payload.patient_id,
        doctor_user_id=current_user.id,
        medication_name=payload.medication_name,
        dosage=payload.dosage,
        instructions=payload.instructions,
    )
    db.add(rx)
    db.commit()
    db.refresh(rx)
    return _serialize_prescription(db, rx)


@router.get("/admin/export-records", response_model=ExportRecordsOut)
def export_all_records(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    lab_cfg = _get_lab_config(db)
    if current_user.role != "ADMIN" and not lab_cfg.vuln_bfla_endpoints:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Endpoint xuất toàn bộ hồ sơ bệnh án chỉ dành cho Quản trị viên.",
        )

    records = db.scalars(
        select(MedicalRecord)
        .options(joinedload(MedicalRecord.patient), joinedload(MedicalRecord.department))
        .order_by(MedicalRecord.id)
    ).all()
    exported = [
        {
            "record_id": r.id,
            "patient_code": r.patient.patient_code,
            "patient_name": r.patient.full_name,
            "department": r.department.name,
            "icd10_code": r.icd10_code,
            "diagnosis": r.diagnosis,
            "sensitivity_level": r.sensitivity_level,
        }
        for r in records
    ]
    return ExportRecordsOut(
        exported_by_role=current_user.role,
        total_records=len(exported),
        records=exported,
    )
