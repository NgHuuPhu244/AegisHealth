from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import Settings, get_settings
from .database import Base, ensure_mysql_database_exists, make_session_factory
from .routers import auth, health, internal, records
from .seed import seed_database


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    engine, session_local = make_session_factory(cfg.database_url)

    def init_db() -> None:
        ensure_mysql_database_exists(cfg.database_url)
        Base.metadata.create_all(bind=engine)
        with session_local() as db:
            seed_database(db)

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

    application.include_router(health.router)
    application.include_router(auth.router)
    application.include_router(records.router)
    application.include_router(internal.router)
    return application


app = create_app()
