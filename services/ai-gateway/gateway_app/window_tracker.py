from __future__ import annotations

import posixpath
import re
import time
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from urllib.parse import unquote

ROLE_CODES = {
    "ANON": 0,
    "PATIENT": 1,
    "NURSE": 2,
    "DOCTOR": 3,
    "ADMIN": 4,
}

SENSITIVE_BODY_FIELDS = {
    "role",
    "is_active",
    "department_id",
    "assigned_doctor_id",
    "status",
    "sensitivity_level",
}
PATCH_ONLY_SENSITIVE_FIELDS = {"patient_id"}

RESOURCE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("record", re.compile(r"^/api/v1/records/(\d+)$")),
    ("lab_result", re.compile(r"^/api/v1/lab-results/(\d+)$")),
    ("patient", re.compile(r"^/api/v1/patients/(\d+)$")),
]


def canonicalize_api_path(path: str) -> str:
    """Chuẩn hóa đường dẫn API (bỏ //, /./, dấu / cuối và giải mã percent-encoding) chống lách BOLA/BFLA."""
    decoded = unquote(path or "/")
    if not decoded.startswith("/"):
        decoded = "/" + decoded
    normalized = posixpath.normpath(decoded)
    if normalized != "/" and normalized.endswith("/"):
        normalized = normalized.rstrip("/")
    return normalized


def _count_suspicious_body_fields(payload: Any, forbidden_fields: set[str], max_depth: int = 6) -> int:
    """Quét đệ quy các trường nhạy cảm (BOPLA / Mass Assignment) trong cả JSON phẳng lẫn JSON lồng nhau."""
    if max_depth <= 0 or payload is None:
        return 0
    if isinstance(payload, dict):
        count = 0
        for key, value in payload.items():
            if isinstance(key, str) and key in forbidden_fields:
                count += 1
            count += _count_suspicious_body_fields(value, forbidden_fields, max_depth - 1)
        return count
    if isinstance(payload, list):
        return sum(_count_suspicious_body_fields(item, forbidden_fields, max_depth - 1) for item in payload[:50])
    return 0


def parse_resource_target(path: str) -> tuple[str | None, int | None]:
    canonical = canonicalize_api_path(path)
    for rtype, pattern in RESOURCE_PATTERNS:
        m = pattern.match(canonical)
        if m:
            return rtype, int(m.group(1))
    return None, None


@dataclass
class WindowSample:
    ts: float
    resource_id: int | None
    owner_mismatch: int
    cross_dept: int
    unassigned: int
    status_code: int = 200


class SlidingWindowTracker:
    """Trích xuất đúng 18 đặc trưng hành vi theo cửa sổ trượt 60s (khớp ml/feature_schema.json)."""

    def __init__(self, window_seconds: float = 60.0) -> None:
        self.window_seconds = window_seconds
        self._history: dict[str, deque[WindowSample]] = defaultdict(deque)

    def reset(self) -> None:
        self._history.clear()

    def _prune(self, actor_key: str, now: float) -> deque[WindowSample]:
        bucket = self._history[actor_key]
        cutoff = now - self.window_seconds
        while bucket and bucket[0].ts < cutoff:
            bucket.popleft()
        return bucket

    def extract_features(
        self,
        *,
        actor_key: str,
        method: str,
        path: str,
        role: str,
        user_ctx: dict[str, Any] | None,
        resource_ctx: dict[str, Any] | None,
        resource_id: int | None,
        body_json: dict[str, Any] | None,
        simulated_hour: int | None = None,
    ) -> tuple[dict[str, float | int], WindowSample]:
        now = time.monotonic()
        bucket = self._prune(actor_key, now)
        path = canonicalize_api_path(path)

        method_upper = method.upper()
        http_method_write = 1 if method_upper in {"POST", "PUT", "PATCH", "DELETE"} else 0
        is_sensitive_endpoint = int(
            any(
                seg in path
                for seg in ("/api/v1/records", "/api/v1/lab-results", "/api/v1/prescriptions", "/api/v1/admin/")
            )
        )
        is_admin_or_privileged_endpoint = int(
            path.startswith("/api/v1/admin/")
            or (path == "/api/v1/prescriptions" and method_upper == "POST")
            or (path.startswith("/api/v1/records/") and method_upper in {"PATCH", "PUT", "DELETE"})
        )

        # Phát hiện tín hiệu BFLA (vai trò không khớp chức năng endpoint)
        role_endpoint_mismatch = 0
        if path.startswith("/api/v1/admin/") and role != "ADMIN":
            role_endpoint_mismatch = 1
        elif path == "/api/v1/prescriptions" and method_upper == "POST" and role not in {"DOCTOR", "ADMIN"}:
            role_endpoint_mismatch = 1
        elif path.startswith("/api/v1/records/") and method_upper in {"PATCH", "PUT", "DELETE"} and role == "PATIENT":
            role_endpoint_mismatch = 1

        # Phát hiện tín hiệu BOLA, Unassigned Access và Cross-Department
        owner_mismatch = 0
        unassigned_patient_access = 0
        cross_department_access = 0

        if resource_ctx and resource_ctx.get("exists") and user_ctx:
            owner_patient_id = resource_ctx.get("owner_patient_id")
            res_dept_id = resource_ctx.get("department_id")
            user_dept_id = user_ctx.get("department_id")
            user_patient_id = user_ctx.get("patient_id")
            assigned_ids = set(user_ctx.get("assigned_patient_ids") or [])

            if role == "PATIENT" and owner_patient_id is not None and owner_patient_id != user_patient_id:
                owner_mismatch = 1

            if role == "DOCTOR" and owner_patient_id is not None and owner_patient_id not in assigned_ids:
                unassigned_patient_access = 1

            if role in {"DOCTOR", "NURSE"} and user_dept_id is not None and res_dept_id is not None:
                if res_dept_id != user_dept_id:
                    cross_department_access = 1

        # Kiểm tra ca trực (cho phép truyền X-Demo-Hour để kiểm thử ca đêm kể cả khi demo ban ngày)
        off_shift_access = 0
        if role in {"DOCTOR", "NURSE"} and user_ctx:
            hour = simulated_hour if simulated_hour is not None else datetime.now().hour
            start_h = int(user_ctx.get("shift_start_hour", 7))
            end_h = int(user_ctx.get("shift_end_hour", 19))
            if not (start_h <= hour < end_h):
                off_shift_access = 1

        # Phát hiện tín hiệu BOPLA / Mass Assignment (quét đệ quy cả JSON lồng nhau)
        suspicious_body_field_count = 0
        if body_json is not None and http_method_write:
            forbidden_fields = (
                SENSITIVE_BODY_FIELDS | PATCH_ONLY_SENSITIVE_FIELDS
                if method_upper in {"PATCH", "PUT"}
                else SENSITIVE_BODY_FIELDS
            )
            suspicious_body_field_count = _count_suspicious_body_fields(body_json, forbidden_fields)

        current_sample = WindowSample(
            ts=now,
            resource_id=resource_id,
            owner_mismatch=owner_mismatch,
            cross_dept=cross_department_access,
            unassigned=unassigned_patient_access,
        )
        bucket.append(current_sample)

        req_count = len(bucket)
        resource_ids_seq = [s.resource_id for s in bucket if s.resource_id is not None]
        unique_resource_ids = len(set(resource_ids_seq))

        seq_steps = 0
        if len(resource_ids_seq) >= 2:
            for prev_id, curr_id in zip(resource_ids_seq, resource_ids_seq[1:]):
                if abs(curr_id - prev_id) == 1:
                    seq_steps += 1
            sequential_id_ratio = round(seq_steps / (len(resource_ids_seq) - 1), 4)
        else:
            sequential_id_ratio = 0.0

        owner_mismatch_ratio = round(sum(s.owner_mismatch for s in bucket) / req_count, 4)
        cross_dept_ratio = round(sum(s.cross_dept for s in bucket) / req_count, 4)
        unassigned_ratio = round(sum(s.unassigned for s in bucket) / req_count, 4)

        prior_samples = list(bucket)[:-1]
        if prior_samples:
            error_4xx_ratio = round(
                sum(1 for s in prior_samples if 400 <= s.status_code < 500) / len(prior_samples), 4
            )
        else:
            error_4xx_ratio = 0.0

        if len(bucket) >= 2:
            gaps_ms = [(b.ts - a.ts) * 1000.0 for a, b in zip(bucket, list(bucket)[1:])]
            avg_inter_request_ms = round(sum(gaps_ms) / len(gaps_ms), 2)
        else:
            avg_inter_request_ms = 5000.0

        features: dict[str, float | int] = {
            "role_code": ROLE_CODES.get(role, 0),
            "http_method_write": http_method_write,
            "is_sensitive_endpoint": is_sensitive_endpoint,
            "is_admin_or_privileged_endpoint": is_admin_or_privileged_endpoint,
            "role_endpoint_mismatch": role_endpoint_mismatch,
            "owner_mismatch": owner_mismatch,
            "unassigned_patient_access": unassigned_patient_access,
            "cross_department_access": cross_department_access,
            "off_shift_access": off_shift_access,
            "suspicious_body_field_count": suspicious_body_field_count,
            "req_count_60s": req_count,
            "unique_resource_ids_60s": unique_resource_ids,
            "sequential_id_ratio_60s": sequential_id_ratio,
            "owner_mismatch_ratio_60s": owner_mismatch_ratio,
            "cross_dept_ratio_60s": cross_dept_ratio,
            "unassigned_ratio_60s": unassigned_ratio,
            "error_4xx_ratio_60s": error_4xx_ratio,
            "avg_inter_request_ms_60s": avg_inter_request_ms,
        }
        return features, current_sample
