from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any

import httpx
import jwt
from fastapi import FastAPI, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import desc, select

from .alert_notifier import AlertWebhookNotifier
from .audit_chain import GENESIS_HASH, SecurityFileLogger, compute_event_hash
from .auth_guard import LoginBruteForceGuard, RegistrationRateLimiter
from .config import GatewaySettings, get_gateway_settings
from .context_client import EhrContextClient
from .database import SocBase, ensure_mysql_database_exists, ensure_soc_schema_migrations, make_soc_session_factory
from .detector import HybridRiskEngine
from .models import BlockedIP, RevokedToken, SecurityEvent, utc_now
from .routers import soc
from .window_tracker import SlidingWindowTracker, canonicalize_api_path, parse_resource_target
from .ws_manager import TelemetryWsManager

HOP_BY_HOP_HEADERS = {
    "host",
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "content-length",
}

STRIPPED_INCOMING_HEADERS = {
    "x-internal-service-key",
    "x-aegis-proxy-secret",
    "x-aegis-gateway",
    "x-aegis-decision",
    "x-aegis-risk-score",
    "x-aegis-class",
    "x-demo-hour",
}

PHI_PATH_PREFIXES = (
    "/api/v1/records",
    "/api/v1/lab-results",
    "/api/v1/patients",
    "/api/v1/prescriptions",
    "/api/v1/admin/",
)


def _apply_security_headers(headers: dict[str, str], path: str) -> dict[str, str]:
    """Gắn các HTTP security headers chuẩn y tế (HIPAA/OWASP) và tắt lưu đệm trình duyệt với endpoint PHI."""
    headers["X-Content-Type-Options"] = "nosniff"
    headers["X-Frame-Options"] = "DENY"
    headers["Referrer-Policy"] = "no-referrer"
    if any(path.startswith(prefix) for prefix in PHI_PATH_PREFIXES):
        headers["Cache-Control"] = "no-store"
        headers["Pragma"] = "no-cache"
    return headers


@dataclass
class JwtInspectionResult:
    status: str  # NONE | VALID | EXPIRED | TAMPERED
    claims: dict[str, Any] | None = None
    unverified_claims: dict[str, Any] | None = None
    header_alg: str | None = None
    error_detail: str | None = None


def _extract_client_ip(request: Request, trusted_proxy_ips: tuple[str, ...]) -> str:
    """Chỉ tin header X-Forwarded-For khi kết nối trực tiếp đến từ proxy trong danh sách tin cậy (chống IP spoofing)."""
    peer_ip = request.client.host if (request.client and request.client.host) else "unknown"
    if peer_ip in trusted_proxy_ips:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            first_ip = forwarded.split(",")[0].strip()
            if first_ip:
                return first_ip
    return peer_ip


def _inspect_jwt(authorization: str | None, secret: str, algorithm: str) -> JwtInspectionResult:
    if not authorization or not authorization.lower().startswith("bearer "):
        return JwtInspectionResult(status="NONE")
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        return JwtInspectionResult(status="NONE")

    header_alg: str | None = None
    unverified_claims: dict[str, Any] | None = None
    try:
        hdr = jwt.get_unverified_header(token)
        if isinstance(hdr, dict):
            header_alg = str(hdr.get("alg")) if hdr.get("alg") is not None else None
    except Exception:
        header_alg = None
    try:
        unverified = jwt.decode(token, options={"verify_signature": False, "verify_exp": False})
        if isinstance(unverified, dict):
            unverified_claims = unverified
    except Exception:
        unverified_claims = None

    try:
        verified = jwt.decode(token, secret, algorithms=[algorithm])
        return JwtInspectionResult(status="VALID", claims=verified, header_alg=header_alg)
    except jwt.ExpiredSignatureError:
        return JwtInspectionResult(
            status="EXPIRED",
            unverified_claims=unverified_claims,
            header_alg=header_alg,
            error_detail="JWT đã hết hạn sử dụng",
        )
    except jwt.InvalidTokenError as exc:
        return JwtInspectionResult(
            status="TAMPERED",
            unverified_claims=unverified_claims,
            header_alg=header_alg,
            error_detail=str(exc),
        )


def create_gateway_app(
    settings: GatewaySettings | None = None,
    ehr_transport: httpx.AsyncBaseTransport | None = None,
    webhook_transport: httpx.AsyncBaseTransport | None = None,
    clock_hour_fn: Callable[[], int] | None = None,
) -> FastAPI:
    cfg = settings or get_gateway_settings()
    engine, session_local = make_soc_session_factory(cfg.database_url)
    detector = HybridRiskEngine(ml_model_path=cfg.ml_model_path)
    window_tracker = SlidingWindowTracker(window_seconds=60.0, clock_hour_fn=clock_hour_fn)
    auth_guard = LoginBruteForceGuard(
        max_failures=cfg.login_max_failures_60s,
        window_seconds=60.0,
        lockout_seconds=cfg.login_lockout_seconds,
    )
    register_guard = RegistrationRateLimiter(
        max_requests=cfg.register_max_per_window,
        window_seconds=float(cfg.register_window_seconds),
    )
    alert_notifier = AlertWebhookNotifier(
        webhook_url=cfg.alert_webhook_url,
        min_risk=cfg.alert_webhook_min_risk,
        transport=webhook_transport,
    )
    security_logger = SecurityFileLogger(cfg.security_log_path)
    audit_lock = asyncio.Lock()
    ws_manager = TelemetryWsManager()
    bg_tasks: set[asyncio.Task[Any]] = set()

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        ensure_mysql_database_exists(cfg.database_url)
        SocBase.metadata.create_all(bind=engine)
        ensure_soc_schema_migrations(engine)
        with session_local() as db:
            soc.get_or_create_policy(
                db, cfg.default_security_mode, cfg.alert_threshold, cfg.block_threshold, cfg.auto_revoke_threshold
            )
        http_client = httpx.AsyncClient(
            base_url=cfg.ehr_core_url,
            transport=ehr_transport,
            timeout=10.0,
        )
        application.state.http_client = http_client
        application.state.context_client = EhrContextClient(
            http_client=http_client,
            internal_service_key=cfg.internal_service_key,
        )
        yield
        await http_client.aclose()
        security_logger.close()
        engine.dispose()

    application = FastAPI(
        title="AegisHealth — AI Security Gateway",
        version="1.0.0",
        description="Reverse Proxy & AI Behavioral Authorization Detection Gateway cho hệ thống Hồ sơ Y tế.",
        lifespan=lifespan,
    )
    application.state.settings = cfg
    application.state.soc_engine = engine
    application.state.soc_session_local = session_local
    application.state.detector = detector
    application.state.window_tracker = window_tracker
    application.state.auth_guard = auth_guard
    application.state.register_guard = register_guard
    application.state.alert_notifier = alert_notifier
    application.state.security_logger = security_logger
    application.state.ws_manager = ws_manager
    application.state.bg_tasks = bg_tasks

    application.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_allow_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    application.include_router(soc.router)

    @application.websocket("/ws/telemetry")
    async def ws_telemetry(websocket: WebSocket):
        if cfg.soc_auth_required:
            with session_local() as db:
                ok, _code, detail = soc.verify_soc_admin_credentials(
                    cfg=cfg,
                    db=db,
                    authorization=websocket.headers.get("authorization"),
                    x_soc_admin_key=websocket.headers.get("x-soc-admin-key"),
                    query_token=websocket.query_params.get("token"),
                    query_admin_key=websocket.query_params.get("admin_key"),
                )
            if not ok:
                await websocket.close(code=1008, reason=detail[:120] or "SOC Admin auth required")
                return

        await ws_manager.connect(websocket)
        try:
            while True:
                # Giữ kết nối sống; client có thể gửi ping text tùy ý
                await websocket.receive_text()
        except WebSocketDisconnect:
            ws_manager.disconnect(websocket)
        except Exception:
            ws_manager.disconnect(websocket)

    @application.api_route(
        "/api/v1/{proxy_path:path}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    )
    async def proxy_ehr_api(proxy_path: str, request: Request):
        t0 = time.perf_counter()
        raw_full_path = f"/api/v1/{proxy_path}"
        full_path = canonicalize_api_path(raw_full_path)
        client_ip = _extract_client_ip(request, cfg.trusted_proxy_ips)

        # Kiểm soát kích thước payload ngay tại biên Reverse Proxy (chống DoS bộ phân tích JSON/BOPLA)
        declared_length: int | None = None
        raw_content_length = request.headers.get("content-length")
        if raw_content_length and raw_content_length.strip().isdigit():
            declared_length = int(raw_content_length.strip())

        if declared_length is not None and declared_length > cfg.max_request_body_bytes:
            payload_size = declared_length
            raw_body = b""
        else:
            raw_body = await request.body()
            payload_size = len(raw_body)

        if payload_size > cfg.max_request_body_bytes:
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            with session_local() as db:
                policy = soc.get_or_create_policy(
                    db, cfg.default_security_mode, cfg.alert_threshold, cfg.block_threshold, cfg.auto_revoke_threshold
                )
                current_mode = policy.mode
            event_payload = await _persist_and_broadcast(
                session_local=session_local,
                ws_manager=ws_manager,
                security_logger=security_logger,
                audit_lock=audit_lock,
                client_ip=client_ip,
                method=request.method,
                path=full_path,
                status_code=413,
                user_id=None,
                user_email=None,
                user_role="ANON",
                jti=None,
                risk_score=80.0,
                predicted_class="OVERSIZED_PAYLOAD",
                decision="BLOCK",
                security_mode=current_mode,
                model_engine=detector.model_engine,
                latency_ms=latency_ms,
                reasons=[
                    f"Kích thước body ({payload_size} bytes) vượt quá giới hạn tối đa {cfg.max_request_body_bytes} bytes"
                ],
                features={},
            )
            return JSONResponse(
                status_code=413,
                content={
                    "detail": f"Payload quá lớn ({payload_size} bytes > giới hạn {cfg.max_request_body_bytes} bytes).",
                    "decision": "BLOCK",
                    "predicted_class": "OVERSIZED_PAYLOAD",
                    "event_id": event_payload["id"],
                },
                headers=_apply_security_headers(
                    {
                        "X-Aegis-Decision": "BLOCK",
                        "X-Aegis-Risk-Score": "80.0",
                        "X-Aegis-Class": "OVERSIZED_PAYLOAD",
                    },
                    full_path,
                ),
            )

        body_json: dict[str, Any] | list[Any] | None = None
        if raw_body and "application/json" in request.headers.get("content-type", "").lower():
            try:
                parsed = json.loads(raw_body.decode("utf-8"))
                if isinstance(parsed, (dict, list)):
                    body_json = parsed
            except Exception:
                body_json = None

        jwt_info = _inspect_jwt(request.headers.get("authorization"), cfg.jwt_secret, cfg.jwt_algorithm)
        claims = jwt_info.claims
        user_id = int(claims["sub"]) if claims and str(claims.get("sub", "")).isdigit() else None
        user_email = claims.get("email") if claims else None
        user_role = str(claims.get("role", "ANON")) if claims else "ANON"
        jti = claims.get("jti") if claims else None

        with session_local() as db:
            policy = soc.get_or_create_policy(
                db, cfg.default_security_mode, cfg.alert_threshold, cfg.block_threshold, cfg.auto_revoke_threshold
            )
            security_mode = policy.mode
            alert_threshold = policy.alert_threshold
            block_threshold = policy.block_threshold
            auto_revoke_threshold = policy.auto_revoke_threshold

            # 0. Kiểm tra IP nguồn có đang nằm trong danh sách cô lập (BlockedIP) không
            blocked_ip_row = db.scalar(select(BlockedIP).where(BlockedIP.client_ip == client_ip))

            # 1. Kiểm tra JWT đã bị thu hồi trước đó chưa
            revoked_row = None
            if jti:
                revoked_row = db.scalar(select(RevokedToken).where(RevokedToken.jti == jti))

        if blocked_ip_row is not None:
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            event_payload = await _persist_and_broadcast(
                session_local=session_local,
                ws_manager=ws_manager,
                security_logger=security_logger,
                audit_lock=audit_lock,
                client_ip=client_ip,
                method=request.method,
                path=full_path,
                status_code=403,
                user_id=user_id,
                user_email=user_email,
                user_role=user_role,
                jti=jti,
                risk_score=100.0,
                predicted_class="BLOCKED_IP",
                decision="IP_BLOCKED",
                security_mode=security_mode,
                model_engine=detector.model_engine,
                latency_ms=latency_ms,
                reasons=[f"Địa chỉ IP {client_ip} đang bị cô lập bởi SOC: {blocked_ip_row.reason}"],
                features={},
            )
            return JSONResponse(
                status_code=403,
                content={
                    "detail": f"Địa chỉ IP {client_ip} đã bị Aegis AI Security Gateway chặn.",
                    "decision": "IP_BLOCKED",
                    "reason": blocked_ip_row.reason,
                    "event_id": event_payload["id"],
                },
                headers=_apply_security_headers(
                    {
                        "X-Aegis-Decision": "IP_BLOCKED",
                        "X-Aegis-Risk-Score": "100.0",
                        "X-Aegis-Class": "BLOCKED_IP",
                    },
                    full_path,
                ),
            )

        # 0.25. Chống Brute-Force / Password Spraying tại POST /api/v1/auth/login (OWASP API2:2023)
        is_login_post = full_path == "/api/v1/auth/login" and request.method.upper() == "POST"
        target_login_email = (
            str(body_json.get("email")).strip().lower()
            if (is_login_post and isinstance(body_json, dict) and body_json.get("email"))
            else None
        )
        if is_login_post:
            is_locked, retry_after, fail_count = auth_guard.check_locked(client_ip, target_login_email)
            if is_locked and security_mode == "ENFORCE":
                latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                bf_reasons = [
                    f"Chặn Brute-Force đăng nhập: vượt ngưỡng {fail_count} lần thất bại/60s từ IP {client_ip}",
                    f"Tài khoản đích: {target_login_email or 'unknown'} · Thử lại sau {retry_after}s",
                ]
                event_payload = await _persist_and_broadcast(
                    session_local=session_local,
                    ws_manager=ws_manager,
                    alert_notifier=alert_notifier,
                    bg_tasks=bg_tasks,
                    security_logger=security_logger,
                    audit_lock=audit_lock,
                    client_ip=client_ip,
                    method=request.method,
                    path=full_path,
                    status_code=429,
                    user_id=None,
                    user_email=target_login_email,
                    user_role="ANON",
                    jti=None,
                    risk_score=92.0,
                    predicted_class="BRUTE_FORCE_LOGIN",
                    decision="RATE_LIMITED",
                    security_mode=security_mode,
                    model_engine=detector.model_engine,
                    latency_ms=latency_ms,
                    reasons=bf_reasons,
                    features={},
                )
                return JSONResponse(
                    status_code=429,
                    content={
                        "detail": f"Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau {retry_after} giây.",
                        "decision": "RATE_LIMITED",
                        "predicted_class": "BRUTE_FORCE_LOGIN",
                        "risk_score": 92.0,
                        "retry_after_seconds": retry_after,
                        "event_id": event_payload["id"],
                    },
                    headers=_apply_security_headers(
                        {
                            "Retry-After": str(retry_after),
                            "X-Aegis-Decision": "RATE_LIMITED",
                            "X-Aegis-Risk-Score": "92.0",
                            "X-Aegis-Class": "BRUTE_FORCE_LOGIN",
                        },
                        full_path,
                    ),
                )

        # 0.30. Chống spam tạo tài khoản hàng loạt tại POST /api/v1/auth/register
        is_register_post = full_path == "/api/v1/auth/register" and request.method.upper() == "POST"
        if is_register_post:
            reg_limited, reg_retry_after, reg_count = register_guard.check_limited(client_ip)
            if reg_limited and security_mode == "ENFORCE":
                latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                reg_reasons = [
                    f"Chặn lạm dụng đăng ký tài khoản: IP {client_ip} đã vượt ngưỡng {reg_count} lượt/{cfg.register_window_seconds}s",
                    f"Thử lại sau {reg_retry_after}s",
                ]
                event_payload = await _persist_and_broadcast(
                    session_local=session_local,
                    ws_manager=ws_manager,
                    alert_notifier=alert_notifier,
                    bg_tasks=bg_tasks,
                    security_logger=security_logger,
                    audit_lock=audit_lock,
                    client_ip=client_ip,
                    method=request.method,
                    path=full_path,
                    status_code=429,
                    user_id=None,
                    user_email=str(body_json.get("email")).strip().lower()
                    if isinstance(body_json, dict) and body_json.get("email")
                    else None,
                    user_role="ANON",
                    jti=None,
                    risk_score=82.0,
                    predicted_class="REGISTER_ABUSE",
                    decision="RATE_LIMITED",
                    security_mode=security_mode,
                    model_engine=detector.model_engine,
                    latency_ms=latency_ms,
                    reasons=reg_reasons,
                    features={},
                )
                return JSONResponse(
                    status_code=429,
                    content={
                        "detail": f"Bạn đã tạo quá nhiều tài khoản từ IP này. Vui lòng thử lại sau {reg_retry_after} giây.",
                        "decision": "RATE_LIMITED",
                        "predicted_class": "REGISTER_ABUSE",
                        "retry_after_seconds": reg_retry_after,
                        "event_id": event_payload["id"],
                    },
                    headers=_apply_security_headers(
                        {
                            "Retry-After": str(reg_retry_after),
                            "X-Aegis-Decision": "RATE_LIMITED",
                            "X-Aegis-Risk-Score": "82.0",
                            "X-Aegis-Class": "REGISTER_ABUSE",
                        },
                        full_path,
                    ),
                )

        # 0.5. Phát hiện giả mạo chữ ký JWT / tấn công alg:none (OWASP API2:2023)
        if jwt_info.status == "TAMPERED":
            claimed_role = (jwt_info.unverified_claims or {}).get("role", "UNKNOWN")
            claimed_email = (jwt_info.unverified_claims or {}).get("email")
            tamper_reasons = [
                f"Phát hiện JWT bị giả mạo chữ ký hoặc sai thuật toán (alg={jwt_info.header_alg or 'invalid'})",
                f"Payload chưa xác thực cố khai báo vai trò={claimed_role}, email={claimed_email or 'N/A'}",
            ]
            if security_mode == "ENFORCE":
                latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                event_payload = await _persist_and_broadcast(
                    session_local=session_local,
                    ws_manager=ws_manager,
                    alert_notifier=alert_notifier,
                    bg_tasks=bg_tasks,
                    security_logger=security_logger,
                    audit_lock=audit_lock,
                    client_ip=client_ip,
                    method=request.method,
                    path=full_path,
                    status_code=401,
                    user_id=None,
                    user_email=str(claimed_email) if claimed_email else None,
                    user_role=f"FORGED:{claimed_role}",
                    jti=None,
                    risk_score=95.0,
                    predicted_class="JWT_TAMPERING",
                    decision="BLOCK",
                    security_mode=security_mode,
                    model_engine=detector.model_engine,
                    latency_ms=latency_ms,
                    reasons=tamper_reasons,
                    features={},
                )
                return JSONResponse(
                    status_code=401,
                    content={
                        "detail": "JWT không hợp lệ hoặc bị giả mạo chữ ký — bị chặn bởi Aegis AI Security Gateway.",
                        "decision": "BLOCK",
                        "predicted_class": "JWT_TAMPERING",
                        "risk_score": 95.0,
                        "reasons": tamper_reasons,
                        "event_id": event_payload["id"],
                    },
                    headers=_apply_security_headers(
                        {
                            "X-Aegis-Decision": "BLOCK",
                            "X-Aegis-Risk-Score": "95.0",
                            "X-Aegis-Class": "JWT_TAMPERING",
                        },
                        full_path,
                    ),
                )

        if revoked_row is not None:
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            event_payload = await _persist_and_broadcast(
                session_local=session_local,
                ws_manager=ws_manager,
                security_logger=security_logger,
                audit_lock=audit_lock,
                client_ip=client_ip,
                method=request.method,
                path=full_path,
                status_code=401,
                user_id=user_id,
                user_email=user_email,
                user_role=user_role,
                jti=jti,
                risk_score=100.0,
                predicted_class="REVOKED_SESSION",
                decision="REVOKED_TOKEN",
                security_mode=security_mode,
                model_engine=detector.model_engine,
                latency_ms=latency_ms,
                reasons=[f"JWT đã bị thu hồi trước đó: {revoked_row.reason}"],
                features={},
            )
            return JSONResponse(
                status_code=401,
                content={
                    "detail": "Phiên làm việc (JWT) đã bị Aegis AI Security Gateway thu hồi do hành vi bất thường.",
                    "event_id": event_payload["id"],
                    "reason": revoked_row.reason,
                },
                headers=_apply_security_headers(
                    {"X-Aegis-Decision": "REVOKED_TOKEN", "X-Aegis-Risk-Score": "100.0"},
                    full_path,
                ),
            )

        # 1.5. Xử lý đăng xuất thật phía máy chủ (POST /api/v1/auth/logout -> thu hồi ngay jti hiện tại)
        if full_path == "/api/v1/auth/logout" and request.method.upper() == "POST":
            if jwt_info.status != "VALID" or not jti:
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Thiếu hoặc JWT không hợp lệ khi đăng xuất."},
                    headers=_apply_security_headers({}, full_path),
                )
            with session_local() as db:
                if db.scalar(select(RevokedToken).where(RevokedToken.jti == jti)) is None:
                    db.add(
                        RevokedToken(
                            jti=jti,
                            user_email=user_email,
                            user_role=user_role,
                            reason="Người dùng chủ động đăng xuất",
                            revoked_by="USER_LOGOUT",
                        )
                    )
                    db.commit()
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            event_payload = await _persist_and_broadcast(
                session_local=session_local,
                ws_manager=ws_manager,
                security_logger=security_logger,
                audit_lock=audit_lock,
                client_ip=client_ip,
                method=request.method,
                path=full_path,
                status_code=200,
                user_id=user_id,
                user_email=user_email,
                user_role=user_role,
                jti=jti,
                risk_score=4.0,
                predicted_class="NORMAL",
                decision="ALLOW",
                security_mode=security_mode,
                model_engine=detector.model_engine,
                latency_ms=latency_ms,
                reasons=["Đăng xuất chủ động — đã thu hồi JWT (jti) phía máy chủ"],
                features={},
            )
            return JSONResponse(
                status_code=200,
                content={"logged_out": True, "revoked_jti": jti, "event_id": event_payload["id"]},
                headers=_apply_security_headers(
                    {"X-Aegis-Decision": "ALLOW", "X-Aegis-Risk-Score": "4.0", "X-Aegis-Class": "NORMAL"},
                    full_path,
                ),
            )

        # 2. Tra cứu ngữ cảnh bệnh viện từ EHR Internal Context API (có TTL cache)
        ctx_client: EhrContextClient = request.app.state.context_client
        user_ctx = await ctx_client.get_user_context(user_id) if user_id is not None else None
        resource_type, resource_id = parse_resource_target(full_path)
        if resource_type is None and full_path in {"/api/v1/prescriptions", "/api/v1/lab-results"}:
            qp_pid = (request.query_params.get("patient_id") or "").strip()
            if qp_pid.isdigit():
                resource_type, resource_id = "patient", int(qp_pid)
        if (
            resource_type is None
            and full_path == "/api/v1/appointments"
            and request.method.upper() == "POST"
            and isinstance(body_json, dict)
            and str(body_json.get("patient_id", "")).isdigit()
        ):
            resource_type, resource_id = "patient", int(body_json["patient_id"])
        resource_ctx = (
            await ctx_client.get_resource_context(resource_type, resource_id)
            if resource_type and resource_id is not None
            else None
        )

        # 3. Trích xuất 18 đặc trưng hành vi cửa sổ trượt 60s (luôn dùng giờ thật của máy chủ)
        actor_key = f"user:{user_id}" if user_id is not None else f"ip:{client_ip}"
        features, window_sample = window_tracker.extract_features(
            actor_key=actor_key,
            method=request.method,
            path=full_path,
            role=user_role,
            user_ctx=user_ctx,
            resource_ctx=resource_ctx,
            resource_id=resource_id,
            body_json=body_json,
            client_ip=client_ip,
            user_email=user_email,
        )

        # 4. Chấm điểm rủi ro & giải thích AI
        detection = detector.evaluate(
            features=features,
            role=user_role,
            path=full_path,
            resource_ctx=resource_ctx,
        )
        # Ở MONITOR mode, vẫn ghi nhận chính xác cảnh báo JWT_TAMPERING cho SOC
        if jwt_info.status == "TAMPERED":
            claimed_role = (jwt_info.unverified_claims or {}).get("role", "UNKNOWN")
            detection.risk_score = 95.0
            detection.predicted_class = "JWT_TAMPERING"
            detection.reasons = [
                f"Phát hiện JWT bị giả mạo chữ ký hoặc alg={jwt_info.header_alg or 'invalid'} (MONITOR mode)",
                f"Payload chưa xác thực cố khai báo vai trò={claimed_role}",
            ]

        # 5. Ra quyết định theo chế độ MONITOR vs ENFORCE
        decision = "ALLOW"
        if detection.risk_score >= auto_revoke_threshold and security_mode == "ENFORCE":
            decision = "BLOCK_AND_REVOKE"
        elif detection.risk_score >= block_threshold and security_mode == "ENFORCE":
            decision = "BLOCK"
        elif detection.risk_score >= alert_threshold:
            decision = "ALERT"

        if decision in {"BLOCK", "BLOCK_AND_REVOKE"}:
            window_sample.status_code = 403
            if decision == "BLOCK_AND_REVOKE" and jti:
                with session_local() as db:
                    exists = db.scalar(select(RevokedToken).where(RevokedToken.jti == jti))
                    if exists is None:
                        db.add(
                            RevokedToken(
                                jti=jti,
                                user_email=user_email,
                                user_role=user_role,
                                reason=f"Tự động thu hồi ({detection.predicted_class}, risk={detection.risk_score})",
                                revoked_by="AI_AUTO",
                            )
                        )
                        db.commit()

            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            event_payload = await _persist_and_broadcast(
                session_local=session_local,
                ws_manager=ws_manager,
                alert_notifier=alert_notifier,
                bg_tasks=bg_tasks,
                security_logger=security_logger,
                audit_lock=audit_lock,
                client_ip=client_ip,
                method=request.method,
                path=full_path,
                status_code=403,
                user_id=user_id,
                user_email=user_email,
                user_role=user_role,
                jti=jti,
                risk_score=detection.risk_score,
                predicted_class=detection.predicted_class,
                decision=decision,
                security_mode=security_mode,
                model_engine=detection.model_engine,
                latency_ms=latency_ms,
                reasons=detection.reasons,
                features=features,
                ml_details=detection.ml_details,
            )
            return JSONResponse(
                status_code=403,
                content={
                    "detail": "Yêu cầu bị chặn bởi Aegis AI Security Gateway.",
                    "decision": decision,
                    "predicted_class": detection.predicted_class,
                    "risk_score": detection.risk_score,
                    "reasons": detection.reasons,
                    "event_id": event_payload["id"],
                },
                headers=_apply_security_headers(
                    {
                        "X-Aegis-Decision": decision,
                        "X-Aegis-Risk-Score": str(detection.risk_score),
                        "X-Aegis-Class": detection.predicted_class,
                    },
                    full_path,
                ),
            )

        # 6. Chuyển tiếp HTTP Request sang EHR Core (cắt bỏ header hop-by-hop & mọi header nội bộ giả mạo từ client)
        forward_headers = {
            k: v
            for k, v in request.headers.items()
            if k.lower() not in HOP_BY_HOP_HEADERS and k.lower() not in STRIPPED_INCOMING_HEADERS
        }
        forward_headers["X-Forwarded-For"] = client_ip
        forward_headers["X-Aegis-Gateway"] = "1"
        forward_headers["X-Aegis-Proxy-Secret"] = cfg.internal_service_key

        http_client: httpx.AsyncClient = request.app.state.http_client
        try:
            upstream = await http_client.request(
                method=request.method,
                url=full_path,
                params=request.query_params,
                content=raw_body,
                headers=forward_headers,
            )
        except httpx.HTTPError as exc:
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            await _persist_and_broadcast(
                session_local=session_local,
                ws_manager=ws_manager,
                security_logger=security_logger,
                audit_lock=audit_lock,
                client_ip=client_ip,
                method=request.method,
                path=full_path,
                status_code=502,
                user_id=user_id,
                user_email=user_email,
                user_role=user_role,
                jti=jti,
                risk_score=detection.risk_score,
                predicted_class=detection.predicted_class,
                decision="UPSTREAM_ERROR",
                security_mode=security_mode,
                model_engine=detection.model_engine,
                latency_ms=latency_ms,
                reasons=[f"Không thể kết nối tới EHR Core ({cfg.ehr_core_url}): {exc}"],
                features=features,
            )
            return JSONResponse(
                status_code=502,
                content={"detail": f"AI Gateway không thể kết nối tới EHR Core tại {cfg.ehr_core_url}."},
                headers=_apply_security_headers({}, full_path),
            )

        window_sample.status_code = upstream.status_code
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        # Cập nhật trạng thái Brute-Force Login dựa theo phản hồi thực tế của EHR Core
        if is_login_post:
            if user_email is None and target_login_email:
                user_email = target_login_email
            if upstream.status_code == 401:
                fail_count, newly_locked = auth_guard.record_failure(client_ip, target_login_email)
                if fail_count >= cfg.login_max_failures_60s or newly_locked:
                    detection.predicted_class = "BRUTE_FORCE_LOGIN"
                    detection.risk_score = 92.0
                    decision = "ALERT"
                    detection.reasons = [
                        f"Phát hiện dò mật khẩu liên tiếp ({fail_count} lần thất bại/60s) vào {target_login_email or 'unknown'}",
                        f"IP nguồn {client_ip} đã bị đưa vào trạng thái khóa tạm {cfg.login_lockout_seconds}s ở ENFORCE mode",
                    ]
            elif upstream.status_code == 200:
                auth_guard.record_success(client_ip, target_login_email)

        if is_register_post and upstream.status_code in {201, 409}:
            register_guard.record_attempt(client_ip)

        # Đồng bộ ABAC tức thì (0 giây): xóa TTL cache ngữ cảnh mỗi khi Admin đổi phân công/ca trực hoặc hoàn tất lịch khám/bệnh án
        if (
            request.method.upper() in {"POST", "PATCH", "PUT", "DELETE"}
            and upstream.status_code in {200, 201}
            and (
                full_path.startswith("/api/v1/admin/")
                or full_path.startswith("/api/v1/appointments")
                or full_path == "/api/v1/records"
                or full_path == "/api/v1/patients/me"
            )
        ):
            ctx_client.clear_cache()

        # Nếu người dùng vừa đổi mật khẩu thành công (200), thu hồi ngay JWT cũ (jti cũ) để vô hiệu hóa phiên cũ
        is_change_password_post = full_path == "/api/v1/auth/change-password" and request.method.upper() == "POST"
        if is_change_password_post and upstream.status_code == 200 and jti:
            with session_local() as db:
                if db.scalar(select(RevokedToken).where(RevokedToken.jti == jti)) is None:
                    db.add(
                        RevokedToken(
                            jti=jti,
                            user_email=user_email,
                            user_role=user_role,
                            reason="Tự động thu hồi JWT cũ sau khi đổi mật khẩu",
                            revoked_by="PASSWORD_CHANGED",
                        )
                    )
                    db.commit()

        await _persist_and_broadcast(
            session_local=session_local,
            ws_manager=ws_manager,
            alert_notifier=alert_notifier,
            bg_tasks=bg_tasks,
            security_logger=security_logger,
            audit_lock=audit_lock,
            client_ip=client_ip,
            method=request.method,
            path=full_path,
            status_code=upstream.status_code,
            user_id=user_id,
            user_email=user_email,
            user_role=user_role,
            jti=jti,
            risk_score=detection.risk_score,
            predicted_class=detection.predicted_class,
            decision=decision,
            security_mode=security_mode,
            model_engine=detection.model_engine,
            latency_ms=latency_ms,
            reasons=detection.reasons,
            features=features,
            ml_details=detection.ml_details,
        )

        resp_headers = {
            k: v
            for k, v in upstream.headers.items()
            if k.lower() not in HOP_BY_HOP_HEADERS and k.lower() != "content-encoding"
        }
        resp_headers["X-Aegis-Decision"] = decision
        resp_headers["X-Aegis-Risk-Score"] = str(detection.risk_score)
        resp_headers["X-Aegis-Class"] = detection.predicted_class
        _apply_security_headers(resp_headers, full_path)

        return Response(
            content=upstream.content,
            status_code=upstream.status_code,
            headers=resp_headers,
            media_type=upstream.headers.get("content-type"),
        )

    return application


async def _persist_and_broadcast(
    *,
    session_local,
    ws_manager: TelemetryWsManager,
    client_ip: str,
    method: str,
    path: str,
    status_code: int,
    user_id: int | None,
    user_email: str | None,
    user_role: str,
    jti: str | None,
    risk_score: float,
    predicted_class: str,
    decision: str,
    security_mode: str,
    model_engine: str,
    latency_ms: float,
    reasons: list[str],
    features: dict[str, Any],
    ml_details: dict[str, Any] | None = None,
    alert_notifier: AlertWebhookNotifier | None = None,
    bg_tasks: set[asyncio.Task[Any]] | None = None,
    security_logger: SecurityFileLogger | None = None,
    audit_lock: asyncio.Lock | None = None,
) -> dict[str, Any]:
    def _insert_chained_event() -> dict[str, Any]:
        with session_local() as db:
            last_ev = db.scalar(select(SecurityEvent).order_by(desc(SecurityEvent.id)).limit(1))
            prev_hash = last_ev.event_hash if (last_ev is not None and last_ev.event_hash) else GENESIS_HASH
            ts = utc_now()
            event_hash = compute_event_hash(
                prev_hash=prev_hash,
                timestamp=ts,
                client_ip=client_ip,
                method=method,
                path=path,
                user_email=user_email,
                predicted_class=predicted_class,
                risk_score=risk_score,
                decision=decision,
            )
            ev = SecurityEvent(
                timestamp=ts,
                client_ip=client_ip,
                method=method,
                path=path,
                status_code=status_code,
                user_id=user_id,
                user_email=user_email,
                user_role=user_role,
                jti=jti,
                risk_score=risk_score,
                predicted_class=predicted_class,
                decision=decision,
                security_mode=security_mode,
                model_engine=model_engine,
                latency_ms=latency_ms,
                reasons_json=json.dumps(reasons, ensure_ascii=False),
                features_json=json.dumps(features, ensure_ascii=False),
                ml_details_json=json.dumps(ml_details or {}, ensure_ascii=False),
                prev_hash=prev_hash,
                event_hash=event_hash,
            )
            db.add(ev)
            db.commit()
            db.refresh(ev)
            return soc.serialize_event(ev)

    if audit_lock is not None:
        async with audit_lock:
            payload = _insert_chained_event()
    else:
        payload = _insert_chained_event()

    if security_logger is not None:
        security_logger.log_event(payload)

    await ws_manager.broadcast({"type": "security_event", "event": payload})
    if alert_notifier is not None and alert_notifier.enabled:
        task = asyncio.create_task(alert_notifier.notify_if_critical(payload))
        if bg_tasks is not None:
            bg_tasks.add(task)
            task.add_done_callback(bg_tasks.discard)
    return payload


app = create_gateway_app()
