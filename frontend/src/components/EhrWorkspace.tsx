import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  CalendarBlank,
  Check,
  CheckCircle,
  Clock,
  DownloadSimple,
  FileText,
  Flask,
  Heartbeat,
  LockSimple,
  MagnifyingGlass,
  PencilSimple,
  Pill,
  Plus,
  Users,
  X,
} from "@phosphor-icons/react";
import {
  ApiRequestError,
  createLabResultApi,
  createPrescriptionApi,
  createRecordApi,
  exportAdminRecordsApi,
  fetchLabResultsApi,
  fetchPatientsApi,
  fetchPrescriptionsApi,
  fetchRecordsApi,
  finalizeRecordApi,
  patchRecordApi,
  updateAppointmentStatusApi,
} from "../lib/api";
import {
  DEFAULT_VITALS_FORM,
  parseSoapNote,
  parseVitalsToForm,
  serializeVitalsFromForm,
  type StructuredVitals,
} from "../lib/clinicalData";
import { parseVitalsSummary } from "../lib/socLabels";
import type {
  ExportRecordsResponse,
  LabResultItem,
  MedicalRecord,
  PatientItem,
  PrescriptionItem,
  UserSummary,
} from "../types";
import { AppointmentsView } from "./ehr/AppointmentsView";
import { CreateLabResultModal } from "./ehr/CreateLabResultModal";
import { CreatePrescriptionModal } from "./ehr/CreatePrescriptionModal";
import { CreateRecordModal, type RecordPrefillData } from "./ehr/CreateRecordModal";
import { HospitalAdminView } from "./ehr/HospitalAdminView";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { useToast } from "./ui/ToastProvider";

export type EhrSubView = "records" | "patients" | "appointments" | "admin";

interface Props {
  gatewayUrl: string;
  token: string;
  user: UserSummary;
  subView: EhrSubView;
  onSubViewChange: (next: EhrSubView) => void;
  onSessionRevoked?: (reason: string) => void;
}

export function EhrWorkspace({
  gatewayUrl,
  token,
  user,
  subView,
  onSubViewChange,
  onSessionRevoked,
}: Props) {
  const { pushToast } = useToast();

  // Dữ liệu lâm sàng
  const [records, setRecords] = useState<MedicalRecord[]>([]);
  const [patients, setPatients] = useState<PatientItem[]>([]);
  const [selectedRecordId, setSelectedRecordId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  // Chỉnh sửa sinh hiệu cấu trúc / ghi chú thật (PATCH /api/v1/records/{id})
  const [editingRecord, setEditingRecord] = useState(false);
  const [draftVitalsForm, setDraftVitalsForm] = useState<StructuredVitals>(DEFAULT_VITALS_FORM);
  const [draftNotes, setDraftNotes] = useState("");
  const [draftDiagnosis, setDraftDiagnosis] = useState("");
  const [savingRecord, setSavingRecord] = useState(false);

  // Kết quả xét nghiệm & đơn thuốc thật lưu trong DB (không mất khi F5)
  const [labResults, setLabResults] = useState<LabResultItem[]>([]);
  const [prescriptions, setPrescriptions] = useState<PrescriptionItem[]>([]);

  // Modal Tạo bệnh án chuẩn EMR (POST /api/v1/records)
  const [newRecModalOpen, setNewRecModalOpen] = useState(false);
  const [newRecPatientId, setNewRecPatientId] = useState<number>(1);
  const [recordPrefill, setRecordPrefill] = useState<RecordPrefillData | null>(null);
  const [savingNewRec, setSavingNewRec] = useState(false);

  // Modal Kê đơn thuốc điện tử (POST /api/v1/prescriptions)
  const [rxModalOpen, setRxModalOpen] = useState(false);
  const [rxPatientId, setRxPatientId] = useState<number>(1);
  const [savingRx, setSavingRx] = useState(false);

  // Modal Nhập kết quả xét nghiệm cận lâm sàng (POST /api/v1/lab-results)
  const [labModalOpen, setLabModalOpen] = useState(false);
  const [labPatientId, setLabPatientId] = useState<number>(1);
  const [savingLab, setSavingLab] = useState(false);

  // Xác nhận Chốt bệnh án (POST /api/v1/records/{id}/finalize)
  const [finalizeTarget, setFinalizeTarget] = useState<MedicalRecord | null>(null);
  const [finalizing, setFinalizing] = useState(false);

  // Modal Xuất hồ sơ toàn viện (GET /api/v1/admin/export-records)
  const [exportModalData, setExportModalData] = useState<ExportRecordsResponse | null>(null);
  const [exporting, setExporting] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (rxModalOpen && !savingRx) setRxModalOpen(false);
        if (labModalOpen && !savingLab) setLabModalOpen(false);
        if (newRecModalOpen && !savingNewRec) {
          setNewRecModalOpen(false);
          setRecordPrefill(null);
        }
        if (exportModalData) setExportModalData(null);
      } else if (
        e.key === "/" &&
        token &&
        (subView === "records" || subView === "patients") &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [token, subView, rxModalOpen, savingRx, labModalOpen, savingLab, newRecModalOpen, savingNewRec, exportModalData]);

  const loadClinicalData = useCallback(async () => {
    if (!token) return;
    setLoadingData(true);
    setDataError(null);
    try {
      const [recList, ptList, rxList, labList] = await Promise.all([
        fetchRecordsApi(gatewayUrl, token),
        fetchPatientsApi(gatewayUrl, token),
        fetchPrescriptionsApi(gatewayUrl, token),
        fetchLabResultsApi(gatewayUrl, token),
      ]);
      setRecords(recList);
      setPatients(ptList);
      setPrescriptions(rxList);
      setLabResults(labList);
      setSelectedRecordId((prev) =>
        prev && recList.some((r) => r.id === prev) ? prev : recList[0]?.id ?? null
      );
      if (ptList[0]) {
        setRxPatientId((prev) => (ptList.some((p) => p.id === prev) ? prev : ptList[0].id));
        setNewRecPatientId((prev) => (ptList.some((p) => p.id === prev) ? prev : ptList[0].id));
        setLabPatientId((prev) => (ptList.some((p) => p.id === prev) ? prev : ptList[0].id));
      }
    } catch (err: unknown) {
      if (
        err instanceof ApiRequestError &&
        (err.status === 401 || err.decision === "REVOKED_TOKEN" || err.decision === "BLOCK_AND_REVOKE")
      ) {
        onSessionRevoked?.(err.message);
        return;
      }
      setDataError(err instanceof Error ? err.message : "Không tải được dữ liệu hồ sơ y tế.");
    } finally {
      setLoadingData(false);
    }
  }, [gatewayUrl, token, onSessionRevoked]);

  useEffect(() => {
    if (!token) {
      setRecords([]);
      setPatients([]);
      setSelectedRecordId(null);
      setLabResults([]);
      setPrescriptions([]);
      setEditingRecord(false);
      return;
    }
    void loadClinicalData();
  }, [token, loadClinicalData]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return records;
    return records.filter(
      (r) =>
        r.patient_name.toLowerCase().includes(q) ||
        r.patient_code.toLowerCase().includes(q) ||
        r.icd10_code.toLowerCase().includes(q) ||
        r.diagnosis.toLowerCase().includes(q) ||
        r.department_name.toLowerCase().includes(q)
    );
  }, [records, searchQuery]);

  const filteredPatients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter(
      (p) =>
        p.full_name.toLowerCase().includes(q) ||
        p.patient_code.toLowerCase().includes(q) ||
        (p.department_name || "").toLowerCase().includes(q) ||
        p.phone.includes(q)
    );
  }, [patients, searchQuery]);

  const selectedRecord = useMemo(
    () => records.find((r) => r.id === selectedRecordId) ?? null,
    [records, selectedRecordId]
  );

  const selectedVitals = useMemo(
    () => (selectedRecord ? parseVitalsSummary(selectedRecord.vitals_summary) : []),
    [selectedRecord]
  );

  const selectedPatientRx = useMemo(
    () =>
      selectedRecord
        ? prescriptions.filter((rx) => rx.patient_id === selectedRecord.patient_id)
        : [],
    [selectedRecord, prescriptions]
  );

  const selectedPatientLabs = useMemo(
    () =>
      selectedRecord
        ? labResults.filter((lab) => lab.patient_id === selectedRecord.patient_id)
        : [],
    [selectedRecord, labResults]
  );

  const selectedSoapBlocks = useMemo(
    () => (selectedRecord ? parseSoapNote(selectedRecord.clinical_notes) : null),
    [selectedRecord]
  );

  const restrictedCount = useMemo(
    () => records.filter((r) => r.sensitivity_level === "RESTRICTED").length,
    [records]
  );

  useEffect(() => {
    setEditingRecord(false);
  }, [selectedRecordId]);

  function startEditRecord() {
    if (!selectedRecord) return;
    setDraftVitalsForm(parseVitalsToForm(selectedRecord.vitals_summary));
    setDraftNotes(selectedRecord.clinical_notes);
    setDraftDiagnosis(selectedRecord.diagnosis);
    setEditingRecord(true);
  }

  async function handleSaveRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !selectedRecord) return;
    setSavingRecord(true);
    try {
      const payload: { vitals_summary: string; clinical_notes: string; diagnosis?: string } = {
        vitals_summary: serializeVitalsFromForm(draftVitalsForm),
        clinical_notes: draftNotes.trim(),
      };
      if (user?.role === "DOCTOR" || user?.role === "ADMIN") {
        payload.diagnosis = draftDiagnosis.trim();
      }
      const updated = await patchRecordApi(gatewayUrl, token, selectedRecord.id, payload);
      setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setEditingRecord(false);
      pushToast({
        tone: "success",
        title: `Đã lưu cập nhật hồ sơ #${updated.id}`,
        description: `Bệnh nhân ${updated.patient_name}`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Không thể cập nhật hồ sơ",
        description: err instanceof Error ? err.message : "Yêu cầu bị từ chối.",
      });
    } finally {
      setSavingRecord(false);
    }
  }

  async function handleStartExamFromQueue(prefill: RecordPrefillData) {
    if (prefill.patientId && !patients.some((p) => p.id === prefill.patientId)) {
      await loadClinicalData();
    }
    if (prefill.patientId) {
      setNewRecPatientId(prefill.patientId);
    }
    setRecordPrefill(prefill);
    setNewRecModalOpen(true);
  }

  function handleOpenRecordFromQueue(recordId: number) {
    setSearchQuery("");
    setSelectedRecordId(recordId);
    onSubViewChange("records");
    if (!records.some((r) => r.id === recordId)) {
      void loadClinicalData();
    }
  }

  function handleDrillDownPatient(p: PatientItem) {
    setSearchQuery(p.patient_code);
    const matching = records.find((r) => r.patient_id === p.id);
    if (matching) {
      setSelectedRecordId(matching.id);
    }
    onSubViewChange("records");
  }

  async function handleCreateRecordSubmit(
    payload: {
      patient_id: number;
      icd10_code: string;
      diagnosis: string;
      vitals_summary: string;
      clinical_notes: string;
    },
    openPrescriptionAfter: boolean,
    linkedAppointmentId?: number
  ) {
    if (!token) return;
    setSavingNewRec(true);
    try {
      const created = await createRecordApi(gatewayUrl, token, payload);
      if (linkedAppointmentId) {
        try {
          await updateAppointmentStatusApi(gatewayUrl, token, linkedAppointmentId, {
            status: "COMPLETED",
            medical_record_id: created.id,
          });
        } catch {
          // Bệnh án đã lưu thành công; không làm gián đoạn nếu cập nhật trạng thái hẹn lỗi nhẹ
        }
      }
      setRecords((prev) => [created, ...prev]);
      setSelectedRecordId(created.id);
      setNewRecModalOpen(false);
      setRecordPrefill(null);
      if (subView === "appointments") {
        setSearchQuery("");
        onSubViewChange("records");
      }
      pushToast({
        tone: "success",
        title: linkedAppointmentId
          ? `Đã hoàn tất lượt khám #${linkedAppointmentId} & lưu bệnh án #${created.id}`
          : `Đã lưu hồ sơ bệnh án #${created.id}`,
        description: `${created.patient_code} · ${created.patient_name} (${created.icd10_code})`,
      });
      if (openPrescriptionAfter) {
        setRxPatientId(created.patient_id);
        setRxModalOpen(true);
      }
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Tạo hồ sơ bệnh án thất bại",
        description: err instanceof Error ? err.message : "Không đủ quyền hoặc yêu cầu bị chặn.",
      });
    } finally {
      setSavingNewRec(false);
    }
  }

  async function handleCreateLabResultSubmit(payload: {
    patient_id: number;
    test_name: string;
    result_value: string;
    reference_range: string;
    interpretation: string;
  }) {
    if (!token) return;
    setSavingLab(true);
    try {
      const created = await createLabResultApi(gatewayUrl, token, payload);
      setLabResults((prev) => [created, ...prev]);
      setLabModalOpen(false);
      pushToast({
        tone: "success",
        title: `Đã lưu kết quả xét nghiệm #${created.id}`,
        description: `${created.test_name}: ${created.result_value}`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Lưu phiếu xét nghiệm thất bại",
        description: err instanceof Error ? err.message : "Không đủ quyền hoặc yêu cầu bị chặn.",
      });
    } finally {
      setSavingLab(false);
    }
  }

  async function handleConfirmFinalizeRecord() {
    if (!token || !finalizeTarget) return;
    setFinalizing(true);
    try {
      const updated = await finalizeRecordApi(gatewayUrl, token, finalizeTarget.id);
      setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setFinalizeTarget(null);
      setEditingRecord(false);
      pushToast({
        tone: "success",
        title: `Đã chốt bệnh án #${updated.id} (FINALIZED)`,
        description: "Hồ sơ đã khóa chỉnh sửa theo quy chuẩn pháp lý bệnh viện.",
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

  async function handleCreatePrescriptionSubmit(payload: {
    patient_id: number;
    medication_name: string;
    dosage: string;
    instructions: string;
  }) {
    if (!token) return;
    setSavingRx(true);
    try {
      const created = await createPrescriptionApi(gatewayUrl, token, payload);
      setPrescriptions((prev) => [created, ...prev]);
      setRxModalOpen(false);
      pushToast({
        tone: "success",
        title: `Đã ký đơn thuốc #${created.id}`,
        description: `${created.medication_name} · ${created.dosage}`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Kê đơn thuốc thất bại",
        description: err instanceof Error ? err.message : "Không đủ quyền hoặc yêu cầu bị chặn.",
      });
    } finally {
      setSavingRx(false);
    }
  }

  async function handleExportAdminRecords() {
    if (!token) return;
    setExporting(true);
    try {
      const res = await exportAdminRecordsApi(gatewayUrl, token);
      setExportModalData(res);
      pushToast({
        tone: "success",
        title: `Đã xuất ${res.total_records} hồ sơ bệnh án toàn viện`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Xuất báo cáo bị từ chối",
        description: err instanceof Error ? err.message : "Yêu cầu không được phép.",
      });
    } finally {
      setExporting(false);
    }
  }

  function downloadExportJson() {
    if (!exportModalData) return;
    const blob = new Blob([JSON.stringify(exportModalData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "aegishealth_ehr_export.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  const canEditRecord = user.role === "DOCTOR" || user.role === "NURSE" || user.role === "ADMIN";
  const canPrescribe = user.role === "DOCTOR" || user.role === "ADMIN";
  const canCreateLab = user.role === "DOCTOR" || user.role === "NURSE" || user.role === "ADMIN";
  const canAdminExport = user.role === "ADMIN";
  const isClinicalListView = subView === "records" || subView === "patients";

  const nowHour = new Date().getHours();
  const hasShiftRule = user.role === "DOCTOR" || user.role === "NURSE";
  const inShift = !hasShiftRule || (nowHour >= user.shift_start_hour && nowHour < user.shift_end_hour);

  return (
    <div className="space-y-4">
      {isClinicalListView && (
        <>
          {/* 3 Thẻ tóm tắt ca trực & nghiệp vụ lâm sàng */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="surface-card rounded-xl px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">Phạm vi bệnh án</div>
                <div className="text-lg font-bold text-[var(--text-primary)] tabular-nums mt-0.5">
                  {records.length}{" "}
                  <span className="text-xs font-normal text-[var(--text-secondary)]">
                    hồ sơ · {patients.length} bệnh nhân
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  {restrictedCount > 0 ? (
                    <span style={{ color: "var(--status-danger)" }} className="font-medium">
                      {restrictedCount} hồ sơ mức bảo mật RESTRICTED
                    </span>
                  ) : (
                    user.department_name || "Phạm vi toàn viện"
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => onSubViewChange("records")}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                    subView === "records" ? "badge-brand" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Bệnh án
                </button>
                <button
                  type="button"
                  onClick={() => onSubViewChange("patients")}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                    subView === "patients" ? "badge-brand" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Danh bạ
                </button>
                <button
                  type="button"
                  onClick={() => onSubViewChange("appointments")}
                  className="rounded-md px-2 py-1 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Lịch khám
                </button>
              </div>
            </div>

            <div className="surface-card rounded-xl px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">Trạng thái ca trực thực tế (ABAC)</div>
                <div className="mt-1">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                      inShift ? "badge-safe" : "badge-warn"
                    }`}
                  >
                    {inShift ? <CheckCircle size={12} weight="bold" /> : <Clock size={12} weight="bold" />}
                    {hasShiftRule
                      ? inShift
                        ? "Đang trong ca trực"
                        : "Ngoài ca trực (AI giám sát chặt)"
                      : "Truy cập 24/7 theo vai trò"}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-[var(--text-muted)] mt-1 tabular-nums">
                  Khung trực {String(user.shift_start_hour).padStart(2, "0")}:00–
                  {String(user.shift_end_hour).padStart(2, "0")}:00 · Hiện tại {String(nowHour).padStart(2, "0")}h
                </div>
              </div>
            </div>

            <div className="surface-card rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">Thao tác lâm sàng</div>
                <div className="text-xs font-medium text-[var(--text-secondary)] mt-0.5">
                  {canPrescribe
                    ? "Lập bệnh án, kê đơn & chốt hồ sơ"
                    : canEditRecord
                    ? "Sàng lọc Triage, sinh hiệu & nhập xét nghiệm"
                    : "Đặt lịch khám & tra cứu hồ sơ cá nhân"}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {user.role === "PATIENT" && (
                  <button
                    type="button"
                    onClick={() => onSubViewChange("appointments")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer"
                  >
                    <CalendarBlank size={14} weight="bold" aria-hidden="true" />
                    Đăng ký khám bệnh
                  </button>
                )}
                {user.role === "NURSE" && (
                  <button
                    type="button"
                    onClick={() => onSubViewChange("appointments")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer"
                  >
                    <Heartbeat size={14} weight="bold" aria-hidden="true" />
                    Hàng đợi Triage
                  </button>
                )}
                {canPrescribe && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setRecordPrefill(null);
                        if (selectedRecord) setNewRecPatientId(selectedRecord.patient_id);
                        setNewRecModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.98] transition-transform cursor-pointer"
                    >
                      <Plus size={13} weight="bold" aria-hidden="true" />
                      Tạo bệnh án
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedRecord) setRxPatientId(selectedRecord.patient_id);
                        setRxModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer"
                    >
                      <Pill size={13} weight="bold" aria-hidden="true" />
                      Kê đơn
                    </button>
                  </>
                )}
                {canCreateLab && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedRecord) setLabPatientId(selectedRecord.patient_id);
                      setLabModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <Flask size={13} weight="bold" aria-hidden="true" />
                    Xét nghiệm
                  </button>
                )}
                {canAdminExport && (
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => void handleExportAdminRecords()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-50"
                  >
                    <DownloadSimple size={13} weight="bold" aria-hidden="true" />
                    {exporting ? "Đang xuất…" : "Xuất JSON"}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Tìm kiếm nhanh */}
          <div className="relative max-w-md">
            <MagnifyingGlass
              size={15}
              weight="bold"
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo tên bệnh nhân, mã BN, mã ICD-10 hoặc chẩn đoán… (phím /)"
              className="w-full rounded-lg aegis-input pl-9 pr-8 py-2 text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Xóa từ khóa"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X size={14} weight="bold" aria-hidden="true" />
              </button>
            )}
          </div>
        </>
      )}

      {dataError && isClinicalListView && (
        <div role="alert" className="rounded-xl badge-danger px-4 py-3 text-xs flex items-center justify-between gap-3">
          <span>{dataError}</span>
          <button
            type="button"
            onClick={() => void loadClinicalData()}
            className="rounded-md bg-[var(--status-danger)] px-2.5 py-1 text-xs font-semibold text-white cursor-pointer"
          >
            Tải lại
          </button>
        </div>
      )}

      {/* SUBVIEW: LỊCH KHÁM & HÀNG ĐỢI BỆNH VIỆN (M1) */}
      {subView === "appointments" ? (
        <AppointmentsView
          gatewayUrl={gatewayUrl}
          token={token}
          user={user}
          patients={patients}
          onStartExamRecord={(prefill) => void handleStartExamFromQueue(prefill)}
          onOpenRecord={handleOpenRecordFromQueue}
        />
      ) : subView === "admin" && user.role === "ADMIN" ? (
        /* SUBVIEW: QUẢN TRỊ NHÂN SỰ & DYNAMIC ABAC (M2 — ADMIN ONLY) */
        <HospitalAdminView
          gatewayUrl={gatewayUrl}
          token={token}
          currentUser={user}
          patients={patients}
          onAbacChanged={() => void loadClinicalData()}
        />
      ) : subView === "records" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-5 surface-card rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                <h2 className="text-xs font-semibold text-[var(--text-primary)]">Danh sách hồ sơ bệnh án</h2>
              </div>
              <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
                {filteredRecords.length}/{records.length}
              </span>
            </div>

            {loadingData ? (
              <div className="p-4 space-y-3">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="animate-pulse space-y-2 py-2 border-b border-[var(--border-default)] last:border-0">
                    <div className="h-3.5 w-2/3 rounded bg-[var(--bg-subtle)]" />
                    <div className="h-3 w-full rounded bg-[var(--bg-subtle)]" />
                  </div>
                ))}
              </div>
            ) : filteredRecords.length === 0 ? (
              <div className="p-8 text-center space-y-2.5">
                <div className="text-xs text-[var(--text-muted)]">
                  {records.length === 0 && user.role === "PATIENT"
                    ? "Bạn chưa có hồ sơ bệnh án nào. Hãy đăng ký khám bệnh để bác sĩ tiếp nhận và lập bệnh án."
                    : "Không có hồ sơ bệnh án nào phù hợp bộ lọc."}
                </div>
                {records.length === 0 && user.role === "PATIENT" && (
                  <button
                    type="button"
                    onClick={() => onSubViewChange("appointments")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer"
                  >
                    <CalendarBlank size={14} weight="bold" aria-hidden="true" />
                    Đăng ký khám bệnh ngay
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-default)] max-h-[560px] overflow-y-auto">
                {filteredRecords.map((rec) => {
                  const active = selectedRecord?.id === rec.id;
                  return (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => setSelectedRecordId(rec.id)}
                      className={`w-full text-left px-4 py-3 transition-colors cursor-pointer border-l-2 ${
                        active
                          ? "bg-[var(--bg-selected)] border-l-[var(--accent-brand)]"
                          : "border-l-transparent hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                          #{rec.id} · {rec.patient_name}
                        </span>
                        <span className="shrink-0 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded-md badge-neutral">
                          {rec.icd10_code}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] mt-1 truncate">{rec.diagnosis}</div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-1.5 flex items-center justify-between gap-2">
                        <span className="truncate">{rec.department_name}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          {rec.status === "FINALIZED" && (
                            <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded badge-safe">
                              <LockSimple size={10} weight="bold" aria-hidden="true" />
                              ĐÃ CHỐT
                            </span>
                          )}
                          {rec.sensitivity_level === "RESTRICTED" && (
                            <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded badge-danger">
                              RESTRICTED
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 surface-card rounded-xl p-5">
            <AnimatePresence mode="wait">
              {selectedRecord ? (
                <motion.div
                  key={selectedRecord.id}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-default)] pb-3.5">
                    <div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)]">
                        {selectedRecord.patient_code} · Hồ sơ #{selectedRecord.id} · Trạng thái: {selectedRecord.status}
                      </div>
                      <h2 className="text-base font-bold text-[var(--text-primary)] mt-0.5">
                        {selectedRecord.patient_name}
                      </h2>
                      <div className="text-xs font-medium text-[var(--accent-brand-text)] mt-0.5">
                        {selectedRecord.department_name}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-mono font-semibold px-2 py-1 rounded-md badge-neutral">
                        ICD-10: {selectedRecord.icd10_code}
                      </span>
                      <span
                        className={`text-[11px] font-mono font-semibold px-2 py-1 rounded-md ${
                          selectedRecord.sensitivity_level === "RESTRICTED" ? "badge-danger" : "badge-safe"
                        }`}
                      >
                        {selectedRecord.sensitivity_level}
                      </span>
                      {selectedRecord.status === "FINALIZED" && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold px-2 py-1 rounded-md badge-safe">
                          <LockSimple size={12} weight="bold" aria-hidden="true" />
                          ĐÃ CHỐT
                        </span>
                      )}
                      {canEditRecord &&
                        !editingRecord &&
                        (selectedRecord.status !== "FINALIZED" || user.role === "ADMIN") && (
                          <button
                            type="button"
                            onClick={startEditRecord}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.98] transition-transform cursor-pointer"
                          >
                            <PencilSimple size={13} weight="bold" aria-hidden="true" />
                            Cập nhật
                          </button>
                        )}
                      {canPrescribe && !editingRecord && selectedRecord.status !== "FINALIZED" && (
                        <button
                          type="button"
                          onClick={() => setFinalizeTarget(selectedRecord)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-brand)] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer"
                        >
                          <LockSimple size={13} weight="bold" aria-hidden="true" />
                          Chốt bệnh án
                        </button>
                      )}
                    </div>
                  </div>

                  {editingRecord ? (
                    <form onSubmit={handleSaveRecord} className="space-y-3.5">
                      {(user.role === "DOCTOR" || user.role === "ADMIN") && (
                        <div className="space-y-1">
                          <label htmlFor="edit-diag" className="block text-xs font-semibold text-[var(--text-primary)]">
                            Chẩn đoán
                          </label>
                          <input
                            id="edit-diag"
                            type="text"
                            value={draftDiagnosis}
                            onChange={(e) => setDraftDiagnosis(e.target.value)}
                            required
                            className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                          />
                        </div>
                      )}
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
                          Chỉ số sinh hiệu (nhập theo từng thông số)
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          <div className="space-y-1">
                            <label htmlFor="edit-sys" className="block text-[10px] font-medium text-[var(--text-muted)]">
                              HA tâm thu (mmHg)
                            </label>
                            <input
                              id="edit-sys"
                              type="number"
                              value={draftVitalsForm.systolic}
                              onChange={(e) => setDraftVitalsForm((v) => ({ ...v, systolic: e.target.value }))}
                              className="w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs font-mono"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="edit-dia" className="block text-[10px] font-medium text-[var(--text-muted)]">
                              HA tâm trương (mmHg)
                            </label>
                            <input
                              id="edit-dia"
                              type="number"
                              value={draftVitalsForm.diastolic}
                              onChange={(e) => setDraftVitalsForm((v) => ({ ...v, diastolic: e.target.value }))}
                              className="w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs font-mono"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="edit-hr" className="block text-[10px] font-medium text-[var(--text-muted)]">
                              Nhịp tim (l/p)
                            </label>
                            <input
                              id="edit-hr"
                              type="number"
                              value={draftVitalsForm.heartRate}
                              onChange={(e) => setDraftVitalsForm((v) => ({ ...v, heartRate: e.target.value }))}
                              className="w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs font-mono"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="edit-spo2" className="block text-[10px] font-medium text-[var(--text-muted)]">
                              SpO₂ (%)
                            </label>
                            <input
                              id="edit-spo2"
                              type="number"
                              value={draftVitalsForm.spo2}
                              onChange={(e) => setDraftVitalsForm((v) => ({ ...v, spo2: e.target.value }))}
                              className="w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs font-mono"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="edit-temp" className="block text-[10px] font-medium text-[var(--text-muted)]">
                              Thân nhiệt (°C)
                            </label>
                            <input
                              id="edit-temp"
                              type="number"
                              step="0.1"
                              value={draftVitalsForm.temp}
                              onChange={(e) => setDraftVitalsForm((v) => ({ ...v, temp: e.target.value }))}
                              className="w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs font-mono"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="edit-rr" className="block text-[10px] font-medium text-[var(--text-muted)]">
                              Nhịp thở (l/p)
                            </label>
                            <input
                              id="edit-rr"
                              type="number"
                              value={draftVitalsForm.respRate}
                              onChange={(e) => setDraftVitalsForm((v) => ({ ...v, respRate: e.target.value }))}
                              className="w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs font-mono"
                            />
                          </div>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="edit-notes" className="block text-xs font-semibold text-[var(--text-primary)]">
                          Diễn tiến &amp; ghi chú lâm sàng
                        </label>
                        <textarea
                          id="edit-notes"
                          rows={4}
                          value={draftNotes}
                          onChange={(e) => setDraftNotes(e.target.value)}
                          required
                          className="w-full rounded-lg aegis-input px-3 py-2 text-xs leading-relaxed"
                        />
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={savingRecord}
                          onClick={() => setEditingRecord(false)}
                          className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="submit"
                          disabled={savingRecord}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50"
                        >
                          <Check size={14} weight="bold" aria-hidden="true" />
                          {savingRecord ? "Đang lưu…" : "Lưu thay đổi (PATCH)"}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="space-y-4">
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                          Chẩn đoán chính
                        </div>
                        <div className="text-sm font-semibold text-[var(--text-primary)]">
                          {selectedRecord.diagnosis}
                        </div>
                      </div>

                      {/* Thẻ sinh hiệu trực quan kèm cờ cảnh báo y khoa */}
                      <div className="space-y-2">
                        <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          <Heartbeat size={14} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                          Chỉ số sinh hiệu
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                          {selectedVitals.map((v, idx) => (
                            <div key={idx} className="surface-subtle rounded-lg px-3 py-2.5 space-y-0.5">
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="text-[11px] text-[var(--text-muted)]">{v.label}</span>
                                {v.statusLabel && (
                                  <span
                                    className={`text-[9px] font-semibold px-1.5 py-0.5 rounded ${
                                      v.tone === "danger"
                                        ? "badge-danger"
                                        : v.tone === "warn"
                                        ? "badge-warn"
                                        : "badge-safe"
                                    }`}
                                  >
                                    {v.statusLabel}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-baseline gap-1 font-mono">
                                <span className="text-sm font-bold text-[var(--text-primary)] tabular-nums">
                                  {v.value}
                                </span>
                                {v.unit && <span className="text-[11px] text-[var(--text-secondary)]">{v.unit}</span>}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
                          Diễn tiến &amp; ghi chú lâm sàng
                        </div>
                        {selectedSoapBlocks ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            {selectedSoapBlocks.map((blk, i) => (
                              <div
                                key={i}
                                className={`rounded-lg p-3 text-xs space-y-1 border ${
                                  blk.tone === "allergy"
                                    ? "badge-danger"
                                    : blk.tone === "plan"
                                    ? "bg-[var(--accent-brand-soft)]/50 border-[var(--accent-brand-border)]"
                                    : "surface-subtle"
                                }`}
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded badge-neutral">
                                    {blk.tag}
                                  </span>
                                  <span className="font-semibold text-[var(--text-primary)] truncate">
                                    {blk.title.replace(/^[^\s-]+\s*-\s*/, "")}
                                  </span>
                                </div>
                                <p className="text-[var(--text-secondary)] leading-relaxed whitespace-pre-line">
                                  {blk.content}
                                </p>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                            {selectedRecord.clinical_notes}
                          </p>
                        )}
                      </div>

                      {/* Đơn thuốc lưu thực tế trong CSDL cho bệnh nhân này */}
                      <div className="border-t border-[var(--border-default)] pt-3.5 space-y-2">
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                          <Pill size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                          Đơn thuốc điện tử ({selectedPatientRx.length})
                        </div>
                        {selectedPatientRx.length === 0 ? (
                          <div className="text-xs text-[var(--text-muted)]">
                            Chưa có đơn thuốc nào được kê cho bệnh nhân này.
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {selectedPatientRx.map((rx) => (
                              <div key={rx.id} className="surface-subtle rounded-lg p-3 text-xs space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-[var(--text-primary)]">{rx.medication_name}</span>
                                  <span className="font-mono text-[11px] badge-brand px-2 py-0.5 rounded-md">
                                    {rx.dosage}
                                  </span>
                                </div>
                                <div className="text-[var(--text-secondary)]">{rx.instructions}</div>
                                <div className="text-[10px] text-[var(--text-muted)] font-mono flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                  <span>{rx.doctor_name ? `Kê bởi ${rx.doctor_name}` : `BS #${rx.doctor_user_id}`}</span>
                                  <span>{new Date(rx.created_at).toLocaleString("vi-VN")}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Danh sách kết quả xét nghiệm cận lâm sàng từ DB thật */}
                      <div className="border-t border-[var(--border-default)] pt-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                            <Flask size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                            Kết quả xét nghiệm cận lâm sàng ({selectedPatientLabs.length})
                          </div>
                          {canCreateLab && (
                            <button
                              type="button"
                              onClick={() => {
                                setLabPatientId(selectedRecord.patient_id);
                                setLabModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand-text)] cursor-pointer"
                            >
                              <Plus size={12} weight="bold" aria-hidden="true" />
                              Nhập kết quả
                            </button>
                          )}
                        </div>

                        {selectedPatientLabs.length === 0 ? (
                          <div className="text-xs text-[var(--text-muted)]">
                            Chưa có phiếu xét nghiệm cận lâm sàng cho bệnh nhân này.
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {selectedPatientLabs.map((lab) => (
                              <div key={lab.id} className="surface-subtle rounded-lg p-3.5 text-xs space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-[var(--text-primary)]">{lab.test_name}</span>
                                  <span className="font-mono text-[11px] text-[var(--text-muted)]">Lab #{lab.id}</span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <div>
                                    <span className="text-[var(--text-muted)]">Kết quả: </span>
                                    <span className="font-mono font-semibold text-[var(--text-primary)]">
                                      {lab.result_value}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-[var(--text-muted)]">Tham chiếu: </span>
                                    <span className="font-mono text-[var(--text-secondary)]">
                                      {lab.reference_range}
                                    </span>
                                  </div>
                                </div>
                                <div className="text-[var(--text-secondary)]">
                                  <span className="font-semibold text-[var(--text-primary)]">Nhận định: </span>
                                  {lab.interpretation}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </motion.div>
              ) : (
                <div className="py-16 text-center text-xs text-[var(--text-muted)]">
                  Chọn một hồ sơ bệnh án ở cột bên trái để xem chi tiết lâm sàng.
                </div>
              )}
            </AnimatePresence>
          </div>
        </div>
      ) : (
        /* SUBVIEW 2: DANH BẠ BỆNH NHÂN */
        <div className="surface-card rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
              <h2 className="text-xs font-semibold text-[var(--text-primary)]">Danh bạ bệnh nhân trong phạm vi quyền</h2>
            </div>
            <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
              {filteredPatients.length} bệnh nhân
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-[var(--text-secondary)]">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Mã BN</th>
                  <th className="py-2.5 px-4 font-semibold">Họ và tên</th>
                  <th className="py-2.5 px-4 font-semibold">Ngày sinh</th>
                  <th className="py-2.5 px-4 font-semibold">Giới tính</th>
                  <th className="py-2.5 px-4 font-semibold">Điện thoại</th>
                  <th className="py-2.5 px-4 font-semibold">CCCD (ẩn)</th>
                  <th className="py-2.5 px-4 font-semibold">Khoa điều trị</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Hồ sơ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {filteredPatients.map((p) => {
                  const ptRecordCount = records.filter((r) => r.patient_id === p.id).length;
                  return (
                    <tr
                      key={p.id}
                      onClick={() => handleDrillDownPatient(p)}
                      className="hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-4 font-mono font-semibold text-[var(--text-primary)]">{p.patient_code}</td>
                      <td className="py-2.5 px-4 font-medium text-[var(--text-primary)]">{p.full_name}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-[var(--text-secondary)]">{p.dob}</td>
                      <td className="py-2.5 px-4 text-[var(--text-secondary)]">{p.gender}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-[var(--text-secondary)]">{p.phone}</td>
                      <td className="py-2.5 px-4 font-mono text-[var(--text-muted)]">{p.national_id_masked}</td>
                      <td className="py-2.5 px-4 text-[var(--text-secondary)]">{p.department_name || "—"}</td>
                      <td className="py-2.5 px-4 text-right">
                        <span className="inline-flex items-center gap-1 rounded-md badge-brand px-2 py-0.5 text-[11px] font-semibold">
                          {ptRecordCount} bệnh án
                          <ArrowRight size={11} weight="bold" aria-hidden="true" />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL LẬP HỒ SƠ BỆNH ÁN CHUẨN EMR (2 CỘT, SINH HIỆU SỐ, ICD-10, SOAP) */}
      <CreateRecordModal
        open={newRecModalOpen}
        patients={patients}
        defaultPatientId={newRecPatientId}
        prefill={recordPrefill}
        doctor={user}
        saving={savingNewRec}
        onClose={() => {
          setNewRecModalOpen(false);
          setRecordPrefill(null);
        }}
        onSubmit={handleCreateRecordSubmit}
      />

      {/* MODAL KÊ ĐƠN THUỐC ĐIỆN TỬ CHUYÊN SÂU */}
      <CreatePrescriptionModal
        open={rxModalOpen}
        patients={patients}
        defaultPatientId={rxPatientId}
        saving={savingRx}
        onClose={() => setRxModalOpen(false)}
        onSubmit={handleCreatePrescriptionSubmit}
      />

      {/* MODAL NHẬP KẾT QUẢ XÉT NGHIỆM CẬN LÂM SÀNG (M3) */}
      <CreateLabResultModal
        open={labModalOpen}
        patients={patients}
        defaultPatientId={labPatientId}
        saving={savingLab}
        onClose={() => setLabModalOpen(false)}
        onSubmit={handleCreateLabResultSubmit}
      />

      {/* HỘP THOẠI XÁC NHẬN CHỐT BỆNH ÁN (FINALIZE — KHÓA CHỈNH SỬA) */}
      <ConfirmDialog
        open={Boolean(finalizeTarget)}
        title={finalizeTarget ? `Chốt hồ sơ bệnh án #${finalizeTarget.id}?` : "Chốt bệnh án?"}
        description={
          finalizeTarget
            ? `Hồ sơ bệnh án của ${finalizeTarget.patient_name} (${finalizeTarget.icd10_code}) sẽ chuyển sang trạng thái FINALIZED và khóa chỉnh sửa đối với Bác sĩ/Điều dưỡng theo quy chuẩn bệnh án điện tử.`
            : ""
        }
        confirmLabel="Chốt & Khóa bệnh án"
        danger={false}
        busy={finalizing}
        onConfirm={() => void handleConfirmFinalizeRecord()}
        onCancel={() => setFinalizeTarget(null)}
      />

      {/* MODAL XUẤT HỒ SƠ TOÀN VIỆN (ADMIN) */}
      <AnimatePresence>
        {exportModalData && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setExportModalData(null)}
              className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.98, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 4 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="relative z-10 w-full max-w-2xl max-h-[80dvh] flex flex-col surface-card rounded-xl p-5 space-y-3 overscroll-contain"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Dữ liệu xuất hồ sơ bệnh án toàn viện ({exportModalData.total_records} bản ghi)
                  </h3>
                  <div className="text-[11px] font-mono text-[var(--text-muted)]">
                    Xuất bởi vai trò: {exportModalData.exported_by_role}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={downloadExportJson}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer"
                  >
                    <DownloadSimple size={14} weight="bold" aria-hidden="true" />
                    Tải JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportModalData(null)}
                    aria-label="Đóng"
                    className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X size={16} weight="bold" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="overflow-auto rounded-lg border border-[var(--border-default)]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[var(--bg-subtle)] text-[var(--text-secondary)] sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Mã BN</th>
                      <th className="py-2 px-3">Bệnh nhân</th>
                      <th className="py-2 px-3">Khoa</th>
                      <th className="py-2 px-3">ICD-10</th>
                      <th className="py-2 px-3">Mức bảo mật</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {exportModalData.records.map((r) => (
                      <tr key={r.record_id}>
                        <td className="py-2 px-3 font-mono">{r.patient_code}</td>
                        <td className="py-2 px-3 font-medium">{r.patient_name}</td>
                        <td className="py-2 px-3 text-[var(--text-secondary)]">{r.department}</td>
                        <td className="py-2 px-3 font-mono">{r.icd10_code}</td>
                        <td className="py-2 px-3">
                          <span
                            className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                              r.sensitivity_level === "RESTRICTED" ? "badge-danger" : "badge-safe"
                            }`}
                          >
                            {r.sensitivity_level}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
