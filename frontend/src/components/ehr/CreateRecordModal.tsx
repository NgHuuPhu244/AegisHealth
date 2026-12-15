import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  CalendarBlank,
  Check,
  FileText,
  Heartbeat,
  MagnifyingGlass,
  Pill,
  Stethoscope,
  UserCircle,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  DEFAULT_VITALS_FORM,
  ICD10_CATALOG,
  calculateAgeFromDob,
  computeBmi,
  evaluateBpStatus,
  evaluateHrStatus,
  evaluateSpo2Status,
  evaluateTempStatus,
  normalizeVietnamese,
  parseVitalsToForm,
  serializeSoapNote,
  serializeVitalsFromForm,
  type Icd10Entry,
  type StructuredVitals,
  type VitalAlertBadge,
} from "../../lib/clinicalData";
import type { PatientItem, UserSummary } from "../../types";

export interface RecordPrefillData {
  appointmentId?: number;
  patientId?: number;
  vitalsRaw?: string | null;
  chiefComplaint?: string;
}

interface Props {
  open: boolean;
  patients: PatientItem[];
  defaultPatientId: number;
  prefill?: RecordPrefillData | null;
  doctor: UserSummary;
  saving: boolean;
  onClose: () => void;
  onSubmit: (
    payload: {
      patient_id: number;
      icd10_code: string;
      diagnosis: string;
      vitals_summary: string;
      clinical_notes: string;
    },
    openPrescriptionAfter: boolean,
    linkedAppointmentId?: number
  ) => Promise<void>;
}

const FOLLOW_UP_OPTIONS = ["Không hẹn", "3 ngày", "7 ngày", "14 ngày", "1 tháng"];
const NO_ALLERGY_TEXT = "Chưa ghi nhận tiền sử dị ứng thuốc / thực phẩm.";

function alertBadgeClass(tone: VitalAlertBadge["tone"]): string {
  if (tone === "danger") return "badge-danger";
  if (tone === "warn") return "badge-warn";
  return "badge-safe";
}

export function CreateRecordModal({
  open,
  patients,
  defaultPatientId,
  prefill,
  doctor,
  saving,
  onClose,
  onSubmit,
}: Props) {
  const [patientId, setPatientId] = useState<number>(defaultPatientId);
  const [patientSearch, setPatientSearch] = useState("");

  // Chẩn đoán ICD-10
  const [icdSearch, setIcdSearch] = useState("");
  const [icdDropdownOpen, setIcdDropdownOpen] = useState(false);
  const [icd10Code, setIcd10Code] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [secondaryDiagnosis, setSecondaryDiagnosis] = useState("");

  // Sinh hiệu cấu trúc
  const [vitals, setVitals] = useState<StructuredVitals>(DEFAULT_VITALS_FORM);

  // Bệnh án chuẩn SOAP
  const [chiefComplaint, setChiefComplaint] = useState("");
  const [allergyHistory, setAllergyHistory] = useState(NO_ALLERGY_TEXT);
  const [examination, setExamination] = useState("");
  const [treatmentPlan, setTreatmentPlan] = useState("");
  const [followUp, setFollowUp] = useState("7 ngày");
  const [openRxAfter, setOpenRxAfter] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPatientId(prefill?.patientId || defaultPatientId || patients[0]?.id || 1);
    setPatientSearch("");
    setIcdSearch("");
    setIcdDropdownOpen(false);
    setIcd10Code("");
    setDiagnosis("");
    setSecondaryDiagnosis("");
    setVitals(
      prefill?.vitalsRaw ? { ...DEFAULT_VITALS_FORM, ...parseVitalsToForm(prefill.vitalsRaw) } : DEFAULT_VITALS_FORM
    );
    setChiefComplaint(prefill?.chiefComplaint || "");
    setAllergyHistory(NO_ALLERGY_TEXT);
    setExamination("");
    setTreatmentPlan("");
    setFollowUp("7 ngày");
    setOpenRxAfter(false);
    setFormError(null);
  }, [open, defaultPatientId, prefill, patients]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !saving) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, saving, onClose]);

  const filteredPatients = useMemo(() => {
    const q = normalizeVietnamese(patientSearch.trim());
    if (!q) return patients;
    return patients.filter(
      (p) =>
        normalizeVietnamese(p.full_name).includes(q) ||
        normalizeVietnamese(p.patient_code).includes(q) ||
        p.phone.includes(q)
    );
  }, [patients, patientSearch]);

  const selectedPatient = useMemo(
    () => patients.find((p) => p.id === patientId) ?? patients[0] ?? null,
    [patients, patientId]
  );
  const patientAge = calculateAgeFromDob(selectedPatient?.dob);

  const filteredIcd = useMemo(() => {
    const q = normalizeVietnamese(icdSearch.trim());
    if (!q) return ICD10_CATALOG.slice(0, 8);
    return ICD10_CATALOG.filter(
      (item) =>
        item.code.toLowerCase().includes(q) ||
        normalizeVietnamese(item.name).includes(q) ||
        normalizeVietnamese(item.specialty).includes(q) ||
        item.keywords.includes(q)
    ).slice(0, 8);
  }, [icdSearch]);

  const quickIcdSuggestions = useMemo(() => {
    const dept = normalizeVietnamese(doctor.department_name || "");
    const matched = ICD10_CATALOG.filter((item) =>
      dept ? normalizeVietnamese(item.specialty).includes(dept.replace("khoa ", "")) : false
    );
    return (matched.length >= 3 ? matched : ICD10_CATALOG).slice(0, 5);
  }, [doctor.department_name]);

  const bpAlert = evaluateBpStatus(vitals.systolic, vitals.diastolic);
  const hrAlert = evaluateHrStatus(vitals.heartRate);
  const spo2Alert = evaluateSpo2Status(vitals.spo2);
  const tempAlert = evaluateTempStatus(vitals.temp);
  const bmiInfo = computeBmi(vitals.weightKg, vitals.heightCm);
  const vitalsPreview = serializeVitalsFromForm(vitals);

  const hasCustomAllergy =
    allergyHistory.trim().length > 0 &&
    !allergyHistory.toLowerCase().includes("chưa ghi nhận") &&
    !allergyHistory.toLowerCase().includes("không có");

  function selectIcd(entry: Icd10Entry) {
    setIcd10Code(entry.code);
    setDiagnosis(entry.name);
    setIcdSearch(`${entry.code} — ${entry.name}`);
    setIcdDropdownOpen(false);
    setFormError(null);
  }

  function applyQuickTemplate(kind: "hypertension" | "respiratory" | "checkup") {
    if (kind === "hypertension") {
      setIcd10Code("I10");
      setDiagnosis("Tăng huyết áp vô căn (nguyên phát)");
      setVitals((v) => ({ ...v, systolic: "148", diastolic: "92", heartRate: "78", spo2: "98", temp: "36.6" }));
      setChiefComplaint("Đau đầu vùng chẩm nhẹ vào buổi sáng, cảm giác nặng gáy 2 ngày nay.");
      setExamination("Bệnh nhân tỉnh, tiếp xúc tốt. Tim đều T1 T2 rõ, không âm thổi. Phổi trong, không rale. Bụng mềm.");
      setTreatmentPlan("Điều chỉnh thuốc hạ áp, tư vấn ăn nhạt (< 5g muối/ngày), theo dõi huyết áp tại nhà sáng/tối.");
      setFollowUp("14 ngày");
    } else if (kind === "respiratory") {
      setIcd10Code("J06.9");
      setDiagnosis("Nhiễm khuẩn đường hô hấp trên cấp tính");
      setVitals((v) => ({ ...v, systolic: "118", diastolic: "76", heartRate: "88", spo2: "98", temp: "38.1", respRate: "20" }));
      setChiefComplaint("Ho khan từng cơn, đau rát họng, sốt nhẹ về chiều 3 ngày nay.");
      setExamination("Họng đỏ sung huyết, amidan không có mủ. Phổi thông khí đều hai bên, chưa nghe rale ẩm/nổ.");
      setTreatmentPlan("Hạ sốt khi T ≥ 38.5°C, súc họng nước muối sinh lý, uống đủ nước ấm, nghỉ ngơi.");
      setFollowUp("3 ngày");
    } else {
      setIcd10Code("Z00.0");
      setDiagnosis("Khám sức khỏe tổng quát định kỳ");
      setVitals(DEFAULT_VITALS_FORM);
      setChiefComplaint("Khám kiểm tra sức khỏe định kỳ, hiện không có triệu chứng khó chịu.");
      setExamination("Tổng trạng khá, da niêm hồng. Tim phổi bình thường, bụng mềm, gan lách không sờ chạm.");
      setTreatmentPlan("Duy trì chế độ sinh hoạt, vận động thể lực đều đặn, xét nghiệm sinh hóa định kỳ.");
      setFollowUp("Không hẹn");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPatient) {
      setFormError("Vui lòng chọn bệnh nhân.");
      return;
    }
    if (!icd10Code.trim() || !diagnosis.trim()) {
      setFormError("Vui lòng chọn hoặc nhập đầy đủ Mã ICD-10 và Chẩn đoán chính.");
      return;
    }
    if (!chiefComplaint.trim() && !examination.trim() && !treatmentPlan.trim()) {
      setFormError("Vui lòng ghi ít nhất Lý do khám hoặc Khám thực thể / Hướng xử trí.");
      return;
    }

    setFormError(null);
    const fullDiagnosis = secondaryDiagnosis.trim()
      ? `${diagnosis.trim()} (Kèm theo: ${secondaryDiagnosis.trim()})`
      : diagnosis.trim();

    const formattedNotes = serializeSoapNote({
      chiefComplaint,
      allergyHistory,
      examination,
      treatmentPlan,
      followUp,
    });

    await onSubmit(
      {
        patient_id: selectedPatient.id,
        icd10_code: icd10Code.trim().toUpperCase(),
        diagnosis: fullDiagnosis,
        vitals_summary: vitalsPreview,
        clinical_notes: formattedNotes,
      },
      openRxAfter,
      prefill?.appointmentId
    );
  }

  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-record-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !saving && onClose()}
            className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px]"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.985, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.985, y: 6 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 w-full max-w-5xl max-h-[92dvh] surface-card rounded-2xl flex flex-col overflow-hidden"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            {/* Header cố định */}
            <div className="shrink-0 px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-xl badge-brand flex items-center justify-center shrink-0">
                  <FileText size={19} weight="duotone" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h3 id="create-record-title" className="text-sm sm:text-base font-bold text-[var(--text-primary)] truncate">
                    Lập hồ sơ khám &amp; bệnh án điện tử (EMR)
                  </h3>
                  <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>Bác sĩ lập phiếu: <strong className="text-[var(--text-secondary)]">{doctor.full_name}</strong></span>
                    {doctor.department_name && <span>· {doctor.department_name}</span>}
                    <span className="font-mono">· {new Date().toLocaleString("vi-VN")}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="hidden md:flex items-center gap-1 text-[11px]">
                  <span className="text-[var(--text-muted)] mr-1">Mẫu nhanh:</span>
                  <button
                    type="button"
                    onClick={() => applyQuickTemplate("hypertension")}
                    className="rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 py-1 font-medium text-[var(--text-secondary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand-text)] cursor-pointer transition-colors"
                  >
                    Tăng HA
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickTemplate("respiratory")}
                    className="rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 py-1 font-medium text-[var(--text-secondary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand-text)] cursor-pointer transition-colors"
                  >
                    Hô hấp
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickTemplate("checkup")}
                    className="rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 py-1 font-medium text-[var(--text-secondary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand-text)] cursor-pointer transition-colors"
                  >
                    Tổng quát
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => !saving && onClose()}
                  aria-label="Đóng biểu mẫu"
                  className="rounded-lg p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                >
                  <X size={17} weight="bold" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Thân form cuộn độc lập — Bố cục 2 cột lâm sàng */}
            <form id="create-record-emr-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* CỘT TRÁI (5/12): ĐỐI CHIẾU BỆNH NHÂN + SINH HIỆU CẤU TRÚC */}
                <div className="lg:col-span-5 space-y-4">
                  {/* Khối 1: Chọn & Xác minh Bệnh nhân */}
                  <section className="surface-subtle rounded-xl p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                        <UserCircle size={16} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                        1. Thông tin bệnh nhân
                      </div>
                      <span className="text-[10px] font-mono text-[var(--text-muted)]">
                        {patients.length} hồ sơ khả dụng
                      </span>
                    </div>

                    <div className="space-y-2">
                      <div className="relative">
                        <MagnifyingGlass
                          size={13}
                          weight="bold"
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          value={patientSearch}
                          onChange={(e) => setPatientSearch(e.target.value)}
                          placeholder="Tìm nhanh theo mã BN, họ tên, SĐT…"
                          className="w-full rounded-lg aegis-input pl-8 pr-3 py-1.5 text-xs"
                        />
                      </div>

                      <select
                        id="emr-patient-select"
                        aria-label="Chọn bệnh nhân"
                        value={patientId}
                        onChange={(e) => setPatientId(Number(e.target.value))}
                        className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-medium"
                      >
                        {filteredPatients.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.patient_code} — {p.full_name} ({p.gender})
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedPatient && (
                      <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[var(--text-primary)]">
                            {selectedPatient.full_name}
                          </span>
                          <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded badge-brand">
                            {selectedPatient.patient_code}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                          <div>
                            <span className="text-[var(--text-muted)]">Giới / Tuổi: </span>
                            <strong>
                              {selectedPatient.gender}
                              {patientAge !== null ? ` · ${patientAge} tuổi` : ""}
                            </strong>
                          </div>
                          <div>
                            <span className="text-[var(--text-muted)]">Ngày sinh: </span>
                            <span className="font-mono">{selectedPatient.dob}</span>
                          </div>
                          <div>
                            <span className="text-[var(--text-muted)]">Điện thoại: </span>
                            <span className="font-mono">{selectedPatient.phone}</span>
                          </div>
                          <div className="truncate">
                            <span className="text-[var(--text-muted)]">Khoa: </span>
                            <span>{selectedPatient.department_name || "Đa khoa"}</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Khối 2: Bảng Chỉ số Sinh hiệu cấu trúc + Cảnh báo tự động */}
                  <section className="surface-subtle rounded-xl p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)] whitespace-nowrap">
                        <Heartbeat size={16} weight="duotone" className="text-[var(--accent-brand)] shrink-0" aria-hidden="true" />
                        2. Dấu hiệu sinh tồn
                      </div>
                      {bmiInfo && (
                        <span className={`shrink-0 whitespace-nowrap text-[10px] font-mono font-semibold px-2 py-0.5 rounded ${alertBadgeClass(bmiInfo.badge.tone)}`}>
                          BMI {bmiInfo.value} · {bmiInfo.badge.label}
                        </span>
                      )}
                    </div>

                    {/* Huyết áp (Tâm thu / Tâm trương) */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <label htmlFor="vital-sys" className="font-semibold text-[var(--text-secondary)]">
                          Huyết áp (mmHg)
                        </label>
                        {bpAlert && (
                          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${alertBadgeClass(bpAlert.tone)}`}>
                            {bpAlert.label}
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="relative">
                          <input
                            id="vital-sys"
                            type="number"
                            min={50}
                            max={260}
                            placeholder="120"
                            value={vitals.systolic}
                            onChange={(e) => setVitals((v) => ({ ...v, systolic: e.target.value }))}
                            className="no-spinner w-full rounded-lg aegis-input pl-3 pr-14 py-1.5 text-xs font-mono tabular-nums"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-muted)] pointer-events-none">
                            Tâm thu
                          </span>
                        </div>
                        <div className="relative">
                          <input
                            id="vital-dia"
                            aria-label="Huyết áp tâm trương"
                            type="number"
                            min={30}
                            max={160}
                            placeholder="80"
                            value={vitals.diastolic}
                            onChange={(e) => setVitals((v) => ({ ...v, diastolic: e.target.value }))}
                            className="no-spinner w-full rounded-lg aegis-input pl-3 pr-16 py-1.5 text-xs font-mono tabular-nums"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-muted)] pointer-events-none">
                            Tâm trương
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Mạch & SpO2 */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <label htmlFor="vital-hr" className="font-semibold text-[var(--text-secondary)]">
                            Nhịp tim
                          </label>
                          {hrAlert && hrAlert.tone !== "normal" && (
                            <span className={`text-[10px] font-semibold px-1.5 rounded ${alertBadgeClass(hrAlert.tone)}`}>
                              {hrAlert.label}
                            </span>
                          )}
                        </div>
                        <div className="relative">
                          <input
                            id="vital-hr"
                            type="number"
                            min={30}
                            max={220}
                            placeholder="72"
                            value={vitals.heartRate}
                            onChange={(e) => setVitals((v) => ({ ...v, heartRate: e.target.value }))}
                            className="no-spinner w-full rounded-lg aegis-input pl-3 pr-10 py-1.5 text-xs font-mono tabular-nums"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-muted)] pointer-events-none">
                            l/p
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <label htmlFor="vital-spo2" className="font-semibold text-[var(--text-secondary)]">
                            SpO₂
                          </label>
                          {spo2Alert && spo2Alert.tone !== "normal" && (
                            <span className={`text-[10px] font-semibold px-1.5 rounded ${alertBadgeClass(spo2Alert.tone)}`}>
                              {spo2Alert.label}
                            </span>
                          )}
                        </div>
                        <div className="relative">
                          <input
                            id="vital-spo2"
                            type="number"
                            min={50}
                            max={100}
                            placeholder="99"
                            value={vitals.spo2}
                            onChange={(e) => setVitals((v) => ({ ...v, spo2: e.target.value }))}
                            className="no-spinner w-full rounded-lg aegis-input pl-3 pr-8 py-1.5 text-xs font-mono tabular-nums"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-muted)] pointer-events-none">
                            %
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Nhiệt độ & Nhịp thở */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <label htmlFor="vital-temp" className="font-semibold text-[var(--text-secondary)]">
                            Thân nhiệt
                          </label>
                          {tempAlert && tempAlert.tone !== "normal" && (
                            <span className={`text-[10px] font-semibold px-1.5 rounded ${alertBadgeClass(tempAlert.tone)}`}>
                              {tempAlert.label}
                            </span>
                          )}
                        </div>
                        <div className="relative">
                          <input
                            id="vital-temp"
                            type="number"
                            step="0.1"
                            min={34}
                            max={43}
                            placeholder="36.7"
                            value={vitals.temp}
                            onChange={(e) => setVitals((v) => ({ ...v, temp: e.target.value }))}
                            className="no-spinner w-full rounded-lg aegis-input pl-3 pr-8 py-1.5 text-xs font-mono tabular-nums"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-muted)] pointer-events-none">
                            °C
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="vital-rr" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                          Nhịp thở
                        </label>
                        <div className="relative">
                          <input
                            id="vital-rr"
                            type="number"
                            min={8}
                            max={60}
                            placeholder="18"
                            value={vitals.respRate}
                            onChange={(e) => setVitals((v) => ({ ...v, respRate: e.target.value }))}
                            className="no-spinner w-full rounded-lg aegis-input pl-3 pr-10 py-1.5 text-xs font-mono tabular-nums"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-muted)] pointer-events-none">
                            l/p
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Cân nặng & Chiều cao -> tự tính BMI */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label htmlFor="vital-weight" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                          Cân nặng (tùy chọn)
                        </label>
                        <div className="relative">
                          <input
                            id="vital-weight"
                            type="number"
                            step="0.5"
                            min={2}
                            max={250}
                            placeholder="62"
                            value={vitals.weightKg}
                            onChange={(e) => setVitals((v) => ({ ...v, weightKg: e.target.value }))}
                            className="no-spinner w-full rounded-lg aegis-input pl-3 pr-9 py-1.5 text-xs font-mono tabular-nums"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-muted)] pointer-events-none">
                            kg
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="vital-height" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                          Chiều cao (tùy chọn)
                        </label>
                        <div className="relative">
                          <input
                            id="vital-height"
                            type="number"
                            min={40}
                            max={230}
                            placeholder="168"
                            value={vitals.heightCm}
                            onChange={(e) => setVitals((v) => ({ ...v, heightCm: e.target.value }))}
                            className="no-spinner w-full rounded-lg aegis-input pl-3 pr-9 py-1.5 text-xs font-mono tabular-nums"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-muted)] pointer-events-none">
                            cm
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] px-2.5 py-1.5 text-[10px] font-mono text-[var(--text-muted)] truncate" title={vitalsPreview}>
                      Lưu chuẩn: {vitalsPreview}
                    </div>
                  </section>
                </div>

                {/* CỘT PHẢI (7/12): TRA CỨU ICD-10 + BỆNH ÁN CHUẨN SOAP */}
                <div className="lg:col-span-7 space-y-4">
                  {/* Khối 3: Tra cứu & Chọn mã ICD-10 */}
                  <section className="surface-subtle rounded-xl p-3.5 space-y-3">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                      <Stethoscope size={16} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                      3. Chẩn đoán bệnh theo danh mục ICD-10
                    </div>

                    {/* Thanh tra cứu ICD-10 có gợi ý dropdown */}
                    <div className="relative">
                      <MagnifyingGlass
                        size={14}
                        weight="bold"
                        className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        value={icdSearch}
                        onFocus={() => setIcdDropdownOpen(true)}
                        onBlur={() => window.setTimeout(() => setIcdDropdownOpen(false), 160)}
                        onChange={(e) => {
                          setIcdSearch(e.target.value);
                          setIcdDropdownOpen(true);
                        }}
                        placeholder="Gõ tên bệnh hoặc mã ICD-10 để tra cứu (VD: tăng huyết áp, I10, viêm phổi, J18…)"
                        className="w-full rounded-lg aegis-input pl-9 pr-3 py-2 text-xs"
                      />

                      {icdDropdownOpen && filteredIcd.length > 0 && (
                        <div
                          className="absolute left-0 right-0 top-full mt-1 z-30 rounded-xl surface-card max-h-52 overflow-y-auto py-1"
                          style={{ boxShadow: "var(--shadow-modal)" }}
                        >
                          {filteredIcd.map((item) => (
                            <button
                              key={item.code}
                              type="button"
                              onMouseDown={(ev) => {
                                ev.preventDefault();
                                selectIcd(item);
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer transition-colors"
                            >
                              <div className="min-w-0">
                                <span className="font-mono text-xs font-bold text-[var(--accent-brand-text)] mr-2">
                                  {item.code}
                                </span>
                                <span className="text-xs text-[var(--text-primary)]">{item.name}</span>
                              </div>
                              <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded badge-neutral">
                                {item.specialty}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Chip ICD-10 hay gặp theo chuyên khoa */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] text-[var(--text-muted)]">Thường gặp:</span>
                      {quickIcdSuggestions.map((item) => (
                        <button
                          key={item.code}
                          type="button"
                          title={`${item.code} — ${item.name}`}
                          onClick={() => selectIcd(item)}
                          className={`inline-flex items-center gap-1 max-w-[195px] text-[11px] rounded-md px-2 py-0.5 border cursor-pointer transition-colors ${
                            icd10Code === item.code
                              ? "badge-brand font-semibold"
                              : "border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-brand)]"
                          }`}
                        >
                          <span className="font-mono font-semibold shrink-0">{item.code}</span>
                          <span className="hidden sm:inline truncate">· {item.name.split("(")[0].trim()}</span>
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <div className="sm:col-span-3 space-y-1">
                        <label htmlFor="emr-icd-code" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                          Mã ICD-10 *
                        </label>
                        <input
                          id="emr-icd-code"
                          type="text"
                          required
                          placeholder="I10"
                          value={icd10Code}
                          onChange={(e) => setIcd10Code(e.target.value.toUpperCase())}
                          className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-mono font-semibold"
                        />
                      </div>
                      <div className="sm:col-span-9 space-y-1">
                        <label htmlFor="emr-diagnosis" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                          Chẩn đoán chính *
                        </label>
                        <input
                          id="emr-diagnosis"
                          type="text"
                          required
                          placeholder="Chọn từ danh mục hoặc nhập chẩn đoán chính…"
                          value={diagnosis}
                          onChange={(e) => setDiagnosis(e.target.value)}
                          className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="emr-secondary-diag" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                        Bệnh kèm theo / Chẩn đoán phân biệt (tùy chọn)
                      </label>
                      <input
                        id="emr-secondary-diag"
                        type="text"
                        placeholder="VD: Rối loạn lipid máu, tiền sử đái tháo đường type 2…"
                        value={secondaryDiagnosis}
                        onChange={(e) => setSecondaryDiagnosis(e.target.value)}
                        className="w-full rounded-lg aegis-input px-3 py-1.5 text-xs"
                      />
                    </div>
                  </section>

                  {/* Khối 4: Bệnh án chuẩn SOAP */}
                  <section className="surface-subtle rounded-xl p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-[var(--text-primary)]">
                        4. Ghi chú lâm sàng chuẩn SOAP
                      </div>
                      <span className="text-[10px] font-mono text-[var(--text-muted)]">
                        Subjective · Objective · Assessment · Plan
                      </span>
                    </div>

                    {/* S - Lý do khám & Triệu chứng */}
                    <div className="space-y-1">
                      <label htmlFor="soap-s" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                        <span className="font-mono text-[var(--accent-brand-text)] mr-1">[S]</span>
                        Lý do khám &amp; Triệu chứng cơ năng *
                      </label>
                      <textarea
                        id="soap-s"
                        rows={2}
                        required
                        placeholder="Triệu chứng chính, thời điểm khởi phát, mức độ đau/khó thở…"
                        value={chiefComplaint}
                        onChange={(e) => setChiefComplaint(e.target.value)}
                        className="w-full rounded-lg aegis-input px-3 py-2 text-xs leading-relaxed"
                      />
                    </div>

                    {/* Tiền sử & Dị ứng thuốc */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="soap-allergy" className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                          {hasCustomAllergy && (
                            <WarningCircle size={13} weight="fill" style={{ color: "var(--status-danger)" }} aria-hidden="true" />
                          )}
                          Tiền sử bệnh &amp; Dị ứng thuốc
                        </label>
                        <button
                          type="button"
                          onClick={() => setAllergyHistory(NO_ALLERGY_TEXT)}
                          className="text-[10px] font-medium text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                        >
                          Đặt &ldquo;Chưa ghi nhận dị ứng&rdquo;
                        </button>
                      </div>
                      <input
                        id="soap-allergy"
                        type="text"
                        placeholder="Ghi rõ tên thuốc/thực phẩm dị ứng (VD: Dị ứng Penicillin, hải sản…)"
                        value={allergyHistory}
                        onChange={(e) => setAllergyHistory(e.target.value)}
                        className={`w-full rounded-lg aegis-input px-3 py-1.5 text-xs ${
                          hasCustomAllergy ? "border-[var(--status-danger)]" : ""
                        }`}
                      />
                    </div>

                    {/* O/A - Khám thực thể & Nhận định */}
                    <div className="space-y-1">
                      <label htmlFor="soap-oa" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                        <span className="font-mono text-[var(--accent-brand-text)] mr-1">[O/A]</span>
                        Khám thực thể &amp; Biện luận lâm sàng
                      </label>
                      <textarea
                        id="soap-oa"
                        rows={2}
                        placeholder="Khám tim phổi, bụng, thần kinh, chỉ định cận lâm sàng & đánh giá diễn tiến…"
                        value={examination}
                        onChange={(e) => setExamination(e.target.value)}
                        className="w-full rounded-lg aegis-input px-3 py-2 text-xs leading-relaxed"
                      />
                    </div>

                    {/* P - Hướng xử trí & Hẹn tái khám */}
                    <div className="space-y-2">
                      <label htmlFor="soap-p" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                        <span className="font-mono text-[var(--accent-brand-text)] mr-1">[P]</span>
                        Hướng xử trí, phác đồ &amp; dặn dò bệnh nhân
                      </label>
                      <textarea
                        id="soap-p"
                        rows={2}
                        placeholder="Phác đồ thuốc, chế độ ăn uống/vận động, dấu hiệu cần nhập viện ngay…"
                        value={treatmentPlan}
                        onChange={(e) => setTreatmentPlan(e.target.value)}
                        className="w-full rounded-lg aegis-input px-3 py-2 text-xs leading-relaxed"
                      />

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] mr-1">
                          <CalendarBlank size={13} aria-hidden="true" />
                          Hẹn tái khám:
                        </span>
                        {FOLLOW_UP_OPTIONS.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setFollowUp(opt)}
                            className={`rounded-md px-2.5 py-1 text-[11px] font-medium border cursor-pointer transition-colors ${
                              followUp === opt
                                ? "badge-brand font-semibold"
                                : "border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-brand)]"
                            }`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                  </section>
                </div>
              </div>

              {formError && (
                <div role="alert" className="mt-4 rounded-xl badge-danger px-3.5 py-2.5 text-xs font-medium">
                  {formError}
                </div>
              )}
            </form>

            {/* Footer cố định */}
            <div className="shrink-0 px-5 py-3.5 border-t border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={openRxAfter}
                  onChange={(e) => setOpenRxAfter(e.target.checked)}
                  className="h-4 w-4 rounded accent-[var(--accent-brand)] cursor-pointer"
                />
                <Pill size={14} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                <span>Mở ngay phiếu <strong>Kê đơn thuốc</strong> sau khi lưu bệnh án</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  form="create-record-emr-form"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50"
                >
                  <Check size={14} weight="bold" aria-hidden="true" />
                  {saving ? "Đang lưu bệnh án…" : "Lưu hồ sơ bệnh án"}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
