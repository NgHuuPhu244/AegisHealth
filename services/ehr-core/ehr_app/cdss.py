from __future__ import annotations

import os
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv

from .models import Appointment, LabResult, MedicalRecord, Patient, Prescription

PROJECT_ROOT = Path(__file__).resolve().parents[3]

DISCLAIMER_TEXT = (
    "Trợ lý Aegis CDSS chỉ mang tính hỗ trợ rà soát hồ sơ và cảnh báo nguy cơ tiềm ẩn; "
    "Bác sĩ điều trị chịu trách nhiệm chẩn đoán và chỉ định lâm sàng cuối cùng."
)

# Từ điển đối chiếu dị ứng chéo nhóm dược lý chuẩn thực hành lâm sàng
ALLERGY_DRUG_GROUPS: list[dict[str, Any]] = [
    {
        "group_name": "Nhóm Beta-lactam / Penicillin",
        "allergy_keywords": ["penicillin", "amoxicillin", "ampicillin", "augmentin", "beta-lactam", "beta lactam"],
        "drug_keywords": ["penicillin", "amoxicillin", "ampicillin", "augmentin", "cloxacillin", "oxacillin", "piperacillin"],
        "severity": "HIGH",
        "advice": "Tuyệt đối tránh nhóm Penicillin/Beta-lactam; cân nhắc nhóm thay thế an toàn (VD: Macrolid nếu có chỉ định kháng sinh).",
    },
    {
        "group_name": "Nhóm Cephalosporin",
        "allergy_keywords": ["cefuroxime", "cephalosporin", "cefixime", "ceftriaxone", "cephalexin", "cefaclor"],
        "drug_keywords": ["cefuroxime", "cefixime", "ceftriaxone", "cephalexin", "cefaclor", "ceftazidime", "cefepime"],
        "severity": "HIGH",
        "advice": "Tránh nhóm Cephalosporin cùng thế hệ/nhánh bên; rà soát tiền sử phản vệ chéo trước khi chỉ định.",
    },
    {
        "group_name": "Nhóm NSAIDs / Salicylate",
        "allergy_keywords": ["nsaid", "aspirin", "ibuprofen", "diclofenac", "naproxen", "meloxicam", "piroxicam"],
        "drug_keywords": ["aspirin", "ibuprofen", "diclofenac", "naproxen", "meloxicam", "ketoprofen", "celecoxib"],
        "severity": "HIGH",
        "advice": "Tránh NSAIDs / Aspirin do nguy cơ phản ứng quá mẫn hoặc co thắt phế quản; cân nhắc Paracetamol hoặc thuốc giảm đau thay thế.",
    },
    {
        "group_name": "Nhóm Sulfonamide",
        "allergy_keywords": ["sulfa", "sulfonamide", "biseptol", "cotrimoxazole"],
        "drug_keywords": ["sulfamethoxazole", "cotrimoxazole", "biseptol", "sulfasalazine"],
        "severity": "HIGH",
        "advice": "Tránh thuốc chứa gốc Sulfonamide và theo dõi biểu hiện phản ứng da nặng.",
    },
]

# Từ điển gợi ý nguy cơ biến chứng / chẩn đoán phân biệt theo đầu mã ICD-10
ICD10_RISK_HINTS: list[tuple[tuple[str, ...], str, str, str, str]] = [
    (
        ("I10", "I11", "I12"),
        "MEDIUM",
        "Nguy cơ tổn thương cơ quan đích do Tăng huyết áp",
        "Bệnh nhân có chẩn đoán Tăng huyết áp cần kiểm soát mục tiêu < 130/80 mmHg và loại trừ biến chứng tim, thận, mạch não.",
        "Đánh giá định kỳ Creatinin/eGFR, điện tâm đồ (ECG), bilan lipid máu và tuân thủ thuốc hạ áp hàng ngày.",
    ),
    (
        ("I20", "I21", "I25"),
        "HIGH",
        "Nguy cơ Hội chứng mạch vành cấp / Thiếu máu cơ tim tiến triển",
        "Hồ sơ ghi nhận bệnh lý mạch vành / đau thắt ngực — cần đặc biệt thận trọng nếu đau ngực lan vai trái, khó thở hoặc vã mồ hôi.",
        "Ưu tiên điện tâm đồ 12 chuyển đạo, Troponin tim nếu có triệu chứng cấp và kiểm soát chặt LDL-C (< 1.8–2.6 mmol/L).",
    ),
    (
        ("I48",),
        "HIGH",
        "Nguy cơ huyết khối thuyên tắc & Đột quỵ do Rung nhĩ",
        "Rung nhĩ cơn/mạn tính làm tăng nguy cơ hình thành huyết khối nhĩ trái và tai biến mạch máu não.",
        "Đánh giá thang điểm CHA2DS2-VASc, HAS-BLED và theo dõi tần số thất khi dùng thuốc kiểm soát nhịp.",
    ),
    (
        ("J21", "J45"),
        "MEDIUM",
        "Nguy cơ co thắt phế quản & Suy hô hấp tiến triển",
        "Bệnh lý đường thở dưới/hen phế quản có thể diễn biến nhanh, đặc biệt ở trẻ nhỏ hoặc khi có nhiễm siêu vi kèm theo.",
        "Theo dõi sát SpO2, tần số thở, dấu hiệu rút lõm lồng ngực và hướng dẫn xử trí cắt cơn kịp thời.",
    ),
    (
        ("F32", "F41", "F51"),
        "MEDIUM",
        "Lưu ý an toàn tâm lý & Tác dụng phụ thuốc hướng thần",
        "Hồ sơ chuyên khoa Tâm thần (RESTRICTED) cần theo dõi sát đáp ứng điều trị, chất lượng giấc ngủ và tương tác thuốc.",
        "Đánh giá lại thang điểm PHQ-9/GAD-7 sau 2 tuần và tầm soát nguy cơ tự hại/tác dụng không mong muốn khi chỉnh liều.",
    ),
    (
        ("K35", "K80"),
        "MEDIUM",
        "Nguy cơ nhiễm trùng vết mổ / Biến chứng ngoại tiêu hóa",
        "Bệnh nhân ngoại khoa tiêu hóa (hậu phẫu ruột thừa / sỏi túi mật) cần loại trừ tụ dịch ổ bụng, nhiễm trùng hoặc viêm đường mật.",
        "Theo dõi thân nhiệt, tình trạng chân chỉ/vết mổ, dấu hiệu đau bụng tăng hoặc vàng da.",
    ),
]


def _norm(text: str | None) -> str:
    if not text:
        return ""
    decomposed = unicodedata.normalize("NFD", text.lower())
    stripped = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    return stripped.replace("đ", "d").strip()


def _has_real_allergy(allergies: str | None) -> bool:
    low = _norm(allergies)
    if not low:
        return False
    return not (
        low.startswith("chua ghi nhan")
        or low.startswith("khong co")
        or low.startswith("khong ghi nhan")
        or low == "khong"
    )


def _extract_drug_base_name(medication_name: str) -> str:
    """Rút gọn tên hoạt chất chính để phát hiện kê trùng (VD: 'Amlodipine 5mg' -> 'amlodipine')."""
    cleaned = _norm(medication_name)
    tokens = re.findall(r"[a-z]+", cleaned)
    return tokens[0] if tokens else cleaned


def parse_vitals_numbers(raw: str | None) -> dict[str, float | None]:
    result: dict[str, float | None] = {
        "systolic": None,
        "diastolic": None,
        "heart_rate": None,
        "spo2": None,
        "temp": None,
        "resp_rate": None,
        "bmi": None,
    }
    if not raw:
        return result

    bp = re.search(r"(?:HA|Huyết áp|BP)[^\d]*(\d{2,3})\s*/\s*(\d{2,3})", raw, re.IGNORECASE)
    if bp:
        result["systolic"] = float(bp.group(1))
        result["diastolic"] = float(bp.group(2))

    hr = re.search(r"(?:Mạch|Nhịp tim|HR)[^\d]*(\d{2,3})", raw, re.IGNORECASE)
    if hr:
        result["heart_rate"] = float(hr.group(1))

    spo2 = re.search(r"SpO2[^\d]*(\d{2,3})", raw, re.IGNORECASE)
    if spo2:
        result["spo2"] = float(spo2.group(1))

    temp = re.search(r"(?:Nhiệt(?:\s*độ)?|Thân nhiệt|T)[^\d]*(\d{2}(?:\.\d)?)", raw, re.IGNORECASE)
    if temp:
        result["temp"] = float(temp.group(1))

    rr = re.search(r"(?:Nhịp thở|RR)[^\d]*(\d{1,2})", raw, re.IGNORECASE)
    if rr:
        result["resp_rate"] = float(rr.group(1))

    bmi = re.search(r"BMI[^\d]*(\d{2}(?:\.\d)?)", raw, re.IGNORECASE)
    if bmi:
        result["bmi"] = float(bmi.group(1))

    return result


def calculate_news2(vitals: dict[str, float | None]) -> dict[str, Any]:
    """Tính điểm Cảnh báo Sớm chuẩn Quốc tế NEWS2 (Royal College of Physicians)."""
    components: list[dict[str, Any]] = []
    max_single = 0
    total = 0

    def add_comp(name: str, val_str: str, pts: int, note: str) -> None:
        nonlocal total, max_single
        total += pts
        max_single = max(max_single, pts)
        components.append({"name": name, "value": val_str, "points": pts, "note": note})

    rr = vitals.get("resp_rate")
    if rr is not None:
        if rr <= 8 or rr >= 25:
            pts, note = 3, "Bất thường nặng"
        elif 21 <= rr <= 24:
            pts, note = 2, "Thở nhanh"
        elif 9 <= rr <= 11:
            pts, note = 1, "Hơi chậm"
        else:
            pts, note = 0, "Trong ngưỡng 12–20"
        add_comp("Nhịp thở", f"{int(rr)} l/p", pts, note)

    spo2 = vitals.get("spo2")
    if spo2 is not None:
        if spo2 <= 91:
            pts, note = 3, "Giảm oxy nặng"
        elif spo2 <= 93:
            pts, note = 2, "Giảm oxy nhẹ"
        elif spo2 <= 95:
            pts, note = 1, "Cận ngưỡng"
        else:
            pts, note = 0, "Bình thường ≥ 96%"
        add_comp("SpO₂", f"{int(spo2)}%", pts, note)

    sbp = vitals.get("systolic")
    dbp = vitals.get("diastolic")
    if sbp is not None:
        bp_str = f"{int(sbp)}/{int(dbp)} mmHg" if dbp is not None else f"{int(sbp)} mmHg"
        if sbp <= 90 or sbp >= 220:
            pts, note = 3, "Nguy kịch huyết áp"
        elif 91 <= sbp <= 100:
            pts, note = 2, "Huyết áp thấp"
        elif 101 <= sbp <= 110:
            pts, note = 1, "Hơi thấp"
        elif sbp >= 140:
            pts, note = 1, "Tăng huyết áp (≥140)"
        else:
            pts, note = 0, "Ổn định"
        add_comp("Huyết áp", bp_str, pts, note)

    hr = vitals.get("heart_rate")
    if hr is not None:
        if hr <= 40 or hr >= 131:
            pts, note = 3, "Rối loạn nhịp nặng"
        elif 111 <= hr <= 130:
            pts, note = 2, "Mạch nhanh"
        elif (41 <= hr <= 50) or (91 <= hr <= 110):
            pts, note = 1, "Cần theo dõi"
        else:
            pts, note = 0, "Ổn định 51–90"
        add_comp("Nhịp tim", f"{int(hr)} l/p", pts, note)

    temp = vitals.get("temp")
    if temp is not None:
        if temp <= 35.0:
            pts, note = 3, "Hạ thân nhiệt"
        elif temp >= 39.1:
            pts, note = 2, "Sốt cao"
        elif (35.1 <= temp <= 36.0) or (38.1 <= temp <= 39.0):
            pts, note = 1, "Sốt nhẹ / giảm nhẹ"
        else:
            pts, note = 0, "Bình thường 36.1–38.0"
        add_comp("Thân nhiệt", f"{temp:.1f} °C", pts, note)

    if total >= 5 or max_single >= 3:
        level, label = "HIGH", "Nguy cơ cao — Cần đánh giá lâm sàng khẩn"
    elif total >= 3:
        level, label = "MEDIUM", "Nguy cơ trung bình — Theo dõi sát diễn tiến"
    else:
        level, label = "LOW", "Ổn định — Theo dõi thường quy"

    return {
        "total_score": total,
        "risk_level": level,
        "risk_label": label,
        "components": components,
    }


def _check_allergy_for_drug(drug_name: str, allergies: str | None) -> dict[str, Any] | None:
    if not _has_real_allergy(allergies):
        return None
    norm_drug = _norm(drug_name)
    norm_allergy = _norm(allergies)
    if not norm_drug:
        return None

    # 1. Đối chiếu trực tiếp theo nhóm dược lý dị ứng chéo
    for grp in ALLERGY_DRUG_GROUPS:
        allergy_hit = any(k in norm_allergy for k in grp["allergy_keywords"])
        drug_hit = any(k in norm_drug for k in grp["drug_keywords"])
        if allergy_hit and drug_hit:
            return {
                "group_name": grp["group_name"],
                "severity": grp["severity"],
                "advice": grp["advice"],
            }

    # 2. Đối chiếu trùng tên thuốc trực tiếp trong chuỗi dị ứng
    base = _extract_drug_base_name(drug_name)
    if len(base) >= 4 and base in norm_allergy:
        return {
            "group_name": f"Trùng trực tiếp hoạt chất ({base.title()})",
            "severity": "HIGH",
            "advice": "Bệnh nhân có tiền sử dị ứng trực tiếp với thuốc/hoạt chất này — cần đổi sang phác đồ thay thế.",
        }
    return None


def _try_gemini_enrichment(
    *,
    patient: Patient,
    summary_bullets: list[str],
    hazards: list[dict[str, Any]],
    news2: dict[str, Any],
) -> tuple[str | None, str, str]:
    # Đọc mới file .env nếu tồn tại (không ghi đè biến môi trường trong pytest nếu .env trống)
    env_file = PROJECT_ROOT / ".env"
    if env_file.exists():
        load_dotenv(env_file, override=True)

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return (
            None,
            "cdss-clinical-rules-v1",
            "Chưa cấu hình GEMINI_API_KEY trong file .env — đang dùng CDSS Rule-Engine cục bộ.",
        )

    preferred = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    candidate_models = list(
        dict.fromkeys([preferred, "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-flash"])
    )

    hazard_lines = "\n".join(
        f"- [{h['severity']}] {h['title']}: {h['evidence']}" for h in hazards[:6]
    ) or "- Không ghi nhận cảnh báo bất thường nổi bật."
    summary_lines = "\n".join(f"- {b}" for b in summary_bullets[:5])

    prompt = (
        "Bạn là Trợ lý Hồ sơ Bệnh án (CDSS) cho bác sĩ bệnh viện tại Việt Nam. "
        "KHÔNG chẩn đoán thay bác sĩ và KHÔNG bịa thêm chỉ số ngoài dữ liệu cung cấp. "
        "Hãy viết 1 đoạn nhận định tổng hợp ngắn gọn (tối đa 4 câu tiếng Việt chuyên ngành) giúp bác sĩ "
        "nắm nhanh rủi ro tiềm ẩn quan trọng nhất cần ưu tiên rà soát cho bệnh nhân sau:\n\n"
        f"Bệnh nhân: {patient.full_name} ({patient.gender}, sinh {patient.dob}), Bệnh nền: {patient.chronic_conditions}, "
        f"Dị ứng: {patient.allergies}.\n"
        f"Điểm NEWS2: {news2['total_score']} ({news2['risk_level']}).\n"
        f"Tóm tắt hồ sơ:\n{summary_lines}\n"
        f"Nguy cơ tiềm ẩn hệ thống đã rà soát:\n{hazard_lines}"
    )

    last_err = "Không thể kết nối tới Gemini API."
    for model_name in candidate_models:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"
        try:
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
                    return text, f"cdss-hybrid-gemini ({model_name})", f"Đã tổng hợp nhận định bằng Gemini ({model_name})."
            else:
                try:
                    err_msg = resp.json().get("error", {}).get("message", "")
                except Exception:
                    err_msg = resp.text[:160]
                if resp.status_code == 403 and "free tier" in err_msg.lower():
                    last_err = (
                        "Gemini API trả về HTTP 403: Project Google Cloud của khóa này chưa mở gói Free Tier "
                        "(hãy tạo khóa trên dự án/Gmail cá nhân khác hoặc bật Billing)."
                    )
                    break
                if resp.status_code == 400 and "api key" in err_msg.lower():
                    last_err = "Gemini API trả về HTTP 400: Khóa GEMINI_API_KEY không hợp lệ."
                    break
                if resp.status_code == 429:
                    last_err = f"Gemini ({model_name}) đang chạm giới hạn lưu lượng (HTTP 429) — đang thử model dự phòng."
                    continue
                last_err = f"Gemini ({model_name}) trả về HTTP {resp.status_code}: {err_msg[:140]}"
        except httpx.HTTPError as exc:
            last_err = f"Lỗi mạng khi gọi Gemini API: {exc}"
            break

    return None, "cdss-clinical-rules-v1", last_err


def build_cdss_assessment(
    *,
    patient: Patient,
    records: list[MedicalRecord],
    lab_results: list[LabResult],
    prescriptions: list[Prescription],
    appointments: list[Appointment],
    use_llm: bool = False,
    draft_medication: str | None = None,
) -> dict[str, Any]:
    """Tổng hợp đánh giá Trợ lý Bệnh án & Phát hiện Nguy cơ Tiềm ẩn (100% deterministic + optional Gemini)."""
    latest_record = records[0] if records else None
    latest_vitals_raw = latest_record.vitals_summary if latest_record else None
    if not latest_vitals_raw:
        for ap in appointments:
            if ap.triage_vitals:
                latest_vitals_raw = ap.triage_vitals
                break

    vitals = parse_vitals_numbers(latest_vitals_raw)
    news2 = calculate_news2(vitals)

    hazards: list[dict[str, Any]] = []
    checklist: list[str] = []

    # 1. KIỂM TRA THUỐC DỰ KIẾN (nếu bác sĩ gọi thử với draft_medication)
    if draft_medication and draft_medication.strip():
        hit = _check_allergy_for_drug(draft_medication, patient.allergies)
        if hit:
            hazards.append(
                {
                    "id": "draft-allergy-conflict",
                    "category": "MEDICATION",
                    "severity": "HIGH",
                    "title": f"Chống chỉ định dị ứng chéo với thuốc dự kiến ({draft_medication.strip()})",
                    "evidence": f"{hit['group_name']} trùng khớp tiền sử dị ứng: {patient.allergies}",
                    "recommendation": hit["advice"],
                }
            )
        draft_base = _extract_drug_base_name(draft_medication)
        dup_existing = [rx for rx in prescriptions if _extract_drug_base_name(rx.medication_name) == draft_base]
        if dup_existing:
            hazards.append(
                {
                    "id": "draft-duplicate-drug",
                    "category": "MEDICATION",
                    "severity": "MEDIUM",
                    "title": f"Cảnh báo kê trùng hoạt chất đang sử dụng ({draft_medication.strip()})",
                    "evidence": f"Bệnh nhân hiện đã có {len(dup_existing)} đơn chứa {dup_existing[0].medication_name}.",
                    "recommendation": "Kiểm tra lại tổng liều/ngày hoặc ngừng đơn cũ trước khi kê tiếp.",
                }
            )

    # 2. QUÉT DỊ ỨNG CHÉO & TRÙNG HOẠT CHẤT TRONG ĐƠN THUỐC HIỆN HÀNH
    seen_allergy_ids: set[str] = set()
    drug_groups_count: dict[str, list[Prescription]] = {}
    for rx in prescriptions:
        hit = _check_allergy_for_drug(rx.medication_name, patient.allergies)
        if hit:
            key = f"rx-allergy-{_extract_drug_base_name(rx.medication_name)}"
            if key not in seen_allergy_ids:
                seen_allergy_ids.add(key)
                hazards.append(
                    {
                        "id": key,
                        "category": "MEDICATION",
                        "severity": "HIGH",
                        "title": f"Nguy cơ dị ứng thuốc trong đơn hiện hành ({rx.medication_name})",
                        "evidence": f"Đơn #{rx.id} ({rx.medication_name}) thuộc {hit['group_name']} · Dị ứng: {patient.allergies}.",
                        "recommendation": hit["advice"],
                    }
                )
        base = _extract_drug_base_name(rx.medication_name)
        if base:
            drug_groups_count.setdefault(base, []).append(rx)

    for base, rx_list in drug_groups_count.items():
        if len(rx_list) >= 2:
            rx_ids = ", ".join(f"#RX-{r.id:03d}" for r in rx_list[:3])
            hazards.append(
                {
                    "id": f"dup-rx-{base}",
                    "category": "MEDICATION",
                    "severity": "MEDIUM",
                    "title": f"Phát hiện {len(rx_list)} đơn trùng hoạt chất ({rx_list[0].medication_name})",
                    "evidence": f"Cùng hoạt chất xuất hiện ở các đơn {rx_ids} — nguy cơ bệnh nhân tự uống trùng liều.",
                    "recommendation": "Rà soát và hướng dẫn bệnh nhân chỉ dùng theo 1 đơn mới nhất, tránh quá liều hạ áp/tác dụng phụ.",
                }
            )
            checklist.append(f"Đối chiếu lại các đơn trùng hoạt chất {rx_list[0].medication_name} ({rx_ids}).")

    # Tương tác chẹn Beta (Bisoprolol/Metoprolol/Atenolol) với nhịp tim chậm
    has_beta_blocker = any(
        any(bb in _norm(rx.medication_name) for bb in ("bisoprolol", "metoprolol", "atenolol", "carvedilol", "propranolol"))
        for rx in prescriptions
    )
    if has_beta_blocker and vitals["heart_rate"] is not None:
        hr_val = vitals["heart_rate"]
        if hr_val < 60:
            hazards.append(
                {
                    "id": "beta-blocker-bradycardia",
                    "category": "MEDICATION",
                    "severity": "HIGH",
                    "title": "Nguy cơ nhịp chậm khi đang dùng thuốc chẹn Beta",
                    "evidence": f"Nhịp tim hiện tại {int(hr_val)} l/p (< 60 l/p) trong khi hồ sơ đang có đơn chẹn Beta.",
                    "recommendation": "Cân nhắc giảm liều/tạm ngưng chẹn Beta và đo điện tâm đồ loại trừ block nhĩ-thất.",
                }
            )
        else:
            checklist.append(f"Tiếp tục theo dõi nhịp tim trước mỗi cữ chẹn Beta (hiện tại {int(hr_val)} l/p).")

    # 3. QUÉT NGUY CƠ HUYẾT ĐỘNG & XU HƯỚNG HUYẾT ÁP QUA CÁC ĐỢT
    bp_series: list[tuple[int, int]] = []
    for r in reversed(records):
        v = parse_vitals_numbers(r.vitals_summary)
        if v["systolic"] is not None and v["diastolic"] is not None:
            bp_series.append((int(v["systolic"]), int(v["diastolic"])))
    for ap in reversed(appointments):
        if ap.triage_vitals:
            v = parse_vitals_numbers(ap.triage_vitals)
            if v["systolic"] is not None and v["diastolic"] is not None:
                bp_series.append((int(v["systolic"]), int(v["diastolic"])))

    high_bp_readings = [pair for pair in bp_series if pair[0] >= 140 or pair[1] >= 90]
    if vitals["systolic"] is not None and vitals["diastolic"] is not None:
        sbp_now, dbp_now = int(vitals["systolic"]), int(vitals["diastolic"])
        if sbp_now >= 160 or dbp_now >= 100:
            hazards.append(
                {
                    "id": "hypertension-grade2",
                    "category": "HEMODYNAMIC",
                    "severity": "HIGH",
                    "title": "Tăng huyết áp mức độ cao (Độ 2–3)",
                    "evidence": f"Huyết áp mới nhất {sbp_now}/{dbp_now} mmHg — nguy cơ cơn tăng huyết áp cấp / biến cố tim mạch.",
                    "recommendation": "Đánh giá triệu chứng đau đầu, đau ngực, nhìn mờ; cân nhắc tối ưu phối hợp thuốc hạ áp.",
                }
            )
        elif sbp_now >= 140 or dbp_now >= 90 or len(high_bp_readings) >= 2:
            hazards.append(
                {
                    "id": "persistent-elevated-bp",
                    "category": "HEMODYNAMIC",
                    "severity": "MEDIUM",
                    "title": "Huyết áp chưa đạt mục tiêu ổn định (< 130/80 mmHg)",
                    "evidence": f"Mốc mới nhất {sbp_now}/{dbp_now} mmHg; ghi nhận {len(high_bp_readings)}/{max(1, len(bp_series))} lượt đo ≥ 140/90 mmHg.",
                    "recommendation": "Đánh giá tuân thủ thuốc, chế độ ăn nhạt (< 5g muối/ngày) và theo dõi nhật ký HA sáng–tối tại nhà.",
                }
            )

    if vitals["spo2"] is not None and vitals["spo2"] < 95:
        hazards.append(
            {
                "id": "hypoxemia-risk",
                "category": "HEMODYNAMIC",
                "severity": "HIGH" if vitals["spo2"] < 92 else "MEDIUM",
                "title": "Nguy cơ giảm oxy máu (SpO₂ dưới ngưỡng an toàn)",
                "evidence": f"SpO₂ ghi nhận {int(vitals['spo2'])}% (ngưỡng an toàn ≥ 95%).",
                "recommendation": "Đánh giá thông khí phổi, nhịp thở và cân nhắc hỗ trợ oxy / chụp X-quang ngực nếu cần.",
            }
        )

    if vitals["temp"] is not None and vitals["temp"] >= 38.0:
        hazards.append(
            {
                "id": "fever-infection-risk",
                "category": "HEMODYNAMIC",
                "severity": "HIGH" if vitals["temp"] >= 39.0 else "MEDIUM",
                "title": "Sốt — Cần tầm soát ổ nhiễm trùng",
                "evidence": f"Thân nhiệt đo được {vitals['temp']:.1f} °C.",
                "recommendation": "Kết hợp công thức máu / CRP định lượng và đánh giá dấu hiệu nhiễm khuẩn toàn thân.",
            }
        )

    if vitals["bmi"] is not None and vitals["bmi"] >= 23.0:
        hazards.append(
            {
                "id": "bmi-metabolic-risk",
                "category": "METABOLIC",
                "severity": "LOW",
                "title": "Thừa cân / Béo phì (theo chuẩn IDI & WPRO châu Á)",
                "evidence": f"BMI hiện tại {vitals['bmi']:.1f} kg/m² (ngưỡng chuẩn 18.5–22.9) — yếu tố cộng hưởng nguy cơ tim mạch & chuyển hóa.",
                "recommendation": "Tư vấn dinh dưỡng giảm năng lượng, vận động ≥ 150 phút/tuần và tầm soát lipid/đường huyết định kỳ.",
            }
        )

    # 4. QUÉT BẤT THƯỜNG KẾT QUẢ XÉT NGHIỆM CẬN LÂM SÀNG
    seen_lab_flags: set[str] = set()
    for lab in lab_results:
        norm_name = _norm(lab.test_name)
        val_str = lab.result_value or ""

        # LDL-C
        ldl_m = re.search(r"LDL[^\d]*(\d+(?:\.\d+)?)", val_str, re.IGNORECASE)
        if ldl_m and "ldl" not in seen_lab_flags:
            ldl_val = float(ldl_m.group(1))
            if ldl_val >= 2.6:
                seen_lab_flags.add("ldl")
                hazards.append(
                    {
                        "id": "lab-high-ldl",
                        "category": "LAB",
                        "severity": "HIGH" if ldl_val >= 3.4 else "MEDIUM",
                        "title": "Rối loạn Lipid máu — LDL-C vượt ngưỡng mục tiêu tim mạch",
                        "evidence": f"{lab.test_name}: {lab.result_value} (Tham chiếu: {lab.reference_range}).",
                        "recommendation": "Nguy cơ xơ vữa mạch tăng cao khi đi kèm Tăng HA/Bệnh mạch vành; cân nhắc liệu pháp Statin hoặc điều chỉnh chế độ ăn giảm mỡ bão hòa.",
                    }
                )
                checklist.append("Kiểm tra chỉ định Statin và hẹn xét nghiệm lại bộ Lipid máu sau 8–12 tuần.")

        # CRP
        if "crp" in norm_name and "crp" not in seen_lab_flags:
            crp_m = re.search(r"(\d+(?:\.\d+)?)", val_str)
            if crp_m and float(crp_m.group(1)) > 5.0:
                seen_lab_flags.add("crp")
                hazards.append(
                    {
                        "id": "lab-high-crp",
                        "category": "LAB",
                        "severity": "MEDIUM",
                        "title": "Chỉ số viêm CRP định lượng tăng cao",
                        "evidence": f"{lab.test_name}: {lab.result_value} (Tham chiếu: {lab.reference_range}).",
                        "recommendation": "Theo dõi đáp ứng kháng sinh/chống viêm và loại trừ tiến triển nhiễm trùng sâu.",
                    }
                )

        # Creatinin / eGFR
        egfr_m = re.search(r"eGFR[^\d]*(\d+(?:\.\d+)?)", val_str, re.IGNORECASE)
        if egfr_m and "egfr" not in seen_lab_flags:
            egfr_val = float(egfr_m.group(1))
            if egfr_val < 60:
                seen_lab_flags.add("egfr")
                hazards.append(
                    {
                        "id": "lab-low-egfr",
                        "category": "LAB",
                        "severity": "HIGH",
                        "title": "Suy giảm chức năng lọc cầu thận (eGFR < 60)",
                        "evidence": f"{lab.test_name}: {lab.result_value} (Tham chiếu: {lab.reference_range}).",
                        "recommendation": "Hiệu chỉnh liều các thuốc thải qua thận và tuyệt đối thận trọng với NSAIDs/thuốc cản quang.",
                    }
                )

        # HbA1c / Glucose
        hba1c_m = re.search(r"HbA1c[^\d]*(\d+(?:\.\d+)?)", val_str, re.IGNORECASE)
        if hba1c_m and "hba1c" not in seen_lab_flags:
            hb_val = float(hba1c_m.group(1))
            if hb_val >= 6.5:
                seen_lab_flags.add("hba1c")
                hazards.append(
                    {
                        "id": "lab-high-hba1c",
                        "category": "LAB",
                        "severity": "HIGH",
                        "title": "Nguy cơ Đái tháo đường / Kiểm soát đường huyết chưa đạt",
                        "evidence": f"{lab.test_name}: {lab.result_value} (Tham chiếu: {lab.reference_range}).",
                        "recommendation": "Đánh giá đường huyết đói nhắc lại và tầm soát biến chứng vi mạch.",
                    }
                )

    # 5. GỢI Ý BIẾN CHỨNG TIỀM ẨN THEO MÃ ICD-10
    seen_icd_hints: set[str] = set()
    for rec in records[:4]:
        code = (rec.icd10_code or "").upper()
        for prefixes, sev, title, ev_txt, advice in ICD10_RISK_HINTS:
            if any(code.startswith(p) for p in prefixes) and title not in seen_icd_hints:
                seen_icd_hints.add(title)
                hazards.append(
                    {
                        "id": f"icd-risk-{code}",
                        "category": "DIFFERENTIAL",
                        "severity": sev,
                        "title": title,
                        "evidence": f"Từ hồ sơ #{rec.id} ({rec.icd10_code} · {rec.diagnosis}) — {ev_txt}",
                        "recommendation": advice,
                    }
                )

    # Sắp xếp cảnh báo theo mức độ ưu tiên: HIGH -> MEDIUM -> LOW
    sev_order = {"HIGH": 0, "MEDIUM": 1, "LOW": 2}
    hazards.sort(key=lambda item: (sev_order.get(item["severity"], 3), item["category"]))

    # 6. TÓM TẮT HỒ SƠ & CHECKLIST GỢI Ý CHO BÁC SĨ
    summary_bullets: list[str] = []
    if latest_record:
        summary_bullets.append(
            f"Chẩn đoán mới nhất: {latest_record.diagnosis} ({latest_record.icd10_code}) · "
            f"Trạng thái {'Đã chốt' if latest_record.status == 'FINALIZED' else 'Đang theo dõi'} ({len(records)} đợt khám)."
        )
    if len(bp_series) >= 2:
        first_bp, last_bp = bp_series[0], bp_series[-1]
        trend = "giảm tích cực" if last_bp[0] < first_bp[0] else ("tăng thêm" if last_bp[0] > first_bp[0] else "đi ngang")
        summary_bullets.append(
            f"Xu hướng huyết áp qua {len(bp_series)} mốc đo: từ {first_bp[0]}/{first_bp[1]} → {last_bp[0]}/{last_bp[1]} mmHg ({trend})."
        )
    elif latest_vitals_raw:
        summary_bullets.append(f"Sinh hiệu gần nhất: {latest_vitals_raw}.")

    if _has_real_allergy(patient.allergies):
        summary_bullets.append(f"Lưu ý an toàn dị ứng: {patient.allergies}.")
    if prescriptions:
        unique_meds = list(dict.fromkeys(rx.medication_name for rx in prescriptions))
        summary_bullets.append(f"Đang duy trì {len(unique_meds)} thuốc: {', '.join(unique_meds[:4])}.")

    if not checklist:
        checklist.append("Rà soát đầy đủ tiền sử dị ứng và dấu hiệu sinh tồn trước khi kê đơn mới.")
    if _has_real_allergy(patient.allergies):
        checklist.insert(0, f"Luôn đối chiếu tiền sử dị ứng ({patient.allergies}) trước khi kê kháng sinh/giảm đau.")
    if latest_record and latest_record.status != "FINALIZED":
        checklist.append(f"Hoàn tất nhận định và chốt bệnh án #{latest_record.id} sau khi kết thúc đợt khám.")

    # Xác định mức nguy cơ tổng thể
    high_cnt = sum(1 for h in hazards if h["severity"] == "HIGH")
    med_cnt = sum(1 for h in hazards if h["severity"] == "MEDIUM")
    if news2["risk_level"] == "HIGH" or high_cnt > 0:
        overall_risk = "HIGH"
    elif news2["risk_level"] == "MEDIUM" or med_cnt > 0:
        overall_risk = "MEDIUM"
    else:
        overall_risk = "LOW"

    llm_narrative: str | None = None
    llm_status_note: str | None = None
    engine_name = "cdss-clinical-rules-v1"
    if use_llm:
        llm_narrative, engine_name, llm_status_note = _try_gemini_enrichment(
            patient=patient,
            summary_bullets=summary_bullets,
            hazards=hazards,
            news2=news2,
        )

    return {
        "patient_id": patient.id,
        "patient_code": patient.patient_code,
        "patient_name": patient.full_name,
        "overall_risk": overall_risk,
        "engine": engine_name,
        "generated_at": datetime.now(timezone.utc),
        "news2": news2,
        "hazards": hazards,
        "summary_bullets": summary_bullets,
        "suggested_checklist": checklist[:5],
        "llm_narrative": llm_narrative,
        "llm_status_note": llm_status_note,
        "disclaimer": DISCLAIMER_TEXT,
    }
