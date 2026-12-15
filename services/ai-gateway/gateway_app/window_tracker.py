from __future__ import annotations

import posixpath
import re
import time
from collections import defaultdict, deque
from collections.abc import Callable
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
PATCH_ONLY_SENSITIVE_FIELDS = {"patient_id", "user_id", "patient_code"}

RESOURCE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("record", re.compile(r"^/api/v1/records/(\d+)$")),
    ("lab_result", re.compile(r"^/api/v1/lab-results/(\d+)$")),
    ("patient", re.compile(r"^/api/v1/patients/(\d+)(?:/chart|/cdss)?$")),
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

    def __init__(
        self,
        window_seconds: float = 60.0,
        clock_hour_fn: Callable[[], int] | None = None,
    ) -> None:
        self.window_seconds = window_seconds
        self._clock_hour_fn: Callable[[], int] = clock_hour_fn or (lambda: datetime.now().hour)
        self._history: dict[str, deque[WindowSample]] = defaultdict(deque)
        self._actor_meta: dict[str, dict[str, Any]] = {}

    def reset(self) -> None:
        self._history.clear()
        self._actor_meta.clear()

    def _prune(self, actor_key: str, now: float) -> deque[WindowSample]:
        bucket = self._history[actor_key]
        cutoff = now - self.window_seconds
        while bucket and bucket[0].ts < cutoff:
            bucket.popleft()
        return bucket

    def snapshot_active_actors(self) -> list[dict[str, Any]]:
        """Trả danh sách các actor còn hoạt động trong cửa sổ trượt 60s gần nhất để giám sát trực tiếp."""
        now = time.monotonic()
        cutoff = now - self.window_seconds
        stale_keys: list[str] = []
        active: list[dict[str, Any]] = []

        for actor_key, bucket in list(self._history.items()):
            while bucket and bucket[0].ts < cutoff:
                bucket.popleft()
            if not bucket:
                stale_keys.append(actor_key)
                continue

            req_count = len(bucket)
            resource_ids_seq = [s.resource_id for s in bucket if s.resource_id is not None]
            unique_resource_ids = len(set(resource_ids_seq))
            if len(resource_ids_seq) >= 2:
                seq_steps = sum(
                    1 for prev_id, curr_id in zip(resource_ids_seq, resource_ids_seq[1:]) if abs(curr_id - prev_id) == 1
                )
                sequential_id_ratio = round(seq_steps / (len(resource_ids_seq) - 1), 4)
            else:
                sequential_id_ratio = 0.0

            owner_mismatch_ratio = round(sum(s.owner_mismatch for s in bucket) / req_count, 4)
            cross_dept_ratio = round(sum(s.cross_dept for s in bucket) / req_count, 4)
            unassigned_ratio = round(sum(s.unassigned for s in bucket) / req_count, 4)
            error_4xx_ratio = round(sum(1 for s in bucket if 400 <= s.status_code < 500) / req_count, 4)
            if req_count >= 2:
                gaps_ms = [(b.ts - a.ts) * 1000.0 for a, b in zip(bucket, list(bucket)[1:])]
                avg_inter_request_ms = round(sum(gaps_ms) / len(gaps_ms), 2)
            else:
                avg_inter_request_ms = 5000.0

            meta = self._actor_meta.get(actor_key, {})
            active.append(
                {
                    "actor_key": actor_key,
                    "user_email": meta.get("user_email"),
                    "user_role": meta.get("user_role", "ANON"),
                    "client_ip": meta.get("client_ip"),
                    "last_path": meta.get("last_path"),
                    "req_count_60s": req_count,
                    "unique_resource_ids_60s": unique_resource_ids,
                    "sequential_id_ratio_60s": sequential_id_ratio,
                    "owner_mismatch_ratio_60s": owner_mismatch_ratio,
                    "cross_dept_ratio_60s": cross_dept_ratio,
                    "unassigned_ratio_60s": unassigned_ratio,
                    "error_4xx_ratio_60s": error_4xx_ratio,
                    "avg_inter_request_ms_60s": avg_inter_request_ms,
                    "seconds_since_last_seen": round(max(0.0, now - bucket[-1].ts), 2),
                }
            )

        for key in stale_keys:
            self._history.pop(key, None)
            self._actor_meta.pop(key, None)

        active.sort(key=lambda item: (-item["req_count_60s"], item["seconds_since_last_seen"]))
        return active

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
        body_json: dict[str, Any] | list[Any] | None,
        client_ip: str | None = None,
        user_email: str | None = None,
    ) -> tuple[dict[str, float | int], WindowSample]:
        now = time.monotonic()
        bucket = self._prune(actor_key, now)
        path = canonicalize_api_path(path)
        self._actor_meta[actor_key] = {
            "user_email": user_email,
            "user_role": role,
            "client_ip": client_ip,
            "last_path": f"{method.upper()} {path}",
        }

        method_upper = method.upper()
        http_method_write = 1 if method_upper in {"POST", "PUT", "PATCH", "DELETE"} else 0
        is_sensitive_endpoint = int(
            any(
                seg in path
                for seg in (
                    "/api/v1/records",
                    "/api/v1/lab-results",
                    "/api/v1/prescriptions",
                    "/api/v1/appointments",
                    "/api/v1/admin/",
                )
            )
        )
        is_triage_endpoint = path.startswith("/api/v1/appointments/") and path.endswith("/triage")
        is_finalize_endpoint = path.startswith("/api/v1/records/") and path.endswith("/finalize")
        is_cdss_endpoint = path.startswith("/api/v1/patients/") and path.endswith("/cdss")
        is_admin_or_privileged_endpoint = int(
            path.startswith("/api/v1/admin/")
            or (path == "/api/v1/prescriptions" and method_upper == "POST")
            or (path == "/api/v1/records" and method_upper == "POST")
            or (path == "/api/v1/lab-results" and method_upper == "POST")
            or (is_triage_endpoint and method_upper == "PATCH")
            or (is_finalize_endpoint and method_upper == "POST")
            or is_cdss_endpoint
            or (path.startswith("/api/v1/records/") and method_upper in {"PATCH", "PUT", "DELETE"})
        )

        # Phát hiện tín hiệu BFLA (vai trò không khớp chức năng endpoint)
        role_endpoint_mismatch = 0
        if path.startswith("/api/v1/admin/") and role != "ADMIN":
            role_endpoint_mismatch = 1
        elif path == "/api/v1/prescriptions" and method_upper == "POST" and role not in {"DOCTOR", "ADMIN"}:
            role_endpoint_mismatch = 1
        elif path == "/api/v1/records" and method_upper == "POST" and role not in {"DOCTOR", "ADMIN"}:
            role_endpoint_mismatch = 1
        elif is_finalize_endpoint and method_upper == "POST" and role not in {"DOCTOR", "ADMIN"}:
            role_endpoint_mismatch = 1
        elif is_cdss_endpoint and role not in {"DOCTOR", "NURSE", "ADMIN"}:
            role_endpoint_mismatch = 1
        elif path == "/api/v1/lab-results" and method_upper == "POST" and role not in {"DOCTOR", "NURSE", "ADMIN"}:
            role_endpoint_mismatch = 1
        elif is_triage_endpoint and method_upper == "PATCH" and role not in {"NURSE", "DOCTOR", "ADMIN"}:
            role_endpoint_mismatch = 1
        elif path.startswith("/api/v1/records/") and method_upper in {"PATCH", "PUT", "DELETE"} and role == "PATIENT":
            role_endpoint_mismatch = 1
        elif path == "/api/v1/patients/me" and method_upper == "PATCH" and role != "PATIENT":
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

        # Kiểm tra ca trực theo đồng hồ thật của máy chủ (không nhận header giả mạo giờ từ HTTP client)
        off_shift_access = 0
        if role in {"DOCTOR", "NURSE"} and user_ctx:
            hour = int(self._clock_hour_fn())
            start_h = int(user_ctx.get("shift_start_hour", 7))
            end_h = int(user_ctx.get("shift_end_hour", 19))
            if not (start_h <= hour < end_h):
                off_shift_access = 1

        # Phát hiện tín hiệu BOPLA / Mass Assignment (quét đệ quy cả JSON lồng nhau, tôn trọng schema hợp lệ từng endpoint)
        suspicious_body_field_count = 0
        if body_json is not None and http_method_write:
            forbidden_fields = set(
                SENSITIVE_BODY_FIELDS | PATCH_ONLY_SENSITIVE_FIELDS
                if method_upper in {"PATCH", "PUT"}
                else SENSITIVE_BODY_FIELDS
            )
            if path.startswith("/api/v1/admin/") and role == "ADMIN":
                forbidden_fields.clear()
            elif path == "/api/v1/appointments" and method_upper == "POST":
                forbidden_fields.discard("department_id")
            elif is_triage_endpoint and method_upper == "PATCH":
                forbidden_fields.discard("assigned_doctor_id")
            elif path.startswith("/api/v1/appointments/") and path.endswith("/status") and method_upper == "PATCH":
                forbidden_fields.discard("status")

            if forbidden_fields:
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
