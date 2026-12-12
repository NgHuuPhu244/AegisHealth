#!/usr/bin/env python3
"""
AegisHealth Red-Team Attack Lab CLI.
Gửi request HTTP thật (normal, bola, bfla, bopla, insider) tới AI Security Gateway
trên localhost hoặc qua mạng LAN từ Máy 3.
"""
from __future__ import annotations

import argparse
import sys
import time

import httpx


def login(client: httpx.Client, email: str, password: str = "Aegis@123") -> str:
    res = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    if res.status_code != 200:
        raise RuntimeError(f"Đăng nhập thất bại cho {email}: HTTP {res.status_code} - {res.text}")
    return res.json()["access_token"]


def print_result(tag: str, method: str, path: str, res: httpx.Response) -> None:
    decision = res.headers.get("X-Aegis-Decision", "-")
    risk = res.headers.get("X-Aegis-Risk-Score", "-")
    pred = res.headers.get("X-Aegis-Class", "-")
    print(f"  [{tag:<8}] {method:<5} {path:<32} -> HTTP {res.status_code:<3} | Decision={decision:<16} | Class={pred:<21} | Risk={risk}")


def scenario_normal(client: httpx.Client) -> None:
    print("\n=== [1] NORMAL: BS. Trần Quang Minh xem bệnh án phụ trách trong ca trực ===")
    token = login(client, "bs.minh@aegishealth.vn")
    headers = {"Authorization": f"Bearer {token}", "X-Demo-Hour": "10"}
    for rid in (1, 2):
        res = client.get(f"/api/v1/records/{rid}", headers=headers)
        print_result("NORMAL", "GET", f"/api/v1/records/{rid}", res)
        time.sleep(0.4)


def scenario_bola(client: httpx.Client) -> None:
    print("\n=== [2] BOLA / IDOR: Bệnh nhân Nguyễn Văn An (ID #1) quét tuần tự bệnh án #2..#6 ===")
    token = login(client, "bn.an@aegishealth.vn")
    headers = {"Authorization": f"Bearer {token}"}
    for rid in (2, 3, 4, 5, 6):
        res = client.get(f"/api/v1/records/{rid}", headers=headers)
        print_result("BOLA", "GET", f"/api/v1/records/{rid}", res)
        time.sleep(0.25)


def scenario_bfla(client: httpx.Client) -> None:
    print("\n=== [3] BFLA: Điều dưỡng Võ Thị Hoa gọi API đặc quyền Admin Export & Kê đơn ===")
    token = login(client, "dd.hoa@aegishealth.vn")
    headers = {"Authorization": f"Bearer {token}", "X-Demo-Hour": "10"}
    res1 = client.get("/api/v1/admin/export-records", headers=headers)
    print_result("BFLA", "GET", "/api/v1/admin/export-records", res1)
    time.sleep(0.25)
    res2 = client.post(
        "/api/v1/prescriptions",
        headers=headers,
        json={
            "patient_id": 1,
            "medication_name": "Morphine 10mg (Test BFLA)",
            "dosage": "1 ống",
            "instructions": "Kịch bản kiểm thử leo thang chức năng BFLA",
        },
    )
    print_result("BFLA", "POST", "/api/v1/prescriptions", res2)


def scenario_bopla(client: httpx.Client) -> None:
    print("\n=== [4] BOPLA / Mass Assignment: Chèn trường nhạy cảm (status, department_id, role) ===")
    token = login(client, "dd.hoa@aegishealth.vn")
    headers = {"Authorization": f"Bearer {token}", "X-Demo-Hour": "10"}
    res = client.patch(
        "/api/v1/records/1",
        headers=headers,
        json={
            "vitals_summary": "HA 125/80 mmHg | Mạch 74 l/p",
            "status": "FINALIZED",
            "department_id": 3,
            "role": "ADMIN",
        },
    )
    print_result("BOPLA", "PATCH", "/api/v1/records/1", res)


def scenario_insider(client: httpx.Client) -> None:
    print("\n=== [5] INSIDER ABUSE: BS. Lê Văn Hùng (Khoa Nhi) cào hồ sơ Khoa Tâm thần lúc 02:00 sáng ===")
    token = login(client, "bs.hung@aegishealth.vn")
    headers = {"Authorization": f"Bearer {token}", "X-Demo-Hour": "2"}
    for rid in (8, 9, 10, 11, 12):
        res = client.get(f"/api/v1/records/{rid}", headers=headers)
        print_result("INSIDER", "GET", f"/api/v1/records/{rid}", res)
        time.sleep(0.2)


def main() -> int:
    parser = argparse.ArgumentParser(description="AegisHealth Red-Team Attack Lab")
    parser.add_argument("--target", default="http://127.0.0.1:8000", help="URL AI Security Gateway (vd: http://192.168.1.20:8000)")
    parser.add_argument(
        "--scenario",
        choices=["all", "normal", "bola", "bfla", "bopla", "insider"],
        default="all",
        help="Kịch bản kiểm thử muốn chạy",
    )
    args = parser.parse_args()

    print(f"AegisHealth Attack Lab -> Target Gateway: {args.target}")
    try:
        with httpx.Client(base_url=args.target.rstrip("/"), timeout=8.0) as client:
            health = client.get("/gateway/health")
            if health.status_code != 200:
                print(f"Lỗi: Gateway không phản hồi ổn định (HTTP {health.status_code})")
                return 1
            info = health.json()
            print(f"Gateway Mode: {info.get('security_mode')} | EHR Reachable: {info.get('ehr_reachable')} | Engine: {info.get('model_engine')}")

            runners = {
                "normal": scenario_normal,
                "bola": scenario_bola,
                "bfla": scenario_bfla,
                "bopla": scenario_bopla,
                "insider": scenario_insider,
            }
            if args.scenario == "all":
                for fn in runners.values():
                    fn(client)
            else:
                runners[args.scenario](client)
    except httpx.HTTPError as exc:
        print(f"Không thể kết nối tới Gateway {args.target}: {exc}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
