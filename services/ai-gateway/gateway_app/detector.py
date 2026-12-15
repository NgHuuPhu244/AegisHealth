from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

FEATURE_VI_LABELS: dict[str, str] = {
    "owner_mismatch": "Truy cập hồ sơ không thuộc quyền sở hữu bệnh nhân",
    "owner_mismatch_ratio_60s": "Tỷ lệ truy cập sai chủ sở hữu trong 60s",
    "role_endpoint_mismatch": "Vai trò JWT gọi chức năng vượt thẩm quyền (BFLA)",
    "suspicious_body_field_count": "Chèn trường nhạy cảm/đặc quyền trong JSON body (BOPLA)",
    "cross_department_access": "Truy cập hồ sơ chéo khoa so với khoa công tác",
    "cross_dept_ratio_60s": "Tỷ lệ truy cập chéo khoa bất thường trong 60s",
    "unassigned_patient_access": "Bác sĩ truy cập bệnh nhân ngoài danh sách phụ trách",
    "unassigned_ratio_60s": "Tỷ lệ truy cập bệnh nhân không phụ trách trong 60s",
    "off_shift_access": "Truy cập dữ liệu y tế ngoài khung giờ ca trực",
    "sequential_id_ratio_60s": "Mẫu dò quét ID hồ sơ tuần tự liên tiếp",
    "unique_resource_ids_60s": "Số lượng mã hồ sơ khác nhau truy vấn trong 60s",
    "req_count_60s": "Mật độ request cao trong cửa sổ 60s",
    "error_4xx_ratio_60s": "Tỷ lệ lỗi 401/403/404 cao trong 60s (dò endpoint/ID)",
    "avg_inter_request_ms_60s": "Khoảng cách giữa các request quá ngắn (tốc độ script tự động)",
    "is_admin_or_privileged_endpoint": "Truy cập endpoint đặc quyền cao",
    "http_method_write": "Thao tác ghi/chỉnh sửa dữ liệu nhạy cảm",
}


@dataclass
class DetectionResult:
    risk_score: float
    predicted_class: str
    reasons: list[str]
    model_engine: str
    ml_details: dict[str, Any] = field(default_factory=dict)


class HybridRiskEngine:
    """
    Bộ phát hiện tấn công phân quyền API lai (Hybrid AI Engine):
    - Khi có model đã huấn luyện (`ml/models/aegis_ensemble.joblib`):
      Chạy suy luận thời gian thực bằng Ensemble **Isolation Forest (Unsupervised) + Random Forest (Supervised 5 lớp)**
      kết hợp giải thích đóng góp đặc trưng (Explainable AI) và lớp bảo vệ ngữ cảnh y tế.
    - Nếu máy chưa chạy huấn luyện ML: tự động fallback sang bộ chấm điểm ngữ cảnh `hybrid-context-behavioral-v1`.
    """

    def __init__(self, ml_model_path: str | None = None) -> None:
        self.ml_model_path = Path(ml_model_path) if ml_model_path else None
        self.model_engine = "hybrid-context-behavioral-v1"
        self._ml_bundle: dict[str, Any] | None = None
        self.reload_model()

    def reload_model(self) -> bool:
        if self.ml_model_path and self.ml_model_path.exists():
            try:
                import joblib  # type: ignore

                bundle = joblib.load(self.ml_model_path)
                if isinstance(bundle, dict) and "rf_model" in bundle and "iforest_model" in bundle:
                    # Tối ưu suy luận 1-mẫu thời gian thực: tắt overhead threadpool joblib (n_jobs=1)
                    if hasattr(bundle["rf_model"], "n_jobs"):
                        bundle["rf_model"].n_jobs = 1
                    if hasattr(bundle["iforest_model"], "n_jobs"):
                        bundle["iforest_model"].n_jobs = 1
                    self._ml_bundle = bundle
                    self.model_engine = "ml-ensemble-iforest-rf"
                    return True
            except Exception:
                self._ml_bundle = None
        self._ml_bundle = None
        self.model_engine = "hybrid-context-behavioral-v1"
        return False

    def evaluate(
        self,
        *,
        features: dict[str, float | int],
        role: str,
        path: str,
        resource_ctx: dict[str, Any] | None = None,
    ) -> DetectionResult:
        if path in {"/api/v1/auth/login", "/api/v1/auth/me", "/api/v1/auth/logout"}:
            return DetectionResult(
                risk_score=4.0,
                predicted_class="NORMAL",
                reasons=["Yêu cầu xác thực / thông tin phiên thông thường"],
                model_engine=self.model_engine,
            )

        if path in {"/api/v1/auth/register", "/api/v1/auth/change-password"}:
            suspicious_fields = int(features.get("suspicious_body_field_count", 0))
            if suspicious_fields > 0:
                return DetectionResult(
                    risk_score=92.0,
                    predicted_class="BOPLA_MASS_ASSIGNMENT",
                    reasons=[
                        f"Phát hiện chèn {suspicious_fields} trường đặc quyền/nhạy cảm (role, is_active, department_id…) tại {path}",
                        "Nghi ngờ tấn công Mass Assignment / leo thang đặc quyền khi đăng ký hoặc cập nhật tài khoản (OWASP API3:2023)",
                    ],
                    model_engine=self.model_engine,
                )
            return DetectionResult(
                risk_score=6.0,
                predicted_class="NORMAL",
                reasons=["Yêu cầu quản lý tài khoản hợp lệ, không phát hiện trường nhạy cảm bất thường"],
                model_engine=self.model_engine,
            )

        if path == "/api/v1/patients/me" and int(features.get("http_method_write", 0)) == 1:
            suspicious_fields = int(features.get("suspicious_body_field_count", 0))
            if suspicious_fields > 0:
                return DetectionResult(
                    risk_score=93.0,
                    predicted_class="BOPLA_MASS_ASSIGNMENT",
                    reasons=[
                        f"Phát hiện chèn {suspicious_fields} trường đặc quyền/nhạy cảm (role, department_id, user_id, patient_code…) khi cập nhật hồ sơ cá nhân",
                        "Nghi ngờ tấn công BOPLA / Mass Assignment từ tài khoản Bệnh nhân (OWASP API3:2023)",
                    ],
                    model_engine=self.model_engine,
                )
            if role == "PATIENT" and int(features.get("role_endpoint_mismatch", 0)) == 0:
                return DetectionResult(
                    risk_score=7.0,
                    predicted_class="NORMAL",
                    reasons=["Bệnh nhân tự cập nhật thông tin hành chính / khai báo dị ứng đúng whitelist"],
                    model_engine=self.model_engine,
                )

        # Các thao tác nghiệp vụ bệnh viện hợp lệ (Quản trị ADMIN, Lịch khám/Triage, Xét nghiệm, Chốt bệnh án)
        # Chỉ miễn False Positive khi KHÔNG có bất kỳ tín hiệu BOLA/BFLA/BOPLA nào
        has_direct_violation = (
            int(features.get("role_endpoint_mismatch", 0)) > 0
            or int(features.get("owner_mismatch", 0)) > 0
            or int(features.get("suspicious_body_field_count", 0)) > 0
        )
        if not has_direct_violation:
            if path in {"/api/v1/departments", "/api/v1/doctors"}:
                return DetectionResult(
                    risk_score=4.0,
                    predicted_class="NORMAL",
                    reasons=["Tra cứu danh mục khoa phòng / bác sĩ hợp lệ"],
                    model_engine=self.model_engine,
                )
            if path.startswith("/api/v1/admin/") and role == "ADMIN":
                return DetectionResult(
                    risk_score=8.0,
                    predicted_class="NORMAL",
                    reasons=["Thao tác quản trị bệnh viện hợp lệ bởi tài khoản ADMIN"],
                    model_engine=self.model_engine,
                )
            if path == "/api/v1/appointments" or path.startswith("/api/v1/appointments/"):
                return DetectionResult(
                    risk_score=8.0,
                    predicted_class="NORMAL",
                    reasons=["Thao tác quy trình lịch khám / sàng lọc Triage đúng thẩm quyền"],
                    model_engine=self.model_engine,
                )
            if path == "/api/v1/lab-results" and int(features.get("http_method_write", 0)) == 1 and role in {"DOCTOR", "NURSE", "ADMIN"}:
                return DetectionResult(
                    risk_score=9.0,
                    predicted_class="NORMAL",
                    reasons=["Nhập phiếu kết quả xét nghiệm cận lâm sàng đúng thẩm quyền"],
                    model_engine=self.model_engine,
                )
            if path.startswith("/api/v1/records/") and path.endswith("/finalize") and role in {"DOCTOR", "ADMIN"}:
                return DetectionResult(
                    risk_score=9.0,
                    predicted_class="NORMAL",
                    reasons=["Chốt hồ sơ bệnh án (FINALIZED) đúng thẩm quyền bác sĩ / quản trị"],
                    model_engine=self.model_engine,
                )
            if (
                path.startswith("/api/v1/patients/")
                and path.endswith("/chart")
                and int(features.get("unassigned_patient_access", 0)) == 0
                and int(features.get("cross_department_access", 0)) == 0
            ):
                return DetectionResult(
                    risk_score=7.0,
                    predicted_class="NORMAL",
                    reasons=["Truy cập trang hồ sơ bệnh nhân toàn diện đúng thẩm quyền & phân công"],
                    model_engine=self.model_engine,
                )
            if (
                path.startswith("/api/v1/patients/")
                and path.endswith("/cdss")
                and role in {"DOCTOR", "NURSE", "ADMIN"}
                and int(features.get("unassigned_patient_access", 0)) == 0
                and int(features.get("cross_department_access", 0)) == 0
            ):
                return DetectionResult(
                    risk_score=8.0,
                    predicted_class="NORMAL",
                    reasons=["Chạy trợ lý hỗ trợ quyết định lâm sàng (CDSS) đúng thẩm quyền & phân công"],
                    model_engine=self.model_engine,
                )

        baseline = self._evaluate_context_baseline(features=features, role=role, path=path, resource_ctx=resource_ctx)
        if self._ml_bundle is None:
            return baseline

        return self._evaluate_ml_ensemble(
            features=features,
            role=role,
            path=path,
            resource_ctx=resource_ctx,
            baseline=baseline,
        )

    def _evaluate_ml_ensemble(
        self,
        *,
        features: dict[str, float | int],
        role: str,
        path: str,
        resource_ctx: dict[str, Any] | None,
        baseline: DetectionResult,
    ) -> DetectionResult:
        import numpy as np

        bundle = self._ml_bundle
        assert bundle is not None

        feature_names: list[str] = bundle["feature_names"]
        classes: list[str] = bundle["classes"]
        rf_model = bundle["rf_model"]
        rf_order: list[int] = bundle["rf_class_order"]
        iforest = bundle["iforest_model"]
        if_low_q = float(bundle["iforest_low_q"])
        if_high_q = float(bundle["iforest_high_q"])
        normal_mean = np.asarray(bundle["normal_mean"], dtype=np.float64)
        normal_std = np.asarray(bundle["normal_std"], dtype=np.float64)
        feat_imp: dict[str, float] = bundle.get("feature_importances", {})

        vec = np.array([[float(features.get(name, 0.0)) for name in feature_names]], dtype=np.float64)

        # 1. Supervised Random Forest probability vector
        rf_proba_raw = rf_model.predict_proba(vec)[0]
        rf_proba = np.array([float(rf_proba_raw[idx]) for idx in rf_order], dtype=np.float64)
        class_probs = {cls: round(float(prob), 4) for cls, prob in zip(classes, rf_proba)}

        normal_idx = classes.index("NORMAL")
        normal_prob = float(rf_proba[normal_idx])
        rf_attack_prob = 1.0 - normal_prob
        rf_top_idx = int(np.argmax(rf_proba))
        rf_pred_class = classes[rf_top_idx]
        rf_top_conf = float(rf_proba[rf_top_idx])

        # 2. Unsupervised Isolation Forest calibrated anomaly score [0, 100]
        raw_if = float(iforest.decision_function(vec)[0])
        if_norm = (if_high_q - raw_if) / max(1e-6, (if_high_q - if_low_q))
        if_anomaly_score = round(float(np.clip(if_norm * 100.0, 0.0, 100.0)), 1)

        # 3. Hợp nhất điểm rủi ro ML (80% Random Forest + 20% Isolation Forest)
        ml_risk = round(min(99.0, max(4.0, rf_attack_prob * 80.0 + if_anomaly_score * 0.20)), 1)
        predicted_class = rf_pred_class

        # Tầng bảo vệ ngữ cảnh lâm sàng & phát hiện Zero-Day (Isolation Forest)
        final_risk = ml_risk
        is_fast_seq_scrape = (
            int(features.get("unique_resource_ids_60s", 0)) >= 6
            and float(features.get("sequential_id_ratio_60s", 0.0)) >= 0.7
            and float(features.get("avg_inter_request_ms_60s", 5000.0)) < 500.0
        )
        is_fuzz_or_burst = int(features.get("req_count_60s", 0)) >= 8 and (
            float(features.get("error_4xx_ratio_60s", 0.0)) >= 0.45
            or float(features.get("avg_inter_request_ms_60s", 5000.0)) < 350.0
        )

        if baseline.predicted_class != "NORMAL" and baseline.risk_score >= 75.0:
            if predicted_class == "NORMAL":
                predicted_class = baseline.predicted_class
            final_risk = round(min(99.0, max(ml_risk, 0.55 * ml_risk + 0.45 * baseline.risk_score)), 1)
        elif (predicted_class == "NORMAL" or rf_top_conf < 0.65) and if_anomaly_score >= 78.0 and (
            is_fast_seq_scrape or is_fuzz_or_burst
        ):
            # Out-of-distribution Zero-Day escalation: RF chưa chắc chắn nhãn (hoặc đoán NORMAL)
            # nhưng Isolation Forest phát hiện lệch chuẩn mạnh kèm mẫu cào tuần tự / fuzzing tốc độ script
            predicted_class = "ANOMALY_ZERO_DAY"
            final_risk = round(min(96.0, max(78.0, if_anomaly_score)), 1)
        elif predicted_class != "NORMAL":
            if rf_attack_prob >= 0.75:
                final_risk = round(min(99.0, max(ml_risk, rf_attack_prob * 96.0)), 1)
            if resource_ctx and resource_ctx.get("sensitivity_level") == "RESTRICTED":
                final_risk = round(min(99.0, final_risk + 6.0), 1)

        # 4. Explainable AI: tính đóng góp cục bộ |z-score| * feature_importance
        z_scores = (vec[0] - normal_mean) / normal_std
        contrib_list: list[tuple[float, str, float]] = []
        for idx, fname in enumerate(feature_names):
            val = float(vec[0][idx])
            z = float(z_scores[idx])
            imp = float(feat_imp.get(fname, 0.01))
            # Chỉ giải thích đặc trưng thực sự lệch theo hướng rủi ro (ví dụ avg_inter_request_ms thấp hơn bình thường, các cờ khác cao hơn)
            if fname == "avg_inter_request_ms_60s":
                if val < 800.0 and int(features.get("req_count_60s", 0)) >= 3:
                    contrib_list.append((abs(z) * imp * 1.5, fname, val))
            elif fname in FEATURE_VI_LABELS and val > 0 and z > 0.35:
                contrib_list.append((z * imp, fname, val))

        contrib_list.sort(key=lambda item: item[0], reverse=True)
        reasons: list[str] = [
            f"AI Ensemble ({predicted_class}): Random Forest {rf_top_conf * 100:.1f}% · Isolation Forest bất thường {if_anomaly_score:.1f}/100"
        ]
        for _, fname, val in contrib_list[:3]:
            label = FEATURE_VI_LABELS.get(fname, fname)
            val_fmt = f"{int(val)}" if float(val).is_integer() else f"{val:.2f}"
            reasons.append(f"{label} ({fname}={val_fmt})")

        if predicted_class == "NORMAL" and len(reasons) == 1:
            reasons.append("Hành vi truy cập khớp phân bố bình thường của vai trò và khoa công tác")

        return DetectionResult(
            risk_score=final_risk,
            predicted_class=predicted_class,
            reasons=reasons[:4],
            model_engine=self.model_engine,
            ml_details={
                "rf_probabilities": class_probs,
                "rf_attack_probability": round(rf_attack_prob, 4),
                "iforest_anomaly_score": if_anomaly_score,
            },
        )

    def _evaluate_context_baseline(
        self,
        *,
        features: dict[str, float | int],
        role: str,
        path: str,
        resource_ctx: dict[str, Any] | None = None,
    ) -> DetectionResult:
        reasons: list[str] = []
        class_scores: dict[str, float] = {
            "BOLA_IDOR": 0.0,
            "BFLA": 0.0,
            "BOPLA_MASS_ASSIGNMENT": 0.0,
            "INSIDER_ABUSE": 0.0,
        }

        if features["owner_mismatch"] == 1:
            class_scores["BOLA_IDOR"] += 78.0
            reasons.append("Truy cập hồ sơ không thuộc quyền sở hữu của bệnh nhân (+78)")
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

        if features["role_endpoint_mismatch"] == 1:
            base_bfla = 84.0 if path.startswith("/api/v1/admin/") else 76.0
            class_scores["BFLA"] += base_bfla
            reasons.append(f"Vai trò {role} gọi chức năng vượt thẩm quyền tại {path} (+{base_bfla:.0f})")
            if features["error_4xx_ratio_60s"] >= 0.3:
                class_scores["BFLA"] += 12.0
                reasons.append("Lặp lại hành vi dò chức năng bị từ chối 4xx trong 60s (+12)")

        susp_fields = int(features["suspicious_body_field_count"])
        if susp_fields > 0:
            bopla_score = min(96.0, 68.0 + susp_fields * 12.0)
            class_scores["BOPLA_MASS_ASSIGNMENT"] += bopla_score
            reasons.append(f"Chèn {susp_fields} trường nhạy cảm/đặc quyền trong JSON body (+{bopla_score:.0f})")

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
            model_engine="hybrid-context-behavioral-v1",
        )
