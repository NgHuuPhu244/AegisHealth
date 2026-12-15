import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowClockwise,
  CalendarBlank,
  Check,
  CheckCircle,
  Clock,
  FileText,
  Heartbeat,
  Plus,
  Stethoscope,
  WarningOctagon,
  X,
} from "@phosphor-icons/react";
import {
  createAppointmentApi,
  fetchAppointmentsApi,
  fetchDepartmentsApi,
  fetchDoctorsApi,
  triageAppointmentApi,
  updateAppointmentStatusApi,
} from "../../lib/api";
import {
  DEFAULT_VITALS_FORM,
  evaluateBpStatus,
  evaluateSpo2Status,
  evaluateTempStatus,
  parseVitalsToForm,
  serializeVitalsFromForm,
  type StructuredVitals,
} from "../../lib/clinicalData";
import type {
  AppointmentItem,
  DepartmentItem,
  DoctorOptionItem,
  PatientItem,
  UserSummary,
} from "../../types";
import { useToast } from "../ui/ToastProvider";
import type { RecordPrefillData } from "./CreateRecordModal";

interface Props {
  gatewayUrl: string;
  token: string;
  user: UserSummary;
  patients: PatientItem[];
  onStartExamRecord: (prefill: RecordPrefillData) => void;
  onOpenRecord: (recordId: number) => void;
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  WAITING: { label: "Chờ tiếp nhận", cls: "badge-warn" },
  TRIAGED: { label: "Đã sàng lọc (Triage)", cls: "badge-brand" },
  IN_EXAM: { label: "Đang khám", cls: "badge-anomaly" },
  COMPLETED: { label: "Hoàn tất", cls: "badge-safe" },
  CANCELLED: { label: "Đã hủy", cls: "badge-neutral" },
};

const PROGRESS_STEPS = ["WAITING", "TRIAGED", "IN_EXAM", "COMPLETED"];

export function AppointmentsView({
  gatewayUrl,
  token,
  user,
  patients,
  onStartExamRecord,
  onOpenRecord,
}: Props) {
  const { pushToast } = useToast();
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [doctors, setDoctors] = useState<DoctorOptionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>("ACTIVE_QUEUE");

  // Modal đặt lịch khám mới
  const [bookOpen, setBookOpen] = useState(false);
  const [bookDeptId, setBookDeptId] = useState<number>(1);
  const [bookPatientId, setBookPatientId] = useState<number>(patients[0]?.id || 1);
  const [bookDate, setBookDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [bookReason, setBookReason] = useState("");
  const [booking, setBooking] = useState(false);

  // Modal Điều dưỡng sàng lọc & đo sinh hiệu (Triage)
  const [triageTarget, setTriageTarget] = useState<AppointmentItem | null>(null);
  const [triageVitals, setTriageVitals] = useState<StructuredVitals>(DEFAULT_VITALS_FORM);
  const [triagePriority, setTriagePriority] = useState<"NORMAL" | "URGENT">("NORMAL");
  const [triageDoctorId, setTriageDoctorId] = useState<string>("");
  const [triageNotes, setTriageNotes] = useState("");
  const [savingTriage, setSavingTriage] = useState(false);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const [aps, depts, docs] = await Promise.all([
        fetchAppointmentsApi(gatewayUrl, token),
        fetchDepartmentsApi(gatewayUrl, token),
        fetchDoctorsApi(gatewayUrl, token),
      ]);
      setAppointments(aps);
      setDepartments(depts);
      setDoctors(docs);
      if (depts[0]) {
        setBookDeptId((prev) => (depts.some((d) => d.id === prev) ? prev : depts[0].id));
      }
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Không tải được hàng đợi khám bệnh",
        description: err instanceof Error ? err.message : "Lỗi kết nối AI Gateway.",
      });
    } finally {
      setLoading(false);
    }
  }, [gatewayUrl, token, pushToast]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (patients[0]) {
      setBookPatientId((prev) => (patients.some((p) => p.id === prev) ? prev : patients[0].id));
    }
  }, [patients]);

  const counts = useMemo(() => {
    const c = { waiting: 0, triaged: 0, inExam: 0, completed: 0 };
    for (const a of appointments) {
      if (a.status === "WAITING") c.waiting += 1;
      else if (a.status === "TRIAGED") c.triaged += 1;
      else if (a.status === "IN_EXAM") c.inExam += 1;
      else if (a.status === "COMPLETED") c.completed += 1;
    }
    return c;
  }, [appointments]);

  const visibleAppointments = useMemo(() => {
    const list =
      statusFilter === "ACTIVE_QUEUE"
        ? appointments.filter((a) => ["WAITING", "TRIAGED", "IN_EXAM"].includes(a.status))
        : statusFilter === "ALL"
        ? appointments
        : appointments.filter((a) => a.status === statusFilter);
    return [...list].sort((a, b) => {
      if (a.priority === "URGENT" && b.priority !== "URGENT") return -1;
      if (b.priority === "URGENT" && a.priority !== "URGENT") return 1;
      return b.id - a.id;
    });
  }, [appointments, statusFilter]);

  function openTriageModal(ap: AppointmentItem) {
    setTriageTarget(ap);
    setTriageVitals(ap.triage_vitals ? { ...DEFAULT_VITALS_FORM, ...parseVitalsToForm(ap.triage_vitals) } : DEFAULT_VITALS_FORM);
    setTriagePriority(ap.priority === "URGENT" ? "URGENT" : "NORMAL");
    const deptDoc = doctors.find((d) => d.department_id === ap.department_id);
    setTriageDoctorId(String(ap.assigned_doctor_id ?? deptDoc?.id ?? ""));
    setTriageNotes(ap.triage_notes || "");
  }

  async function handleBookSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBooking(true);
    try {
      const created = await createAppointmentApi(gatewayUrl, token, {
        department_id: bookDeptId,
        preferred_date: bookDate,
        reason: bookReason.trim(),
        patient_id: user.role === "PATIENT" ? undefined : bookPatientId,
      });
      setAppointments((prev) => [created, ...prev]);
      setBookOpen(false);
      setBookReason("");
      pushToast({
        tone: "success",
        title: `Đã đăng ký lượt khám #${created.id}`,
        description: `${created.department_name} · Ngày ${created.preferred_date}`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Đăng ký lịch khám thất bại",
        description: err instanceof Error ? err.message : "Vui lòng kiểm tra thông tin.",
      });
    } finally {
      setBooking(false);
    }
  }

  async function handleTriageSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!triageTarget) return;
    setSavingTriage(true);
    try {
      const updated = await triageAppointmentApi(gatewayUrl, token, triageTarget.id, {
        triage_vitals: serializeVitalsFromForm(triageVitals),
        priority: triagePriority,
        triage_notes: triageNotes.trim() || undefined,
        assigned_doctor_id: triageDoctorId ? Number(triageDoctorId) : null,
      });
      setAppointments((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setTriageTarget(null);
      pushToast({
        tone: "success",
        title: `Đã sàng lọc Triage lượt khám #${updated.id}`,
        description: updated.assigned_doctor_name
          ? `Đã chuyển sang ${updated.assigned_doctor_name}`
          : "Sẵn sàng cho bác sĩ tiếp nhận khám.",
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Cập nhật Triage thất bại",
        description: err instanceof Error ? err.message : "Không đủ quyền hoặc lỗi kết nối.",
      });
    } finally {
      setSavingTriage(false);
    }
  }

  async function handleQuickStatus(ap: AppointmentItem, nextStatus: "IN_EXAM" | "CANCELLED") {
    try {
      const updated = await updateAppointmentStatusApi(gatewayUrl, token, ap.id, { status: nextStatus });
      setAppointments((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      pushToast({
        tone: "info",
        title: nextStatus === "CANCELLED" ? `Đã hủy lịch khám #${ap.id}` : `Đang khám lượt #${ap.id}`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Cập nhật trạng thái thất bại",
        description: err instanceof Error ? err.message : "Không được phép.",
      });
    }
  }

  const canTriage = user.role === "NURSE" || user.role === "DOCTOR" || user.role === "ADMIN";
  const canExamine = user.role === "DOCTOR" || user.role === "ADMIN";
  const triageBpAlert = evaluateBpStatus(triageVitals.systolic, triageVitals.diastolic);
  const triageSpo2Alert = evaluateSpo2Status(triageVitals.spo2);
  const triageTempAlert = evaluateTempStatus(triageVitals.temp);

  return (
    <div className="space-y-4">
      {/* Dải KPI trạng thái hàng đợi 4 bước */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="surface-card rounded-xl px-4 py-3">
          <div className="text-[11px] text-[var(--text-muted)]">1. Chờ tiếp nhận (WAITING)</div>
          <div className="text-xl font-bold tabular-nums mt-0.5" style={{ color: "var(--status-warn)" }}>
            {counts.waiting}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">Bệnh nhân vừa đặt lịch</div>
        </div>
        <div className="surface-card rounded-xl px-4 py-3">
          <div className="text-[11px] text-[var(--text-muted)]">2. Đã đo sinh hiệu (TRIAGED)</div>
          <div className="text-xl font-bold text-[var(--accent-brand-text)] tabular-nums mt-0.5">
            {counts.triaged}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">Chờ bác sĩ gọi vào khám</div>
        </div>
        <div className="surface-card rounded-xl px-4 py-3">
          <div className="text-[11px] text-[var(--text-muted)]">3. Đang khám (IN_EXAM)</div>
          <div className="text-xl font-bold text-[var(--text-primary)] tabular-nums mt-0.5">
            {counts.inExam}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">Bác sĩ đang lập bệnh án</div>
        </div>
        <div className="surface-card rounded-xl px-4 py-3">
          <div className="text-[11px] text-[var(--text-muted)]">4. Đã hoàn tất (COMPLETED)</div>
          <div className="text-xl font-bold tabular-nums mt-0.5" style={{ color: "var(--status-safe)" }}>
            {counts.completed}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">Đã lưu hồ sơ bệnh án EMR</div>
        </div>
      </div>

      {/* Thanh hành động & lọc trạng thái */}
      <div className="surface-card rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "ACTIVE_QUEUE", label: "Hàng đợi đang mở" },
            { id: "WAITING", label: "Chờ tiếp nhận" },
            { id: "TRIAGED", label: "Đã sàng lọc" },
            { id: "COMPLETED", label: "Đã hoàn tất" },
            { id: "ALL", label: "Tất cả" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                statusFilter === tab.id
                  ? "bg-[var(--accent-brand)] text-white"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadQueue()}
            aria-label="Làm mới hàng đợi"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowClockwise size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setBookOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer"
          >
            <Plus size={14} weight="bold" aria-hidden="true" />
            {user.role === "PATIENT" ? "Đăng ký khám bệnh mới" : "Tiếp nhận lượt khám"}
          </button>
        </div>
      </div>

      {/* Danh sách thẻ Lượt khám */}
      {loading ? (
        <div className="surface-card rounded-xl p-8 text-center text-xs text-[var(--text-muted)]">
          Đang tải hàng đợi khám chữa bệnh…
        </div>
      ) : visibleAppointments.length === 0 ? (
        <div className="surface-card rounded-xl p-10 text-center space-y-2">
          <div className="text-sm font-semibold text-[var(--text-primary)]">
            Không có lượt khám nào trong mục này
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            {user.role === "PATIENT"
              ? "Bấm \"Đăng ký khám bệnh mới\" để chọn chuyên khoa và đặt lịch với bệnh viện."
              : "Chuyển sang bộ lọc \"Tất cả\" hoặc tiếp nhận lượt khám mới."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleAppointments.map((ap) => {
            const st = STATUS_META[ap.status] ?? { label: ap.status, cls: "badge-neutral" };
            const stepIdx = PROGRESS_STEPS.indexOf(ap.status);
            return (
              <div key={ap.id} className="surface-card rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[var(--text-primary)]">
                        Lượt #{ap.id}
                      </span>
                      <span className="font-mono text-[11px] px-2 py-0.5 rounded badge-neutral">
                        {ap.patient_code}
                      </span>
                      <span className="text-sm font-bold text-[var(--text-primary)]">{ap.patient_name}</span>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${st.cls}`}>
                        {st.label}
                      </span>
                      {ap.priority === "URGENT" && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md badge-danger">
                          <WarningOctagon size={11} weight="fill" aria-hidden="true" />
                          ƯU TIÊN KHẨN
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span className="font-medium text-[var(--accent-brand-text)]">{ap.department_name}</span>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                        <CalendarBlank size={12} aria-hidden="true" />
                        {ap.preferred_date}
                      </span>
                      {ap.assigned_doctor_name && (
                        <span className="inline-flex items-center gap-1">
                          <Stethoscope size={12} aria-hidden="true" />
                          {ap.assigned_doctor_name}
                        </span>
                      )}
                      {ap.triage_nurse_name && (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          Sàng lọc: {ap.triage_nurse_name}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Nút tác nghiệp theo đúng vai trò */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canTriage && (ap.status === "WAITING" || ap.status === "TRIAGED") && (
                      <button
                        type="button"
                        onClick={() => openTriageModal(ap)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand-text)] cursor-pointer"
                      >
                        <Heartbeat size={14} weight="duotone" aria-hidden="true" />
                        {ap.status === "WAITING" ? "Tiếp nhận & Đo sinh hiệu" : "Cập nhật Triage"}
                      </button>
                    )}

                    {canExamine && (ap.status === "TRIAGED" || ap.status === "IN_EXAM" || ap.status === "WAITING") && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (ap.status !== "IN_EXAM") {
                            await handleQuickStatus(ap, "IN_EXAM");
                          }
                          onStartExamRecord({
                            appointmentId: ap.id,
                            patientId: ap.patient_id,
                            vitalsRaw: ap.triage_vitals,
                            chiefComplaint: ap.reason,
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer"
                      >
                        <FileText size={14} weight="bold" aria-hidden="true" />
                        Tiếp nhận &amp; Lập bệnh án
                      </button>
                    )}

                    {ap.medical_record_id && (
                      <button
                        type="button"
                        onClick={() => onOpenRecord(ap.medical_record_id!)}
                        className="inline-flex items-center gap-1.5 rounded-lg badge-brand px-3 py-1.5 text-xs font-semibold cursor-pointer"
                      >
                        <CheckCircle size={14} weight="bold" aria-hidden="true" />
                        Xem bệnh án #{ap.medical_record_id}
                      </button>
                    )}

                    {ap.status === "WAITING" && (user.role === "PATIENT" || user.role === "ADMIN") && (
                      <button
                        type="button"
                        onClick={() => void handleQuickStatus(ap, "CANCELLED")}
                        className="rounded-lg border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                      >
                        Hủy lịch
                      </button>
                    )}
                  </div>
                </div>

                {/* Lý do khám & Sinh hiệu sàng lọc */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                  <div className="surface-subtle rounded-lg p-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-0.5">
                      Lý do khám / Triệu chứng bệnh nhân khai
                    </div>
                    <div className="text-[var(--text-primary)]">{ap.reason}</div>
                  </div>

                  {ap.triage_vitals ? (
                    <div className="rounded-lg border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)]/45 p-2.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-brand-text)] mb-0.5">
                        Sinh hiệu sàng lọc (Điều dưỡng đã đo)
                      </div>
                      <div className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">
                        {ap.triage_vitals}
                      </div>
                      {ap.triage_notes && (
                        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{ap.triage_notes}</div>
                      )}
                    </div>
                  ) : (
                    <div className="surface-subtle rounded-lg p-2.5 flex items-center gap-2 text-[var(--text-muted)]">
                      <Clock size={14} aria-hidden="true" />
                      <span>Chưa đo dấu hiệu sinh tồn sàng lọc tại quầy Điều dưỡng.</span>
                    </div>
                  )}
                </div>

                {/* Thanh tiến trình 4 bước (ẩn khi hủy) */}
                {ap.status !== "CANCELLED" && (
                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    {[
                      { code: "WAITING", text: "1. Đặt lịch" },
                      { code: "TRIAGED", text: "2. Điều dưỡng Triage" },
                      { code: "IN_EXAM", text: "3. Bác sĩ khám" },
                      { code: "COMPLETED", text: "4. Đã lưu bệnh án" },
                    ].map((s, idx) => {
                      const reached = stepIdx >= idx;
                      return (
                        <div
                          key={s.code}
                          className={`rounded-md px-2 py-1 text-[10px] font-semibold text-center border ${
                            reached
                              ? "badge-brand"
                              : "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                          }`}
                        >
                          {s.text}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL ĐẶT LỊCH KHÁM MỚI */}
      <AnimatePresence>
        {bookOpen && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !booking && setBookOpen(false)}
              className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.985, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.985, y: 6 }}
              className="relative z-10 w-full max-w-lg surface-card rounded-2xl overflow-hidden"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex items-center justify-between">
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  {user.role === "PATIENT" ? "Đăng ký lịch khám bệnh" : "Tiếp nhận bệnh nhân vào hàng đợi"}
                </h3>
                <button
                  type="button"
                  onClick={() => !booking && setBookOpen(false)}
                  aria-label="Đóng"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={16} weight="bold" aria-hidden="true" />
                </button>
              </div>
              <form onSubmit={handleBookSubmit} className="p-5 space-y-3.5">
                {user.role !== "PATIENT" && (
                  <div className="space-y-1">
                    <label htmlFor="book-patient" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Bệnh nhân
                    </label>
                    <select
                      id="book-patient"
                      value={bookPatientId}
                      onChange={(e) => setBookPatientId(Number(e.target.value))}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                    >
                      {patients.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.patient_code} — {p.full_name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="book-dept" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Chuyên khoa đăng ký *
                    </label>
                    <select
                      id="book-dept"
                      value={bookDeptId}
                      onChange={(e) => setBookDeptId(Number(e.target.value))}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                    >
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="book-date" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Ngày khám dự kiến *
                    </label>
                    <input
                      id="book-date"
                      type="date"
                      required
                      value={bookDate}
                      onChange={(e) => setBookDate(e.target.value)}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="book-reason" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Triệu chứng / Lý do khám *
                  </label>
                  <textarea
                    id="book-reason"
                    rows={3}
                    required
                    placeholder="VD: Đau đầu, tăng huyết áp nhẹ, ho khan 2 ngày nay, hoặc tái khám định kỳ…"
                    value={bookReason}
                    onChange={(e) => setBookReason(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={booking}
                    onClick={() => setBookOpen(false)}
                    className="rounded-lg border border-[var(--border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={booking}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer disabled:opacity-50"
                  >
                    <Check size={14} weight="bold" aria-hidden="true" />
                    {booking ? "Đang gửi…" : "Xác nhận đặt lịch"}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL ĐIỀU DƯỠNG SÀNG LỌC TRIAGE */}
      <AnimatePresence>
        {triageTarget && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !savingTriage && setTriageTarget(null)}
              className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.985, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.985, y: 6 }}
              className="relative z-10 w-full max-w-2xl max-h-[90dvh] surface-card rounded-2xl overflow-hidden flex flex-col"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">
                    Sàng lọc Triage &amp; Đo dấu hiệu sinh tồn — Lượt #{triageTarget.id}
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {triageTarget.patient_code} · {triageTarget.patient_name} · {triageTarget.department_name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !savingTriage && setTriageTarget(null)}
                  aria-label="Đóng"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={16} weight="bold" aria-hidden="true" />
                </button>
              </div>

              <form id="triage-form" onSubmit={handleTriageSubmit} className="overflow-y-auto p-5 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor="tr-sys" className="font-semibold text-[var(--text-secondary)]">HA tâm thu</label>
                      {triageBpAlert && triageBpAlert.tone !== "normal" && (
                        <span className={`text-[9px] px-1 rounded ${triageBpAlert.tone === "danger" ? "badge-danger" : "badge-warn"}`}>
                          {triageBpAlert.label}
                        </span>
                      )}
                    </div>
                    <input
                      id="tr-sys"
                      type="number"
                      required
                      value={triageVitals.systolic}
                      onChange={(e) => setTriageVitals((v) => ({ ...v, systolic: e.target.value }))}
                      className="no-spinner w-full rounded-lg aegis-input px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="tr-dia" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                      HA tâm trương
                    </label>
                    <input
                      id="tr-dia"
                      type="number"
                      required
                      value={triageVitals.diastolic}
                      onChange={(e) => setTriageVitals((v) => ({ ...v, diastolic: e.target.value }))}
                      className="no-spinner w-full rounded-lg aegis-input px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="tr-hr" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                      Nhịp tim (l/p)
                    </label>
                    <input
                      id="tr-hr"
                      type="number"
                      required
                      value={triageVitals.heartRate}
                      onChange={(e) => setTriageVitals((v) => ({ ...v, heartRate: e.target.value }))}
                      className="no-spinner w-full rounded-lg aegis-input px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor="tr-spo2" className="font-semibold text-[var(--text-secondary)]">SpO₂ (%)</label>
                      {triageSpo2Alert && triageSpo2Alert.tone !== "normal" && (
                        <span className="text-[9px] px-1 rounded badge-danger">{triageSpo2Alert.label}</span>
                      )}
                    </div>
                    <input
                      id="tr-spo2"
                      type="number"
                      required
                      value={triageVitals.spo2}
                      onChange={(e) => setTriageVitals((v) => ({ ...v, spo2: e.target.value }))}
                      className="no-spinner w-full rounded-lg aegis-input px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor="tr-temp" className="font-semibold text-[var(--text-secondary)]">Thân nhiệt (°C)</label>
                      {triageTempAlert && triageTempAlert.tone !== "normal" && (
                        <span className="text-[9px] px-1 rounded badge-warn">{triageTempAlert.label}</span>
                      )}
                    </div>
                    <input
                      id="tr-temp"
                      type="number"
                      step="0.1"
                      required
                      value={triageVitals.temp}
                      onChange={(e) => setTriageVitals((v) => ({ ...v, temp: e.target.value }))}
                      className="no-spinner w-full rounded-lg aegis-input px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="tr-rr" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                      Nhịp thở (l/p)
                    </label>
                    <input
                      id="tr-rr"
                      type="number"
                      value={triageVitals.respRate}
                      onChange={(e) => setTriageVitals((v) => ({ ...v, respRate: e.target.value }))}
                      className="no-spinner w-full rounded-lg aegis-input px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="tr-priority" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Phân loại mức độ ưu tiên
                    </label>
                    <select
                      id="tr-priority"
                      value={triagePriority}
                      onChange={(e) => setTriagePriority(e.target.value as "NORMAL" | "URGENT")}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                    >
                      <option value="NORMAL">Thường quy (NORMAL)</option>
                      <option value="URGENT">Ưu tiên khẩn cấp (URGENT)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="tr-doc" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Chuyển phòng Bác sĩ
                    </label>
                    <select
                      id="tr-doc"
                      value={triageDoctorId}
                      onChange={(e) => setTriageDoctorId(e.target.value)}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                    >
                      <option value="">— Đẩy vào hàng đợi chung của khoa —</option>
                      {doctors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.full_name} ({d.department_name || "Đa khoa"})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="tr-notes" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Ghi chú bàn giao của Điều dưỡng
                  </label>
                  <textarea
                    id="tr-notes"
                    rows={2}
                    placeholder="VD: Bệnh nhân hơi mệt, huyết áp đo 2 lần đều cao, đã cho ngồi nghỉ…"
                    value={triageNotes}
                    onChange={(e) => setTriageNotes(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  />
                </div>
              </form>

              <div className="px-5 py-3 border-t border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={savingTriage}
                  onClick={() => setTriageTarget(null)}
                  className="rounded-lg border border-[var(--border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  form="triage-form"
                  disabled={savingTriage}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer disabled:opacity-50"
                >
                  <Check size={14} weight="bold" aria-hidden="true" />
                  {savingTriage ? "Đang lưu…" : "Xác nhận sàng lọc & đẩy Bác sĩ"}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
