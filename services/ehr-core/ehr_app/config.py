from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[3]
load_dotenv(PROJECT_ROOT / ".env", override=False)


def _parse_bool(raw: str | None, default: bool = False) -> bool:
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    ehr_host: str
    ehr_port: int
    ehr_db_path: str
    jwt_secret: str
    jwt_algorithm: str
    jwt_expire_minutes: int
    internal_service_key: str
    cors_allow_origins: list[str]
    ehr_database_url: str | None = None
    require_gateway_proxy: bool = False
    ehr_default_secure_mode: bool = False

    @property
    def database_url(self) -> str:
        if self.ehr_database_url and self.ehr_database_url.strip():
            return self.ehr_database_url.strip()
        if self.ehr_db_path == ":memory:":
            return "sqlite:///:memory:"
        path = Path(self.ehr_db_path)
        if not path.is_absolute():
            path = (PROJECT_ROOT / path).resolve()
        path.parent.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{path.as_posix()}"

    @property
    def db_backend(self) -> str:
        url = self.database_url.lower()
        if url.startswith("mysql"):
            return "mysql"
        if url.startswith("postgres"):
            return "postgresql"
        return "sqlite"


def get_settings() -> Settings:
    raw_origins = os.getenv("CORS_ALLOW_ORIGINS", "*")
    origins = [o.strip() for o in raw_origins.split(",") if o.strip()] or ["*"]
    raw_db_url = os.getenv("EHR_DATABASE_URL", "").strip() or None
    return Settings(
        ehr_host=os.getenv("EHR_HOST", "0.0.0.0"),
        ehr_port=int(os.getenv("EHR_PORT", "8001")),
        ehr_db_path=os.getenv("EHR_DB_PATH", "services/ehr-core/ehr_core.db"),
        ehr_database_url=raw_db_url,
        jwt_secret=os.getenv("JWT_SECRET", "aegishealth-dev-jwt-secret-change-in-demo-2026"),
        jwt_algorithm=os.getenv("JWT_ALGORITHM", "HS256"),
        jwt_expire_minutes=int(os.getenv("JWT_EXPIRE_MINUTES", "480")),
        internal_service_key=os.getenv("INTERNAL_SERVICE_KEY", "aegishealth-internal-ctx-key-2026"),
        cors_allow_origins=origins,
        require_gateway_proxy=_parse_bool(os.getenv("REQUIRE_GATEWAY_PROXY"), default=False),
        ehr_default_secure_mode=_parse_bool(os.getenv("EHR_DEFAULT_SECURE_MODE"), default=False),
    )
