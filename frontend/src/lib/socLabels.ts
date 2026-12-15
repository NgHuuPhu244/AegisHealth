export interface FeatureMeta {
  key: string;
  label: string;
  group: "static" | "window";
  format: (value: number) => string;
  isRisky?: (value: number) => boolean;
}

const ROLE_LABELS: Record<number, string> = {
  0: "Ẩn danh (ANON)",
  1: "Bệnh nhân (PATIENT)",
  2: "Điều dưỡng (NURSE)",
  3: "Bác sĩ (DOCTOR)",
  4: "Quản trị (ADMIN)",
};

const boolFmt = (v: number) => (v > 0 ? "Có" : "Không");
const pctFmt = (v: number) => `${(v * 100).toFixed(0)}%`;
const intFmt = (v: number) => `${Math.round(v)}`;

export const FEATURE_META_LIST: FeatureMeta[] = [
  // Nhóm A — 10 đặc trưng ngữ cảnh phân quyền tĩnh
  {
    key: "role_code",
    label: "Vai trò tài khoản",
    group: "static",
    format: (v) => ROLE_LABELS[Math.round(v)] ?? `Mã ${v}`,
  },
  {
    key: "http_method_write",
    label: "Thao tác ghi / sửa (POST/PATCH/DELETE)",
    group: "static",
    format: boolFmt,
  },
  {
    key: "is_sensitive_endpoint",
    label: "Endpoint chứa dữ liệu y tế nhạy cảm",
    group: "static",
    format: boolFmt,
  },
  {
    key: "is_admin_or_privileged_endpoint",
    label: "Endpoint đặc quyền (Admin / Kê đơn / Sửa)",
    group: "static",
    format: boolFmt,
  },
  {
    key: "role_endpoint_mismatch",
    label: "Lệch vai trò – chức năng (tín hiệu BFLA)",
    group: "static",
    format: boolFmt,
    isRisky: (v) => v > 0,
  },
  {
    key: "owner_mismatch",
    label: "Truy cập sai chủ sở hữu hồ sơ (tín hiệu BOLA)",
    group: "static",
    format: boolFmt,
    isRisky: (v) => v > 0,
  },
  {
    key: "unassigned_patient_access",
    label: "Truy cập bệnh nhân ngoài danh sách phụ trách",
    group: "static",
    format: boolFmt,
    isRisky: (v) => v > 0,
  },
  {
    key: "cross_department_access",
    label: "Truy cập chéo khoa lâm sàng",
    group: "static",
    format: boolFmt,
    isRisky: (v) => v > 0,
  },
  {
    key: "off_shift_access",
    label: "Truy cập ngoài khung giờ trực thực tế",
    group: "static",
    format: boolFmt,
    isRisky: (v) => v > 0,
  },
  {
    key: "suspicious_body_field_count",
    label: "Số trường nhạy cảm chèn vào JSON (BOPLA)",
    group: "static",
    format: (v) => `${Math.round(v)} trường`,
    isRisky: (v) => v > 0,
  },
  // Nhóm B — 8 đặc trưng hành vi cửa sổ trượt 60 giây
  {
    key: "req_count_60s",
    label: "Tổng số request trong 60 giây",
    group: "window",
    format: (v) => `${Math.round(v)} lượt`,
    isRisky: (v) => v >= 10,
  },
  {
    key: "unique_resource_ids_60s",
    label: "Số mã hồ sơ khác nhau đã truy vấn (60s)",
    group: "window",
    format: (v) => `${Math.round(v)} hồ sơ`,
    isRisky: (v) => v >= 5,
  },
  {
    key: "sequential_id_ratio_60s",
    label: "Tỷ lệ quét ID tuần tự liên tiếp",
    group: "window",
    format: pctFmt,
    isRisky: (v) => v >= 0.5,
  },
  {
    key: "owner_mismatch_ratio_60s",
    label: "Tỷ lệ sai chủ sở hữu trong 60s",
    group: "window",
    format: pctFmt,
    isRisky: (v) => v > 0,
  },
  {
    key: "cross_dept_ratio_60s",
    label: "Tỷ lệ truy cập chéo khoa trong 60s",
    group: "window",
    format: pctFmt,
    isRisky: (v) => v >= 0.4,
  },
  {
    key: "unassigned_ratio_60s",
    label: "Tỷ lệ truy cập ngoài phụ trách (60s)",
    group: "window",
    format: pctFmt,
    isRisky: (v) => v >= 0.4,
  },
  {
    key: "error_4xx_ratio_60s",
    label: "Tỷ lệ phản hồi lỗi 4xx trong 60s",
    group: "window",
    format: pctFmt,
    isRisky: (v) => v >= 0.4,
  },
  {
    key: "avg_inter_request_ms_60s",
    label: "Khoảng nghỉ trung bình giữa 2 request",
    group: "window",
    format: (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} giây` : `${intFmt(v)} ms`),
    isRisky: (v) => v < 250,
  },
];

export interface OwaspClassMeta {
  code: string;
  shortName: string;
  description: string;
}

export const OWASP_CLASS_MAP: Record<string, OwaspClassMeta> = {
  NORMAL: {
    code: "NORMAL",
    shortName: "Lưu lượng hợp lệ",
    description: "Hành vi khớp vai trò, phạm vi phân công và nhịp sử dụng thông thường.",
  },
  BOLA_IDOR: {
    code: "OWASP API1:2023",
    shortName: "Truy cập trái phép đối tượng (BOLA / IDOR)",
    description: "Cố đọc hoặc sửa hồ sơ thuộc bệnh nhân khác bằng JWT hợp lệ.",
  },
  JWT_TAMPERING: {
    code: "OWASP API2:2023",
    shortName: "Giả mạo chữ ký JWT / alg:none",
    description: "Token bị chỉnh sửa chữ ký hoặc thuật toán để leo thang vai trò.",
  },
  BRUTE_FORCE_LOGIN: {
    code: "OWASP API2:2023",
    shortName: "Dò mật khẩu đăng nhập (Brute-Force)",
    description: "Vượt ngưỡng số lần đăng nhập thất bại liên tiếp trong cửa sổ 60s.",
  },
  BOPLA_MASS_ASSIGNMENT: {
    code: "OWASP API3:2023",
    shortName: "Chèn trường nhạy cảm (BOPLA / Mass Assignment)",
    description: "Cố ghi đè thuộc tính bảo vệ như role, department_id, status trong JSON.",
  },
  BFLA: {
    code: "OWASP API5:2023",
    shortName: "Leo thang chức năng (BFLA)",
    description: "Gọi trực tiếp endpoint đặc quyền của Bác sĩ hoặc Quản trị viên.",
  },
  INSIDER_ABUSE: {
    code: "HIPAA-ABAC",
    shortName: "Nội gián lạm dụng quyền hợp lệ",
    description: "Tài khoản y tế hợp lệ nhưng truy cập chéo khoa, ngoài phụ trách hoặc ngoài ca trực.",
  },
  ANOMALY_ZERO_DAY: {
    code: "ZERO-DAY",
    shortName: "Bất thường hành vi chưa từng gặp",
    description: "Isolation Forest phát hiện mẫu cào dữ liệu / fuzzing tốc độ cao bất thường.",
  },
  OVERSIZED_PAYLOAD: {
    code: "OWASP API4:2023",
    shortName: "Payload vượt giới hạn dung lượng",
    description: "Kích thước HTTP body vượt trần 1 MB cho phép tại Reverse Proxy.",
  },
  BLOCKED_IP: {
    code: "SOC-ISOLATION",
    shortName: "IP đang bị cô lập",
    description: "Địa chỉ IP nguồn đã bị quản trị SOC đưa vào danh sách chặn.",
  },
  REVOKED_SESSION: {
    code: "SOC-REVOKED",
    shortName: "Phiên JWT đã bị thu hồi",
    description: "Token đã bị thu hồi trước đó nên không còn hiệu lực truy cập.",
  },
};

export interface ParsedVitalItem {
  label: string;
  value: string;
  unit?: string;
  tone?: "normal" | "warn" | "danger";
  statusLabel?: string;
}

/** Tách chuỗi chỉ số sinh hiệu (vd "HA 138/86 mmHg | Mạch 76 l/p | SpO2 98%") thành các thẻ lâm sàng kèm cờ cảnh báo y khoa. */
export function parseVitalsSummary(raw: string): ParsedVitalItem[] {
  if (!raw || !raw.trim()) return [];
  const parts = raw
    .split(/[|;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (parts.length <= 1) {
    return [{ label: "Chỉ số sinh hiệu", value: raw.trim() }];
  }

  return parts.map((segment) => {
    const clean = segment.replace(/^[-•]\s*/, "");
    const bp = clean.match(/^(?:HA|Huyết áp)[:\s]+(\d{2,3})\/(\d{2,3})\s*(.*)$/i);
    if (bp) {
      const sys = Number(bp[1]);
      const dia = Number(bp[2]);
      let tone: ParsedVitalItem["tone"] = "normal";
      let statusLabel: string | undefined;
      if (sys >= 140 || dia >= 90) {
        tone = "danger";
        statusLabel = "Tăng HA";
      } else if (sys >= 130 || dia >= 85) {
        tone = "warn";
        statusLabel = "Tiền tăng HA";
      } else if (sys < 90 || dia < 60) {
        tone = "warn";
        statusLabel = "Hạ HA";
      }
      return { label: "Huyết áp", value: `${bp[1]}/${bp[2]}`, unit: bp[3] || "mmHg", tone, statusLabel };
    }

    const hr = clean.match(/^(?:Mạch|Nhịp tim|HR)[:\s]+([\d.]+)\s*(.*)$/i);
    if (hr) {
      const n = Number(hr[1]);
      let tone: ParsedVitalItem["tone"] = "normal";
      let statusLabel: string | undefined;
      if (n > 110 || n < 50) {
        tone = "danger";
        statusLabel = n > 110 ? "Nhịp nhanh" : "Nhịp chậm";
      } else if (n > 100 || n < 60) {
        tone = "warn";
        statusLabel = n > 100 ? "Hơi nhanh" : "Hơi chậm";
      }
      return { label: "Nhịp tim", value: hr[1], unit: hr[2] || "l/p", tone, statusLabel };
    }

    const spo2 = clean.match(/^(?:SpO2|SpO₂)[:\s]+([\d.]+)%?\s*(.*)$/i);
    if (spo2) {
      const n = Number(spo2[1]);
      let tone: ParsedVitalItem["tone"] = "normal";
      let statusLabel: string | undefined;
      if (n < 92) {
        tone = "danger";
        statusLabel = "Thiếu oxy";
      } else if (n < 95) {
        tone = "warn";
        statusLabel = "Oxy giảm nhẹ";
      }
      return { label: "SpO₂", value: `${spo2[1]}%`, unit: spo2[2] || undefined, tone, statusLabel };
    }

    const temp = clean.match(/^(?:Nhiệt(?:\s*độ)?|Thân nhiệt|T)[:\s]+([\d.]+)\s*(.*)$/i);
    if (temp) {
      const n = Number(temp[1]);
      let tone: ParsedVitalItem["tone"] = "normal";
      let statusLabel: string | undefined;
      if (n >= 38.5) {
        tone = "danger";
        statusLabel = "Sốt cao";
      } else if (n >= 37.6) {
        tone = "warn";
        statusLabel = "Sốt nhẹ";
      }
      return { label: "Thân nhiệt", value: temp[1], unit: temp[2] || "°C", tone, statusLabel };
    }

    const resp = clean.match(/^(?:Nhịp thở|RR)[:\s]+([\d.]+)\s*(.*)$/i);
    if (resp) return { label: "Nhịp thở", value: resp[1], unit: resp[2] || "l/p", tone: "normal" };

    const bmi = clean.match(/^BMI[:\s]+([\d.]+)\s*(.*)$/i);
    if (bmi) {
      const n = Number(bmi[1]);
      let tone: ParsedVitalItem["tone"] = "normal";
      let statusLabel: string | undefined;
      if (n >= 25) {
        tone = "danger";
        statusLabel = "Béo phì";
      } else if (n >= 23) {
        tone = "warn";
        statusLabel = "Thừa cân";
      } else if (n < 18.5) {
        tone = "warn";
        statusLabel = "Thiếu cân";
      }
      return { label: "BMI", value: bmi[1], unit: bmi[2] || "kg/m²", tone, statusLabel };
    }

    const colonIdx = clean.indexOf(":");
    if (colonIdx > 0 && colonIdx < 24) {
      return {
        label: clean.slice(0, colonIdx).trim(),
        value: clean.slice(colonIdx + 1).trim(),
      };
    }

    const firstSpace = clean.indexOf(" ");
    if (firstSpace > 0) {
      return {
        label: clean.slice(0, firstSpace).trim(),
        value: clean.slice(firstSpace + 1).trim(),
      };
    }
    return { label: "Chỉ số", value: clean };
  });
}

export interface LabRangeEvaluation {
  tone: "normal" | "warn" | "danger";
  label: string;
  /** Vị trí điểm đo trên thanh tham chiếu 0–100 (vùng an toàn ở khoảng 22–78%). */
  positionPct: number;
}

/** Tự động đánh giá nhanh kết quả xét nghiệm số so với khoảng tham chiếu (< X, > X, A–B). */
export function evaluateLabReference(resultValue: string, referenceRange: string): LabRangeEvaluation {
  const valMatch = resultValue.match(/(\d+(?:\.\d+)?)/);
  if (!valMatch) {
    return { tone: "normal", label: "Theo dõi", positionPct: 50 };
  }
  const value = Number(valMatch[1]);

  // Khoảng A–B hoặc A-B
  const rangeMatch = referenceRange.match(/(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)/);
  if (rangeMatch) {
    const low = Number(rangeMatch[1]);
    const high = Number(rangeMatch[2]);
    if (high > low) {
      if (value < low) {
        const pct = Math.max(6, Math.min(20, 22 - ((low - value) / (high - low)) * 18));
        return { tone: "warn", label: "Thấp hơn ngưỡng", positionPct: Math.round(pct) };
      }
      if (value > high) {
        const excess = (value - high) / (high - low);
        const pct = Math.min(96, Math.max(82, 78 + excess * 18));
        return {
          tone: excess > 0.35 ? "danger" : "warn",
          label: "Vượt ngưỡng",
          positionPct: Math.round(pct),
        };
      }
      const pct = 24 + ((value - low) / (high - low)) * 52;
      return { tone: "normal", label: "Trong ngưỡng", positionPct: Math.round(pct) };
    }
  }

  // Ngưỡng trên < X
  const ltMatch = referenceRange.match(/<\s*(\d+(?:\.\d+)?)/);
  if (ltMatch) {
    const upper = Number(ltMatch[1]);
    if (upper > 0) {
      if (value <= upper) {
        const pct = Math.max(15, Math.min(72, (value / upper) * 70));
        return { tone: "normal", label: "Trong ngưỡng", positionPct: Math.round(pct) };
      }
      const ratio = value / upper;
      const pct = Math.min(96, Math.max(80, 74 + (ratio - 1) * 28));
      return {
        tone: ratio >= 1.5 ? "danger" : "warn",
        label: "Vượt ngưỡng",
        positionPct: Math.round(pct),
      };
    }
  }

  // Ngưỡng dưới > X
  const gtMatch = referenceRange.match(/>\s*(\d+(?:\.\d+)?)/);
  if (gtMatch) {
    const lower = Number(gtMatch[1]);
    if (lower > 0) {
      if (value >= lower) {
        return { tone: "normal", label: "Đạt chuẩn", positionPct: 68 };
      }
      return { tone: "warn", label: "Thấp hơn chuẩn", positionPct: 22 };
    }
  }

  return { tone: "normal", label: "Theo dõi", positionPct: 50 };
}
