export interface Icd10Entry {
  code: string;
  name: string;
  specialty: string;
  keywords: string;
}

export const ICD10_CATALOG: Icd10Entry[] = [
  // Tim mạch
  { code: "I10", name: "Tăng huyết áp vô căn (nguyên phát)", specialty: "Tim mạch", keywords: "huyet ap cao tang ha tim mach" },
  { code: "I20.9", name: "Cơn đau thắt ngực, không đặc hiệu", specialty: "Tim mạch", keywords: "dau nguc thieu mau co tim mach vanh" },
  { code: "I48", name: "Rung nhĩ và cuồng nhĩ", specialty: "Tim mạch", keywords: "loan nhip tim rung nhi hoi hop" },
  { code: "I50.9", name: "Suy tim, không đặc hiệu", specialty: "Tim mạch", keywords: "suy tim kho tho phu chan" },
  { code: "E78.5", name: "Rối loạn chuyển hóa lipoprotein (Rối loạn lipid máu)", specialty: "Tim mạch", keywords: "mo mau cholesterol ldl triglyceride" },
  // Nội tiết
  { code: "E11.9", name: "Đái tháo đường type 2 không có biến chứng", specialty: "Nội tiết", keywords: "tieu duong dai thao duong duong huyet hba1c" },
  { code: "E05.9", name: "Nhiễm độc giáp (Cường giáp)", specialty: "Nội tiết", keywords: "tuyen giap cuong giap basedow" },
  // Hô hấp & Nhi khoa
  { code: "J00", name: "Viêm mũi họng cấp (Cảm lạnh thông thường)", specialty: "Hô hấp / Nhi", keywords: "cam cum so mui dau hong ho" },
  { code: "J06.9", name: "Nhiễm khuẩn đường hô hấp trên cấp tính", specialty: "Hô hấp / Nhi", keywords: "viem hong viem thanh quan ho sot" },
  { code: "J18.9", name: "Viêm phổi, không đặc hiệu", specialty: "Hô hấp / Nhi", keywords: "viem phoi kho tho ran am sot cao" },
  { code: "J20.9", name: "Viêm phế quản cấp tính", specialty: "Hô hấp / Nhi", keywords: "viem phe quan ho dom kho khe" },
  { code: "J45.9", name: "Hen phế quản, không đặc hiệu", specialty: "Hô hấp / Nhi", keywords: "hen suyen kho khe kho tho co that" },
  // Tiêu hóa
  { code: "K21.9", name: "Bệnh trào ngược dạ dày - thực quản (GERD)", specialty: "Tiêu hóa", keywords: "trao nguoc o chua nong rat da day" },
  { code: "K29.7", name: "Viêm dạ dày, không đặc hiệu", specialty: "Tiêu hóa", keywords: "dau da day thuong vi viem loet" },
  { code: "A09", name: "Tiêu chảy và viêm dạ dày ruột nghi nhiễm khuẩn", specialty: "Tiêu hóa / Nhi", keywords: "tieu chay dau bung non oi roi loan tieu hoa" },
  // Tâm thần & Thần kinh
  { code: "F32.1", name: "Giai đoạn trầm cảm mức độ trung bình", specialty: "Tâm thần", keywords: "tram cam buon ba mat ngu stress" },
  { code: "F41.1", name: "Rối loạn lo âu lan tỏa", specialty: "Tâm thần", keywords: "lo au cang thang hoi hop mat ngu" },
  { code: "G43.9", name: "Đau nửa đầu (Migraine)", specialty: "Thần kinh", keywords: "dau dau chong mat migraine" },
  { code: "G47.0", name: "Rối loạn giấc ngủ (Mất ngủ)", specialty: "Tâm thần", keywords: "mat ngu kho ngu giac ngu" },
  // Cơ xương khớp / Tiết niệu / Tổng quát
  { code: "M54.5", name: "Đau thắt lưng", specialty: "Cơ xương khớp", keywords: "dau lung cot song thoat vi" },
  { code: "N39.0", name: "Nhiễm khuẩn đường tiết niệu", specialty: "Tiết niệu", keywords: "tieu buot tieu rat nhiem trung tieu" },
  { code: "R50.9", name: "Sốt không rõ nguyên nhân", specialty: "Tổng quát", keywords: "sot cao on lanh met moi" },
  { code: "Z00.0", name: "Khám sức khỏe tổng quát định kỳ", specialty: "Tổng quát", keywords: "kham tong quat dinh ky kiem tra suc khoe" },
];

export interface MedicationCatalogItem {
  name: string;
  category: string;
  route: string;
  defaultDose: string;
  defaultFrequency: string;
  defaultTiming: string;
  defaultDays: number;
}

export const MEDICATION_CATALOG: MedicationCatalogItem[] = [
  { name: "Amlodipine 5mg", category: "Hạ áp (Chẹn kênh Ca)", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Sáng (1 lần/ngày)", defaultTiming: "Sau ăn sáng", defaultDays: 30 },
  { name: "Losartan 50mg", category: "Hạ áp (ARB)", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Sáng (1 lần/ngày)", defaultTiming: "Sau ăn sáng", defaultDays: 30 },
  { name: "Bisoprolol 2.5mg", category: "Tim mạch (Chẹn beta)", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Sáng (1 lần/ngày)", defaultTiming: "Sau ăn sáng", defaultDays: 30 },
  { name: "Atorvastatin 20mg", category: "Hạ mỡ máu (Statin)", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Tối (1 lần/ngày)", defaultTiming: "Trước khi ngủ", defaultDays: 30 },
  { name: "Aspirin 81mg", category: "Chống kết tập tiểu cầu", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Sáng (1 lần/ngày)", defaultTiming: "Ngay sau ăn", defaultDays: 30 },
  { name: "Metformin 500mg", category: "Đái tháo đường", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Sáng – Tối (2 lần/ngày)", defaultTiming: "Trong hoặc ngay sau ăn", defaultDays: 30 },
  { name: "Paracetamol 500mg", category: "Hạ sốt – Giảm đau", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Cách mỗi 6 giờ khi sốt ≥ 38.5°C", defaultTiming: "Sau ăn (tối đa 4g/ngày)", defaultDays: 5 },
  { name: "Amoxicillin / Clavulanate 875/125mg", category: "Kháng sinh phổ rộng", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Sáng – Tối (2 lần/ngày)", defaultTiming: "Ngay đầu bữa ăn", defaultDays: 7 },
  { name: "Azithromycin 500mg", category: "Kháng sinh Macrolid", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Sáng (1 lần/ngày)", defaultTiming: "Trước ăn 1 giờ hoặc sau ăn 2 giờ", defaultDays: 3 },
  { name: "Omeprazole 20mg", category: "Dạ dày (PPI)", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Sáng (1 lần/ngày)", defaultTiming: "Trước ăn sáng 30 phút", defaultDays: 14 },
  { name: "Salbutamol 100mcg (Xịt định liều)", category: "Giãn phế quản", route: "Xịt / Hít", defaultDose: "1–2 nhát xịt/lần", defaultFrequency: "Khi khó thở / khò khè", defaultTiming: "Súc miệng sau khi xịt", defaultDays: 30 },
  { name: "Cetirizine 10mg", category: "Kháng Histamin dị ứng", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Tối (1 lần/ngày)", defaultTiming: "Sau ăn tối", defaultDays: 7 },
  { name: "Sertraline 50mg", category: "Tâm thần (SSRI)", route: "Uống", defaultDose: "1 viên/lần", defaultFrequency: "Sáng (1 lần/ngày)", defaultTiming: "Sau ăn sáng", defaultDays: 14 },
];

export interface StructuredVitals {
  systolic: string;
  diastolic: string;
  heartRate: string;
  spo2: string;
  temp: string;
  respRate: string;
  weightKg: string;
  heightCm: string;
}

export const DEFAULT_VITALS_FORM: StructuredVitals = {
  systolic: "120",
  diastolic: "80",
  heartRate: "72",
  spo2: "99",
  temp: "36.7",
  respRate: "18",
  weightKg: "",
  heightCm: "",
};

export interface VitalAlertBadge {
  tone: "normal" | "warn" | "danger";
  label: string;
}

export function normalizeVietnamese(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
}

export function calculateAgeFromDob(dob: string | null | undefined): number | null {
  if (!dob) return null;
  const m = dob.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const now = new Date();
  let age = now.getFullYear() - year;
  if (now.getMonth() < month || (now.getMonth() === month && now.getDate() < day)) {
    age -= 1;
  }
  return age >= 0 && age <= 130 ? age : null;
}

export function computeBmi(weightKg: string, heightCm: string): { value: number; badge: VitalAlertBadge } | null {
  const w = Number(weightKg);
  const h = Number(heightCm);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h < 40 || h > 250) return null;
  const hm = h / 100;
  const bmi = Math.round((w / (hm * hm)) * 10) / 10;
  if (bmi < 18.5) return { value: bmi, badge: { tone: "warn", label: "Thiếu cân" } };
  if (bmi < 23) return { value: bmi, badge: { tone: "normal", label: "Bình thường" } };
  if (bmi < 25) return { value: bmi, badge: { tone: "warn", label: "Thừa cân" } };
  return { value: bmi, badge: { tone: "danger", label: "Béo phì" } };
}

export function evaluateBpStatus(systolicStr: string, diastolicStr: string): VitalAlertBadge | null {
  const s = Number(systolicStr);
  const d = Number(diastolicStr);
  if (!Number.isFinite(s) || !Number.isFinite(d) || s <= 0 || d <= 0) return null;
  if (s >= 160 || d >= 100) return { tone: "danger", label: "Tăng HA độ 2+" };
  if (s >= 140 || d >= 90) return { tone: "danger", label: "Tăng HA" };
  if (s >= 130 || d >= 85) return { tone: "warn", label: "Tiền tăng HA" };
  if (s < 90 || d < 60) return { tone: "warn", label: "Hạ HA" };
  return { tone: "normal", label: "Bình thường" };
}

export function evaluateHrStatus(hrStr: string): VitalAlertBadge | null {
  const hr = Number(hrStr);
  if (!Number.isFinite(hr) || hr <= 0) return null;
  if (hr > 110 || hr < 50) return { tone: "danger", label: hr > 110 ? "Nhịp rất nhanh" : "Nhịp rất chậm" };
  if (hr > 100 || hr < 60) return { tone: "warn", label: hr > 100 ? "Nhịp nhanh" : "Nhịp chậm" };
  return { tone: "normal", label: "Ổn định" };
}

export function evaluateSpo2Status(spo2Str: string): VitalAlertBadge | null {
  const v = Number(spo2Str.replace("%", ""));
  if (!Number.isFinite(v) || v <= 0) return null;
  if (v < 92) return { tone: "danger", label: "Suy hô hấp" };
  if (v < 95) return { tone: "warn", label: "Giảm oxy nhẹ" };
  return { tone: "normal", label: "Tốt" };
}

export function evaluateTempStatus(tempStr: string): VitalAlertBadge | null {
  const t = Number(tempStr);
  if (!Number.isFinite(t) || t <= 0) return null;
  if (t >= 38.5) return { tone: "danger", label: "Sốt cao" };
  if (t >= 37.6) return { tone: "warn", label: "Sốt nhẹ" };
  if (t < 35.8) return { tone: "warn", label: "Hạ thân nhiệt" };
  return { tone: "normal", label: "Bình thường" };
}

export function serializeVitalsFromForm(v: StructuredVitals): string {
  const segments: string[] = [];
  if (v.systolic.trim() && v.diastolic.trim()) {
    segments.push(`HA ${v.systolic.trim()}/${v.diastolic.trim()} mmHg`);
  }
  if (v.heartRate.trim()) {
    segments.push(`Mạch ${v.heartRate.trim()} l/p`);
  }
  if (v.spo2.trim()) {
    const clean = v.spo2.trim().replace(/%$/, "");
    segments.push(`SpO2 ${clean}%`);
  }
  if (v.temp.trim()) {
    segments.push(`Nhiệt độ ${v.temp.trim()} °C`);
  }
  if (v.respRate.trim()) {
    segments.push(`Nhịp thở ${v.respRate.trim()} l/p`);
  }
  const bmi = computeBmi(v.weightKg, v.heightCm);
  if (bmi) {
    segments.push(`BMI ${bmi.value} (${v.weightKg.trim()}kg/${v.heightCm.trim()}cm)`);
  }
  return segments.join(" | ") || "HA 120/80 mmHg | Mạch 72 l/p | SpO2 99%";
}

export function parseVitalsToForm(raw: string): StructuredVitals {
  const result: StructuredVitals = {
    systolic: "",
    diastolic: "",
    heartRate: "",
    spo2: "",
    temp: "",
    respRate: "",
    weightKg: "",
    heightCm: "",
  };
  if (!raw) return result;
  const bp = raw.match(/(?:HA|Huyết áp)[:\s]+(\d{2,3})\s*\/\s*(\d{2,3})/i);
  if (bp) {
    result.systolic = bp[1];
    result.diastolic = bp[2];
  }
  const hr = raw.match(/(?:Mạch|Nhịp tim|HR)[:\s]+(\d{2,3})/i);
  if (hr) result.heartRate = hr[1];
  const spo2 = raw.match(/(?:SpO2|SpO₂)[:\s]+(\d{2,3})/i);
  if (spo2) result.spo2 = spo2[1];
  const temp = raw.match(/(?:Nhiệt độ|Thân nhiệt|T)[:\s]+(\d{2}(?:\.\d)?)/i);
  if (temp) result.temp = temp[1];
  const resp = raw.match(/(?:Nhịp thở|RR)[:\s]+(\d{1,2})/i);
  if (resp) result.respRate = resp[1];
  const wh = raw.match(/(\d+(?:\.\d+)?)\s*kg\s*\/\s*(\d+(?:\.\d+)?)\s*cm/i);
  if (wh) {
    result.weightKg = wh[1];
    result.heightCm = wh[2];
  }
  return result;
}

export interface SoapNoteSections {
  chiefComplaint: string;
  allergyHistory: string;
  examination: string;
  treatmentPlan: string;
  followUp: string;
}

export function serializeSoapNote(s: SoapNoteSections): string {
  const blocks: string[] = [];
  if (s.chiefComplaint.trim()) {
    blocks.push(`[S - Lý do khám & Triệu chứng]\n${s.chiefComplaint.trim()}`);
  }
  if (s.allergyHistory.trim()) {
    blocks.push(`[Tiền sử & Dị ứng]\n${s.allergyHistory.trim()}`);
  }
  if (s.examination.trim()) {
    blocks.push(`[O/A - Khám thực thể & Nhận định]\n${s.examination.trim()}`);
  }
  const planLines: string[] = [];
  if (s.treatmentPlan.trim()) planLines.push(s.treatmentPlan.trim());
  if (s.followUp.trim() && s.followUp.trim() !== "Không hẹn") {
    planLines.push(`Hẹn tái khám: ${s.followUp.trim()}`);
  }
  if (planLines.length > 0) {
    blocks.push(`[P - Hướng xử trí & Tái khám]\n${planLines.join("\n")}`);
  }
  return blocks.join("\n\n");
}

export interface ParsedSoapBlock {
  tag: string;
  title: string;
  tone: "default" | "allergy" | "plan";
  content: string;
}

/** Tách ghi chú lâm sàng chuẩn SOAP thành từng khối trực quan; trả null nếu là văn bản thuần cũ. */
export function parseSoapNote(raw: string): ParsedSoapBlock[] | null {
  if (!raw || !raw.includes("[S - ") && !raw.includes("[P - ") && !raw.includes("[Tiền sử & Dị ứng]")) {
    return null;
  }
  const regex = /\[([^\]]+)\]\s*\n([\s\S]*?)(?=\n\n\[[^\]]+\]\s*\n|$)/g;
  const blocks: ParsedSoapBlock[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const heading = match[1].trim();
    const content = match[2].trim();
    if (!content) continue;
    let tag = "NOTE";
    let tone: ParsedSoapBlock["tone"] = "default";
    if (heading.startsWith("S -")) tag = "S";
    else if (heading.startsWith("O/A")) tag = "O/A";
    else if (heading.startsWith("P -")) {
      tag = "P";
      tone = "plan";
    } else if (heading.toLowerCase().includes("dị ứng")) {
      tag = "DỊ ỨNG";
      const low = content.toLowerCase();
      tone = low.includes("chưa ghi nhận") || low.includes("không có") ? "default" : "allergy";
    }
    blocks.push({ tag, title: heading, tone, content });
  }
  return blocks.length > 0 ? blocks : null;
}

/** Trích lịch hẹn tái khám nổi bật từ ghi chú lâm sàng SOAP (VD: "Hẹn tái khám: 14 ngày"). */
export function extractFollowUpReminder(clinicalNotes: string): string | null {
  if (!clinicalNotes) return null;
  const match = clinicalNotes.match(/Hẹn tái khám\s*:\s*([^\n]+)/i);
  return match ? match[1].trim() : null;
}

export type MedicationTimeSlot = "morning" | "noon" | "evening" | "as_needed";

/** Phân loại tự động khung giờ uống thuốc (Sáng / Trưa / Tối / Theo chỉ định) từ liều dùng & hướng dẫn bác sĩ. */
export function categorizePrescriptionSlot(dosage: string, instructions: string): MedicationTimeSlot[] {
  const combined = `${dosage || ""} ${instructions || ""}`.toLowerCase();
  const slots: MedicationTimeSlot[] = [];

  if (/(buổi sáng|ăn sáng|viên sáng|sáng\b|sáng\s*-|sáng\s*và)/i.test(combined)) {
    slots.push("morning");
  }
  if (/(buổi trưa|ăn trưa|viên trưa|trưa\b)/i.test(combined)) {
    slots.push("noon");
  }
  if (/(buổi tối|ăn tối|viên tối|trước khi ngủ|tối\b|chiều tối)/i.test(combined)) {
    slots.push("evening");
  }

  // Nếu ghi "2 lần/ngày" hoặc "3 lần/ngày" mà không nêu rõ buổi cụ thể
  if (slots.length === 0) {
    if (/3\s*lần\s*\/\s*ngày/i.test(combined)) {
      return ["morning", "noon", "evening"];
    }
    if (/2\s*lần\s*\/\s*ngày/i.test(combined)) {
      return ["morning", "evening"];
    }
    return ["as_needed"];
  }

  return slots;
}

export interface MedicationSafetyWarning {
  kind: "allergy" | "duplicate";
  severity: "danger" | "warn";
  title: string;
  detail: string;
}

const CLIENT_ALLERGY_GROUPS: Array<{
  groupName: string;
  allergyKeys: string[];
  drugKeys: string[];
  advice: string;
}> = [
  {
    groupName: "Nhóm Beta-lactam / Penicillin",
    allergyKeys: ["penicillin", "amoxicillin", "ampicillin", "augmentin", "beta-lactam", "beta lactam"],
    drugKeys: ["penicillin", "amoxicillin", "ampicillin", "augmentin", "cloxacillin", "oxacillin", "piperacillin"],
    advice: "Chống chỉ định nhóm Penicillin/Beta-lactam — cân nhắc đổi sang nhóm kháng sinh thay thế an toàn.",
  },
  {
    groupName: "Nhóm Cephalosporin",
    allergyKeys: ["cefuroxime", "cephalosporin", "cefixime", "ceftriaxone", "cephalexin", "cefaclor"],
    drugKeys: ["cefuroxime", "cefixime", "ceftriaxone", "cephalexin", "cefaclor", "ceftazidime", "cefepime"],
    advice: "Nguy cơ phản vệ chéo nhóm Cephalosporin — cần tránh hoặc cân nhắc hoạt chất khác.",
  },
  {
    groupName: "Nhóm NSAIDs / Salicylate",
    allergyKeys: ["nsaid", "aspirin", "ibuprofen", "diclofenac", "naproxen", "meloxicam"],
    drugKeys: ["aspirin", "ibuprofen", "diclofenac", "naproxen", "meloxicam", "ketoprofen", "celecoxib"],
    advice: "Nguy cơ quá mẫn / co thắt phế quản do NSAIDs — ưu tiên Paracetamol nếu chỉ cần hạ sốt giảm đau.",
  },
  {
    groupName: "Nhóm Sulfonamide",
    allergyKeys: ["sulfa", "sulfonamide", "biseptol", "cotrimoxazole"],
    drugKeys: ["sulfamethoxazole", "cotrimoxazole", "biseptol", "sulfasalazine"],
    advice: "Tránh thuốc chứa gốc Sulfonamide do tiền sử dị ứng.",
  },
];

/** Kiểm tra tức thì (0ms) dị ứng chéo nhóm thuốc & trùng hoạt chất ngay trong Modal Kê đơn cho Bác sĩ. */
export function checkMedicationSafety(
  draftMedName: string,
  patientAllergies: string | undefined,
  existingMedicationNames: string[]
): MedicationSafetyWarning[] {
  const warnings: MedicationSafetyWarning[] = [];
  const normDrug = normalizeVietnamese(draftMedName.trim());
  if (normDrug.length < 3) return warnings;

  const baseToken = (normDrug.match(/[a-z]+/) || [normDrug])[0];
  const normAllergy = normalizeVietnamese(patientAllergies || "");
  const hasRealAllergy =
    normAllergy.length > 0 &&
    !normAllergy.startsWith("chua ghi nhan") &&
    !normAllergy.startsWith("khong co") &&
    !normAllergy.startsWith("khong ghi nhan");

  if (hasRealAllergy) {
    let matchedGroup = false;
    for (const grp of CLIENT_ALLERGY_GROUPS) {
      const aHit = grp.allergyKeys.some((k) => normAllergy.includes(k));
      const dHit = grp.drugKeys.some((k) => normDrug.includes(k));
      if (aHit && dHit) {
        matchedGroup = true;
        warnings.push({
          kind: "allergy",
          severity: "danger",
          title: `Chống chỉ định dị ứng chéo (${grp.groupName})`,
          detail: `Tiền sử dị ứng: ${patientAllergies}. ${grp.advice}`,
        });
        break;
      }
    }
    if (!matchedGroup && baseToken.length >= 4 && normAllergy.includes(baseToken)) {
      warnings.push({
        kind: "allergy",
        severity: "danger",
        title: `Cảnh báo dị ứng trực tiếp với ${draftMedName.trim()}`,
        detail: `Hồ sơ ghi nhận tiền sử dị ứng: ${patientAllergies}. Vui lòng cân nhắc thuốc thay thế an toàn.`,
      });
    }
  }

  if (baseToken.length >= 4) {
    const dupMatch = existingMedicationNames.find((name) => {
      const normExist = normalizeVietnamese(name);
      const existBase = (normExist.match(/[a-z]+/) || [normExist])[0];
      return existBase === baseToken;
    });
    if (dupMatch) {
      warnings.push({
        kind: "duplicate",
        severity: "warn",
        title: `Trùng hoạt chất đang sử dụng (${dupMatch})`,
        detail: "Bệnh nhân hiện đã có đơn chứa cùng hoạt chất này. Hãy kiểm tra tổng liều/ngày để tránh uống gấp đôi.",
      });
    }
  }

  return warnings;
}
