from __future__ import annotations

import json
import os
from collections import Counter
from datetime import datetime, timezone
from typing import Any

from .models import SecurityEvent

OWASP_CATALOG: dict[str, dict[str, str]] = {
    "BOLA_IDOR": {
        "owasp_id": "API1:2023",
        "title": "Broken Object Level Authorization (BOLA / IDOR)",
        "severity": "CRITICAL",
        "remediation": "Bắt buộc kiểm tra quyền sở hữu đối tượng (`record.patient_id == current_user.patient_id`) ở tầng nghiệp vụ EHR; thay ID tuần tự bằng UUID hoặc opaque token cho endpoint công khai.",
    },
    "BOPLA_MASS_ASSIGNMENT": {
        "owasp_id": "API3:2023",
        "title": "Broken Object Property Level Authorization (BOPLA / Mass Assignment)",
        "severity": "HIGH",
        "remediation": "Dùng Pydantic schema allowlist nghiêm ngặt (`extra='forbid'`), không bind trực tiếp payload đầu vào vào thuộc tính nhạy cảm (`role`, `department_id`, `status`, `assigned_doctor_id`).",
    },
    "BFLA": {
        "owasp_id": "API5:2023",
        "title": "Broken Function Level Authorization (BFLA)",
        "severity": "CRITICAL",
        "remediation": "Áp dụng kiểm tra RBAC theo nguyên tắc mặc định từ chối (deny-by-default) trên từng router/endpoint đặc quyền (`/api/v1/admin/*`, `POST /api/v1/prescriptions`).",
    },
    "INSIDER_ABUSE": {
        "owasp_id": "HIPAA-ABAC",
        "title": "Lạm dụng quyền hợp lệ / Nội gián truy cập chéo khoa & ngoài ca trực",
        "severity": "HIGH",
        "remediation": "Áp dụng ABAC theo phân công bác sĩ–bệnh nhân, khoa và ca trực; yêu cầu xác thực bổ sung (break-glass audit reason) khi bác sĩ truy cập hồ sơ bảo mật cao (RESTRICTED) ngoài khoa.",
    },
    "ANOMALY_ZERO_DAY": {
        "owasp_id": "ZERO-DAY-BEHAVIOR",
        "title": "Hành vi bất thường chưa từng gặp (Isolation Forest Zero-Day Anomaly)",
        "severity": "CRITICAL",
        "remediation": "Thu hồi ngay JWT bị nghi lộ, cô lập IP nguồn qua `/gateway/blocked-ips`, rà soát lịch sử truy cập của tài khoản đặc quyền (đặc biệt tài khoản ADMIN) và xoay vòng khóa ký JWT.",
    },
    "JWT_TAMPERING": {
        "owasp_id": "API2:2023",
        "title": "Broken Authentication — Giả mạo chữ ký JWT hoặc tấn công alg:none",
        "severity": "CRITICAL",
        "remediation": "Cố định danh sách thuật toán ký hợp lệ (`algorithms=['HS256']`), không bao giờ chấp nhận `alg: none`, kiểm tra chặt chữ ký trước khi đọc claims và tự động cô lập IP tái phạm.",
    },
    "BRUTE_FORCE_LOGIN": {
        "owasp_id": "API2:2023",
        "title": "Broken Authentication — Tấn công dò mật khẩu / Credential Stuffing tại /api/v1/auth/login",
        "severity": "HIGH",
        "remediation": "Áp dụng giới hạn tốc độ theo cặp (IP, Email) và theo IP (HTTP 429 + Retry-After), kết hợp khóa tạm thời, MFA cho tài khoản Bác sĩ/Quản trị và cảnh báo SOC tức thì.",
    },
}


def build_incident_report(
    events: list[SecurityEvent],
    *,
    client_ip: str | None = None,
    user_email: str | None = None,
    use_llm: bool = False,
) -> dict[str, Any]:
    """Tổng hợp báo cáo sự cố an toàn thông tin chuẩn OWASP từ nhật ký sự kiện thật (chạy 100% offline, tùy chọn Gemini)."""
    generated_at = datetime.now(timezone.utc).isoformat()
    alerts = [e for e in events if e.predicted_class not in {"NORMAL"}]
    blocked = [e for e in events if e.decision in {"BLOCK", "BLOCK_AND_REVOKE", "REVOKED_TOKEN", "IP_BLOCKED"}]

    class_counts = Counter(e.predicted_class for e in alerts)
    ip_counts = Counter(e.client_ip for e in alerts)
    actor_counts = Counter(e.user_email or "anonymous" for e in alerts)
    affected_endpoints = sorted({f"{e.method} {e.path}" for e in alerts})

    owasp_findings: list[dict[str, Any]] = []
    for cls_name, cnt in class_counts.most_common():
        meta = OWASP_CATALOG.get(
            cls_name,
            {
                "owasp_id": "API-SEC",
                "title": cls_name,
                "severity": "MEDIUM",
                "remediation": "Rà soát log truy cập và siết chặt chính sách phân quyền trên endpoint liên quan.",
            },
        )
        owasp_findings.append(
            {
                "attack_class": cls_name,
                "count": cnt,
                **meta,
            }
        )

    highest_risk = max((e.risk_score for e in events), default=0.0)
    top_events = sorted(alerts, key=lambda e: (e.risk_score, e.id), reverse=True)[:5]
    highlights = [
        {
            "event_id": e.id,
            "timestamp": e.timestamp.isoformat() if e.timestamp else "",
            "client_ip": e.client_ip,
            "user_email": e.user_email,
            "user_role": e.user_role,
            "endpoint": f"{e.method} {e.path}",
            "predicted_class": e.predicted_class,
            "risk_score": e.risk_score,
            "decision": e.decision,
            "reasons": json.loads(e.reasons_json or "[]"),
        }
        for e in top_events
    ]

    severity = "LOW"
    if highest_risk >= 90 or any(f["severity"] == "CRITICAL" for f in owasp_findings):
        severity = "CRITICAL"
    elif highest_risk >= 75 or owasp_findings:
        severity = "HIGH"
    elif alerts:
        severity = "MEDIUM"

    scope_parts: list[str] = []
    if client_ip:
        scope_parts.append(f"IP `{client_ip}`")
    if user_email:
        scope_parts.append(f"Tài khoản `{user_email}`")
    scope_text = ", ".join(scope_parts) if scope_parts else "Toàn bộ lưu lượng giám sát gần nhất"

    md_lines = [
        "# Báo cáo Sự cố An toàn API — AegisHealth SOC",
        "",
        f"- **Thời điểm tạo báo cáo:** `{generated_at}`",
        f"- **Phạm vi điều tra:** {scope_text}",
        f"- **Mức độ nghiêm trọng:** **{severity}** (Điểm rủi ro cao nhất: `{highest_risk:.1f}/100`)",
        f"- **Thống kê:** `{len(events)}` request phân tích · `{len(alerts)}` cảnh báo bất thường · `{len(blocked)}` lượt bị chặn/cô lập",
        "",
        "## 1. Phân loại tấn công theo OWASP API Security Top 10",
    ]
    if owasp_findings:
        for f in owasp_findings:
            md_lines.append(
                f"- **[{f['owasp_id']}] {f['title']}** (`{f['attack_class']}`): **{f['count']}** sự kiện — Mức `{f['severity']}`"
            )
    else:
        md_lines.append("- Không ghi nhận sự kiện tấn công phân quyền nào trong phạm vi lọc.")

    md_lines.extend(["", "## 2. Các sự kiện rủi ro cao tiêu biểu"])
    if highlights:
        for h in highlights:
            reason_str = "; ".join(h["reasons"][:2]) if h["reasons"] else "-"
            md_lines.append(
                f"- **Event #{h['event_id']}** | `{h['client_ip']}` | `{h['user_email'] or 'ANON'}` (`{h['user_role']}`) "
                f"| `{h['endpoint']}` → **`{h['predicted_class']}`** (Risk `{h['risk_score']}`, `{h['decision']}`) — {reason_str}"
            )
    else:
        md_lines.append("- Không có sự kiện bất thường.")

    md_lines.extend(["", "## 3. Khuyến nghị xử lý & khắc phục kỹ thuật"])
    if owasp_findings:
        for idx, f in enumerate(owasp_findings, start=1):
            md_lines.append(f"{idx}. **{f['owasp_id']} ({f['attack_class']}):** {f['remediation']}")
    else:
        md_lines.append("1. Duy trì giám sát ở chế độ `ACTIVE DEFENSE (ENFORCE)` và rà soát định kỳ log SOC.")

    markdown_report = "\n".join(md_lines)
    llm_enhanced = False
    llm_summary: str | None = None

    if use_llm and alerts:
        from pathlib import Path
        import httpx
        from dotenv import load_dotenv

        env_file = Path(__file__).resolve().parents[3] / ".env"
        if env_file.exists():
            load_dotenv(env_file, override=True)

        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if api_key:
            preferred = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
            prompt = (
                "Bạn là chuyên gia SOC bệnh viện. Dựa trên báo cáo sự cố API dưới đây, hãy viết 1 đoạn tóm tắt điều hành "
                "(tối đa 5 câu tiếng Việt, súc tích, không bịa thêm dữ liệu) nêu rõ rủi ro rò rỉ bệnh án và hành động ưu tiên:\n\n"
                + markdown_report
            )
            for model_name in dict.fromkeys(
                [preferred, "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-flash"]
            ):
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"
                    resp = httpx.post(
                        url,
                        headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
                        json={"contents": [{"role": "user", "parts": [{"text": prompt}]}]},
                        timeout=14.0,
                    )
                    if resp.status_code == 200:
                        data = resp.json()
                        text = (
                            data.get("candidates", [{}])[0]
                            .get("content", {})
                            .get("parts", [{}])[0]
                            .get("text", "")
                            .strip()
                        )
                        if text:
                            llm_summary = text
                            llm_enhanced = True
                            markdown_report = f"{markdown_report}\n\n## 4. Tóm tắt điều hành (Gemini AI · {model_name})\n{llm_summary}"
                            break
                    elif resp.status_code in {400, 403}:
                        break
                except Exception:
                    break

    return {
        "generated_at": generated_at,
        "scope": {"client_ip": client_ip, "user_email": user_email},
        "severity": severity,
        "summary": {
            "total_events": len(events),
            "total_alerts": len(alerts),
            "total_blocked": len(blocked),
            "highest_risk_score": round(float(highest_risk), 1),
            "distinct_attacking_ips": dict(ip_counts),
            "distinct_actors": dict(actor_counts),
            "affected_endpoints": affected_endpoints,
        },
        "owasp_findings": owasp_findings,
        "highlights": highlights,
        "llm_enhanced": llm_enhanced,
        "llm_summary": llm_summary,
        "markdown_report": markdown_report,
    }
