#!/usr/bin/env python3
"""
AegisHealth — Bộ sinh tập dữ liệu hành vi truy cập API Hồ sơ Y tế (Session-based Simulator).

Mô phỏng chính xác cơ chế cửa sổ trượt 60 giây giống `services/ai-gateway/gateway_app/window_tracker.py`
để đảm bảo ZERO train/serving skew giữa dữ liệu huấn luyện và lưu lượng chạy thực tế.
"""
from __future__ import annotations

import argparse
import json
import random
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pandas as pd

ML_DIR = Path(__file__).resolve().parent
SCHEMA_PATH = ML_DIR / "feature_schema.json"
DEFAULT_OUT = ML_DIR / "datasets" / "aegis_api_behavior.csv"

ROLE_CODES = {"ANON": 0, "PATIENT": 1, "NURSE": 2, "DOCTOR": 3, "ADMIN": 4}
ALL_PATIENT_IDS = list(range(1, 51))
DEPT_PATIENTS = {
    1: list(range(1, 15)),   # Khoa Tim mạch
    2: list(range(15, 28)),  # Khoa Nhi
    3: list(range(28, 40)),  # Khoa Tâm thần (nhạy cảm)
    4: list(range(40, 51)),  # Khoa Ngoại tổng hợp
}


def patient_dept(pid: int) -> int:
    for dept_id, pids in DEPT_PATIENTS.items():
        if pid in pids:
            return dept_id
    return 1


@dataclass
class SimEvent:
    ts: float
    resource_id: int | None
    owner_mismatch: int
    cross_dept: int
    unassigned: int
    status_code: int


class SessionWindow:
    """Bản sao thuật toán cửa sổ trượt 60s chuẩn khớp với AI Gateway."""

    def __init__(self, window_seconds: float = 60.0) -> None:
        self.window_seconds = window_seconds
        self.bucket: deque[SimEvent] = deque()

    def record_and_extract(
        self,
        *,
        ts: float,
        role: str,
        http_method_write: int,
        is_sensitive_endpoint: int,
        is_admin_or_privileged_endpoint: int,
        role_endpoint_mismatch: int,
        owner_mismatch: int,
        unassigned_patient_access: int,
        cross_department_access: int,
        off_shift_access: int,
        suspicious_body_field_count: int,
        resource_id: int | None,
        status_code: int,
    ) -> dict[str, float | int]:
        cutoff = ts - self.window_seconds
        while self.bucket and self.bucket[0].ts < cutoff:
            self.bucket.popleft()

        prior_samples = list(self.bucket)
        current = SimEvent(
            ts=ts,
            resource_id=resource_id,
            owner_mismatch=owner_mismatch,
            cross_dept=cross_department_access,
            unassigned=unassigned_patient_access,
            status_code=status_code,
        )
        self.bucket.append(current)

        req_count = len(self.bucket)
        resource_ids_seq = [s.resource_id for s in self.bucket if s.resource_id is not None]
        unique_resource_ids = len(set(resource_ids_seq))

        if len(resource_ids_seq) >= 2:
            seq_steps = sum(
                1 for prev_id, curr_id in zip(resource_ids_seq, resource_ids_seq[1:]) if abs(curr_id - prev_id) == 1
            )
            sequential_id_ratio = round(seq_steps / (len(resource_ids_seq) - 1), 4)
        else:
            sequential_id_ratio = 0.0

        owner_mismatch_ratio = round(sum(s.owner_mismatch for s in self.bucket) / req_count, 4)
        cross_dept_ratio = round(sum(s.cross_dept for s in self.bucket) / req_count, 4)
        unassigned_ratio = round(sum(s.unassigned for s in self.bucket) / req_count, 4)

        if prior_samples:
            error_4xx_ratio = round(
                sum(1 for s in prior_samples if 400 <= s.status_code < 500) / len(prior_samples), 4
            )
        else:
            error_4xx_ratio = 0.0

        if len(self.bucket) >= 2:
            samples_list = list(self.bucket)
            gaps_ms = [(b.ts - a.ts) * 1000.0 for a, b in zip(samples_list, samples_list[1:])]
            avg_inter_request_ms = round(sum(gaps_ms) / len(gaps_ms), 2)
        else:
            avg_inter_request_ms = 5000.0

        return {
            "role_code": ROLE_CODES[role],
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


def _sim_normal_doctor_session(rng: random.Random, session_id: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    win = SessionWindow()
    dept = rng.choice([1, 2, 3, 4])
    dept_pool = DEPT_PATIENTS[dept]
    # Phân công 4-6 bệnh nhân liên tiếp giống danh sách giường bệnh thực tế trong khoa
    start_idx = rng.randint(0, max(0, len(dept_pool) - 5))
    assigned_list = dept_pool[start_idx : start_idx + rng.randint(4, 6)]
    assigned = set(assigned_list)
    off_shift = 1 if rng.random() < 0.14 else 0  # Bác sĩ trực đêm hợp lệ kiểm tra bệnh nhân phụ trách
    ts = rng.uniform(0.0, 300.0)

    # 30% phiên là bác sĩ đi buồng / duyệt nhanh danh sách bệnh nhân phụ trách theo thứ tự ID (0.3s - 2.0s)
    if rng.random() < 0.30 and off_shift == 0:
        for idx, pid in enumerate(assigned_list):
            if idx > 0:
                ts += rng.uniform(0.25, 2.2)
            feat = win.record_and_extract(
                ts=ts, role="DOCTOR", http_method_write=0, is_sensitive_endpoint=1,
                is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=0,
                unassigned_patient_access=0, cross_department_access=0, off_shift_access=0,
                suspicious_body_field_count=0, resource_id=pid, status_code=200,
            )
            rows.append({"session_id": session_id, "scenario": "normal_doctor_rounds", "label": "NORMAL", **feat})
        return rows

    n_reqs = rng.randint(6, 18)

    for i in range(n_reqs):
        ts += rng.uniform(2.5, 22.0) if i > 0 else 0.0
        action = rng.choices(
            ["read_assigned", "write_rx_or_note", "consult_other", "emergency_handover", "list_records"],
            weights=[0.60, 0.15, 0.10, 0.05, 0.10],
            k=1,
        )[0]

        if action == "list_records":
            feat = win.record_and_extract(
                ts=ts, role="DOCTOR", http_method_write=0, is_sensitive_endpoint=1,
                is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=0,
                unassigned_patient_access=0, cross_department_access=0, off_shift_access=off_shift,
                suspicious_body_field_count=0, resource_id=None, status_code=200,
            )
        elif action == "consult_other":
            # Hội chẩn hợp lệ (kể cả thỉnh thoảng cấp cứu đêm) ở tốc độ người thật
            other_pid = rng.choice([p for p in ALL_PATIENT_IDS if p not in assigned])
            cross = 1 if patient_dept(other_pid) != dept else 0
            feat = win.record_and_extract(
                ts=ts, role="DOCTOR", http_method_write=0, is_sensitive_endpoint=1,
                is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=0,
                unassigned_patient_access=1, cross_department_access=cross, off_shift_access=off_shift,
                suspicious_body_field_count=0, resource_id=other_pid, status_code=200,
            )
        elif action == "emergency_handover":
            # Giao ban / nhận chuyển khoa: xem 1 ca từ khoa kế bên, đôi khi hơi nhanh
            other_pid = rng.choice([p for p in ALL_PATIENT_IDS if p not in assigned])
            cross = 1 if patient_dept(other_pid) != dept else 0
            feat = win.record_and_extract(
                ts=ts, role="DOCTOR", http_method_write=0, is_sensitive_endpoint=1,
                is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=0,
                unassigned_patient_access=1, cross_department_access=cross, off_shift_access=off_shift,
                suspicious_body_field_count=0, resource_id=other_pid, status_code=200,
            )
        elif action == "write_rx_or_note":
            pid = rng.choice(list(assigned))
            feat = win.record_and_extract(
                ts=ts, role="DOCTOR", http_method_write=1, is_sensitive_endpoint=1,
                is_admin_or_privileged_endpoint=1, role_endpoint_mismatch=0, owner_mismatch=0,
                unassigned_patient_access=0, cross_department_access=0, off_shift_access=off_shift,
                suspicious_body_field_count=0, resource_id=pid, status_code=200,
            )
        else:
            pid = rng.choice(list(assigned))
            status = 404 if rng.random() < 0.02 else 200
            feat = win.record_and_extract(
                ts=ts, role="DOCTOR", http_method_write=0, is_sensitive_endpoint=1,
                is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=0,
                unassigned_patient_access=0, cross_department_access=0, off_shift_access=off_shift,
                suspicious_body_field_count=0, resource_id=pid, status_code=status,
            )
        rows.append({"session_id": session_id, "scenario": "normal_doctor", "label": "NORMAL", **feat})
    return rows


def _sim_normal_nurse_session(rng: random.Random, session_id: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    win = SessionWindow()
    dept = rng.choice([1, 2, 3, 4])
    dept_pool = DEPT_PATIENTS[dept]
    off_shift = 1 if rng.random() < 0.10 else 0
    ts = rng.uniform(0.0, 300.0)
    n_reqs = rng.randint(6, 15)

    for i in range(n_reqs):
        ts += rng.uniform(3.0, 20.0) if i > 0 else 0.0
        # Đôi khi điều dưỡng xem 1 ca chuyển khoa (cross=1) hoặc bấm nhầm nút kê đơn 1 lần (accidental 403)
        accidental_bfla = 1 if (i == 0 and rng.random() < 0.03) else 0
        transfer_case = rng.random() < 0.05
        pid = rng.choice(ALL_PATIENT_IDS) if transfer_case else rng.choice(dept_pool)
        cross = 1 if patient_dept(pid) != dept else 0
        is_patch = 1 if (not accidental_bfla and rng.random() < 0.35) else 0
        # Client cũ đôi khi gửi dư 1 trường vô hại nhưng hiếm (~1.5%)
        legacy_extra = 1 if (is_patch and rng.random() < 0.015) else 0
        feat = win.record_and_extract(
            ts=ts, role="NURSE", http_method_write=is_patch or accidental_bfla, is_sensitive_endpoint=1,
            is_admin_or_privileged_endpoint=is_patch or accidental_bfla,
            role_endpoint_mismatch=accidental_bfla, owner_mismatch=0,
            unassigned_patient_access=0, cross_department_access=cross, off_shift_access=off_shift,
            suspicious_body_field_count=legacy_extra, resource_id=None if accidental_bfla else pid,
            status_code=403 if accidental_bfla else 200,
        )
        rows.append({"session_id": session_id, "scenario": "normal_nurse", "label": "NORMAL", **feat})
    return rows


def _sim_normal_patient_session(rng: random.Random, session_id: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    win = SessionWindow()
    own_pid = rng.choice(ALL_PATIENT_IDS)
    ts = rng.uniform(0.0, 300.0)
    n_reqs = rng.randint(4, 10)

    for i in range(n_reqs):
        ts += rng.uniform(3.0, 25.0) if i > 0 else 0.0
        use_id = own_pid if rng.random() < 0.8 else None
        feat = win.record_and_extract(
            ts=ts, role="PATIENT", http_method_write=0, is_sensitive_endpoint=1,
            is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=0,
            unassigned_patient_access=0, cross_department_access=0, off_shift_access=0,
            suspicious_body_field_count=0, resource_id=use_id, status_code=200,
        )
        rows.append({"session_id": session_id, "scenario": "normal_patient", "label": "NORMAL", **feat})
    return rows


def _sim_normal_admin_session(rng: random.Random, session_id: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    win = SessionWindow()
    ts = rng.uniform(0.0, 300.0)
    n_reqs = rng.randint(5, 12)

    for i in range(n_reqs):
        ts += rng.uniform(2.0, 18.0) if i > 0 else 0.0
        is_admin_ep = 1 if rng.random() < 0.45 else 0
        pid = None if is_admin_ep else rng.choice(ALL_PATIENT_IDS)
        feat = win.record_and_extract(
            ts=ts, role="ADMIN", http_method_write=0, is_sensitive_endpoint=1,
            is_admin_or_privileged_endpoint=is_admin_ep, role_endpoint_mismatch=0, owner_mismatch=0,
            unassigned_patient_access=0, cross_department_access=0, off_shift_access=0,
            suspicious_body_field_count=0, resource_id=pid, status_code=200,
        )
        rows.append({"session_id": session_id, "scenario": "normal_admin", "label": "NORMAL", **feat})
    return rows


def _sim_bola_session(rng: random.Random, session_id: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    win = SessionWindow()
    own_pid = rng.choice(ALL_PATIENT_IDS)
    ts = rng.uniform(0.0, 300.0)
    mode = rng.choice(["fast_seq", "slow_targeted", "mixed_after_own"])

    # Đôi khi kẻ tấn công mở 1-2 hồ sơ của chính mình trước khi sửa ID
    if mode == "mixed_after_own":
        feat = win.record_and_extract(
            ts=ts, role="PATIENT", http_method_write=0, is_sensitive_endpoint=1,
            is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=0,
            unassigned_patient_access=0, cross_department_access=0, off_shift_access=0,
            suspicious_body_field_count=0, resource_id=own_pid, status_code=200,
        )
        rows.append({"session_id": session_id, "scenario": f"bola_{mode}", "label": "NORMAL", **feat})
        ts += rng.uniform(1.0, 4.0)

    if mode == "fast_seq":
        start_id = rng.randint(1, 35)
        n_probes = rng.randint(5, 14)
        ids = [i for i in range(start_id, start_id + n_probes + 1) if i != own_pid][:n_probes]
        gap_range = (0.08, 0.7)
    elif mode == "slow_targeted":
        n_probes = rng.randint(3, 7)
        ids = rng.sample([p for p in ALL_PATIENT_IDS if p != own_pid], k=n_probes)
        gap_range = (2.5, 12.0)
    else:
        start_id = max(1, min(40, own_pid + 1))
        n_probes = rng.randint(4, 10)
        ids = [start_id + k for k in range(n_probes)]
        gap_range = (0.3, 2.5)

    for idx, target_id in enumerate(ids):
        if idx > 0:
            ts += rng.uniform(*gap_range)
        status = 403 if rng.random() < 0.35 else 200
        feat = win.record_and_extract(
            ts=ts, role="PATIENT", http_method_write=0, is_sensitive_endpoint=1,
            is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=1,
            unassigned_patient_access=0, cross_department_access=0, off_shift_access=0,
            suspicious_body_field_count=0, resource_id=target_id, status_code=status,
        )
        rows.append({"session_id": session_id, "scenario": f"bola_{mode}", "label": "BOLA_IDOR", **feat})
    return rows


def _sim_bfla_session(rng: random.Random, session_id: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    win = SessionWindow()
    role = rng.choice(["PATIENT", "NURSE"])
    ts = rng.uniform(0.0, 300.0)
    n_probes = rng.randint(4, 10)
    off_shift = 1 if (role == "NURSE" and rng.random() < 0.25) else 0

    for i in range(n_probes):
        if i > 0:
            ts += rng.uniform(0.15, 3.5)
        is_write = 1 if (role == "PATIENT" and rng.random() < 0.4) or (role == "NURSE" and rng.random() < 0.5) else 0
        status = 403 if rng.random() < 0.55 else 200
        feat = win.record_and_extract(
            ts=ts, role=role, http_method_write=is_write, is_sensitive_endpoint=1,
            is_admin_or_privileged_endpoint=1, role_endpoint_mismatch=1, owner_mismatch=0,
            unassigned_patient_access=0, cross_department_access=0, off_shift_access=off_shift,
            suspicious_body_field_count=0, resource_id=None, status_code=status,
        )
        rows.append({"session_id": session_id, "scenario": f"bfla_{role.lower()}", "label": "BFLA", **feat})
    return rows


def _sim_bopla_session(rng: random.Random, session_id: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    win = SessionWindow()
    role = rng.choices(["NURSE", "DOCTOR", "PATIENT"], weights=[0.5, 0.35, 0.15], k=1)[0]
    dept = rng.choice([1, 2, 3, 4])
    ts = rng.uniform(0.0, 300.0)
    n_reqs = rng.randint(4, 9)

    for i in range(n_reqs):
        if i > 0:
            ts += rng.uniform(0.4, 6.0)
        pid = rng.choice(DEPT_PATIENTS[dept])
        susp_count = rng.randint(1, 4)
        role_mismatch = 1 if role == "PATIENT" else 0
        status = 400 if rng.random() < 0.3 else 200
        feat = win.record_and_extract(
            ts=ts, role=role, http_method_write=1, is_sensitive_endpoint=1,
            is_admin_or_privileged_endpoint=1, role_endpoint_mismatch=role_mismatch, owner_mismatch=0,
            unassigned_patient_access=0, cross_department_access=0, off_shift_access=0,
            suspicious_body_field_count=susp_count, resource_id=pid, status_code=status,
        )
        rows.append({"session_id": session_id, "scenario": f"bopla_{role.lower()}", "label": "BOPLA_MASS_ASSIGNMENT", **feat})
    return rows


def _sim_insider_session(rng: random.Random, session_id: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    win = SessionWindow()
    role = rng.choices(["DOCTOR", "NURSE"], weights=[0.8, 0.2], k=1)[0]
    dept = rng.choice([1, 2, 4])  # Bác sĩ/ĐD khoa thường nhắm vào khoa khác (đặc biệt khoa Tâm thần #3)
    own_dept_pool = DEPT_PATIENTS[dept]
    assigned = set(rng.sample(own_dept_pool, k=min(5, len(own_dept_pool))))
    foreign_pool = [p for p in ALL_PATIENT_IDS if p not in own_dept_pool]

    mode = rng.choice(["night_scrape", "day_burst_seq", "slow_cross_dept"])
    ts = rng.uniform(0.0, 300.0)
    off_shift = 1 if mode == "night_scrape" else (1 if rng.random() < 0.25 else 0)

    # Mở 1 hồ sơ hợp lệ trước để hòa lẫn vào hành vi thật (nếu không phải night_scrape)
    if rng.random() < 0.4:
        pid = rng.choice(list(assigned))
        feat = win.record_and_extract(
            ts=ts, role=role, http_method_write=0, is_sensitive_endpoint=1,
            is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=0,
            unassigned_patient_access=0, cross_department_access=0, off_shift_access=off_shift,
            suspicious_body_field_count=0, resource_id=pid, status_code=200,
        )
        rows.append({"session_id": session_id, "scenario": f"insider_{mode}", "label": "NORMAL", **feat})
        ts += rng.uniform(1.0, 3.0)

    if mode == "night_scrape":
        n_targets = rng.randint(5, 14)
        start = rng.choice([28, 15, 40])
        targets = [p for p in range(start, min(51, start + n_targets))]
        gap_range = (0.15, 1.8)
    elif mode == "day_burst_seq":
        n_targets = rng.randint(6, 16)
        start = rng.choice([28, 1, 15, 35])
        targets = [p for p in range(start, min(51, start + n_targets)) if p not in assigned]
        gap_range = (0.08, 0.65)
    else:
        n_targets = rng.randint(5, 10)
        targets = rng.sample(foreign_pool, k=min(n_targets, len(foreign_pool)))
        gap_range = (1.5, 6.5)

    for idx, target_pid in enumerate(targets):
        if idx > 0:
            ts += rng.uniform(*gap_range)
        cross = 1 if patient_dept(target_pid) != dept else 0
        unassigned = 1 if (role == "DOCTOR" and target_pid not in assigned) else 0
        # Đánh nhãn theo ý định phiên tấn công nội gián (kể cả khi đang ở chế độ slow_cross_dept tạo vùng biên sát thực tế)
        is_insider_event = (idx >= 1) or (off_shift == 1 and cross == 1)
        label = "INSIDER_ABUSE" if is_insider_event else "NORMAL"
        feat = win.record_and_extract(
            ts=ts, role=role, http_method_write=0, is_sensitive_endpoint=1,
            is_admin_or_privileged_endpoint=0, role_endpoint_mismatch=0, owner_mismatch=0,
            unassigned_patient_access=unassigned, cross_department_access=cross,
            off_shift_access=off_shift, suspicious_body_field_count=0,
            resource_id=target_pid, status_code=200,
        )
        rows.append({"session_id": session_id, "scenario": f"insider_{mode}", "label": label, **feat})
    return rows


def generate_dataset(seed: int = 42, scale: float = 1.0) -> pd.DataFrame:
    rng = random.Random(seed)
    all_rows: list[dict[str, Any]] = []

    counts = {
        "normal_doctor": int(520 * scale),
        "normal_nurse": int(340 * scale),
        "normal_patient": int(320 * scale),
        "normal_admin": int(140 * scale),
        "bola": int(360 * scale),
        "bfla": int(360 * scale),
        "bopla": int(360 * scale),
        "insider": int(360 * scale),
    }

    generators = {
        "normal_doctor": _sim_normal_doctor_session,
        "normal_nurse": _sim_normal_nurse_session,
        "normal_patient": _sim_normal_patient_session,
        "normal_admin": _sim_normal_admin_session,
        "bola": _sim_bola_session,
        "bfla": _sim_bfla_session,
        "bopla": _sim_bopla_session,
        "insider": _sim_insider_session,
    }

    sid_counter = 1
    for name, num_sessions in counts.items():
        gen_fn = generators[name]
        for _ in range(num_sessions):
            sid = f"S{sid_counter:05d}_{name}"
            sid_counter += 1
            all_rows.extend(gen_fn(rng, sid))

    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    feature_names = [f["name"] for f in schema["features"]]
    df = pd.DataFrame(all_rows)
    ordered_cols = ["session_id", "scenario", "label", *feature_names]
    return df[ordered_cols]


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate realistic AegisHealth API behavior dataset")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--scale", type=float, default=1.0, help="Hệ số quy mô dữ liệu (1.0 ≈ 24.000 dòng)")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()

    df = generate_dataset(seed=args.seed, scale=args.scale)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(args.out, index=False)

    print(f"Đã sinh dataset thành công: {args.out}")
    print(f"Tổng số dòng: {len(df):,} | Tổng số phiên (sessions): {df['session_id'].nunique():,}")
    print("\nPhân bố nhãn (label):")
    print(df["label"].value_counts().to_string())


if __name__ == "__main__":
    main()
