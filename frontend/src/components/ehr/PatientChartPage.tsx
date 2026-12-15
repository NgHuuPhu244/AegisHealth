import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowClockwise,
  ArrowLeft,
  CalendarBlank,
  Check,
  ClipboardText,
  Clock,
  ClockCounterClockwise,
  Drop,
  FileText,
  FirstAidKit,
  Flask,
  IdentificationCard,
  LockSimple,
  PencilSimple,
  Phone,
  Pill,
  Plus,
  Printer,
  ShieldCheck,
  Sparkle,
  Stethoscope,
  User,
  WarningOctagon,
} from "@phosphor-icons/react";
import {
  ApiRequestError,
  fetchPatientCdssApi,
  fetchPatientChartApi,
  finalizeRecordApi,
  patchRecordApi,
} from "../../lib/api";
import {
  DEFAULT_VITALS_FORM,
  calculateAgeFromDob,
  parseSoapNote,
  parseVitalsToForm,
  serializeVitalsFromForm,
  type StructuredVitals,
} from "../../lib/clinicalData";
import { evaluateLabReference } from "../../lib/socLabels";
import type { CdssAssessmentResponse, MedicalRecord, PatientChartResponse, UserSummary } from "../../types";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { useToast } from "../ui/ToastProvider";
import { ClinicalAssistantPanel } from "./ClinicalAssistantPanel";
import { VitalsTelemetryPanel, type VitalHistoryPoint } from "./VitalsTelemetryPanel";

type ChartTab = "overview" | "cdss" | "timeline" | "labs" | "orders";

interface Props {
  gatewayUrl: string;
  token: string;
  user: UserSummary;
  patientId: number;
  initialRecordId?: number | null;
  refreshKey: number;
  canGoBack: boolean;
  onBack: () => void;
  onOpenCreateRecord: (patientId: number) => void;
  onOpenCreateRx: (patientId: number) => void;
  onOpenCreateLab: (patientId: number) => void;
  onGoToAppointments: () => void;
  onRecordMutated?: (updated: MedicalRecord) => void;
  onSessionRevoked?: (reason: string) => void;
}

const APPT_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  WAITING: { label: "Chờ tiếp nhận", cls: "badge-warn" },
  TRIAGED: { label: "Đã Triage", cls: "badge-brand" },
  IN_EXAM: { label: "Đang khám", cls: "badge-anomaly" },
  COMPLETED: { label: "Hoàn tất", cls: "badge-safe" },
  CANCELLED: { label: "Đã hủy", cls: "badge-neutral" },
};

function hasActiveAllergy(text: string | undefined): boolean {
  if (!text) return false;
  const low = text.trim().toLowerCase();
  if (!low) return false;
  return !low.startsWith("chưa ghi nhận") && !low.startsWith("không có") && !low.startsWith("không ghi nhận");
}

export function PatientChartPage({
  gatewayUrl,
  token,
  user,
  patientId,
  initialRecordId,
  refreshKey,
  canGoBack,
  onBack,
  onOpenCreateRecord,
  onOpenCreateRx,
  onOpenCreateLab,
  onGoToAppointments,
  onRecordMutated,
  onSessionRevoked,
}: Props) {
  const { pushToast } = useToast();
  const [chart, setChart] = useState<PatientChartResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ChartTab>("overview");
  const [selectedRecordId, setSelectedRecordId] = useState<number | null>(initialRecordId ?? null);

  const [editing, setEditing] = useState(false);
  const [draftDiagnosis, setDraftDiagnosis] = useState("");
  const [draftNotes, setDraftNotes] = useState("");
  const [draftVitals, setDraftVitals] = useState<StructuredVitals>(DEFAULT_VITALS_FORM);
  const [savingEdit, setSavingEdit] = useState(false);

  const [finalizeTarget, setFinalizeTarget] = useState<MedicalRecord | null>(null);
  const [finalizing, setFinalizing] = useState(false);

  const canUseCdss = user.role === "DOCTOR" || user.role === "NURSE" || user.role === "ADMIN";
  const [cdss, setCdss] = useState<CdssAssessmentResponse | null>(null);
  const [loadingCdss, setLoadingCdss] = useState(false);
  const [runningDeepAi, setRunningDeepAi] = useState(false);
  const [cdssError, setCdssError] = useState<string | null>(null);

  const loadCdss = useCallback(
    async (useLlm = false) => {
      if (!canUseCdss) return;
      if (useLlm) setRunningDeepAi(true);
      else setLoadingCdss(true);
      setCdssError(null);
      try {
        const res = await fetchPatientCdssApi(gatewayUrl, token, patientId, useLlm ? { useLlm: true } : undefined);
        setCdss(res);
        if (useLlm) {
          pushToast({
            tone: res.llm_narrative ? "success" : "warning",
            title: res.llm_narrative
              ? "Đã tổng hợp nhận định nâng cao bằng Gemini AI"
              : "Đang dùng CDSS Rule-Engine cục bộ",
            description:
              res.llm_status_note ||
              (res.llm_narrative
                ? "Bác sĩ xem chi tiết ở cột Nhận định tổng hợp."
                : "Chưa cấu hình GEMINI_API_KEY — hệ thống tự fallback an toàn sang Rule-Engine y khoa."),
          });
        }
      } catch (err: unknown) {
        setCdssError(err instanceof Error ? err.message : "Không tải được phân tích CDSS.");
      } finally {
        setLoadingCdss(false);
        setRunningDeepAi(false);
      }
    },
    [canUseCdss, gatewayUrl, token, patientId, pushToast]
  );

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
      setError(err instanceof Error ? err.message : "Không tải được hồ sơ bệnh nhân.");
    } finally {
      setLoading(false);
    }
  }, [gatewayUrl, token, patientId, initialRecordId, onSessionRevoked]);

  useEffect(() => {
    setSelectedRecordId(initialRecordId ?? null);
    setEditing(false);
    setActiveTab("overview");
  }, [patientId, initialRecordId]);

  useEffect(() => {
    void loadChart();
    if (canUseCdss) {
      void loadCdss(false);
    }
  }, [loadChart, loadCdss, canUseCdss, refreshKey]);

  const selectedRecord = useMemo(() => {
    if (!chart) return null;
    return chart.records.find((r) => r.id === selectedRecordId) ?? chart.records[0] ?? null;
  }, [chart, selectedRecordId]);

  const soapBlocks = useMemo(
    () => (selectedRecord ? parseSoapNote(selectedRecord.clinical_notes) : null),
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
          label: `BA #${r.id}`,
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
          label: `Triage #${ap.id}`,
          subLabel: `Sàng lọc · ${ap.preferred_date}`,
          vitalsRaw: ap.triage_vitals,
        },
      });
    }

    items.sort((a, b) => a.ts - b.ts);
    return items.map((x) => x.point);
  }, [chart]);

  const problemList = useMemo(() => {
    if (!chart) return [];
    const seen = new Map<string, { code: string; diagnosis: string; count: number; latestStatus: string }>();
    for (const r of chart.records) {
      const existing = seen.get(r.icd10_code);
      if (!existing) {
        seen.set(r.icd10_code, {
          code: r.icd10_code,
          diagnosis: r.diagnosis,
          count: 1,
          latestStatus: r.status,
        });
      } else {
        existing.count += 1;
      }
    }
    return Array.from(seen.values());
  }, [chart]);

  const canEdit = user.role === "DOCTOR" || user.role === "NURSE" || user.role === "ADMIN";
  const canPrescribe = user.role === "DOCTOR" || user.role === "ADMIN";
  const canCreateLab = user.role === "DOCTOR" || user.role === "NURSE" || user.role === "ADMIN";

  function beginEditRecord(rec: MedicalRecord) {
    setDraftDiagnosis(rec.diagnosis);
    setDraftNotes(rec.clinical_notes);
    setDraftVitals({ ...DEFAULT_VITALS_FORM, ...parseVitalsToForm(rec.vitals_summary) });
    setEditing(true);
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRecord) return;
    setSavingEdit(true);
    try {
      const payload: { vitals_summary: string; clinical_notes: string; diagnosis?: string } = {
        vitals_summary: serializeVitalsFromForm(draftVitals),
        clinical_notes: draftNotes.trim(),
      };
      if (user.role === "DOCTOR" || user.role === "ADMIN") {
        payload.diagnosis = draftDiagnosis.trim();
      }
      const updated = await patchRecordApi(gatewayUrl, token, selectedRecord.id, payload);
      setChart((prev) =>
        prev
          ? { ...prev, records: prev.records.map((r) => (r.id === updated.id ? updated : r)) }
          : prev
      );
      onRecordMutated?.(updated);
      setEditing(false);
      pushToast({
        tone: "success",
        title: `Đã lưu cập nhật bệnh án #${updated.id}`,
        description: `Bệnh nhân ${updated.patient_name}`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Cập nhật bệnh án thất bại",
        description: err instanceof Error ? err.message : "Yêu cầu bị từ chối.",
      });
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmFinalize() {
    if (!finalizeTarget) return;
    setFinalizing(true);
    try {
      const updated = await finalizeRecordApi(gatewayUrl, token, finalizeTarget.id);
      setChart((prev) =>
        prev
          ? { ...prev, records: prev.records.map((r) => (r.id === updated.id ? updated : r)) }
          : prev
      );
      onRecordMutated?.(updated);
      setFinalizeTarget(null);
      setEditing(false);
      pushToast({
        tone: "success",
        title: `Đã chốt bệnh án #${updated.id} (FINALIZED)`,
        description: "Hồ sơ đã được khóa chỉnh sửa theo quy chuẩn EMR.",
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Không thể chốt bệnh án",
        description: err instanceof Error ? err.message : "Yêu cầu bị từ chối.",
      });
    } finally {
      setFinalizing(false);
    }
  }

  if (loading && !chart) {
    return (
      <div className="paper-sheet rounded-2xl overflow-hidden animate-pulse">
        <div className="h-36 bg-[var(--bg-subtle)]" />
        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-8 p-6 space-y-4">
            <div className="h-36 rounded-xl bg-[var(--bg-subtle)]" />
            <div className="h-52 rounded-xl bg-[var(--bg-subtle)]" />
          </div>
          <div className="lg:col-span-4 rail-tint p-6 space-y-4 border-l border-[var(--border-default)]">
            <div className="h-24 rounded-xl bg-[var(--bg-subtle)]" />
            <div className="h-36 rounded-xl bg-[var(--bg-subtle)]" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !chart) {
    return (
      <div className="paper-sheet rounded-2xl p-10 text-center space-y-3">
        <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl badge-danger">
          <WarningOctagon size={22} weight="duotone" aria-hidden="true" />
        </div>
        <div className="text-sm font-bold text-[var(--text-primary)]">
          {error || "Không tìm thấy hồ sơ bệnh nhân"}
        </div>
        <div className="flex items-center justify-center gap-2">
          {canGoBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
            >
              <ArrowLeft size={14} weight="bold" aria-hidden="true" />
              Quay lại danh sách
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadChart()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            <ArrowClockwise size={14} weight="bold" aria-hidden="true" />
            Tải lại
          </button>
        </div>
      </div>
    );
  }

  const { patient, records, lab_results, prescriptions, appointments } = chart;
  const age = calculateAgeFromDob(patient.dob);
  const allergyAlert = hasActiveAllergy(patient.allergies);
  const restrictedCount = records.filter((r) => r.sensitivity_level === "RESTRICTED").length;

  const cdssHazardCount = cdss?.hazards.length ?? 0;
  const cdssHighCount = cdss?.hazards.filter((h) => h.severity === "HIGH").length ?? 0;

  const CHART_TABS: Array<{ id: ChartTab; label: string; count?: number; tone?: "danger" | "warn" }> = [
    { id: "overview", label: "Tổng quan & Bệnh án" },
    ...(canUseCdss
      ? [
          {
            id: "cdss" as const,
            label: "Trợ lý Bệnh án (CDSS)",
            count: cdssHazardCount,
            tone: cdssHighCount > 0 ? ("danger" as const) : cdssHazardCount > 0 ? ("warn" as const) : undefined,
          },
        ]
      : []),
    { id: "timeline", label: "Lịch sử đợt khám", count: records.length },
    { id: "labs", label: "Xét nghiệm", count: lab_results.length },
    { id: "orders", label: "Đơn thuốc & Lịch khám", count: prescriptions.length + appointments.length },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      className="paper-sheet rounded-2xl overflow-hidden"
    >
      {/* ================= 1. HERO DOSSIER BANNER (ĐỒNG BỘ SÁNG LÂM SÀNG / TỐI OBSIDIAN) ================= */}
      <header className="clinical-dossier-hero px-5 sm:px-7 py-5 sm:py-6">
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            {canGoBack && (
              <button
                type="button"
                onClick={onBack}
                title="Quay lại danh sách bệnh nhân"
                className="no-print mt-0.5 inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--text-secondary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand-text)] transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft size={14} weight="bold" aria-hidden="true" />
                <span className="hidden sm:inline">Danh sách</span>
              </button>
            )}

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
                {restrictedCount > 0 && (
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold px-2 py-0.5 rounded-md badge-danger">
                    <LockSimple size={11} weight="bold" aria-hidden="true" />
                    RESTRICTED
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
                  {patient.department_name || "Đa khoa"}
                </span>
                {patient.assigned_doctor_names && patient.assigned_doctor_names.length > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Stethoscope size={13} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                    Phụ trách:{" "}
                    <strong className="text-[var(--text-primary)]">{patient.assigned_doctor_names.join(", ")}</strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Cụm nút hành động đồng nhất 1 sắc độ Brand Teal xuyên suốt hệ thống */}
          <div className="no-print flex flex-wrap items-center gap-2 shrink-0">
            {user.role === "PATIENT" && (
              <button
                type="button"
                onClick={onGoToAppointments}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
              >
                <CalendarBlank size={14} weight="bold" aria-hidden="true" />
                Đăng ký khám bệnh
              </button>
            )}
            {canPrescribe && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenCreateRecord(patient.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                >
                  <Plus size={14} weight="bold" aria-hidden="true" />
                  Lập bệnh án
                </button>
                <button
                  type="button"
                  onClick={() => onOpenCreateRx(patient.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand-text)] cursor-pointer whitespace-nowrap"
                >
                  <Pill size={14} weight="duotone" aria-hidden="true" />
                  Kê đơn
                </button>
              </>
            )}
            {canCreateLab && (
              <button
                type="button"
                onClick={() => onOpenCreateLab(patient.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand-text)] cursor-pointer whitespace-nowrap"
              >
                <Flask size={14} weight="duotone" aria-hidden="true" />
                Xét nghiệm
              </button>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              title="In / Lưu PDF hồ sơ bệnh án"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)]/75 px-2.5 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
            >
              <Printer size={14} weight="duotone" aria-hidden="true" />
              <span className="hidden xl:inline">In bệnh án</span>
            </button>
          </div>
        </div>
      </header>

      {/* ================= 2. DẢI AN TOÀN LÂM SÀNG (DỊ ỨNG + BỆNH NỀN — LIỀN KHỐI KHÔNG HỘP LỒNG) ================= */}
      <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--border-default)] border-b border-[var(--border-default)] text-xs">
        <div
          className={`px-5 sm:px-7 py-2.5 flex items-center gap-2.5 ${
            allergyAlert ? "bg-[var(--status-danger-soft)] text-[var(--status-danger-text)]" : "rail-tint text-[var(--text-secondary)]"
          }`}
        >
          {allergyAlert ? (
            <WarningOctagon size={16} weight="fill" className="shrink-0" aria-hidden="true" />
          ) : (
            <ShieldCheck size={16} weight="duotone" className="shrink-0 text-[var(--status-safe)]" aria-hidden="true" />
          )}
          <div className="min-w-0 truncate">
            <span className="font-bold uppercase text-[10px] tracking-wider mr-2">
              {allergyAlert ? "Cảnh báo dị ứng" : "Dị ứng"}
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
              Bệnh nền
            </span>
            <span className="text-[var(--text-primary)] font-medium">
              {patient.chronic_conditions || "Chưa ghi nhận bệnh nền mạn tính"}
            </span>
          </div>
        </div>
      </div>

      {/* ================= 3. THANH 4 TAB KIỂU GẠCH CHÂN SẮC NÉT (LINEAR STYLE) ================= */}
      <div className="no-print px-5 sm:px-7 border-b border-[var(--border-default)] flex items-center justify-between gap-4 overflow-x-auto bg-[var(--bg-surface)]">
        <div className="flex items-center gap-1">
          {CHART_TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`relative px-3.5 py-3 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  active ? "text-[var(--accent-brand-text)]" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {t.label}
                  {typeof t.count === "number" && (
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.2 rounded-full ${
                        t.tone === "danger"
                          ? "badge-danger"
                          : t.tone === "warn"
                          ? "badge-warn"
                          : active
                          ? "badge-brand"
                          : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                      }`}
                    >
                      {t.count}
                    </span>
                  )}
                </span>
                {active && (
                  <motion.span
                    layoutId="patient-chart-underline"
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
          aria-label="Làm mới hồ sơ bệnh nhân"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
        >
          <ArrowClockwise size={14} aria-hidden="true" />
        </button>
      </div>

      {/* ================= 4. VÙNG NỘI DUNG KIẾN TRÚC CHIA VÙNG LIỀN KHỐI ================= */}
      <AnimatePresence mode="wait">
        {activeTab === "overview" ? (
          <motion.div
            key="tab-overview"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="grid grid-cols-1 lg:grid-cols-12"
          >
            {/* CỘT TRÁI 8/12: BỆNH ÁN CHÍNH TRÊN GIẤY Y KHOA SẠCH (0 HỘP LỒNG HỘP) */}
            <div className="lg:col-span-8 p-5 sm:p-7 space-y-7 lg:border-r border-[var(--border-default)]">
              {/* Chọn đợt khám kiểu thanh mảnh nếu có nhiều hồ sơ */}
              {records.length > 1 && (
                <div className="no-print flex flex-wrap items-center gap-2 pb-4 border-b border-[var(--border-default)]">
                  <span className="text-[11px] font-semibold text-[var(--text-muted)] mr-1">
                    Đợt khám ({records.length}):
                  </span>
                  {records.map((r) => {
                    const active = selectedRecord?.id === r.id;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setSelectedRecordId(r.id);
                          setEditing(false);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer border transition-colors ${
                          active
                            ? "bg-[var(--accent-brand)] text-white border-[var(--accent-brand)]"
                            : "border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-brand)]"
                        }`}
                      >
                        <span className="font-mono">#{r.id}</span>
                        <span>{r.icd10_code}</span>
                        {r.status === "FINALIZED" && <LockSimple size={11} weight="bold" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedRecord ? (
                <>
                  {/* Sân khấu Sinh hiệu bất đối xứng + Biểu đồ Xu hướng */}
                  <VitalsTelemetryPanel
                    vitalsSummary={selectedRecord.vitals_summary}
                    historyPoints={vitalHistory}
                  />

                  {/* TỜ BỆNH ÁN CHẨN ĐOÁN CHUẨN SOAP KIỂU EDITORIAL 2 CỘT (KHÔNG DÙNG 4 HỘP BẰNG NHAU!) */}
                  <section className="pt-6 border-t border-[var(--border-default)] space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[var(--text-muted)]">
                          <span className="font-semibold text-[var(--text-primary)]">
                            Hồ sơ #{selectedRecord.id}
                          </span>
                          <span>·</span>
                          <span>Cập nhật {new Date(selectedRecord.updated_at).toLocaleString("vi-VN")}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md badge-brand">
                            {selectedRecord.icd10_code}
                          </span>
                          <h3 className="text-lg font-bold text-[var(--text-primary)] heading-tight">
                            {selectedRecord.diagnosis}
                          </h3>
                        </div>
                      </div>

                      <div className="no-print flex flex-wrap items-center gap-2 shrink-0">
                        {selectedRecord.status === "FINALIZED" ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold px-2.5 py-1 rounded-lg badge-safe">
                            <LockSimple size={12} weight="bold" aria-hidden="true" />
                            ĐÃ CHỐT
                          </span>
                        ) : (
                          <span className="text-[11px] font-mono font-semibold px-2 py-1 rounded-lg badge-neutral">
                            ĐANG ĐIỀU TRỊ
                          </span>
                        )}

                        {canEdit && !editing && (selectedRecord.status !== "FINALIZED" || user.role === "ADMIN") && (
                          <button
                            type="button"
                            onClick={() => beginEditRecord(selectedRecord)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                          >
                            <PencilSimple size={13} weight="bold" aria-hidden="true" />
                            Cập nhật
                          </button>
                        )}

                        {canPrescribe && !editing && selectedRecord.status !== "FINALIZED" && (
                          <button
                            type="button"
                            onClick={() => setFinalizeTarget(selectedRecord)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-brand)] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer"
                          >
                            <LockSimple size={13} weight="bold" aria-hidden="true" />
                            Chốt bệnh án
                          </button>
                        )}
                      </div>
                    </div>

                    {editing ? (
                      <form onSubmit={handleSaveEdit} className="space-y-4 pt-2">
                        {(user.role === "DOCTOR" || user.role === "ADMIN") && (
                          <div className="space-y-1">
                            <label htmlFor="chart-edit-diag" className="block text-xs font-semibold text-[var(--text-primary)]">
                              Chẩn đoán chính
                            </label>
                            <input
                              id="chart-edit-diag"
                              type="text"
                              required
                              value={draftDiagnosis}
                              onChange={(e) => setDraftDiagnosis(e.target.value)}
                              className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                            />
                          </div>
                        )}

                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-[var(--text-primary)]">
                            Cập nhật 6 chỉ số sinh hiệu &amp; BMI
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            {[
                              { id: "ce-sys", label: "HA tâm thu", key: "systolic" as const },
                              { id: "ce-dia", label: "HA tâm trương", key: "diastolic" as const },
                              { id: "ce-hr", label: "Nhịp tim (l/p)", key: "heartRate" as const },
                              { id: "ce-spo2", label: "SpO₂ (%)", key: "spo2" as const },
                              { id: "ce-temp", label: "Thân nhiệt (°C)", key: "temp" as const, step: "0.1" },
                              { id: "ce-rr", label: "Nhịp thở (l/p)", key: "respRate" as const },
                              { id: "ce-w", label: "Cân nặng (kg)", key: "weightKg" as const, step: "0.1" },
                              { id: "ce-h", label: "Chiều cao (cm)", key: "heightCm" as const },
                            ].map((f) => (
                              <div key={f.id} className="space-y-1">
                                <label htmlFor={f.id} className="block text-[10px] font-medium text-[var(--text-muted)]">
                                  {f.label}
                                </label>
                                <input
                                  id={f.id}
                                  type="number"
                                  step={f.step}
                                  value={draftVitals[f.key]}
                                  onChange={(e) =>
                                    setDraftVitals((prev) => ({ ...prev, [f.key]: e.target.value }))
                                  }
                                  className="no-spinner w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs font-mono"
                                />
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label htmlFor="chart-edit-notes" className="block text-xs font-semibold text-[var(--text-primary)]">
                            Diễn tiến &amp; Bệnh án lâm sàng (giữ cấu trúc SOAP [S - ...])
                          </label>
                          <textarea
                            id="chart-edit-notes"
                            rows={8}
                            required
                            value={draftNotes}
                            onChange={(e) => setDraftNotes(e.target.value)}
                            className="w-full rounded-lg aegis-input px-3 py-2 text-xs leading-relaxed font-sans"
                          />
                        </div>

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={savingEdit}
                            onClick={() => setEditing(false)}
                            className="rounded-lg border border-[var(--border-strong)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                          >
                            Hủy
                          </button>
                          <button
                            type="submit"
                            disabled={savingEdit}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer disabled:opacity-50"
                          >
                            <Check size={14} weight="bold" aria-hidden="true" />
                            {savingEdit ? "Đang lưu…" : "Lưu thay đổi"}
                          </button>
                        </div>
                      </form>
                    ) : soapBlocks ? (
                      /* Bố cục tờ bệnh án Editorial 2 cột (Nhãn trái 170px | Nội dung y khoa phải tối đa 68ch, ngăn bằng hairline) */
                      <div className="divide-y divide-[var(--border-default)] border-t border-[var(--border-default)]">
                        {soapBlocks.map((blk, idx) => (
                          <div
                            key={idx}
                            className={`py-4 grid grid-cols-1 sm:grid-cols-12 gap-3 sm:gap-5 items-start ${
                              blk.tone === "plan"
                                ? "bg-[var(--accent-brand-soft)]/45 -mx-5 sm:-mx-7 px-5 sm:px-7"
                                : blk.tone === "allergy"
                                ? "bg-[var(--status-danger-soft)]/55 -mx-5 sm:-mx-7 px-5 sm:px-7"
                                : ""
                            }`}
                          >
                            <div className="sm:col-span-4 flex items-center gap-2 pt-0.5">
                              <span
                                className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded ${
                                  blk.tone === "plan"
                                    ? "bg-[var(--accent-brand)] text-white"
                                    : blk.tone === "allergy"
                                    ? "bg-[var(--status-danger)] text-white"
                                    : "badge-neutral"
                                }`}
                              >
                                {blk.tag}
                              </span>
                              <span className="text-xs font-bold text-[var(--text-primary)] leading-snug">
                                {blk.title.replace(/^[^\s-]+\s*-\s*/, "")}
                              </span>
                            </div>
                            <p className="sm:col-span-8 text-[13px] text-[var(--text-secondary)] leading-[1.7] max-w-[68ch] whitespace-pre-line">
                              {blk.content}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="pt-3 border-t border-[var(--border-default)] text-[13px] text-[var(--text-secondary)] leading-[1.7] max-w-[68ch] whitespace-pre-line">
                        {selectedRecord.clinical_notes}
                      </div>
                    )}
                  </section>
                </>
              ) : (
                <div className="py-12 text-center space-y-3">
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    Bệnh nhân chưa có hồ sơ bệnh án nào
                  </div>
                  {canPrescribe && (
                    <button
                      type="button"
                      onClick={() => onOpenCreateRecord(patient.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Plus size={14} weight="bold" aria-hidden="true" />
                      Lập bệnh án đầu tiên
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* CỘT PHẢI 4/12: THANH INSPECTOR LÂM SÀNG TINT MÁT (CHIA VẠCH HAIRLINE, 0 HỘP LỒNG HỘP) */}
            <aside className="lg:col-span-4 rail-tint divide-y divide-[var(--border-default)]">
              {/* 0. Tóm tắt nhanh Trợ lý CDSS & Nguy cơ tiềm ẩn */}
              {canUseCdss && cdss && (
                <div className="p-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                      <Sparkle size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                      Trợ lý Bệnh án (CDSS)
                    </span>
                    <span
                      className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded ${
                        cdss.overall_risk === "HIGH"
                          ? "badge-danger"
                          : cdss.overall_risk === "MEDIUM"
                          ? "badge-warn"
                          : "badge-safe"
                      }`}
                    >
                      NEWS2: {cdss.news2.total_score}đ
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    {cdss.hazards.length > 0
                      ? `Phát hiện ${cdss.hazards.length} nguy cơ tiềm ẩn (${cdssHighCount} mức cao): ${cdss.hazards[0].title}.`
                      : "Sinh hiệu, xét nghiệm và đơn thuốc hiện ổn định."}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab("cdss")}
                    className="no-print text-[11px] font-semibold text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                  >
                    Mở phân tích nguy cơ tiềm ẩn →
                  </button>
                </div>
              )}

              {/* 1. Danh sách Chẩn đoán (Problem List) */}
              <div className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                    <ClipboardText size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                    Vấn đề y khoa (ICD-10)
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">{problemList.length} mã</span>
                </div>
                {problemList.length === 0 ? (
                  <div className="text-xs text-[var(--text-muted)]">Chưa có mã chẩn đoán ICD-10.</div>
                ) : (
                  <ul className="space-y-2.5">
                    {problemList.map((item) => (
                      <li key={item.code} className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded badge-brand">
                              {item.code}
                            </span>
                            {item.count > 1 && (
                              <span className="text-[10px] text-[var(--text-muted)]">{item.count} đợt</span>
                            )}
                          </div>
                          <div className="text-xs font-semibold text-[var(--text-primary)] mt-1 leading-snug">
                            {item.diagnosis}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                            item.latestStatus === "FINALIZED" ? "badge-safe" : "badge-neutral"
                          }`}
                        >
                          {item.latestStatus === "FINALIZED" ? "ĐÃ CHỐT" : "THEO DÕI"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* 2. Đơn thuốc hiện tại */}
              <div className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                    <Pill size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                    Đơn thuốc hiện tại ({prescriptions.length})
                  </span>
                  {canPrescribe && (
                    <button
                      type="button"
                      onClick={() => onOpenCreateRx(patient.id)}
                      className="no-print text-[11px] font-semibold text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                    >
                      + Kê đơn
                    </button>
                  )}
                </div>
                {prescriptions.length === 0 ? (
                  <div className="text-xs text-[var(--text-muted)]">Chưa có đơn thuốc nào được kê.</div>
                ) : (
                  <div className="divide-y divide-[var(--border-default)]">
                    {prescriptions.slice(0, 3).map((rx) => (
                      <div key={rx.id} className="py-2.5 first:pt-0 last:pb-0 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--text-primary)]">{rx.medication_name}</span>
                          <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded badge-brand shrink-0">
                            {rx.dosage}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] leading-relaxed">{rx.instructions}</div>
                        <div className="text-[10px] font-mono text-[var(--text-muted)]">
                          {rx.doctor_name || `BS #${rx.doctor_user_id}`} ·{" "}
                          {new Date(rx.created_at).toLocaleDateString("vi-VN")}
                        </div>
                      </div>
                    ))}
                    {prescriptions.length > 3 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab("orders")}
                        className="no-print w-full text-left text-[11px] font-semibold text-[var(--accent-brand-text)] pt-2.5 hover:underline cursor-pointer"
                      >
                        Xem tất cả {prescriptions.length} đơn thuốc →
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* 3. Xét nghiệm gần nhất kèm thanh đo ngưỡng */}
              <div className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                    <Flask size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                    Xét nghiệm gần nhất ({lab_results.length})
                  </span>
                  {canCreateLab && (
                    <button
                      type="button"
                      onClick={() => onOpenCreateLab(patient.id)}
                      className="no-print text-[11px] font-semibold text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                    >
                      + Nhập KQ
                    </button>
                  )}
                </div>
                {lab_results.length === 0 ? (
                  <div className="text-xs text-[var(--text-muted)]">Chưa có phiếu xét nghiệm cận lâm sàng.</div>
                ) : (
                  <div className="divide-y divide-[var(--border-default)]">
                    {lab_results.slice(0, 3).map((lab) => {
                      const ev = evaluateLabReference(lab.result_value, lab.reference_range);
                      const toneCls =
                        ev.tone === "danger" ? "badge-danger" : ev.tone === "warn" ? "badge-warn" : "badge-safe";
                      const markerColor =
                        ev.tone === "danger"
                          ? "var(--status-danger)"
                          : ev.tone === "warn"
                          ? "var(--status-warn)"
                          : "var(--status-safe)";
                      return (
                        <div key={lab.id} className="py-3 first:pt-0 last:pb-0 text-xs space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text-primary)] truncate">{lab.test_name}</span>
                            <span className={`shrink-0 text-[9px] font-semibold px-1.5 py-0.5 rounded ${toneCls}`}>
                              {ev.label}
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
                              style={{ left: `${ev.positionPct}%`, backgroundColor: markerColor }}
                            />
                          </div>
                          <div className="text-[10px] font-mono text-[var(--text-muted)]">
                            Tham chiếu: {lab.reference_range}
                          </div>
                        </div>
                      );
                    })}
                    {lab_results.length > 3 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab("labs")}
                        className="no-print w-full text-left text-[11px] font-semibold text-[var(--accent-brand-text)] pt-2.5 hover:underline cursor-pointer"
                      >
                        Xem tất cả {lab_results.length} xét nghiệm →
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* 4. Lượt khám gần đây */}
              {appointments.length > 0 && (
                <div className="p-5 space-y-2.5">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                    <CalendarBlank size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                    Lượt khám gần đây ({appointments.length})
                  </span>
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
                </div>
              )}
            </aside>
          </motion.div>
        ) : activeTab === "cdss" && canUseCdss ? (
          <motion.div
            key="tab-cdss"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
          >
            <ClinicalAssistantPanel
              assessment={cdss}
              loading={loadingCdss}
              runningAi={runningDeepAi}
              error={cdssError}
              onRefresh={() => void loadCdss(false)}
              onRunDeepAi={() => void loadCdss(true)}
            />
          </motion.div>
        ) : activeTab === "timeline" ? (
          <motion.section
            key="tab-timeline"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="p-5 sm:p-7 space-y-5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2">
                <ClockCounterClockwise size={18} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                <h3 className="text-sm font-bold text-[var(--text-primary)] heading-tight">
                  Dòng thời gian Lịch sử Bệnh án ({records.length} đợt khám)
                </h3>
              </div>
              {canPrescribe && (
                <button
                  type="button"
                  onClick={() => onOpenCreateRecord(patient.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                >
                  <Plus size={13} weight="bold" aria-hidden="true" />
                  Thêm đợt khám mới
                </button>
              )}
            </div>

            {records.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">Chưa có bệnh án nào.</div>
            ) : (
              <div className="relative pl-6 space-y-0 divide-y divide-[var(--border-default)] before:absolute before:left-2 before:top-4 before:bottom-4 before:w-px before:bg-[var(--border-strong)]">
                {records.map((rec) => {
                  const blocks = parseSoapNote(rec.clinical_notes);
                  return (
                    <div key={rec.id} className="relative py-4 first:pt-1 space-y-2">
                      <span
                        className="absolute -left-[21px] top-5 h-3 w-3 rounded-full border-2 border-[var(--bg-surface)]"
                        style={{
                          backgroundColor:
                            rec.status === "FINALIZED" ? "var(--status-safe)" : "var(--accent-brand)",
                        }}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[var(--text-primary)]">#{rec.id}</span>
                          <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded badge-brand">
                            {rec.icd10_code}
                          </span>
                          <span className="text-sm font-bold text-[var(--text-primary)]">{rec.diagnosis}</span>
                          {rec.status === "FINALIZED" && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded badge-safe">
                              <LockSimple size={10} weight="bold" aria-hidden="true" />
                              ĐÃ CHỐT
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[var(--text-muted)]">
                            <Clock size={12} aria-hidden="true" />
                            {new Date(rec.updated_at).toLocaleString("vi-VN")}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedRecordId(rec.id);
                              setActiveTab("overview");
                            }}
                            className="rounded-md border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-brand-text)] hover:border-[var(--accent-brand)] cursor-pointer"
                          >
                            Mở chi tiết
                          </button>
                        </div>
                      </div>
                      <div className="font-mono text-[11px] text-[var(--text-secondary)]">{rec.vitals_summary}</div>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed max-w-[76ch] line-clamp-2">
                        {blocks ? blocks.map((b) => `${b.tag}: ${b.content}`).join(" · ") : rec.clinical_notes}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </motion.section>
        ) : activeTab === "labs" ? (
          <motion.section
            key="tab-labs"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="p-5 sm:p-7 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2">
                <Flask size={18} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                <h3 className="text-sm font-bold text-[var(--text-primary)] heading-tight">
                  Kết quả Xét nghiệm Cận lâm sàng ({lab_results.length} phiếu)
                </h3>
              </div>
              {canCreateLab && (
                <button
                  type="button"
                  onClick={() => onOpenCreateLab(patient.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                >
                  <Plus size={13} weight="bold" aria-hidden="true" />
                  Nhập phiếu xét nghiệm
                </button>
              )}
            </div>

            {lab_results.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                Chưa có kết quả xét nghiệm nào cho bệnh nhân này.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 border-t border-[var(--border-default)]">
                {lab_results.map((lab) => {
                  const ev = evaluateLabReference(lab.result_value, lab.reference_range);
                  const toneCls =
                    ev.tone === "danger" ? "badge-danger" : ev.tone === "warn" ? "badge-warn" : "badge-safe";
                  const markerColor =
                    ev.tone === "danger"
                      ? "var(--status-danger)"
                      : ev.tone === "warn"
                      ? "var(--status-warn)"
                      : "var(--status-safe)";
                  return (
                    <div
                      key={lab.id}
                      className="p-4 sm:p-5 border-b md:odd:border-r border-[var(--border-default)] space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-[var(--text-primary)]">{lab.test_name}</div>
                          <div className="text-[11px] font-mono text-[var(--text-muted)]">
                            Phiếu #{lab.id} · {new Date(lab.collected_at).toLocaleString("vi-VN")}
                          </div>
                        </div>
                        <span className={`shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-md ${toneCls}`}>
                          {ev.label}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1">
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
                          style={{ left: `${ev.positionPct}%`, backgroundColor: markerColor }}
                        />
                      </div>

                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        <strong className="text-[var(--text-primary)]">Nhận định: </strong>
                        {lab.interpretation}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </motion.section>
        ) : (
          <motion.div
            key="tab-orders"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-default)]"
          >
            <section className="p-5 sm:p-7 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2">
                  <Pill size={18} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-[var(--text-primary)] heading-tight">
                    Đơn thuốc điện tử ({prescriptions.length})
                  </h3>
                </div>
                {canPrescribe && (
                  <button
                    type="button"
                    onClick={() => onOpenCreateRx(patient.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Plus size={13} weight="bold" aria-hidden="true" />
                    Kê đơn mới
                  </button>
                )}
              </div>

              {prescriptions.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  Chưa có đơn thuốc nào cho bệnh nhân này.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-default)] border-t border-[var(--border-default)]">
                  {prescriptions.map((rx) => (
                    <div key={rx.id} className="py-3.5 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-[var(--text-primary)]">{rx.medication_name}</span>
                        <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-md badge-brand">
                          {rx.dosage}
                        </span>
                      </div>
                      <p className="text-[var(--text-secondary)] leading-relaxed">{rx.instructions}</p>
                      <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
                        <span>{rx.doctor_name ? `Ký bởi ${rx.doctor_name}` : `BS #${rx.doctor_user_id}`}</span>
                        <span>{new Date(rx.created_at).toLocaleString("vi-VN")}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="p-5 sm:p-7 rail-tint space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2">
                  <CalendarBlank size={18} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-[var(--text-primary)] heading-tight">
                    Lịch khám &amp; Sàng lọc Triage ({appointments.length})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={onGoToAppointments}
                  className="text-xs font-semibold text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                >
                  Mở bảng hàng đợi →
                </button>
              </div>

              {appointments.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  Chưa có lượt đặt lịch khám nào.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-default)] border-t border-[var(--border-default)]">
                  {appointments.map((ap) => {
                    const st = APPT_STATUS_LABELS[ap.status] ?? { label: ap.status, cls: "badge-neutral" };
                    return (
                      <div key={ap.id} className="py-3.5 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[var(--text-primary)]">
                            Lượt #{ap.id} · {ap.preferred_date}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {ap.priority === "URGENT" && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded badge-danger">KHẨN</span>
                            )}
                            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded ${st.cls}`}>
                              {st.label}
                            </span>
                          </div>
                        </div>
                        <div className="text-[var(--text-primary)]">{ap.reason}</div>
                        {ap.triage_vitals && (
                          <div className="font-mono text-[11px] text-[var(--accent-brand-text)]">
                            Triage: {ap.triage_vitals}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
                          <span>{ap.department_name}</span>
                          {ap.medical_record_id && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedRecordId(ap.medical_record_id!);
                                setActiveTab("overview");
                              }}
                              className="inline-flex items-center gap-1 font-semibold text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                            >
                              <FileText size={11} weight="bold" aria-hidden="true" />
                              Xem bệnh án #{ap.medical_record_id}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={Boolean(finalizeTarget)}
        title={finalizeTarget ? `Chốt hồ sơ bệnh án #${finalizeTarget.id}?` : "Chốt bệnh án?"}
        description={
          finalizeTarget
            ? `Hồ sơ bệnh án của ${patient.full_name} (${finalizeTarget.icd10_code}) sẽ chuyển sang trạng thái FINALIZED và khóa chỉnh sửa đối với Bác sĩ/Điều dưỡng theo quy chuẩn bệnh án điện tử.`
            : ""
        }
        confirmLabel="Chốt & Khóa bệnh án"
        danger={false}
        busy={finalizing}
        onConfirm={() => void handleConfirmFinalize()}
        onCancel={() => setFinalizeTarget(null)}
      />
    </motion.div>
  );
}
