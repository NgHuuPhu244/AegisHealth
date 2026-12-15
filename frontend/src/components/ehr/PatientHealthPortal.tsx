import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowClockwise,
  ArrowRight,
  CalendarBlank,
  CheckCircle,
  Clock,
  ClockCounterClockwise,
  Drop,
  FirstAidKit,
  Flask,
  Heartbeat,
  IdentificationCard,
  MagnifyingGlass,
  MoonStars,
  PencilSimple,
  Phone,
  Pill,
  Printer,
  ShieldCheck,
  Stethoscope,
  Sun,
  SunHorizon,
  User,
  WarningOctagon,
  X,
} from "@phosphor-icons/react";
import {
  ApiRequestError,
  fetchPatientChartApi,
  updateMyPatientProfileApi,
  type PatientSelfUpdatePayload,
} from "../../lib/api";
import {
  calculateAgeFromDob,
  categorizePrescriptionSlot,
  extractFollowUpReminder,
  parseSoapNote,
  type MedicationTimeSlot,
} from "../../lib/clinicalData";
import { evaluateLabReference } from "../../lib/socLabels";
import type { PatientChartResponse, PatientItem, UserSummary } from "../../types";
import { useToast } from "../ui/ToastProvider";
import { PatientProfileEditModal } from "./PatientProfileEditModal";
import { VitalsTelemetryPanel, type VitalHistoryPoint } from "./VitalsTelemetryPanel";

export type PatientPortalSection = "records" | "prescriptions" | "labs";

interface Props {
  gatewayUrl: string;
  token: string;
  user: UserSummary;
  patientId: number;
  section: PatientPortalSection;
  initialRecordId?: number | null;
  refreshKey: number;
  onNavigateSection: (next: PatientPortalSection) => void;
  onGoToAppointments: () => void;
  onProfileUpdated?: (updated: PatientItem) => void;
  onSessionRevoked?: (reason: string) => void;
}

const APPT_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  WAITING: { label: "Chờ tiếp nhận", cls: "badge-warn" },
  TRIAGED: { label: "Đã đo sinh hiệu", cls: "badge-brand" },
  IN_EXAM: { label: "Đang khám bác sĩ", cls: "badge-anomaly" },
  COMPLETED: { label: "Đã khám xong", cls: "badge-safe" },
  CANCELLED: { label: "Đã hủy", cls: "badge-neutral" },
};

const SLOT_META: Array<{
  id: MedicationTimeSlot;
  label: string;
  timeHint: string;
  Icon: typeof Sun;
}> = [
  { id: "morning", label: "Buổi Sáng", timeHint: "06:00 – 09:00", Icon: SunHorizon },
  { id: "noon", label: "Buổi Trưa", timeHint: "11:00 – 13:00", Icon: Sun },
  { id: "evening", label: "Buổi Tối", timeHint: "18:00 – 21:00", Icon: MoonStars },
  { id: "as_needed", label: "Theo chỉ định", timeHint: "Theo hướng dẫn BS", Icon: Clock },
];

const SLOT_SHORT_LABEL: Record<MedicationTimeSlot, string> = {
  morning: "Sáng",
  noon: "Trưa",
  evening: "Tối",
  as_needed: "Theo chỉ định",
};

function hasActiveAllergy(text: string | undefined): boolean {
  if (!text) return false;
  const low = text.trim().toLowerCase();
  if (!low) return false;
  return !low.startsWith("chưa ghi nhận") && !low.startsWith("không có") && !low.startsWith("không ghi nhận");
}

function friendlySoapLabel(tag: string, rawTitle: string): string {
  if (tag === "S") return "Triệu chứng khi đi khám";
  if (tag === "O/A") return "Kết quả thăm khám của Bác sĩ";
  if (tag === "P") return "Lời dặn của Bác sĩ & Kế hoạch điều trị";
  if (tag === "DỊ ỨNG") return "Tiền sử & Lưu ý dị ứng";
  return rawTitle;
}

export function PatientHealthPortal({
  gatewayUrl,
  token,
  patientId,
  section,
  initialRecordId,
  refreshKey,
  onNavigateSection,
  onGoToAppointments,
  onProfileUpdated,
  onSessionRevoked,
}: Props) {
  const { pushToast } = useToast();

  const [chart, setChart] = useState<PatientChartResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedRecordId, setSelectedRecordId] = useState<number | null>(initialRecordId ?? null);

  // Bộ lọc cho Đơn thuốc & Xét nghiệm
  const [rxSearch, setRxSearch] = useState("");
  const [labFilter, setLabFilter] = useState<"all" | "attention" | "normal">("all");

  // Modal tự cập nhật thông tin cá nhân & khai báo dị ứng
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const loadChart = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchPatientChartApi(gatewayUrl, token, patientId);
      setChart(data);
      setSelectedRecordId((prev) => {
        if (initialRecordId && data.records.some((r) => r.id === initialRecordId)) {
          return prev && data.records.some((r) => r.id === prev) ? prev : initialRecordId;
        }
        if (prev && data.records.some((r) => r.id === prev)) return prev;
        return data.records[0]?.id ?? null;
      });
    } catch (err: unknown) {
      if (
        err instanceof ApiRequestError &&
        (err.status === 401 || err.decision === "REVOKED_TOKEN" || err.decision === "BLOCK_AND_REVOKE")
      ) {
        onSessionRevoked?.(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : "Không tải được sổ sức khỏe cá nhân.");
    } finally {
      setLoading(false);
    }
  }, [gatewayUrl, token, patientId, initialRecordId, onSessionRevoked]);

  useEffect(() => {
    if (initialRecordId) {
      setSelectedRecordId(initialRecordId);
    }
  }, [initialRecordId]);

  useEffect(() => {
    void loadChart();
  }, [loadChart, refreshKey]);

  const selectedRecord = useMemo(() => {
    if (!chart) return null;
    return chart.records.find((r) => r.id === selectedRecordId) ?? chart.records[0] ?? null;
  }, [chart, selectedRecordId]);

  const soapBlocks = useMemo(
    () => (selectedRecord ? parseSoapNote(selectedRecord.clinical_notes) : null),
    [selectedRecord]
  );

  const planBlock = useMemo(
    () => soapBlocks?.find((b) => b.tag === "P") ?? null,
    [soapBlocks]
  );

  const otherSoapBlocks = useMemo(
    () => soapBlocks?.filter((b) => b.tag !== "P") ?? null,
    [soapBlocks]
  );

  const followUpReminder = useMemo(
    () => (selectedRecord ? extractFollowUpReminder(selectedRecord.clinical_notes) : null),
    [selectedRecord]
  );

  const vitalHistory = useMemo<VitalHistoryPoint[]>(() => {
    if (!chart) return [];
    const items: Array<{ ts: number; point: VitalHistoryPoint }> = [];
    for (const r of chart.records) {
      if (!r.vitals_summary) continue;
      const d = new Date(r.updated_at);
      items.push({
        ts: Number.isNaN(d.getTime()) ? r.id : d.getTime(),
        point: {
          id: `rec-${r.id}`,
          label: `Lần khám #${r.id}`,
          subLabel: `${r.icd10_code} · ${d.toLocaleDateString("vi-VN")}`,
          vitalsRaw: r.vitals_summary,
        },
      });
    }
    for (const ap of chart.appointments) {
      if (!ap.triage_vitals) continue;
      const d = new Date(ap.updated_at || ap.created_at);
      items.push({
        ts: Number.isNaN(d.getTime()) ? ap.id : d.getTime(),
        point: {
          id: `ap-${ap.id}`,
          label: `Đo Triage #${ap.id}`,
          subLabel: `Sàng lọc · ${ap.preferred_date}`,
          vitalsRaw: ap.triage_vitals,
        },
      });
    }
    items.sort((a, b) => a.ts - b.ts);
    return items.map((x) => x.point);
  }, [chart]);

  // Lịch uống thuốc theo 4 khung giờ trong ngày (loại bỏ trùng tên thuốc trong cùng 1 khung giờ)
  const medicationSchedule = useMemo(() => {
    const map: Record<MedicationTimeSlot, Array<{ id: number; name: string; dosage: string; note: string }>> = {
      morning: [],
      noon: [],
      evening: [],
      as_needed: [],
    };
    if (!chart) return map;

    const seenInSlot: Record<MedicationTimeSlot, Set<string>> = {
      morning: new Set(),
      noon: new Set(),
      evening: new Set(),
      as_needed: new Set(),
    };

    for (const rx of chart.prescriptions) {
      const slots = categorizePrescriptionSlot(rx.dosage, rx.instructions);
      const normKey = rx.medication_name.trim().toLowerCase();
      for (const slot of slots) {
        if (seenInSlot[slot].has(normKey)) continue;
        seenInSlot[slot].add(normKey);
        map[slot].push({
          id: rx.id,
          name: rx.medication_name,
          dosage: rx.dosage,
          note: rx.instructions,
        });
      }
    }
    return map;
  }, [chart]);

  const filteredPrescriptions = useMemo(() => {
    if (!chart) return [];
    const q = rxSearch.trim().toLowerCase();
    if (!q) return chart.prescriptions;
    return chart.prescriptions.filter(
      (rx) =>
        rx.medication_name.toLowerCase().includes(q) ||
        rx.dosage.toLowerCase().includes(q) ||
        rx.instructions.toLowerCase().includes(q) ||
        (rx.doctor_name || "").toLowerCase().includes(q)
    );
  }, [chart, rxSearch]);

  const evaluatedLabs = useMemo(() => {
    if (!chart) return [];
    return chart.lab_results.map((lab) => ({
      lab,
      evalResult: evaluateLabReference(lab.result_value, lab.reference_range),
    }));
  }, [chart]);

  const filteredLabs = useMemo(() => {
    if (labFilter === "attention") {
      return evaluatedLabs.filter((x) => x.evalResult.tone !== "normal");
    }
    if (labFilter === "normal") {
      return evaluatedLabs.filter((x) => x.evalResult.tone === "normal");
    }
    return evaluatedLabs;
  }, [evaluatedLabs, labFilter]);

  const labAttentionCount = useMemo(
    () => evaluatedLabs.filter((x) => x.evalResult.tone !== "normal").length,
    [evaluatedLabs]
  );

  async function handleSaveProfile(payload: PatientSelfUpdatePayload) {
    setSavingProfile(true);
    try {
      const updated = await updateMyPatientProfileApi(gatewayUrl, token, payload);
      setChart((prev) => (prev ? { ...prev, patient: updated } : prev));
      onProfileUpdated?.(updated);
      setEditProfileOpen(false);
      pushToast({
        tone: "success",
        title: "Đã cập nhật hồ sơ cá nhân",
        description: "Thông tin hành chính và khai báo dị ứng của bạn đã được lưu an toàn.",
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Cập nhật hồ sơ thất bại",
        description: err instanceof Error ? err.message : "Vui lòng kiểm tra lại thông tin.",
      });
    } finally {
      setSavingProfile(false);
    }
  }

  if (loading && !chart) {
    return (
      <div className="paper-sheet rounded-2xl overflow-hidden animate-pulse">
        <div className="h-36 bg-[var(--bg-subtle)]" />
        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-4">
            <div className="h-36 rounded-xl bg-[var(--bg-subtle)]" />
            <div className="h-44 rounded-xl bg-[var(--bg-subtle)]" />
          </div>
          <div className="lg:col-span-4 space-y-4">
            <div className="h-32 rounded-xl bg-[var(--bg-subtle)]" />
            <div className="h-32 rounded-xl bg-[var(--bg-subtle)]" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !chart) {
    return (
      <div className="paper-sheet rounded-2xl p-10 text-center space-y-3">
        <WarningOctagon size={34} weight="duotone" className="mx-auto text-[var(--status-danger)]" />
        <div className="text-sm font-bold text-[var(--text-primary)]">
          {error || "Không tải được sổ sức khỏe cá nhân"}
        </div>
        <button
          type="button"
          onClick={() => void loadChart()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
        >
          <ArrowClockwise size={14} weight="bold" aria-hidden="true" />
          Tải lại
        </button>
      </div>
    );
  }

  const { patient, records, lab_results, prescriptions, appointments } = chart;
  const age = calculateAgeFromDob(patient.dob);
  const allergyAlert = hasActiveAllergy(patient.allergies);

  const PORTAL_TABS: Array<{ id: PatientPortalSection; label: string; count?: number }> = [
    { id: "records", label: "Hồ sơ Sức khỏe" },
    { id: "prescriptions", label: "Đơn thuốc điện tử", count: prescriptions.length },
    { id: "labs", label: "Kết quả Xét nghiệm", count: lab_results.length },
  ];

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        className="paper-sheet rounded-2xl overflow-hidden"
      >
        {/* ================= 1. HEADER SỔ SỨC KHỎE CÁ NHÂN ================= */}
        <header className="clinical-dossier-hero px-5 sm:px-7 py-5 sm:py-6">
          <div className="relative z-10 flex flex-wrap items-start justify-between gap-5">
            <div className="flex items-start gap-4 min-w-0">
              <div className="h-12 w-12 rounded-full patient-avatar flex items-center justify-center shrink-0">
                <User size={24} weight="duotone" aria-hidden="true" />
              </div>

              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] heading-tight leading-tight">
                    {patient.full_name}
                  </h2>
                  <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-md badge-neutral">
                    {patient.patient_code}
                  </span>
                  {patient.blood_type && (
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold px-2 py-0.5 rounded-md badge-neutral">
                      <Drop size={11} weight="fill" className="text-[var(--status-danger)] opacity-80" aria-hidden="true" />
                      {patient.blood_type}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                  <span>
                    <strong className="text-[var(--text-primary)]">{patient.gender}</strong>
                    {age !== null ? ` · ${age} tuổi` : ""} ({patient.dob})
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                    <Phone size={12} className="text-[var(--accent-brand)]" aria-hidden="true" />
                    {patient.phone}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                    <IdentificationCard size={13} className="text-[var(--accent-brand)]" aria-hidden="true" />
                    {patient.national_id_masked}
                  </span>
                  {patient.insurance_code && (
                    <span className="font-mono text-[11px]">
                      BHYT: <strong className="text-[var(--text-primary)]">{patient.insurance_code}</strong>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                  <span className="font-semibold text-[var(--accent-brand-text)]">
                    {patient.department_name || "Khoa Khám bệnh"}
                  </span>
                  {patient.assigned_doctor_names && patient.assigned_doctor_names.length > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Stethoscope size={13} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                      Bác sĩ phụ trách:{" "}
                      <strong className="text-[var(--text-primary)]">{patient.assigned_doctor_names.join(", ")}</strong>
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Cụm nút hành động cho Bệnh nhân */}
            <div className="no-print flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onGoToAppointments}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
              >
                <CalendarBlank size={14} weight="bold" aria-hidden="true" />
                Đặt lịch khám
              </button>
              <button
                type="button"
                onClick={() => setEditProfileOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand-text)] cursor-pointer whitespace-nowrap"
              >
                <PencilSimple size={14} weight="bold" aria-hidden="true" />
                Cập nhật thông tin
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                title={section === "prescriptions" ? "In / Lưu PDF đơn thuốc điện tử" : "In / Lưu PDF sổ sức khỏe"}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)]/80 px-2.5 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
              >
                <Printer size={14} weight="duotone" aria-hidden="true" />
                <span className="hidden xl:inline">
                  {section === "prescriptions" ? "In đơn thuốc" : "In sổ sức khỏe"}
                </span>
              </button>
            </div>
          </div>
        </header>

        {/* ================= 2. DẢI AN TOÀN Y KHOA (DỊ ỨNG + BỆNH NỀN) ================= */}
        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--border-default)] border-b border-[var(--border-default)] text-xs">
          <div
            className={`px-5 sm:px-7 py-2.5 flex items-center gap-2.5 ${
              allergyAlert
                ? "bg-[var(--status-danger-soft)] text-[var(--status-danger-text)]"
                : "rail-tint text-[var(--text-secondary)]"
            }`}
          >
            {allergyAlert ? (
              <WarningOctagon size={16} weight="fill" className="shrink-0" aria-hidden="true" />
            ) : (
              <ShieldCheck size={16} weight="duotone" className="shrink-0 text-[var(--status-safe)]" aria-hidden="true" />
            )}
            <div className="min-w-0 truncate">
              <span className="font-bold uppercase text-[10px] tracking-wider mr-2">
                {allergyAlert ? "Cảnh báo dị ứng thuốc" : "Tiền sử dị ứng"}
              </span>
              <span className={allergyAlert ? "font-semibold" : ""}>
                {patient.allergies || "Chưa ghi nhận dị ứng thuốc"}
              </span>
            </div>
          </div>

          <div className="px-5 sm:px-7 py-2.5 rail-tint flex items-center gap-2.5 text-[var(--text-secondary)]">
            <FirstAidKit size={16} weight="duotone" className="shrink-0 text-[var(--accent-brand)]" aria-hidden="true" />
            <div className="min-w-0 truncate">
              <span className="font-bold uppercase text-[10px] tracking-wider text-[var(--text-muted)] mr-2">
                Bệnh nền theo dõi
              </span>
              <span className="text-[var(--text-primary)] font-medium">
                {patient.chronic_conditions || "Chưa ghi nhận bệnh nền mạn tính"}
              </span>
            </div>
          </div>
        </div>

        {/* ================= 3. THANH CHUYỂN MỤC ĐỒNG BỘ SIDEBAR ================= */}
        <div className="no-print px-5 sm:px-7 border-b border-[var(--border-default)] flex items-center justify-between gap-4 overflow-x-auto bg-[var(--bg-surface)]">
          <div className="flex items-center gap-1">
            {PORTAL_TABS.map((t) => {
              const active = section === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onNavigateSection(t.id)}
                  className={`relative px-3.5 py-3 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? "text-[var(--accent-brand-text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {t.label}
                    {typeof t.count === "number" && (
                      <span
                        className={`font-mono text-[10px] px-1.5 py-0.2 rounded-full ${
                          active ? "badge-brand" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                        }`}
                      >
                        {t.count}
                      </span>
                    )}
                  </span>
                  {active && (
                    <motion.span
                      layoutId="patient-portal-underline"
                      transition={{ type: "spring", stiffness: 500, damping: 36 }}
                      className="absolute left-2 right-2 bottom-0 h-[2px] rounded-full bg-[var(--accent-brand)]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => void loadChart()}
            aria-label="Làm mới sổ sức khỏe"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
          >
            <ArrowClockwise size={14} aria-hidden="true" />
          </button>
        </div>

        {/* ================= 4. NỘI DUNG TỪNG MỤC SỔ SỨC KHỎE ================= */}
        <AnimatePresence mode="wait">
          {section === "records" ? (
            /* ---------- MỤC 1: HỒ SƠ SỨC KHỎE & TÌNH TRẠNG BỆNH HIỆN TẠI ---------- */
            <motion.div
              key="portal-records"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              className="grid grid-cols-1 lg:grid-cols-12"
            >
              {/* CỘT TRÁI 8/12: TÌNH TRẠNG BỆNH + LỜI DẶN BÁC SĨ + SINH HIỆU + LỊCH SỬ KHÁM */}
              <div className="lg:col-span-8 p-5 sm:p-7 space-y-7 lg:border-r border-[var(--border-default)]">
                {records.length > 1 && (
                  <div className="no-print flex flex-wrap items-center gap-2 pb-4 border-b border-[var(--border-default)]">
                    <span className="text-[11px] font-semibold text-[var(--text-muted)] mr-1">
                      Lần khám ({records.length}):
                    </span>
                    {records.map((r) => {
                      const active = selectedRecord?.id === r.id;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setSelectedRecordId(r.id)}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer border transition-colors ${
                            active
                              ? "bg-[var(--accent-brand)] text-white border-[var(--accent-brand)]"
                              : "border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-brand)]"
                          }`}
                        >
                          <span className="font-mono">#{r.id}</span>
                          <span>{r.icd10_code}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {selectedRecord ? (
                  <>
                    {/* TÌNH TRẠNG BỆNH HIỆN TẠI & LỜI DẶN CỦA BÁC SĨ */}
                    <section className="space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                            <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-[0.06em] text-[var(--accent-brand-text)]">
                              <Heartbeat size={13} weight="duotone" aria-hidden="true" />
                              Tình trạng sức khỏe &amp; Chẩn đoán
                            </span>
                            <span>·</span>
                            <span className="font-mono">
                              Cập nhật {new Date(selectedRecord.updated_at).toLocaleString("vi-VN")}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2.5">
                            <h3 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] heading-tight">
                              {selectedRecord.diagnosis}
                            </h3>
                            <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md badge-brand">
                              {selectedRecord.icd10_code}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg ${
                              selectedRecord.status === "FINALIZED" ? "badge-safe" : "badge-brand"
                            }`}
                          >
                            <CheckCircle size={13} weight="bold" aria-hidden="true" />
                            {selectedRecord.status === "FINALIZED" ? "Đã hoàn tất đợt khám" : "Đang theo dõi điều trị"}
                          </span>
                          {followUpReminder && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg badge-warn">
                              <Clock size={12} weight="bold" aria-hidden="true" />
                              Tái khám: {followUpReminder}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Khối Lời dặn của Bác sĩ nổi bật nhất cho bệnh nhân */}
                      {planBlock && (
                        <div className="rounded-xl border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)]/55 p-4 space-y-1.5">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--accent-brand-text)]">
                            <Stethoscope size={15} weight="duotone" aria-hidden="true" />
                            Lời dặn của Bác sĩ &amp; Hướng điều trị
                          </div>
                          <p className="text-[13px] text-[var(--text-primary)] leading-[1.7] max-w-[70ch] whitespace-pre-line">
                            {planBlock.content}
                          </p>
                        </div>
                      )}

                      {/* Các phần thông tin khám bệnh trình bày dễ đọc */}
                      {otherSoapBlocks && otherSoapBlocks.length > 0 ? (
                        <div className="divide-y divide-[var(--border-default)] border-t border-b border-[var(--border-default)]">
                          {otherSoapBlocks.map((blk, idx) => (
                            <div
                              key={idx}
                              className={`py-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2.5 sm:gap-5 items-start ${
                                blk.tone === "allergy"
                                  ? "bg-[var(--status-danger-soft)]/45 -mx-5 sm:-mx-7 px-5 sm:px-7"
                                  : ""
                              }`}
                            >
                              <div className="sm:col-span-4 text-xs font-bold text-[var(--text-primary)] pt-0.5">
                                {friendlySoapLabel(blk.tag, blk.title)}
                              </div>
                              <p className="sm:col-span-8 text-[13px] text-[var(--text-secondary)] leading-[1.7] max-w-[68ch] whitespace-pre-line">
                                {blk.content}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        !planBlock && (
                          <div className="pt-3 border-t border-[var(--border-default)] text-[13px] text-[var(--text-secondary)] leading-[1.7] max-w-[68ch] whitespace-pre-line">
                            {selectedRecord.clinical_notes}
                          </div>
                        )
                      )}
                    </section>

                    {/* SINH HIỆU & BIỂU ĐỒ HUYẾT ÁP / NHỊP TIM */}
                    <div className="pt-5 border-t border-[var(--border-default)]">
                      <VitalsTelemetryPanel
                        vitalsSummary={selectedRecord.vitals_summary}
                        historyPoints={vitalHistory}
                      />
                    </div>

                    {/* LỊCH SỬ CÁC ĐỢT KHÁM TRƯỚC */}
                    {records.length > 1 && (
                      <section className="pt-5 border-t border-[var(--border-default)] space-y-3">
                        <div className="flex items-center gap-2">
                          <ClockCounterClockwise
                            size={16}
                            weight="duotone"
                            className="text-[var(--accent-brand)]"
                            aria-hidden="true"
                          />
                          <h4 className="text-xs font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                            Lịch sử các lần khám trước ({records.length} đợt)
                          </h4>
                        </div>
                        <div className="divide-y divide-[var(--border-default)] border-t border-[var(--border-default)]">
                          {records.map((rec) => {
                            const isCurrent = rec.id === selectedRecord.id;
                            return (
                              <div
                                key={rec.id}
                                className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0 flex flex-wrap items-center gap-2">
                                  <span className="font-mono font-semibold text-[var(--text-muted)]">#{rec.id}</span>
                                  <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded badge-brand">
                                    {rec.icd10_code}
                                  </span>
                                  <span className="font-semibold text-[var(--text-primary)] truncate">
                                    {rec.diagnosis}
                                  </span>
                                  <span className="text-[11px] font-mono text-[var(--text-muted)]">
                                    · {new Date(rec.updated_at).toLocaleDateString("vi-VN")}
                                  </span>
                                </div>
                                {isCurrent ? (
                                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded badge-safe">
                                    Đang xem
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedRecordId(rec.id)}
                                    className="no-print text-[11px] font-semibold text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                                  >
                                    Xem lần khám này →
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    )}
                  </>
                ) : (
                  <div className="py-12 text-center space-y-3">
                    <div className="text-sm font-bold text-[var(--text-primary)]">
                      Bạn chưa có hồ sơ khám bệnh nào
                    </div>
                    <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
                      Hãy đặt lịch khám trực tuyến để bác sĩ thăm khám, cập nhật chỉ số sinh hiệu và lập sổ sức khỏe cho
                      bạn.
                    </p>
                    <button
                      type="button"
                      onClick={onGoToAppointments}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      <CalendarBlank size={14} weight="bold" aria-hidden="true" />
                      Đặt lịch khám ngay
                    </button>
                  </div>
                )}
              </div>

              {/* CỘT PHẢI 4/12: TÓM TẮT ĐƠN THUỐC · XÉT NGHIỆM · LỊCH KHÁM */}
              <aside className="lg:col-span-4 rail-tint divide-y divide-[var(--border-default)]">
                {/* 1. Đơn thuốc điện tử gần nhất */}
                <div className="p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                      <Pill size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                      Đơn thuốc điện tử ({prescriptions.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigateSection("prescriptions")}
                      className="no-print inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                    >
                      Xem chi tiết
                      <ArrowRight size={11} weight="bold" aria-hidden="true" />
                    </button>
                  </div>

                  {prescriptions.length === 0 ? (
                    <div className="text-xs text-[var(--text-muted)]">Hiện chưa có đơn thuốc nào được kê.</div>
                  ) : (
                    <div className="divide-y divide-[var(--border-default)]">
                      {prescriptions.slice(0, 3).map((rx) => {
                        const slots = categorizePrescriptionSlot(rx.dosage, rx.instructions);
                        return (
                          <div key={rx.id} className="py-2.5 first:pt-0 last:pb-0 text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[var(--text-primary)]">{rx.medication_name}</span>
                              <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded badge-brand shrink-0">
                                {rx.dosage}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                              {rx.instructions}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                              <div className="flex items-center gap-1">
                                {slots.map((s) => (
                                  <span
                                    key={s}
                                    className="text-[9px] font-semibold px-1.5 py-0.2 rounded badge-neutral"
                                  >
                                    {SLOT_SHORT_LABEL[s]}
                                  </span>
                                ))}
                              </div>
                              <span className="text-[10px] font-mono text-[var(--text-muted)]">
                                {rx.doctor_name || `BS #${rx.doctor_user_id}`}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 2. Kết quả Xét nghiệm gần nhất */}
                <div className="p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                      <Flask size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                      Xét nghiệm gần nhất ({lab_results.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigateSection("labs")}
                      className="no-print inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                    >
                      Xem tất cả
                      <ArrowRight size={11} weight="bold" aria-hidden="true" />
                    </button>
                  </div>

                  {lab_results.length === 0 ? (
                    <div className="text-xs text-[var(--text-muted)]">Chưa có kết quả xét nghiệm nào.</div>
                  ) : (
                    <div className="divide-y divide-[var(--border-default)]">
                      {evaluatedLabs.slice(0, 3).map(({ lab, evalResult }) => {
                        const toneCls =
                          evalResult.tone === "danger"
                            ? "badge-danger"
                            : evalResult.tone === "warn"
                            ? "badge-warn"
                            : "badge-safe";
                        const markerColor =
                          evalResult.tone === "danger"
                            ? "var(--status-danger)"
                            : evalResult.tone === "warn"
                            ? "var(--status-warn)"
                            : "var(--status-safe)";
                        return (
                          <div key={lab.id} className="py-2.5 first:pt-0 last:pb-0 text-xs space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[var(--text-primary)] truncate">{lab.test_name}</span>
                              <span className={`shrink-0 text-[9px] font-semibold px-1.5 py-0.5 rounded ${toneCls}`}>
                                {evalResult.label}
                              </span>
                            </div>
                            <div className="font-mono text-[11px] font-bold text-[var(--text-primary)]">
                              {lab.result_value}
                            </div>
                            <div className="relative h-1.5 rounded-full bg-[var(--border-default)] overflow-hidden">
                              <div
                                className="absolute inset-y-0 left-[22%] right-[22%] rounded-full opacity-35"
                                style={{ backgroundColor: "var(--status-safe)" }}
                              />
                              <div
                                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-2.5 w-2.5 rounded-full border border-[var(--bg-surface)]"
                                style={{ left: `${evalResult.positionPct}%`, backgroundColor: markerColor }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 3. Lịch khám gần đây */}
                <div className="p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                      <CalendarBlank
                        size={15}
                        weight="duotone"
                        className="text-[var(--accent-brand)]"
                        aria-hidden="true"
                      />
                      Lịch khám của tôi ({appointments.length})
                    </span>
                    <button
                      type="button"
                      onClick={onGoToAppointments}
                      className="no-print inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                    >
                      Quản lý
                      <ArrowRight size={11} weight="bold" aria-hidden="true" />
                    </button>
                  </div>

                  {appointments.length === 0 ? (
                    <div className="text-xs text-[var(--text-muted)]">Bạn chưa đăng ký lịch khám nào.</div>
                  ) : (
                    <div className="divide-y divide-[var(--border-default)]">
                      {appointments.slice(0, 2).map((ap) => {
                        const st = APPT_STATUS_LABELS[ap.status] ?? { label: ap.status, cls: "badge-neutral" };
                        return (
                          <div key={ap.id} className="py-2.5 first:pt-0 last:pb-0 text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-[var(--text-primary)]">
                                Lượt #{ap.id} · {ap.preferred_date}
                              </span>
                              <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded ${st.cls}`}>
                                {st.label}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--text-secondary)] line-clamp-2">{ap.reason}</div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </aside>
            </motion.div>
          ) : section === "prescriptions" ? (
            /* ---------- MỤC 2: ĐƠN THUỐC ĐIỆN TỬ CHUYÊN BIỆT ---------- */
            <motion.section
              key="portal-prescriptions"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
            >
              {/* Dải Lịch Uống thuốc Theo Khung giờ trong Ngày (Unified 4-Column Ribbon) */}
              <div className="border-b border-[var(--border-default)] rail-tint">
                <div className="px-5 sm:px-7 pt-4 pb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2">
                    <Clock size={16} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                    <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[var(--text-primary)]">
                      Lịch uống thuốc hằng ngày theo đơn hiện hành
                    </h3>
                  </div>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Tự động phân bổ từ hướng dẫn của Bác sĩ · Luôn đối chiếu liều trước khi uống
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-default)] border-t border-[var(--border-default)]">
                  {SLOT_META.map(({ id, label, timeHint, Icon }) => {
                    const slotItems = medicationSchedule[id];
                    return (
                      <div key={id} className="p-4 sm:px-5 space-y-2.5 bg-[var(--bg-surface)]/55">
                        <div className="flex items-center justify-between gap-2">
                          <div className="inline-flex items-center gap-1.5">
                            <Icon size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                            <span className="text-xs font-bold text-[var(--text-primary)]">{label}</span>
                          </div>
                          <span className="text-[10px] font-mono text-[var(--text-muted)]">{timeHint}</span>
                        </div>
                        {slotItems.length === 0 ? (
                          <div className="text-[11px] text-[var(--text-muted)] py-1">Không có thuốc buổi này</div>
                        ) : (
                          <ul className="space-y-1.5">
                            {slotItems.map((item) => (
                              <li key={item.id} className="text-xs space-y-0.5">
                                <div className="font-semibold text-[var(--text-primary)]">{item.name}</div>
                                <div className="text-[10px] font-mono text-[var(--accent-brand-text)]">{item.dosage}</div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Thanh Tìm kiếm & In Đơn thuốc */}
              <div className="no-print px-5 sm:px-7 py-3.5 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <MagnifyingGlass
                    size={14}
                    weight="bold"
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={rxSearch}
                    onChange={(e) => setRxSearch(e.target.value)}
                    placeholder="Tìm tên thuốc, liều lượng hoặc bác sĩ kê đơn…"
                    className="w-full rounded-lg aegis-input pl-8 pr-7 py-1.5 text-xs"
                  />
                  {rxSearch && (
                    <button
                      type="button"
                      onClick={() => setRxSearch("")}
                      aria-label="Xóa từ khóa tìm thuốc"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X size={13} weight="bold" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
                    Hiển thị {filteredPrescriptions.length}/{prescriptions.length} đơn thuốc
                  </span>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer whitespace-nowrap"
                  >
                    <Printer size={14} weight="bold" aria-hidden="true" />
                    In đơn thuốc điện tử
                  </button>
                </div>
              </div>

              {/* Danh sách Phiếu Đơn thuốc Điện tử Chi tiết */}
              <div className="p-5 sm:p-7">
                {filteredPrescriptions.length === 0 ? (
                  <div className="py-12 text-center space-y-2">
                    <Pill size={30} weight="duotone" className="mx-auto text-[var(--text-muted)]" />
                    <div className="text-sm font-semibold text-[var(--text-primary)]">
                      {prescriptions.length === 0
                        ? "Bạn chưa có đơn thuốc điện tử nào"
                        : "Không tìm thấy đơn thuốc khớp từ khóa"}
                    </div>
                    <p className="text-xs text-[var(--text-muted)]">
                      Đơn thuốc sẽ tự động hiển thị tại đây ngay khi Bác sĩ ký kê đơn sau buổi khám.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-default)] border-t border-b border-[var(--border-default)]">
                    {filteredPrescriptions.map((rx) => {
                      const slots = categorizePrescriptionSlot(rx.dosage, rx.instructions);
                      return (
                        <article
                          key={rx.id}
                          className="py-4 grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start"
                        >
                          {/* Cột trái (4/12): Mã đơn + Tên thuốc + Liều dùng */}
                          <div className="lg:col-span-4 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded badge-neutral">
                                #RX-{String(rx.id).padStart(3, "0")}
                              </span>
                              <div className="flex items-center gap-1">
                                {slots.map((s) => (
                                  <span
                                    key={s}
                                    className="text-[10px] font-semibold px-1.5 py-0.5 rounded badge-brand"
                                  >
                                    {SLOT_SHORT_LABEL[s]}
                                  </span>
                                ))}
                              </div>
                            </div>
                            <h4 className="text-base font-bold text-[var(--text-primary)] heading-tight">
                              {rx.medication_name}
                            </h4>
                            <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[var(--accent-brand-text)]">
                              <Pill size={13} weight="duotone" aria-hidden="true" />
                              {rx.dosage}
                            </div>
                          </div>

                          {/* Cột giữa (5/12): Hướng dẫn sử dụng của Bác sĩ */}
                          <div className="lg:col-span-5 space-y-1">
                            <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                              Hướng dẫn sử dụng
                            </div>
                            <p className="text-[13px] text-[var(--text-primary)] leading-relaxed">
                              {rx.instructions}
                            </p>
                            {allergyAlert && (
                              <div className="text-[11px] text-[var(--status-danger-text)] inline-flex items-center gap-1 pt-0.5">
                                <ShieldCheck size={12} weight="bold" aria-hidden="true" />
                                Lưu ý đối chiếu dị ứng trước khi dùng: {patient.allergies}
                              </div>
                            )}
                          </div>

                          {/* Cột phải (3/12): Bác sĩ ký đơn & Ngày kê */}
                          <div className="lg:col-span-3 lg:text-right space-y-1 text-xs">
                            <div className="inline-flex lg:justify-end items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                              <Stethoscope size={13} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                              {rx.doctor_name || `Bác sĩ #${rx.doctor_user_id}`}
                            </div>
                            <div className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
                              Kê ngày {new Date(rx.created_at).toLocaleString("vi-VN")}
                            </div>
                            <div className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded badge-safe">
                              <CheckCircle size={11} weight="bold" aria-hidden="true" />
                              Đơn điện tử hợp lệ
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.section>
          ) : (
            /* ---------- MỤC 3: KẾT QUẢ XÉT NGHIỆM CẬN LÂM SÀNG ---------- */
            <motion.section
              key="portal-labs"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
            >
              <div className="px-5 sm:px-7 py-3.5 border-b border-[var(--border-default)] rail-tint flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "all", label: `Tất cả (${lab_results.length})` },
                      { id: "attention", label: `Cần lưu ý (${labAttentionCount})` },
                      { id: "normal", label: `Trong ngưỡng (${lab_results.length - labAttentionCount})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setLabFilter(f.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                        labFilter === f.id
                          ? "bg-[var(--accent-brand)] text-white"
                          : "bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Vùng xanh trên thanh đo biểu thị khoảng tham chiếu bình thường
                </span>
              </div>

              {filteredLabs.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                  Không có phiếu xét nghiệm nào trong nhóm này.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0">
                  {filteredLabs.map(({ lab, evalResult }) => {
                    const toneCls =
                      evalResult.tone === "danger"
                        ? "badge-danger"
                        : evalResult.tone === "warn"
                        ? "badge-warn"
                        : "badge-safe";
                    const markerColor =
                      evalResult.tone === "danger"
                        ? "var(--status-danger)"
                        : evalResult.tone === "warn"
                        ? "var(--status-warn)"
                        : "var(--status-safe)";
                    return (
                      <div
                        key={lab.id}
                        className="p-5 sm:p-6 border-b md:odd:border-r border-[var(--border-default)] space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h4 className="text-sm font-bold text-[var(--text-primary)]">{lab.test_name}</h4>
                            <div className="text-[11px] font-mono text-[var(--text-muted)]">
                              Phiếu #{lab.id} · {new Date(lab.collected_at).toLocaleString("vi-VN")}
                            </div>
                          </div>
                          <span className={`shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-md ${toneCls}`}>
                            {evalResult.label}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="font-mono text-sm font-bold text-[var(--text-primary)]">
                            {lab.result_value}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--text-muted)]">
                            Tham chiếu: {lab.reference_range}
                          </span>
                        </div>

                        <div className="relative h-2 rounded-full bg-[var(--border-default)] overflow-hidden">
                          <div
                            className="absolute inset-y-0 left-[22%] right-[22%] rounded-full opacity-35"
                            style={{ backgroundColor: "var(--status-safe)" }}
                          />
                          <div
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-3 w-3 rounded-full border-2 border-[var(--bg-surface)]"
                            style={{ left: `${evalResult.positionPct}%`, backgroundColor: markerColor }}
                          />
                        </div>

                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                          <strong className="text-[var(--text-primary)]">Nhận định của Bác sĩ: </strong>
                          {lab.interpretation}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.section>
          )}
        </AnimatePresence>
      </motion.div>

      <PatientProfileEditModal
        open={editProfileOpen}
        patient={patient}
        saving={savingProfile}
        onClose={() => setEditProfileOpen(false)}
        onSave={handleSaveProfile}
      />
    </>
  );
}
