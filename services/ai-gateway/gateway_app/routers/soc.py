from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel
from sqlalchemy import delete, desc, func, select
from sqlalchemy.orm import Session

from ..models import GatewayPolicy, RevokedToken, SecurityEvent

router = APIRouter(prefix="/gateway", tags=["soc-control"])


def get_soc_db(request: Request):
    session_local = request.app.state.soc_session_local
    db = session_local()
    try:
        yield db
    finally:
        db.close()


def serialize_event(ev: SecurityEvent) -> dict[str, Any]:
    return {
        "id": ev.id,
        "timestamp": ev.timestamp.isoformat() if ev.timestamp else datetime.now(timezone.utc).isoformat(),
        "client_ip": ev.client_ip,
        "method": ev.method,
        "path": ev.path,
        "status_code": ev.status_code,
        "user_id": ev.user_id,
        "user_email": ev.user_email,
        "user_role": ev.user_role,
        "jti": ev.jti,
        "risk_score": ev.risk_score,
        "predicted_class": ev.predicted_class,
        "decision": ev.decision,
        "security_mode": ev.security_mode,
        "model_engine": ev.model_engine,
        "latency_ms": ev.latency_ms,
        "reasons": json.loads(ev.reasons_json or "[]"),
        "features": json.loads(ev.features_json or "{}"),
    }


def get_or_create_policy(db: Session, default_mode: str, alert_t: float, block_t: float, revoke_t: float) -> GatewayPolicy:
    policy = db.get(GatewayPolicy, 1)
    if policy is None:
        policy = GatewayPolicy(
            id=1,
            mode=default_mode,
            alert_threshold=alert_t,
            block_threshold=block_t,
            auto_revoke_threshold=revoke_t,
        )
        db.add(policy)
        db.commit()
        db.refresh(policy)
    return policy


class PolicyPatch(BaseModel):
    mode: str | None = None
    alert_threshold: float | None = None
    block_threshold: float | None = None
    auto_revoke_threshold: float | None = None


class RevokeTokenCreate(BaseModel):
    jti: str
    user_email: str | None = None
    user_role: str | None = None
    reason: str = "Thu hồi thủ công bởi quản trị viên SOC"


class LabConfigPatch(BaseModel):
    vuln_bola_records: bool | None = None
    vuln_bfla_endpoints: bool | None = None
    vuln_bopla_mass_assignment: bool | None = None


@router.get("/health")
async def gateway_health(request: Request, db: Session = Depends(get_soc_db)):
    cfg = request.app.state.settings
    ctx_client = request.app.state.context_client
    ws_manager = request.app.state.ws_manager
    policy = get_or_create_policy(
        db, cfg.default_security_mode, cfg.alert_threshold, cfg.block_threshold, cfg.auto_revoke_threshold
    )
    ehr_ok, ehr_payload = await ctx_client.get_ehr_health()
    return {
        "status": "ok" if ehr_ok else "degraded",
        "service": "ai-security-gateway",
        "database_backend": cfg.db_backend,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "ehr_core_url": cfg.ehr_core_url,
        "ehr_reachable": ehr_ok,
        "ehr_info": ehr_payload,
        "security_mode": policy.mode,
        "model_engine": request.app.state.detector.model_engine,
        "ws_clients": ws_manager.active_connections,
    }


@router.get("/policy")
def get_policy(request: Request, db: Session = Depends(get_soc_db)):
    cfg = request.app.state.settings
    p = get_or_create_policy(
        db, cfg.default_security_mode, cfg.alert_threshold, cfg.block_threshold, cfg.auto_revoke_threshold
    )
    return {
        "mode": p.mode,
        "alert_threshold": p.alert_threshold,
        "block_threshold": p.block_threshold,
        "auto_revoke_threshold": p.auto_revoke_threshold,
    }


@router.patch("/policy")
def update_policy(payload: PolicyPatch, request: Request, db: Session = Depends(get_soc_db)):
    cfg = request.app.state.settings
    p = get_or_create_policy(
        db, cfg.default_security_mode, cfg.alert_threshold, cfg.block_threshold, cfg.auto_revoke_threshold
    )
    if payload.mode is not None:
        m = payload.mode.strip().upper()
        if m not in {"MONITOR", "ENFORCE"}:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="mode phải là MONITOR hoặc ENFORCE.")
        p.mode = m
    if payload.alert_threshold is not None:
        p.alert_threshold = payload.alert_threshold
    if payload.block_threshold is not None:
        p.block_threshold = payload.block_threshold
    if payload.auto_revoke_threshold is not None:
        p.auto_revoke_threshold = payload.auto_revoke_threshold
    db.commit()
    db.refresh(p)
    return {
        "mode": p.mode,
        "alert_threshold": p.alert_threshold,
        "block_threshold": p.block_threshold,
        "auto_revoke_threshold": p.auto_revoke_threshold,
    }


@router.get("/events")
def list_events(limit: int = Query(default=60, ge=1, le=500), db: Session = Depends(get_soc_db)):
    rows = db.scalars(select(SecurityEvent).order_by(desc(SecurityEvent.id)).limit(limit)).all()
    return [serialize_event(ev) for ev in rows]


@router.delete("/events")
def clear_events(request: Request, db: Session = Depends(get_soc_db)):
    db.execute(delete(SecurityEvent))
    db.commit()
    request.app.state.window_tracker.reset()
    return {"cleared": True}


@router.get("/stats")
def get_stats(db: Session = Depends(get_soc_db)):
    total = db.scalar(select(func.count(SecurityEvent.id))) or 0
    alerts = (
        db.scalar(select(func.count(SecurityEvent.id)).where(SecurityEvent.predicted_class != "NORMAL")) or 0
    )
    blocked = (
        db.scalar(
            select(func.count(SecurityEvent.id)).where(
                SecurityEvent.decision.in_(["BLOCK", "BLOCK_AND_REVOKE", "REVOKED_TOKEN"])
            )
        )
        or 0
    )
    revoked_count = db.scalar(select(func.count(RevokedToken.id))) or 0

    by_class_rows = db.execute(
        select(SecurityEvent.predicted_class, func.count(SecurityEvent.id)).group_by(SecurityEvent.predicted_class)
    ).all()
    by_class = {cls_name: cnt for cls_name, cnt in by_class_rows}

    avg_latency = db.scalar(select(func.avg(SecurityEvent.latency_ms))) or 0.0
    return {
        "total_requests": total,
        "total_alerts": alerts,
        "total_blocked": blocked,
        "revoked_tokens": revoked_count,
        "avg_latency_ms": round(float(avg_latency), 2),
        "by_class": by_class,
    }


@router.get("/revoked-tokens")
def list_revoked_tokens(db: Session = Depends(get_soc_db)):
    rows = db.scalars(select(RevokedToken).order_by(desc(RevokedToken.id))).all()
    return [
        {
            "id": r.id,
            "jti": r.jti,
            "user_email": r.user_email,
            "user_role": r.user_role,
            "reason": r.reason,
            "revoked_by": r.revoked_by,
            "revoked_at": r.revoked_at.isoformat() if r.revoked_at else None,
        }
        for r in rows
    ]


@router.post("/revoked-tokens", status_code=status.HTTP_201_CREATED)
def revoke_token_manual(payload: RevokeTokenCreate, db: Session = Depends(get_soc_db)):
    existing = db.scalar(select(RevokedToken).where(RevokedToken.jti == payload.jti))
    if existing is not None:
        return {"jti": existing.jti, "already_revoked": True}
    item = RevokedToken(
        jti=payload.jti,
        user_email=payload.user_email,
        user_role=payload.user_role,
        reason=payload.reason,
        revoked_by="SOC_ADMIN",
    )
    db.add(item)
    db.commit()
    return {"jti": item.jti, "revoked": True}


@router.delete("/revoked-tokens/{jti}")
def unrevoke_token(jti: str, db: Session = Depends(get_soc_db)):
    existing = db.scalar(select(RevokedToken).where(RevokedToken.jti == jti))
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy JTI trong danh sách thu hồi.")
    db.delete(existing)
    db.commit()
    return {"jti": jti, "restored": True}


@router.get("/lab-config")
async def proxy_get_lab_config(request: Request):
    cfg = await request.app.state.context_client.get_lab_config()
    if cfg is None:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Không thể kết nối tới EHR Core.")
    return cfg


@router.patch("/lab-config")
async def proxy_patch_lab_config(payload: LabConfigPatch, request: Request):
    data = payload.model_dump(exclude_none=True)
    updated = await request.app.state.context_client.patch_lab_config(data)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Không thể cập nhật Lab Config trên EHR Core.")
    return updated


@router.get("/ml-metrics")
def get_ml_metrics(request: Request):
    """Trả về báo cáo thực nghiệm mô hình AI/ML (Precision, Recall, F1, ROC-AUC, Confusion Matrix, Feature Importance)."""
    cfg = request.app.state.settings
    detector = request.app.state.detector
    metrics_path = Path(cfg.ml_metrics_path) if cfg.ml_metrics_path else None
    if not metrics_path or not metrics_path.exists():
        return {
            "available": False,
            "model_engine": detector.model_engine,
            "message": "Chưa có file metrics.json. Hãy chạy: python ml/train_models.py",
        }
    data = json.loads(metrics_path.read_text(encoding="utf-8"))
    return {
        "available": True,
        "model_engine": detector.model_engine,
        **data,
    }


@router.post("/reload-model")
def reload_ml_model(request: Request):
    """Nạp lại model Ensemble `.joblib` mà không cần khởi động lại Gateway."""
    detector = request.app.state.detector
    loaded = detector.reload_model()
    return {
        "reloaded": loaded,
        "model_engine": detector.model_engine,
        "model_path": str(detector.ml_model_path) if detector.ml_model_path else None,
    }
