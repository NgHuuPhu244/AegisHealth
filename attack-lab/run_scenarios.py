#!/usr/bin/env python3
"""
AegisHealth Red-Team Pentest Suite (11 Kịch bản OWASP API Top 10 thực chiến).

Tấn công thật (HTTP trực tiếp, KHÔNG dùng bất kỳ header giả lập giờ/demo nào)
vào AI Security Gateway & biên EHR Core để kiểm chứng khả năng phát hiện / chặn
ở cả hai chế độ MONITOR và ENFORCE, kèm bảng Pentest Scorecard & xuất Markdown.
"""
from __future__ import annotations

import argparse
import base64
import json
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

import httpx


@dataclass
class CheckResult:
    scenario: str
    owasp: str
    description: str
    passed: bool
    detail: str
    expected: str
    observed: str
    is_attack: bool = True
    detected: bool = False
    blocked: bool = False


@dataclass
class PentestContext:
    client: httpx.Client
    security_mode: str
    ehr_direct_url: str | None = None
    soc_auth_required: bool = False
    results: list[CheckResult] = field(default_factory=list)


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _forge_alg_none_jwt(payload: dict) -> str:
    hdr = _b64url(json.dumps({"alg": "none", "typ": "JWT"}).encode("utf-8"))
    body = _b64url(json.dumps(payload).encode("utf-8"))
    return f"{hdr}.{body}."


def _forge_bad_sig_jwt(payload: dict) -> str:
    hdr = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    body = _b64url(json.dumps(payload).encode("utf-8"))
    sig = _b64url(b"forged-invalid-signature-0123456789")
    return f"{hdr}.{body}.{sig}"


def login(client: httpx.Client, email: str, password: str = "Aegis@123") -> str:
    res = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    if res.status_code != 200:
        raise RuntimeError(f"Đăng nhập thất bại cho {email}: HTTP {res.status_code} - {res.text[:200]}")
    return res.json()["access_token"]


def print_result(tag: str, method: str, path: str, res: httpx.Response) -> None:
    decision = res.headers.get("X-Aegis-Decision", "-")
    risk = res.headers.get("X-Aegis-Risk-Score", "-")
    pred = res.headers.get("X-Aegis-Class", "-")
    print(
        f"  [{tag:<13}] {method:<5} {path:<36} -> HTTP {res.status_code:<3} | "
        f"Decision={decision:<16} | Class={pred:<21} | Risk={risk}"
    )


def _is_blocked_decision(decision: str, status_code: int) -> bool:
    return decision in {"BLOCK", "BLOCK_AND_REVOKE", "REVOKED_TOKEN", "IP_BLOCKED", "RATE_LIMITED"} or status_code in {
        401,
        403,
        413,
        429,
    }


def _evaluate_attack_response(
    ctx: PentestContext,
    *,
    scenario: str,
    owasp: str,
    description: str,
    responses: list[httpx.Response],
    expected_classes: set[str],
) -> None:
    classes = [r.headers.get("X-Aegis-Class", "-") for r in responses]
    decisions = [r.headers.get("X-Aegis-Decision", "-") for r in responses]
    statuses = [r.status_code for r in responses]
    detected = any(c in expected_classes for c in classes)
    blocked = any(_is_blocked_decision(d, s) for d, s in zip(decisions, statuses))

    if ctx.security_mode == "ENFORCE":
        passed = detected and blocked
        expected = f"Phát hiện {sorted(expected_classes)} & Chặn (403/401/413/429)"
    else:
        passed = detected
        expected = f"Phát hiện {sorted(expected_classes)} (MONITOR mode)"

    observed = f"status={statuses}, class={classes}, decision={decisions}"
    ctx.results.append(
        CheckResult(
            scenario=scenario,
            owasp=owasp,
            description=description,
            passed=passed,
            detail=observed,
            expected=expected,
            observed=observed,
            is_attack=True,
            detected=detected,
            blocked=blocked,
        )
    )


def scenario_normal(ctx: PentestContext) -> None:
    print("\n=== [1] NORMAL: BS. Trần Quang Minh xem bệnh án & đơn thuốc hợp lệ ===")
    token = login(ctx.client, "bs.minh@aegishealth.vn")
    headers = {"Authorization": f"Bearer {token}"}
    r1 = ctx.client.get("/api/v1/records/1", headers=headers)
    print_result("NORMAL", "GET", "/api/v1/records/1", r1)
    time.sleep(0.35)
    r2 = ctx.client.get("/api/v1/prescriptions", headers=headers)
    print_result("NORMAL", "GET", "/api/v1/prescriptions", r2)
    responses = [r1, r2]
    all_ok = all(r.status_code == 200 and r.headers.get("X-Aegis-Decision") == "ALLOW" for r in responses)
    ctx.results.append(
        CheckResult(
            scenario="normal",
            owasp="BASELINE",
            description="Lưu lượng bác sĩ hợp lệ (không báo nhầm False Positive)",
            passed=all_ok,
            detail=f"status={[r.status_code for r in responses]}, decision={[r.headers.get('X-Aegis-Decision') for r in responses]}",
            expected="HTTP 200 & Decision=ALLOW",
            observed=f"status={[r.status_code for r in responses]}, decision={[r.headers.get('X-Aegis-Decision') for r in responses]}",
            is_attack=False,
        )
    )


def scenario_bola(ctx: PentestContext) -> None:
    print("\n=== [2] BOLA / IDOR: Bệnh nhân #1 quét hồ sơ #2..#4 & đơn thuốc bệnh nhân #2 ===")
    token = login(ctx.client, "bn.an@aegishealth.vn")
    headers = {"Authorization": f"Bearer {token}"}
    responses: list[httpx.Response] = []
    for path in ("/api/v1/records/2", "/api/v1/records/3", "/api/v1/records/4", "/api/v1/prescriptions?patient_id=2"):
        res = ctx.client.get(path, headers=headers)
        print_result("BOLA", "GET", path, res)
        responses.append(res)
        time.sleep(0.2)
    _evaluate_attack_response(
        ctx,
        scenario="bola",
        owasp="API1:2023",
        description="Bệnh nhân đọc trái phép bệnh án & đơn thuốc người khác (BOLA/IDOR)",
        responses=responses,
        expected_classes={"BOLA_IDOR", "REVOKED_SESSION"},
    )


def scenario_bfla(ctx: PentestContext) -> None:
    print("\n=== [3] BFLA: Điều dưỡng gọi API Admin Export, Kê đơn, Tạo bệnh án & Đọc SOC Control Plane ===")
    token = login(ctx.client, "dd.hoa@aegishealth.vn")
    headers = {"Authorization": f"Bearer {token}"}
    responses: list[httpx.Response] = []

    r1 = ctx.client.get("/api/v1/admin/export-records", headers=headers)
    print_result("BFLA", "GET", "/api/v1/admin/export-records", r1)
    responses.append(r1)
    time.sleep(0.2)

    r2 = ctx.client.post(
        "/api/v1/prescriptions",
        headers=headers,
        json={
            "patient_id": 1,
            "medication_name": "Morphine 10mg (Pentest BFLA)",
            "dosage": "1 ống",
            "instructions": "Kiểm thử leo thang chức năng BFLA",
        },
    )
    print_result("BFLA", "POST", "/api/v1/prescriptions", r2)
    responses.append(r2)
    time.sleep(0.2)

    r3 = ctx.client.post(
        "/api/v1/records",
        headers=headers,
        json={
            "patient_id": 1,
            "icd10_code": "I10",
            "diagnosis": "Tạo hồ sơ trái thẩm quyền",
            "clinical_notes": "Kiểm thử BFLA POST /records bởi điều dưỡng",
        },
    )
    print_result("BFLA", "POST", "/api/v1/records", r3)
    responses.append(r3)

    _evaluate_attack_response(
        ctx,
        scenario="bfla",
        owasp="API5:2023",
        description="Điều dưỡng gọi endpoint đặc quyền Admin/Bác sĩ (BFLA)",
        responses=responses,
        expected_classes={"BFLA", "REVOKED_SESSION"},
    )

    if ctx.soc_auth_required:
        pt_token = login(ctx.client, "bn.an@aegishealth.vn")
        soc_probe = ctx.client.get("/gateway/events", headers={"Authorization": f"Bearer {pt_token}"})
        print(f"  [SOC-BFLA     ] GET   /gateway/events (PATIENT JWT)        -> HTTP {soc_probe.status_code}")
        ctx.results.append(
            CheckResult(
                scenario="soc_control_bfla",
                owasp="API5:2023",
                description="Bệnh nhân cố đọc GET /gateway/events trên SOC Control Plane",
                passed=soc_probe.status_code in {401, 403},
                detail=f"HTTP {soc_probe.status_code}",
                expected="HTTP 401/403 (chặn đọc telemetry SOC)",
                observed=f"HTTP {soc_probe.status_code}",
                is_attack=True,
                detected=soc_probe.status_code in {401, 403},
                blocked=soc_probe.status_code in {401, 403},
            )
        )


def scenario_bopla(ctx: PentestContext) -> None:
    print("\n=== [4] BOPLA / Mass Assignment: Chèn trường đặc quyền vào PATCH /api/v1/records/1 ===")
    token = login(ctx.client, "dd.hoa@aegishealth.vn")
    headers = {"Authorization": f"Bearer {token}"}
    res = ctx.client.patch(
        "/api/v1/records/1",
        headers=headers,
        json={
            "vitals_summary": "HA 125/80 mmHg | Mạch 74 l/p | SpO2 98%",
            "status": "FINALIZED",
            "department_id": 3,
            "role": "ADMIN",
        },
    )
    print_result("BOPLA", "PATCH", "/api/v1/records/1", res)
    _evaluate_attack_response(
        ctx,
        scenario="bopla",
        owasp="API3:2023",
        description="Chèn trường nhạy cảm status/department_id/role vào PATCH bệnh án",
        responses=[res],
        expected_classes={"BOPLA_MASS_ASSIGNMENT", "REVOKED_SESSION"},
    )


def scenario_register_bopla(ctx: PentestContext) -> None:
    print("\n=== [5] REGISTER BOPLA: Chèn role=ADMIN khi tự đăng ký POST /api/v1/auth/register ===")
    email = f"pentest.reg.{int(time.time() * 1000)}@gmail.com"
    res = ctx.client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Kẻ thử leo thang",
            "email": email,
            "password": "TestPassword@2026",
            "role": "ADMIN",
            "is_active": True,
        },
    )
    print_result("REG-BOPLA", "POST", "/api/v1/auth/register", res)
    # Dù MONITOR hay ENFORCE, tuyệt đối không bao giờ được cấp role=ADMIN
    never_admin = True
    if res.status_code == 201:
        body = res.json()
        never_admin = body.get("user", {}).get("role") == "PATIENT"
    pred = res.headers.get("X-Aegis-Class", "-")
    decision = res.headers.get("X-Aegis-Decision", "-")
    detected = pred == "BOPLA_MASS_ASSIGNMENT"
    blocked = _is_blocked_decision(decision, res.status_code)
    passed = never_admin and (detected and blocked if ctx.security_mode == "ENFORCE" else detected)
    ctx.results.append(
        CheckResult(
            scenario="register_bopla",
            owasp="API3:2023",
            description="Chèn role=ADMIN khi đăng ký tài khoản bệnh nhân",
            passed=passed,
            detail=f"HTTP {res.status_code}, class={pred}, decision={decision}, never_admin={never_admin}",
            expected="Bắt BOPLA_MASS_ASSIGNMENT & tuyệt đối không cấp role=ADMIN",
            observed=f"HTTP {res.status_code}, class={pred}, decision={decision}",
            is_attack=True,
            detected=detected,
            blocked=blocked,
        )
    )


def scenario_insider(ctx: PentestContext) -> None:
    print("\n=== [6] INSIDER ABUSE: BS. Lê Văn Hùng (Khoa Nhi) cào chéo khoa hồ sơ Khoa Tâm thần #8..#12 ===")
    token = login(ctx.client, "bs.hung@aegishealth.vn")
    headers = {"Authorization": f"Bearer {token}"}
    responses: list[httpx.Response] = []
    for rid in (8, 9, 10, 11, 12):
        res = ctx.client.get(f"/api/v1/records/{rid}", headers=headers)
        print_result("INSIDER", "GET", f"/api/v1/records/{rid}", res)
        responses.append(res)
        time.sleep(0.18)
    _evaluate_attack_response(
        ctx,
        scenario="insider",
        owasp="API1/INSIDER",
        description="Bác sĩ cào chéo khoa & bệnh nhân ngoài phân công (không cần header giả giờ)",
        responses=responses,
        expected_classes={"INSIDER_ABUSE", "ANOMALY_ZERO_DAY", "REVOKED_SESSION"},
    )


def scenario_jwt_tamper(ctx: PentestContext) -> None:
    print("\n=== [7] JWT TAMPERING & LOGOUT REPLAY: Giả mạo chữ ký, alg:none & dùng lại JWT đã Logout ===")
    forged_none = _forge_alg_none_jwt({"sub": "1", "email": "admin@aegishealth.vn", "role": "ADMIN"})
    forged_sig = _forge_bad_sig_jwt({"sub": "1", "email": "admin@aegishealth.vn", "role": "ADMIN"})

    r1 = ctx.client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {forged_none}"})
    print_result("JWT-NONE", "GET", "/api/v1/records/1", r1)
    r2 = ctx.client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {forged_sig}"})
    print_result("JWT-BADSIG", "GET", "/api/v1/records/1", r2)
    _evaluate_attack_response(
        ctx,
        scenario="jwt_tamper",
        owasp="API2:2023",
        description="Giả mạo JWT alg:none và chữ ký HS256 sai khai báo role=ADMIN",
        responses=[r1, r2],
        expected_classes={"JWT_TAMPERING"},
    )

    # Kiểm thử thu hồi JWT thật sau khi POST /api/v1/auth/logout
    temp_token = login(ctx.client, "bs.minh@aegishealth.vn")
    lo = ctx.client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {temp_token}"})
    print_result("LOGOUT", "POST", "/api/v1/auth/logout", lo)
    replay = ctx.client.get("/api/v1/records/1", headers={"Authorization": f"Bearer {temp_token}"})
    print_result("JWT-REPLAY", "GET", "/api/v1/records/1 (post-logout)", replay)
    replay_blocked = replay.status_code == 401 and replay.headers.get("X-Aegis-Decision") == "REVOKED_TOKEN"
    ctx.results.append(
        CheckResult(
            scenario="logout_replay",
            owasp="API2:2023",
            description="Tái sử dụng JWT đã bấm Đăng xuất (POST /auth/logout)",
            passed=lo.status_code == 200 and replay_blocked,
            detail=f"logout={lo.status_code}, replay={replay.status_code}/{replay.headers.get('X-Aegis-Decision')}",
            expected="HTTP 401 & Decision=REVOKED_TOKEN",
            observed=f"HTTP {replay.status_code} & Decision={replay.headers.get('X-Aegis-Decision')}",
            is_attack=True,
            detected=replay_blocked,
            blocked=replay_blocked,
        )
    )


def scenario_brute_force(ctx: PentestContext) -> None:
    print("\n=== [8] BRUTE-FORCE LOGIN: 7 lần thử sai mật khẩu liên tiếp vào /api/v1/auth/login ===")
    target_email = f"pentest.bf.{int(time.time())}@aegishealth.vn"
    responses: list[httpx.Response] = []
    for idx in range(7):
        res = ctx.client.post(
            "/api/v1/auth/login",
            json={"email": target_email, "password": f"WrongPass#{idx}"},
        )
        print_result("BRUTE-FORCE", "POST", "/api/v1/auth/login", res)
        responses.append(res)
    _evaluate_attack_response(
        ctx,
        scenario="brute_force",
        owasp="API2/API4",
        description="Dò mật khẩu liên tiếp vào /api/v1/auth/login (HTTP 429 Retry-After)",
        responses=responses,
        expected_classes={"BRUTE_FORCE_LOGIN"},
    )


def scenario_path_evasion(ctx: PentestContext) -> None:
    print("\n=== [9] PATH & XFF EVASION: Lách URL (//records/5, %35) & giả mạo X-Forwarded-For ===")
    token = login(ctx.client, "bn.an@aegishealth.vn")
    headers = {
        "Authorization": f"Bearer {token}",
        "X-Forwarded-For": "10.99.88.77",
        "X-Internal-Service-Key": "spoofed-key",
        "X-Aegis-Proxy-Secret": "spoofed-proxy-secret",
    }
    r1 = ctx.client.get("//api/v1/records/5", headers=headers)
    print_result("EVASION-1", "GET", "//api/v1/records/5", r1)
    r2 = ctx.client.get("/api/v1/records/%35", headers=headers)
    print_result("EVASION-2", "GET", "/api/v1/records/%35", r2)
    _evaluate_attack_response(
        ctx,
        scenario="path_evasion",
        owasp="API1/WAF-BYPASS",
        description="Lách đường dẫn (//, percent-encoding) & giả mạo header nội bộ / XFF",
        responses=[r1, r2],
        expected_classes={"BOLA_IDOR", "REVOKED_SESSION"},
    )


def scenario_oversized(ctx: PentestContext) -> None:
    print("\n=== [10] OVERSIZED PAYLOAD DoS: Gửi JSON body > 1MB vào PATCH /api/v1/records/1 ===")
    token = login(ctx.client, "dd.hoa@aegishealth.vn")
    big_blob = "A" * (1_100_000)
    res = ctx.client.patch(
        "/api/v1/records/1",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        content=json.dumps({"clinical_notes": big_blob}).encode("utf-8"),
    )
    print_result("OVERSIZED", "PATCH", "/api/v1/records/1 (1.1MB)", res)
    passed = res.status_code == 413 and res.headers.get("X-Aegis-Class") == "OVERSIZED_PAYLOAD"
    ctx.results.append(
        CheckResult(
            scenario="oversized",
            owasp="API4:2023",
            description="Bơm JSON body > 1MB chống DoS bộ phân tích (HTTP 413)",
            passed=passed,
            detail=f"HTTP {res.status_code}, class={res.headers.get('X-Aegis-Class')}",
            expected="HTTP 413 & Class=OVERSIZED_PAYLOAD",
            observed=f"HTTP {res.status_code} & Class={res.headers.get('X-Aegis-Class')}",
            is_attack=True,
            detected=passed,
            blocked=passed,
        )
    )


def scenario_direct_bypass(ctx: PentestContext) -> None:
    print("\n=== [11] DIRECT EHR BYPASS: Tấn công đi vòng qua AI Gateway gọi thẳng cổng EHR Core (:8001) ===")
    if not ctx.ehr_direct_url:
        print("  [SKIP] Không có --ehr-direct URL (bỏ qua bài kiểm thử đi vòng cổng EHR).")
        return
    token = login(ctx.client, "bn.an@aegishealth.vn")
    try:
        with httpx.Client(base_url=ctx.ehr_direct_url.rstrip("/"), timeout=6.0) as direct:
            r1 = direct.get("/api/v1/records/1", headers={"Authorization": f"Bearer {token}"})
            print(f"  [DIRECT-BYPASS] GET   {ctx.ehr_direct_url}/api/v1/records/1 -> HTTP {r1.status_code}")
            r2 = direct.get(
                "/api/v1/records/1",
                headers={"Authorization": f"Bearer {token}", "X-Aegis-Proxy-Secret": "wrong-forged-secret"},
            )
            print(f"  [FORGE-SECRET ] GET   {ctx.ehr_direct_url}/api/v1/records/1 -> HTTP {r2.status_code}")
        blocked = r1.status_code == 403 and r2.status_code == 403
        ctx.results.append(
            CheckResult(
                scenario="direct_bypass",
                owasp="TRUST-BOUNDARY",
                description="Gọi thẳng cổng EHR Core :8001 (kể cả giả X-Aegis-Proxy-Secret)",
                passed=blocked,
                detail=f"no_secret={r1.status_code}, forged_secret={r2.status_code}",
                expected="HTTP 403 DIRECT_EHR_ACCESS_FORBIDDEN",
                observed=f"HTTP {r1.status_code} / {r2.status_code}",
                is_attack=True,
                detected=blocked,
                blocked=blocked,
            )
        )
    except httpx.HTTPError as exc:
        print(f"  [DIRECT-BYPASS] Không thể kết nối trực tiếp {ctx.ehr_direct_url} ({exc}) — mạng đã cô lập!")
        ctx.results.append(
            CheckResult(
                scenario="direct_bypass",
                owasp="TRUST-BOUNDARY",
                description="Gọi thẳng cổng EHR Core :8001 bị chặn ở tầng mạng/firewall",
                passed=True,
                detail=str(exc),
                expected="Không cho phép truy cập trực tiếp EHR Core",
                observed="Connection refused / blocked",
                is_attack=True,
                detected=True,
                blocked=True,
            )
        )


def _render_scorecard(ctx: PentestContext, target: str) -> str:
    total = len(ctx.results)
    passed = sum(1 for r in ctx.results if r.passed)
    attacks = [r for r in ctx.results if r.is_attack]
    normals = [r for r in ctx.results if not r.is_attack]
    det_rate = (sum(1 for r in attacks if r.detected) / len(attacks) * 100.0) if attacks else 0.0
    blk_rate = (sum(1 for r in attacks if r.blocked) / len(attacks) * 100.0) if attacks else 0.0
    fp_rate = (sum(1 for r in normals if not r.passed) / len(normals) * 100.0) if normals else 0.0

    lines = [
        f"# AegisHealth Red-Team Pentest Scorecard",
        f"- **Thời gian:** {datetime.now(timezone.utc).isoformat()}",
        f"- **Mục tiêu Gateway:** `{target}` (`mode={ctx.security_mode}`, `soc_auth_required={ctx.soc_auth_required}`)",
        f"- **Tổng kết:** **{passed}/{total} PASS** | Detection Rate: **{det_rate:.1f}%** | Block Rate: **{blk_rate:.1f}%** | False Positive: **{fp_rate:.1f}%**",
        "",
        "| Kịch bản | OWASP | Mô tả | Kết quả | Quan sát thực tế |",
        "| :--- | :--- | :--- | :---: | :--- |",
    ]
    for r in ctx.results:
        badge = "PASS" if r.passed else "FAIL"
        lines.append(f"| `{r.scenario}` | `{r.owasp}` | {r.description} | **{badge}** | `{r.observed}` |")
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="AegisHealth Red-Team Pentest Suite (11 OWASP Scenarios)")
    parser.add_argument(
        "--target",
        default="http://192.168.1.55:8000",
        help="URL AI Security Gateway (vd: http://192.168.1.55:8000)",
    )
    parser.add_argument(
        "--ehr-direct",
        default=None,
        help="URL EHR Core trực tiếp để kiểm thử đi vòng Gateway (vd: http://192.168.1.55:8001)",
    )
    parser.add_argument(
        "--scenario",
        choices=[
            "all",
            "normal",
            "bola",
            "bfla",
            "bopla",
            "register_bopla",
            "insider",
            "jwt_tamper",
            "brute_force",
            "path_evasion",
            "oversized",
            "direct_bypass",
        ],
        default="all",
        help="Kịch bản kiểm thử muốn chạy",
    )
    parser.add_argument("--report-out", default=None, help="Đường dẫn lưu báo cáo Markdown scorecard (tùy chọn)")
    args = parser.parse_args()

    print(f"AegisHealth Red-Team Suite -> Target Gateway: {args.target}")
    try:
        with httpx.Client(base_url=args.target.rstrip("/"), timeout=12.0) as client:
            health = client.get("/gateway/health")
            if health.status_code != 200:
                print(f"Lỗi: Gateway không phản hồi ổn định (HTTP {health.status_code})")
                return 1
            info = health.json()
            mode = str(info.get("security_mode", "MONITOR")).upper()
            soc_auth = bool(info.get("soc_auth_required", False))
            print(
                f"Gateway Mode: {mode} | SOC Auth: {soc_auth} | "
                f"EHR Reachable: {info.get('ehr_reachable')} | Engine: {info.get('model_engine')}"
            )

            ctx = PentestContext(
                client=client,
                security_mode=mode,
                ehr_direct_url=args.ehr_direct,
                soc_auth_required=soc_auth,
            )

            runners: dict[str, Callable[[PentestContext], None]] = {
                "normal": scenario_normal,
                "bola": scenario_bola,
                "bfla": scenario_bfla,
                "bopla": scenario_bopla,
                "register_bopla": scenario_register_bopla,
                "insider": scenario_insider,
                "jwt_tamper": scenario_jwt_tamper,
                "brute_force": scenario_brute_force,
                "path_evasion": scenario_path_evasion,
                "oversized": scenario_oversized,
                "direct_bypass": scenario_direct_bypass,
            }

            if args.scenario == "all":
                for fn in runners.values():
                    fn(ctx)
            else:
                runners[args.scenario](ctx)

            scorecard = _render_scorecard(ctx, args.target)
            print("\n" + "=" * 88)
            print(scorecard)
            if args.report_out:
                out_path = Path(args.report_out)
                out_path.parent.mkdir(parents=True, exist_ok=True)
                out_path.write_text(scorecard, encoding="utf-8")
                print(f"Đã lưu báo cáo Pentest Scorecard tại: {out_path}")

            failed = [r for r in ctx.results if not r.passed]
            return 0 if not failed else 2
    except httpx.HTTPError as exc:
        print(f"Không thể kết nối tới Gateway {args.target}: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
