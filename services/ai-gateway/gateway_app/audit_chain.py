from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Sequence
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

GENESIS_HASH = "0" * 64


def _canonical_ts(ts: datetime | None) -> str:
    """Chuẩn hóa timestamp về UTC nguyên giây (YYYY-MM-DDTHH:MM:SS) để đồng nhất tuyệt đối giữa SQLite và MySQL."""
    if ts is None:
        return ""
    if ts.tzinfo is not None:
        ts = ts.astimezone(timezone.utc)
    return ts.strftime("%Y-%m-%dT%H:%M:%S")


def compute_event_hash(
    *,
    prev_hash: str | None,
    timestamp: datetime | None,
    client_ip: str,
    method: str,
    path: str,
    user_email: str | None,
    predicted_class: str,
    risk_score: float,
    decision: str,
) -> str:
    """Tính mã băm SHA-256 liên kết mật mã giữa sự kiện hiện tại và sự kiện liền trước."""
    canonical = "|".join(
        [
            prev_hash or GENESIS_HASH,
            _canonical_ts(timestamp),
            str(client_ip or ""),
            str(method or "").upper(),
            str(path or ""),
            str(user_email or ""),
            str(predicted_class or ""),
            f"{float(risk_score):.2f}",
            str(decision or ""),
        ]
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def verify_audit_chain(events: Sequence[Any]) -> dict[str, Any]:
    """Kiểm tra toàn vẹn chuỗi băm SHA-256 của nhật ký sự kiện an ninh (phát hiện sửa/xóa dòng trực tiếp trong DB)."""
    chain_started = False
    expected_prev = GENESIS_HASH
    checked_events = 0
    unhashed_legacy_events = 0
    broken_event_ids: list[int] = []
    latest_hash: str | None = None

    for ev in events:
        if not chain_started:
            if ev.event_hash is None:
                unhashed_legacy_events += 1
                continue
            chain_started = True

        checked_events += 1
        if not ev.event_hash or ev.prev_hash != expected_prev:
            broken_event_ids.append(int(ev.id))
            if ev.event_hash:
                expected_prev = ev.event_hash
                latest_hash = ev.event_hash
            continue

        recomputed = compute_event_hash(
            prev_hash=ev.prev_hash,
            timestamp=ev.timestamp,
            client_ip=ev.client_ip,
            method=ev.method,
            path=ev.path,
            user_email=ev.user_email,
            predicted_class=ev.predicted_class,
            risk_score=ev.risk_score,
            decision=ev.decision,
        )
        if recomputed != ev.event_hash:
            broken_event_ids.append(int(ev.id))

        expected_prev = ev.event_hash
        latest_hash = ev.event_hash

    return {
        "valid": len(broken_event_ids) == 0,
        "total_events": len(events),
        "checked_events": checked_events,
        "unhashed_legacy_events": unhashed_legacy_events,
        "broken_event_ids": broken_event_ids,
        "genesis_hash": GENESIS_HASH,
        "latest_hash": latest_hash,
    }


class SecurityFileLogger:
    """Ghi nhật ký cảnh báo/chặn định dạng JSON Lines có xoay vòng dung lượng (sẵn sàng nạp SIEM)."""

    def __init__(
        self,
        log_path: str = "",
        *,
        max_bytes: int = 5 * 1024 * 1024,
        backup_count: int = 3,
    ) -> None:
        self.path = Path(log_path).resolve() if log_path and log_path.strip() else None
        self._handler: RotatingFileHandler | None = None
        self._logger: logging.Logger | None = None

        if self.path is not None:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            logger = logging.getLogger(f"aegis.security_jsonl.{id(self)}")
            logger.setLevel(logging.INFO)
            logger.propagate = False
            handler = RotatingFileHandler(
                filename=str(self.path),
                maxBytes=max_bytes,
                backupCount=backup_count,
                encoding="utf-8",
            )
            handler.setFormatter(logging.Formatter("%(message)s"))
            logger.addHandler(handler)
            self._handler = handler
            self._logger = logger

    @property
    def enabled(self) -> bool:
        return self._logger is not None

    def log_event(self, payload: dict[str, Any]) -> None:
        if self._logger is None:
            return
        if payload.get("decision") == "ALLOW" and payload.get("predicted_class") == "NORMAL":
            return
        record = {
            "event_id": payload.get("id"),
            "timestamp": payload.get("timestamp"),
            "client_ip": payload.get("client_ip"),
            "method": payload.get("method"),
            "path": payload.get("path"),
            "status_code": payload.get("status_code"),
            "user_email": payload.get("user_email"),
            "user_role": payload.get("user_role"),
            "predicted_class": payload.get("predicted_class"),
            "risk_score": payload.get("risk_score"),
            "decision": payload.get("decision"),
            "security_mode": payload.get("security_mode"),
            "model_engine": payload.get("model_engine"),
            "latency_ms": payload.get("latency_ms"),
            "reasons": payload.get("reasons", []),
            "event_hash": payload.get("event_hash"),
        }
        self._logger.info(json.dumps(record, ensure_ascii=False))

    def close(self) -> None:
        if self._logger is not None and self._handler is not None:
            self._logger.removeHandler(self._handler)
            self._handler.close()
            self._handler = None
            self._logger = None
