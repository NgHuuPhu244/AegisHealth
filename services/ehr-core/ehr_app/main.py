from __future__ import annotations

import hmac
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import inspect as sa_inspect, text

from .config import Settings, get_settings
from .database import Base, ensure_mysql_database_exists, make_session_factory
from .models import LabSecurityConfig
from .routers import admin, appointments, auth, health, internal, records
from .seed import seed_database


def _ensure_patient_clinical_columns(engine) -> None:
    """Idempotent schema migration: bổ sung 4 cột thông tin y khoa bệnh nhân nếu DB đã tạo từ phiên bản cũ."""
    inspector = sa_inspect(engine)
    if not inspector.has_table("patients"):
        return
    existing_cols = {col["name"] for col in inspector.get_columns("patients")}
    alter_specs = [
        ("blood_type", "VARCHAR(24) NOT NULL DEFAULT 'Chưa xác định'"),
        ("allergies", "VARCHAR(255) NOT NULL DEFAULT 'Chưa ghi nhận dị ứng thuốc'"),
        ("chronic_conditions", "VARCHAR(255) NOT NULL DEFAULT 'Chưa ghi nhận bệnh nền mạn tính'"),
        ("insurance_code", "VARCHAR(40) NOT NULL DEFAULT 'Đang cập nhật'"),
    ]
    with engine.begin() as conn:
        for col_name, col_def in alter_specs:
            if col_name not in existing_cols:
                conn.execute(text(f"ALTER TABLE patients ADD COLUMN {col_name} {col_def}"))


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    engine, session_local = make_session_factory(cfg.database_url)

    def init_db() -> None:
        ensure_mysql_database_exists(cfg.database_url)
        Base.metadata.create_all(bind=engine)
        _ensure_patient_clinical_columns(engine)
        with session_local() as db:
            seed_database(db)
            if cfg.ehr_default_secure_mode:
                lab_cfg = db.get(LabSecurityConfig, 1)
                if lab_cfg is not None:
                    lab_cfg.vuln_bola_records = False
                    lab_cfg.vuln_bfla_endpoints = False
                    lab_cfg.vuln_bopla_mass_assignment = False
                    db.commit()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        init_db()
        yield
        engine.dispose()

    application = FastAPI(
        title="AegisHealth — EHR Core Service",
        version="1.0.0",
        description="Hệ thống Hồ sơ Y tế lõi (EHR Core API + Internal Context API).",
        lifespan=lifespan,
    )
    application.state.settings = cfg
    application.state.engine = engine
    application.state.session_local = session_local

    application.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_allow_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.middleware("http")
    async def enforce_gateway_proxy_boundary(request: Request, call_next):
        """Chống bỏ qua AI Security Gateway: khi REQUIRE_GATEWAY_PROXY=true, cấm gọi thẳng /api/v1/* vào cổng EHR."""
        if (
            cfg.require_gateway_proxy
            and request.method.upper() != "OPTIONS"
            and request.url.path.startswith("/api/v1/")
        ):
            proxy_secret = request.headers.get("x-aegis-proxy-secret") or ""
            if not proxy_secret or not hmac.compare_digest(proxy_secret, cfg.internal_service_key):
                return JSONResponse(
                    status_code=403,
                    content={
                        "detail": "Truy cập trực tiếp EHR Core bị từ chối — mọi yêu cầu /api/v1/* bắt buộc đi qua Aegis AI Security Gateway.",
                        "code": "DIRECT_EHR_ACCESS_FORBIDDEN",
                    },
                )
        return await call_next(request)

    application.include_router(health.router)
    application.include_router(auth.router)
    application.include_router(records.router)
    application.include_router(appointments.router)
    application.include_router(admin.router)
    application.include_router(internal.router)
    return application


app = create_app()
