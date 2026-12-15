from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import DateTime, Float, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .database import SocBase


def utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


class SecurityEvent(SocBase):
    __tablename__ = "security_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)
    client_ip: Mapped[str] = mapped_column(String(64), nullable=False)
    method: Mapped[str] = mapped_column(String(16), nullable=False)
    path: Mapped[str] = mapped_column(String(255), nullable=False)
    status_code: Mapped[int] = mapped_column(Integer, nullable=False)
    user_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    user_email: Mapped[str | None] = mapped_column(String(160), nullable=True)
    user_role: Mapped[str] = mapped_column(String(32), default="ANON")
    jti: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    risk_score: Mapped[float] = mapped_column(Float, default=0.0)
    predicted_class: Mapped[str] = mapped_column(String(64), default="NORMAL", index=True)
    decision: Mapped[str] = mapped_column(String(32), default="ALLOW", index=True)
    security_mode: Mapped[str] = mapped_column(String(16), default="MONITOR")
    model_engine: Mapped[str] = mapped_column(String(64), default="hybrid-baseline-v1")
    latency_ms: Mapped[float] = mapped_column(Float, default=0.0)
    reasons_json: Mapped[str] = mapped_column(Text, default="[]")
    features_json: Mapped[str] = mapped_column(Text, default="{}")
    ml_details_json: Mapped[str] = mapped_column(Text, default="{}")
    analyst_label: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    analyst_note: Mapped[str | None] = mapped_column(String(255), nullable=True)
    prev_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    event_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)


class BlockedIP(SocBase):
    """Danh sách IP nguồn bị cô lập/chặn tại AI Security Gateway (kể cả khi đổi JWT mới)."""

    __tablename__ = "blocked_ips"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    client_ip: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    reason: Mapped[str] = mapped_column(String(255), nullable=False)
    blocked_by: Mapped[str] = mapped_column(String(32), default="SOC_ADMIN")
    blocked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class RevokedToken(SocBase):
    __tablename__ = "revoked_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    jti: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    user_email: Mapped[str | None] = mapped_column(String(160), nullable=True)
    user_role: Mapped[str | None] = mapped_column(String(32), nullable=True)
    reason: Mapped[str] = mapped_column(String(255), nullable=False)
    revoked_by: Mapped[str] = mapped_column(String(32), default="AI_AUTO")
    revoked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class GatewayPolicy(SocBase):
    __tablename__ = "gateway_policy"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    mode: Mapped[str] = mapped_column(String(16), default="MONITOR")  # MONITOR | ENFORCE
    alert_threshold: Mapped[float] = mapped_column(Float, default=50.0)
    block_threshold: Mapped[float] = mapped_column(Float, default=75.0)
    auto_revoke_threshold: Mapped[float] = mapped_column(Float, default=90.0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)
