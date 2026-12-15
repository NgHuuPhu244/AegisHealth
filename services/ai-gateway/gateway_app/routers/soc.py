from __future__ import annotations

import csv
import hmac
import io
import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import jwt
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel
from sqlalchemy import asc, delete, desc, func, or_, select
from sqlalchemy.orm import Session

from ..audit_chain import verify_audit_chain
from ..incident_report import build_incident_report
from ..models import BlockedIP, GatewayPolicy, RevokedToken, SecurityEvent

router = APIRouter(prefix="/gateway", tags=["soc-control"])

VALID_ANALYST_LABELS = {
    "NORMAL",
    "BOLA_IDOR",
    "BFLA",
    "BOPLA_MASS_ASSIGNMENT",
    "INSIDER_ABUSE",
}

ALLOWED_ML_CHARTS = {
    "confusion_matrix.png",
    "roc_curves.png",
    "feature_importance.png",
    "model_comparison.png",
    "latency_benchmark.png",
    "ablation_study.png",
}

CSV_FEATURE_COLUMNS = [
    "role_code",
    "http_method_write",
    "is_sensitive_endpoint",
    "is_admin_or_privileged_endpoint",
    "role_endpoint_mismatch",
    "owner_mismatch",
    "unassigned_patient_access",
    "cross_department_access",
    "off_shift_access",
    "suspicious_body_field_count",
    "req_count_60s",
    "unique_resource_ids_60s",
    "sequential_id_ratio_60s",
    "owner_mismatch_ratio_60s",
    "cross_dept_ratio_60s",
    "unassigned_ratio_60s",
    "error_4xx_ratio_60s",
    "avg_inter_request_ms_60s",
]


def get_soc_db(request: Request):
    session_local = request.app.state.soc_session_local
    db = session_local()
    try:
        yield db
    finally:
        db.close()


def verify_soc_admin_credentials(
    *,
    cfg: Any,
    db: Session,
    authorization: str | None = None,
    x_soc_admin_key: str | None = None,
    query_token: str | None = None,
    query_admin_key: str | None = None,
) -> tuple[bool, int, str]:
    """Xác thực quyền Quản trị SOC (ADMIN JWT hoặc X-SOC-Admin-Key). Dùng chung cho HTTP và WebSocket."""
    if not cfg.soc_auth_required:
        return True, 200, ""

    candidate_key = x_soc_admin_key or query_admin_key
    if candidate_key and cfg.soc_admin_api_key and hmac.compare_digest(candidate_key, cfg.soc_admin_api_key):
        return True, 200, ""

    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
    elif query_token:
        token = query_token.strip()

    if not token:
        return (
            False,
            status.HTTP_401_UNAUTHORIZED,
            "SOC Control API yêu cầu Bearer JWT của ADMIN hoặc header X-SOC-Admin-Key.",
        )

    try:
        claims = jwt.decode(token, cfg.jwt_secret, algorithms=[cfg.jwt_algorithm])
    except jwt.InvalidTokenError:
        return False, status.HTTP_401_UNAUTHORIZED, "JWT quản trị SOC không hợp lệ."

    jti = claims.get("jti")
    if jti and db.scalar(select(RevokedToken).where(RevokedToken.jti == jti)) is not None:
        return False, status.HTTP_401_UNAUTHORIZED, "JWT quản trị đã bị thu hồi."

    if str(claims.get("role", "")).upper() != "ADMIN":
        return (
            False,
            status.HTTP_403_FORBIDDEN,
            "Chỉ tài khoản vai trò ADMIN mới được phép truy cập Control Plane SOC.",
        )
    return True, 200, ""


def require_soc_admin_if_enabled(
    request: Request,
    authorization: str | None = Header(default=None),
    x_soc_admin_key: str | None = Header(default=None, alias="X-SOC-Admin-Key"),
    db: Session = Depends(get_soc_db),
) -> None:
    """Bảo vệ toàn bộ Control Plane (/gateway/*) khi bật SOC_AUTH_REQUIRED=true."""
    cfg = request.app.state.settings
    ok, code, detail = verify_soc_admin_credentials(
        cfg=cfg,
        db=db,
        authorization=authorization,
        x_soc_admin_key=x_soc_admin_key,
    )
    if not ok:
        raise HTTPException(status_code=code, detail=detail)


def require_soc_admin_or_query_if_enabled(
    request: Request,
    authorization: str | None = Header(default=None),
    x_soc_admin_key: str | None = Header(default=None, alias="X-SOC-Admin-Key"),
    token: str | None = Query(default=None),
    admin_key: str | None = Query(default=None),
    db: Session = Depends(get_soc_db),
) -> None:
    """Dùng cho tài nguyên tải trực tiếp qua <img> (như biểu đồ PNG) hỗ trợ kèm ?token= hoặc ?admin_key=."""
    cfg = request.app.state.settings
    ok, code, detail = verify_soc_admin_credentials(
        cfg=cfg,
        db=db,
        authorization=authorization,
        x_soc_admin_key=x_soc_admin_key,
        query_token=token,
        query_admin_key=admin_key,
    )
    if not ok:
        raise HTTPException(status_code=code, detail=detail)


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
        "ml_details": json.loads(ev.ml_details_json or "{}"),
        "analyst_label": ev.analyst_label,
        "analyst_note": ev.analyst_note,
        "event_hash": ev.event_hash,
    }


def get_or_create_policy(
    db: Session, default_mode: str, alert_t: float, block_t: float, revoke_t: float
) -> GatewayPolicy:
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


class AnalystFeedbackPatch(BaseModel):
    analyst_label: str
    analyst_note: str | None = None


class BlockIpCreate(BaseModel):
    client_ip: str
    reason: str = "Cô lập địa chỉ IP tấn công bởi quản trị viên SOC"


class IncidentReportRequest(BaseModel):
    client_ip: str | None = None
    user_email: str | None = None
    limit: int = 200
    use_llm: bool = False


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
        "ehr_core_url": None if cfg.soc_auth_required else cfg.ehr_core_url,
        "ehr_reachable": ehr_ok,
        "ehr_info": None if cfg.soc_auth_required else ehr_payload,
        "security_mode": policy.mode,
        "soc_auth_required": cfg.soc_auth_required,
        "alert_webhook_enabled": request.app.state.alert_notifier.enabled,
        "audit_chain_enabled": True,
        "security_log_enabled": request.app.state.security_logger.enabled,
        "max_request_body_bytes": cfg.max_request_body_bytes,
        "model_engine": request.app.state.detector.model_engine,
        "ws_clients": ws_manager.active_connections,
    }


@router.get("/policy", dependencies=[Depends(require_soc_admin_if_enabled)])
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


@router.patch("/policy", dependencies=[Depends(require_soc_admin_if_enabled)])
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


@router.get("/events", dependencies=[Depends(require_soc_admin_if_enabled)])
def list_events(
    limit: int = Query(default=60, ge=1, le=500),
    predicted_class: str | None = Query(default=None),
    decision: str | None = Query(default=None),
    client_ip: str | None = Query(default=None),
    user_role: str | None = Query(default=None),
    min_risk: float | None = Query(default=None, ge=0.0, le=100.0),
    search: str | None = Query(default=None),
    db: Session = Depends(get_soc_db),
):
    stmt = select(SecurityEvent)
    if predicted_class:
        stmt = stmt.where(SecurityEvent.predicted_class == predicted_class.strip().upper())
    if decision:
        stmt = stmt.where(SecurityEvent.decision == decision.strip().upper())
    if client_ip:
        stmt = stmt.where(SecurityEvent.client_ip == client_ip.strip())
    if user_role:
        stmt = stmt.where(SecurityEvent.user_role == user_role.strip().upper())
    if min_risk is not None:
        stmt = stmt.where(SecurityEvent.risk_score >= min_risk)
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                SecurityEvent.path.ilike(pattern),
                SecurityEvent.user_email.ilike(pattern),
                SecurityEvent.client_ip.ilike(pattern),
            )
        )
    rows = db.scalars(stmt.order_by(desc(SecurityEvent.id)).limit(limit)).all()
    return [serialize_event(ev) for ev in rows]


@router.get("/events/export.csv", dependencies=[Depends(require_soc_admin_if_enabled)])
def export_events_csv(
    limit: int = Query(default=1000, ge=1, le=10000),
    db: Session = Depends(get_soc_db),
):
    """Xuất toàn bộ nhật ký sự kiện + 18 đặc trưng hành vi ra CSV (UTF-8 BOM mở chuẩn trên Excel)."""
    rows = db.scalars(select(SecurityEvent).order_by(desc(SecurityEvent.id)).limit(limit)).all()
    buf = io.StringIO()
    buf.write("\ufeff")  # UTF-8 BOM
    writer = csv.writer(buf)
    header = [
        "id",
        "timestamp",
        "client_ip",
        "method",
        "path",
        "status_code",
        "user_email",
        "user_role",
        "predicted_class",
        "risk_score",
        "decision",
        "security_mode",
        "model_engine",
        "latency_ms",
        "reasons",
        *CSV_FEATURE_COLUMNS,
    ]
    writer.writerow(header)
    for ev in rows:
        feats = json.loads(ev.features_json or "{}")
        reasons = " | ".join(json.loads(ev.reasons_json or "[]"))
        writer.writerow(
            [
                ev.id,
                ev.timestamp.isoformat() if ev.timestamp else "",
                ev.client_ip,
                ev.method,
                ev.path,
                ev.status_code,
                ev.user_email or "",
                ev.user_role,
                ev.predicted_class,
                ev.risk_score,
                ev.decision,
                ev.security_mode,
                ev.model_engine,
                ev.latency_ms,
                reasons,
                *[feats.get(col, "") for col in CSV_FEATURE_COLUMNS],
            ]
        )
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="aegishealth_security_events.csv"'},
    )


@router.delete("/events", dependencies=[Depends(require_soc_admin_if_enabled)])
def clear_events(request: Request, db: Session = Depends(get_soc_db)):
    db.execute(delete(SecurityEvent))
    db.commit()
    request.app.state.window_tracker.reset()
    request.app.state.auth_guard.reset()
    request.app.state.register_guard.reset()
    return {"cleared": True}


@router.get("/stats", dependencies=[Depends(require_soc_admin_if_enabled)])
def get_stats(db: Session = Depends(get_soc_db)):
    total = db.scalar(select(func.count(SecurityEvent.id))) or 0
    alerts = (
        db.scalar(select(func.count(SecurityEvent.id)).where(SecurityEvent.predicted_class != "NORMAL")) or 0
    )
    blocked = (
        db.scalar(
            select(func.count(SecurityEvent.id)).where(
                SecurityEvent.decision.in_(["BLOCK", "BLOCK_AND_REVOKE", "REVOKED_TOKEN", "IP_BLOCKED", "RATE_LIMITED"])
            )
        )
        or 0
    )
    revoked_count = db.scalar(select(func.count(RevokedToken.id))) or 0
    blocked_ip_count = db.scalar(select(func.count(BlockedIP.id))) or 0
    feedback_count = (
        db.scalar(select(func.count(SecurityEvent.id)).where(SecurityEvent.analyst_label.is_not(None))) or 0
    )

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
        "blocked_ips": blocked_ip_count,
        "analyst_feedback_count": feedback_count,
        "avg_latency_ms": round(float(avg_latency), 2),
        "by_class": by_class,
    }


@router.get("/analytics", dependencies=[Depends(require_soc_admin_if_enabled)])
def get_soc_analytics(limit: int = Query(default=500, ge=10, le=5000), db: Session = Depends(get_soc_db)):
    """Tổng hợp phân tích SOC cho dashboard: Top IP tấn công, Top Endpoint bị nhắm, phân bố rủi ro & vai trò."""
    rows = db.scalars(select(SecurityEvent).order_by(desc(SecurityEvent.id)).limit(limit)).all()
    ip_alerts: Counter[str] = Counter()
    path_alerts: Counter[str] = Counter()
    by_class: Counter[str] = Counter()
    by_decision: Counter[str] = Counter()
    by_role: Counter[str] = Counter()
    risk_buckets = {"low_0_49": 0, "medium_50_74": 0, "high_75_89": 0, "critical_90_100": 0}

    for ev in rows:
        by_class[ev.predicted_class] += 1
        by_decision[ev.decision] += 1
        by_role[ev.user_role] += 1
        if ev.risk_score >= 90:
            risk_buckets["critical_90_100"] += 1
        elif ev.risk_score >= 75:
            risk_buckets["high_75_89"] += 1
        elif ev.risk_score >= 50:
            risk_buckets["medium_50_74"] += 1
        else:
            risk_buckets["low_0_49"] += 1

        if ev.predicted_class != "NORMAL":
            ip_alerts[ev.client_ip] += 1
            path_alerts[f"{ev.method} {ev.path}"] += 1

    return {
        "analyzed_events": len(rows),
        "top_attacking_ips": [{"client_ip": ip, "alert_count": cnt} for ip, cnt in ip_alerts.most_common(10)],
        "top_targeted_endpoints": [{"endpoint": ep, "alert_count": cnt} for ep, cnt in path_alerts.most_common(10)],
        "by_class": dict(by_class),
        "by_decision": dict(by_decision),
        "by_role": dict(by_role),
        "risk_buckets": risk_buckets,
    }


@router.get("/revoked-tokens", dependencies=[Depends(require_soc_admin_if_enabled)])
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


@router.post("/revoked-tokens", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_soc_admin_if_enabled)])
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


@router.delete("/revoked-tokens/{jti}", dependencies=[Depends(require_soc_admin_if_enabled)])
def unrevoke_token(jti: str, db: Session = Depends(get_soc_db)):
    existing = db.scalar(select(RevokedToken).where(RevokedToken.jti == jti))
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy JTI trong danh sách thu hồi.")
    db.delete(existing)
    db.commit()
    return {"jti": jti, "restored": True}


@router.get("/lab-config", deprecated=True, dependencies=[Depends(require_soc_admin_if_enabled)])
async def proxy_get_lab_config(request: Request):
    cfg = await request.app.state.context_client.get_lab_config()
    if cfg is None:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Không thể kết nối tới EHR Core.")
    return cfg


@router.patch("/lab-config", deprecated=True, dependencies=[Depends(require_soc_admin_if_enabled)])
async def proxy_patch_lab_config(payload: LabConfigPatch, request: Request):
    data = payload.model_dump(exclude_none=True)
    updated = await request.app.state.context_client.patch_lab_config(data)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Không thể cập nhật Lab Config trên EHR Core.")
    return updated


@router.get("/ml-metrics", dependencies=[Depends(require_soc_admin_if_enabled)])
def get_ml_metrics(request: Request):
    """Trả về báo cáo thực nghiệm mô hình AI/ML (Precision, Recall, F1, ROC-AUC, Zero-Day, Confusion Matrix)."""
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
    reports_dir = Path(cfg.ml_reports_dir) if cfg.ml_reports_dir else metrics_path.parent
    available_charts = sorted([name for name in ALLOWED_ML_CHARTS if (reports_dir / name).exists()])
    return {
        "available": True,
        "model_engine": detector.model_engine,
        "available_charts": available_charts,
        **data,
    }


@router.get("/ml-charts/{chart_name}", dependencies=[Depends(require_soc_admin_or_query_if_enabled)])
def get_ml_chart(chart_name: str, request: Request):
    """Phục vụ ảnh biểu đồ PNG đã sinh từ pipeline ML/Benchmark cho giao diện SOC Analytics."""
    if chart_name not in ALLOWED_ML_CHARTS:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tên biểu đồ không hợp lệ.")
    cfg = request.app.state.settings
    reports_dir = Path(cfg.ml_reports_dir) if cfg.ml_reports_dir else Path(cfg.ml_metrics_path).parent
    chart_path = (reports_dir / chart_name).resolve()
    if not chart_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Biểu đồ chưa được sinh trên máy.")
    return FileResponse(path=str(chart_path), media_type="image/png")


@router.get("/benchmark", dependencies=[Depends(require_soc_admin_if_enabled)])
def get_gateway_benchmark(request: Request):
    """Trả về số liệu đo benchmark hiệu năng P50/P95/P99 & throughput của AI Gateway."""
    cfg = request.app.state.settings
    reports_dir = Path(cfg.ml_reports_dir) if cfg.ml_reports_dir else Path(cfg.ml_metrics_path).parent
    bench_path = reports_dir / "benchmark.json"
    if not bench_path.exists():
        return {
            "available": False,
            "message": "Chưa có file benchmark.json. Hãy chạy: python ml/benchmark_gateway.py",
        }
    return {"available": True, **json.loads(bench_path.read_text(encoding="utf-8"))}


@router.get("/ablation", dependencies=[Depends(require_soc_admin_if_enabled)])
def get_ablation_study(request: Request):
    """Trả về kết quả thực nghiệm Ablation Study (Static vs Sliding-Window vs Full 18 Features)."""
    cfg = request.app.state.settings
    reports_dir = Path(cfg.ml_reports_dir) if cfg.ml_reports_dir else Path(cfg.ml_metrics_path).parent
    ablation_path = reports_dir / "ablation_study.json"
    if not ablation_path.exists():
        return {
            "available": False,
            "message": "Chưa có file ablation_study.json. Hãy chạy: python ml/ablation_study.py",
        }
    return {"available": True, **json.loads(ablation_path.read_text(encoding="utf-8"))}


@router.post("/reload-model", dependencies=[Depends(require_soc_admin_if_enabled)])
def reload_ml_model(request: Request):
    """Nạp lại model Ensemble `.joblib` mà không cần khởi động lại Gateway."""
    detector = request.app.state.detector
    loaded = detector.reload_model()
    return {
        "reloaded": loaded,
        "model_engine": detector.model_engine,
        "model_path": str(detector.ml_model_path) if detector.ml_model_path else None,
    }


@router.patch("/events/{event_id}/feedback", dependencies=[Depends(require_soc_admin_if_enabled)])
def label_event_feedback(event_id: int, payload: AnalystFeedbackPatch, db: Session = Depends(get_soc_db)):
    """Human-in-the-Loop: Chuyên viên SOC gắn nhãn xác thực (True Positive / False Positive) phục vụ retrain ML."""
    label = payload.analyst_label.strip().upper()
    if label not in VALID_ANALYST_LABELS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"analyst_label phải thuộc {sorted(VALID_ANALYST_LABELS)}",
        )
    ev = db.get(SecurityEvent, event_id)
    if ev is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy sự kiện.")
    ev.analyst_label = label
    ev.analyst_note = payload.analyst_note.strip() if payload.analyst_note else None
    db.commit()
    db.refresh(ev)
    return serialize_event(ev)


@router.get("/feedback/summary", dependencies=[Depends(require_soc_admin_if_enabled)])
def get_feedback_summary(db: Session = Depends(get_soc_db)):
    """Thống kê số mẫu đã được chuyên viên SOC xác nhận nhãn để đưa vào vòng huấn luyện lại ML."""
    rows = db.scalars(select(SecurityEvent).where(SecurityEvent.analyst_label.is_not(None))).all()
    by_label = Counter(r.analyst_label for r in rows if r.analyst_label)
    false_positives = sum(1 for r in rows if r.predicted_class != "NORMAL" and r.analyst_label == "NORMAL")
    confirmed_attacks = sum(1 for r in rows if r.analyst_label != "NORMAL")
    return {
        "total_labeled": len(rows),
        "confirmed_attacks": confirmed_attacks,
        "marked_false_positives": false_positives,
        "by_label": dict(by_label),
    }


@router.get("/blocked-ips", dependencies=[Depends(require_soc_admin_if_enabled)])
def list_blocked_ips(db: Session = Depends(get_soc_db)):
    rows = db.scalars(select(BlockedIP).order_by(desc(BlockedIP.id))).all()
    return [
        {
            "id": r.id,
            "client_ip": r.client_ip,
            "reason": r.reason,
            "blocked_by": r.blocked_by,
            "blocked_at": r.blocked_at.isoformat() if r.blocked_at else None,
        }
        for r in rows
    ]


@router.post("/blocked-ips", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_soc_admin_if_enabled)])
def block_client_ip(payload: BlockIpCreate, db: Session = Depends(get_soc_db)):
    ip = payload.client_ip.strip()
    if not ip:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="client_ip không được để trống.")
    existing = db.scalar(select(BlockedIP).where(BlockedIP.client_ip == ip))
    if existing is not None:
        return {"client_ip": existing.client_ip, "already_blocked": True}
    row = BlockedIP(client_ip=ip, reason=payload.reason.strip(), blocked_by="SOC_ADMIN")
    db.add(row)
    db.commit()
    return {"client_ip": row.client_ip, "blocked": True}


@router.delete("/blocked-ips/{client_ip}", dependencies=[Depends(require_soc_admin_if_enabled)])
def unblock_client_ip(client_ip: str, db: Session = Depends(get_soc_db)):
    row = db.scalar(select(BlockedIP).where(BlockedIP.client_ip == client_ip.strip()))
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="IP không nằm trong danh sách bị chặn.")
    db.delete(row)
    db.commit()
    return {"client_ip": client_ip, "unblocked": True}


@router.post("/incidents/report", dependencies=[Depends(require_soc_admin_if_enabled)])
def generate_incident_report(payload: IncidentReportRequest, db: Session = Depends(get_soc_db)):
    """Tổng hợp báo cáo sự cố an ninh API chuẩn OWASP từ nhật ký thật trong DB."""
    limit = max(10, min(2000, int(payload.limit)))
    stmt = select(SecurityEvent)
    if payload.client_ip and payload.client_ip.strip():
        stmt = stmt.where(SecurityEvent.client_ip == payload.client_ip.strip())
    if payload.user_email and payload.user_email.strip():
        stmt = stmt.where(SecurityEvent.user_email == payload.user_email.strip().lower())
    events = list(db.scalars(stmt.order_by(desc(SecurityEvent.id)).limit(limit)).all())
    return build_incident_report(
        events,
        client_ip=payload.client_ip,
        user_email=payload.user_email,
        use_llm=payload.use_llm,
    )


@router.get("/audit/verify", dependencies=[Depends(require_soc_admin_if_enabled)])
def verify_audit_log_integrity(db: Session = Depends(get_soc_db)):
    """Kiểm tra toàn vẹn chuỗi băm SHA-256 trên toàn bộ nhật ký security_events (phát hiện sửa/xóa log)."""
    events = db.scalars(select(SecurityEvent).order_by(asc(SecurityEvent.id))).all()
    return verify_audit_chain(events)


@router.get("/sessions/active", dependencies=[Depends(require_soc_admin_if_enabled)])
def list_active_sessions(request: Request):
    """Giám sát trực tiếp các actor (user/IP) đang hoạt động trong cửa sổ trượt 60s gần nhất."""
    tracker = request.app.state.window_tracker
    actors = tracker.snapshot_active_actors()
    return {
        "window_seconds": tracker.window_seconds,
        "active_actor_count": len(actors),
        "actors": actors,
    }
