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
class GatewaySettings:
    gateway_host: str
    gateway_port: int
    ehr_core_url: str
    soc_db_path: str
    jwt_secret: str
    jwt_algorithm: str
    internal_service_key: str
    default_security_mode: str
    alert_threshold: float
    block_threshold: float
    auto_revoke_threshold: float
    cors_allow_origins: list[str]
    ml_model_path: str
    ml_metrics_path: str = ""
    ml_reports_dir: str = ""
    soc_database_url: str | None = None
    trusted_proxy_ips: tuple[str, ...] = ("127.0.0.1", "::1", "testclient")
    soc_auth_required: bool = False
    soc_admin_api_key: str = ""
    login_max_failures_60s: int = 5
    login_lockout_seconds: int = 60
    register_max_per_window: int = 5
    register_window_seconds: int = 600
    alert_webhook_url: str = ""
    alert_webhook_min_risk: float = 90.0
    max_request_body_bytes: int = 1_048_576
    security_log_path: str = ""

    @property
    def database_url(self) -> str:
        if self.soc_database_url and self.soc_database_url.strip():
            return self.soc_database_url.strip()
        if self.soc_db_path == ":memory:":
            return "sqlite:///:memory:"
        path = Path(self.soc_db_path)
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


def get_gateway_settings() -> GatewaySettings:
    raw_origins = os.getenv("CORS_ALLOW_ORIGINS", "*")
    origins = [o.strip() for o in raw_origins.split(",") if o.strip()] or ["*"]
    mode = os.getenv("DEFAULT_SECURITY_MODE", "MONITOR").strip().upper()
    if mode not in {"MONITOR", "ENFORCE"}:
        mode = "MONITOR"
    raw_db_url = os.getenv("SOC_DATABASE_URL", "").strip() or None
    raw_proxies = os.getenv("TRUSTED_PROXY_IPS", "127.0.0.1,::1")
    trusted_proxies = tuple(p.strip() for p in raw_proxies.split(",") if p.strip())
    internal_key = os.getenv("INTERNAL_SERVICE_KEY", "aegishealth-internal-ctx-key-2026")
    soc_admin_key = os.getenv("SOC_ADMIN_API_KEY", "").strip() or internal_key

    return GatewaySettings(
        gateway_host=os.getenv("GATEWAY_HOST", "0.0.0.0"),
        gateway_port=int(os.getenv("GATEWAY_PORT", "8000")),
        ehr_core_url=os.getenv("EHR_CORE_URL", "http://127.0.0.1:8001").rstrip("/"),
        soc_db_path=os.getenv("SOC_DB_PATH", "services/ai-gateway/security_soc.db"),
        soc_database_url=raw_db_url,
        jwt_secret=os.getenv("JWT_SECRET", "aegishealth-dev-jwt-secret-change-in-demo-2026"),
        jwt_algorithm=os.getenv("JWT_ALGORITHM", "HS256"),
        internal_service_key=internal_key,
        default_security_mode=mode,
        alert_threshold=float(os.getenv("ALERT_THRESHOLD", "50")),
        block_threshold=float(os.getenv("BLOCK_THRESHOLD", "75")),
        auto_revoke_threshold=float(os.getenv("AUTO_REVOKE_THRESHOLD", "90")),
        cors_allow_origins=origins,
        ml_model_path=os.getenv("ML_MODEL_PATH", str(PROJECT_ROOT / "ml" / "models" / "aegis_ensemble.joblib")),
        ml_metrics_path=os.getenv("ML_METRICS_PATH", str(PROJECT_ROOT / "ml" / "reports" / "metrics.json")),
        ml_reports_dir=os.getenv("ML_REPORTS_DIR", str(PROJECT_ROOT / "ml" / "reports")),
        trusted_proxy_ips=trusted_proxies,
        soc_auth_required=_parse_bool(os.getenv("SOC_AUTH_REQUIRED"), default=False),
        soc_admin_api_key=soc_admin_key,
        login_max_failures_60s=int(os.getenv("LOGIN_MAX_FAILURES_60S", "5")),
        login_lockout_seconds=int(os.getenv("LOGIN_LOCKOUT_SECONDS", "60")),
        register_max_per_window=int(os.getenv("REGISTER_MAX_PER_WINDOW", "5")),
        register_window_seconds=int(os.getenv("REGISTER_WINDOW_SECONDS", "600")),
        alert_webhook_url=os.getenv("ALERT_WEBHOOK_URL", "").strip(),
        alert_webhook_min_risk=float(os.getenv("ALERT_WEBHOOK_MIN_RISK", "90")),
        max_request_body_bytes=int(os.getenv("MAX_REQUEST_BODY_BYTES", "1048576")),
        security_log_path=os.getenv(
            "SECURITY_LOG_PATH",
            str(PROJECT_ROOT / "services" / "ai-gateway" / "logs" / "aegis_security.jsonl"),
        ).strip(),
    )
