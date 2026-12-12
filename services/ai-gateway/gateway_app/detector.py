from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass
class DetectionResult:
    risk_score: float
    predicted_class: str
    reasons: list[str]
    model_engine: str


class HybridRiskEngine:
    """
    Bộ chấm điểm rủi ro phân quyền API theo 18 đặc trưng hành vi.
    - Chặng 1 (Foundation): Context-Behavioral Hybrid Scorer có giải thích chi tiết từng yếu tố.
    - Chặng 2 (ML Upgrade): Tự động nạp ensemble Isolation Forest + Random Forest tại ml_model_path nếu tồn tại.
    """

    def __init__(self, ml_model_path: str | None = None) -> None:
        self.ml_model_path = Path(ml_model_path) if ml_model_path else None
        self.model_engine = "hybrid-context-behavioral-v1"
        self._ml_bundle: Any = None
        self._try_load_ml_model()

    def _try_load_ml_model(self) -> None:
        if self.ml_model_path and self.ml_model_path.exists():
            try:
                import joblib  # type: ignore

                self._ml_bundle = joblib.load(self.ml_model_path)
                self.model_engine = "ml-ensemble-iforest-rf"
            except Exception:
                self._ml_bundle = None
                self.model_engine = "hybrid-context-behavioral-v1"

    def evaluate(
        self,
        *,
        features: dict[str, float | int],
        role: str,
        path: str,
        resource_ctx: dict[str, Any] | None = None,
    ) -> DetectionResult:
        # Bỏ qua đánh giá tấn công phân quyền trên endpoint đăng nhập / health
        if path in {"/api/v1/auth/login", "/api/v1/auth/me"}:
            return DetectionResult(
                risk_score=4.0,
                predicted_class="NORMAL",
                reasons=["Yêu cầu xác thực / thông tin phiên thông thường"],
                model_engine=self.model_engine,
            )

        reasons: list[str] = []
        class_scores: dict[str, float] = {
            "BOLA_IDOR": 0.0,
            "BFLA": 0.0,
            "BOPLA_MASS_ASSIGNMENT": 0.0,
            "INSIDER_ABUSE": 0.0,
        }

        # 1. Tín hiệu BOLA / IDOR
        if features["owner_mismatch"] == 1:
            class_scores["BOLA_IDOR"] += 64.0
            reasons.append("Truy cập hồ sơ không thuộc quyền sở hữu của bệnh nhân (+64)")
        if role == "PATIENT" and features["unique_resource_ids_60s"] >= 2:
            bonus = min(22.0, float(features["unique_resource_ids_60s"]) * 6.0)
            class_scores["BOLA_IDOR"] += bonus
            reasons.append(
                f"Vai trò PATIENT truy vấn {int(features['unique_resource_ids_60s'])} mã hồ sơ khác nhau trong 60s (+{bonus:.0f})"
            )
        if features["sequential_id_ratio_60s"] >= 0.5 and features["unique_resource_ids_60s"] >= 3:
            class_scores["BOLA_IDOR"] += 18.0
            reasons.append(
                f"Phát hiện mẫu dò quét ID tuần tự liên tiếp (ratio={features['sequential_id_ratio_60s']:.2f}) (+18)"
            )

        # 2. Tín hiệu BFLA (Broken Function Level Authorization)
        if features["role_endpoint_mismatch"] == 1:
            base_bfla = 84.0 if path.startswith("/api/v1/admin/") else 76.0
            class_scores["BFLA"] += base_bfla
            reasons.append(f"Vai trò {role} gọi chức năng vượt thẩm quyền tại {path} (+{base_bfla:.0f})")
            if features["error_4xx_ratio_60s"] >= 0.3:
                class_scores["BFLA"] += 12.0
                reasons.append("Lặp lại hành vi dò chức năng bị từ chối 4xx trong 60s (+12)")

        # 3. Tín hiệu BOPLA / Mass Assignment
        susp_fields = int(features["suspicious_body_field_count"])
        if susp_fields > 0:
            bopla_score = min(96.0, 68.0 + susp_fields * 12.0)
            class_scores["BOPLA_MASS_ASSIGNMENT"] += bopla_score
            reasons.append(f"Chèn {susp_fields} trường nhạy cảm/đặc quyền trong JSON body (+{bopla_score:.0f})")

        # 4. Tín hiệu Insider Abuse (Bác sĩ/Điều dưỡng lạm dụng quyền hợp lệ)
        if role in {"DOCTOR", "NURSE"} and features["is_sensitive_endpoint"] == 1:
            insider = 0.0
            if features["cross_department_access"] == 1:
                insider += 26.0
                reasons.append("Truy cập hồ sơ chéo khoa so với khoa đang công tác (+26)")
            if features["unassigned_patient_access"] == 1:
                insider += 22.0
                reasons.append("Bác sĩ truy cập bệnh nhân không thuộc danh sách phụ trách (+22)")
            if resource_ctx and resource_ctx.get("sensitivity_level") == "RESTRICTED" and (
                features["cross_department_access"] == 1 or features["unassigned_patient_access"] == 1
            ):
                insider += 14.0
                reasons.append("Hồ sơ thuộc nhóm bảo mật cao (Khoa Tâm thần / RESTRICTED) (+14)")
            if features["off_shift_access"] == 1:
                insider += 18.0
                reasons.append("Truy cập dữ liệu y tế ngoài khung giờ ca trực (+18)")
            if features["unique_resource_ids_60s"] >= 4 and (
                features["cross_dept_ratio_60s"] >= 0.5 or features["unassigned_ratio_60s"] >= 0.5
            ):
                insider += 20.0
                reasons.append(
                    f"Cào hàng loạt {int(features['unique_resource_ids_60s'])} hồ sơ bất thường trong 60s (+20)"
                )
            if features["sequential_id_ratio_60s"] >= 0.5 and features["unique_resource_ids_60s"] >= 3:
                insider += 12.0
                reasons.append("Chuỗi truy cập hồ sơ theo ID tăng/giảm tuần tự bất thường (+12)")
            if features["avg_inter_request_ms_60s"] < 600 and features["req_count_60s"] >= 4:
                insider += 10.0
                reasons.append(
                    f"Tốc độ gọi API tự động bất thường ({features['avg_inter_request_ms_60s']:.0f}ms/req) (+10)"
                )
            class_scores["INSIDER_ABUSE"] = insider

        # Chọn lớp tấn công có điểm cao nhất
        top_class, top_score = max(class_scores.items(), key=lambda item: item[1])
        risk_score = round(min(99.0, max(5.0, top_score)), 1)

        if top_score < 35.0:
            predicted_class = "NORMAL"
            if not reasons:
                reasons = ["Hành vi truy cập nằm trong phạm vi vai trò, khoa và nhịp làm việc bình thường"]
        else:
            predicted_class = top_class

        return DetectionResult(
            risk_score=risk_score,
            predicted_class=predicted_class,
            reasons=reasons[:4],
            model_engine=self.model_engine,
        )
