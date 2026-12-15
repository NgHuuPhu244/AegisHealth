import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  CheckCircle,
  Clock,
  DownloadSimple,
  FileText,
  Flask,
  Heartbeat,
  MagnifyingGlass,
  PencilSimple,
  Pill,
  Plus,
  Users,
  X,
} from "@phosphor-icons/react";
import {
  ApiRequestError,
  createPrescriptionApi,
  createRecordApi,
  exportAdminRecordsApi,
  fetchLabResultsApi,
  fetchPatientsApi,
  fetchPrescriptionsApi,
  fetchRecordsApi,
  patchRecordApi,
} from "../lib/api";
import { parseVitalsSummary } from "../lib/socLabels";
import type {
  ExportRecordsResponse,
  LabResultItem,
  MedicalRecord,
  PatientItem,
  PrescriptionItem,
  UserSummary,
} from "../types";
import { useToast } from "./ui/ToastProvider";

export type EhrSubView = "records" | "patients";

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

  // Chỉnh sửa sinh hiệu / ghi chú thật (PATCH /api/v1/records/{id})
  const [editingRecord, setEditingRecord] = useState(false);
  const [draftVitals, setDraftVitals] = useState("");
  const [draftNotes, setDraftNotes] = useState("");
  const [draftDiagnosis, setDraftDiagnosis] = useState("");
  const [savingRecord, setSavingRecord] = useState(false);

  // Kết quả xét nghiệm & đơn thuốc thật lưu trong DB (không mất khi F5)
  const [labResults, setLabResults] = useState<LabResultItem[]>([]);
  const [prescriptions, setPrescriptions] = useState<PrescriptionItem[]>([]);

  // Modal Tạo bệnh án mới (POST /api/v1/records)
  const [newRecModalOpen, setNewRecModalOpen] = useState(false);
  const [newRecPatientId, setNewRecPatientId] = useState<number>(1);
  const [newRecIcd10, setNewRecIcd10] = useState("");
  const [newRecDiagnosis, setNewRecDiagnosis] = useState("");
  const [newRecVitals, setNewRecVitals] = useState("HA 120/80 mmHg | Mạch 72 l/p | SpO2 99%");
  const [newRecNotes, setNewRecNotes] = useState("");
  const [savingNewRec, setSavingNewRec] = useState(false);

  // Modal Kê đơn thuốc (POST /api/v1/prescriptions)
  const [rxModalOpen, setRxModalOpen] = useState(false);
  const [rxPatientId, setRxPatientId] = useState<number>(1);
  const [rxMed, setRxMed] = useState("");
  const [rxDosage, setRxDosage] = useState("");
  const [rxInstructions, setRxInstructions] = useState("");
  const [savingRx, setSavingRx] = useState(false);

  // Modal Xuất hồ sơ toàn viện (GET /api/v1/admin/export-records)
  const [exportModalData, setExportModalData] = useState<ExportRecordsResponse | null>(null);
  const [exporting, setExporting] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (rxModalOpen && !savingRx) setRxModalOpen(false);
        if (newRecModalOpen && !savingNewRec) setNewRecModalOpen(false);
        if (exportModalData) setExportModalData(null);
      } else if (
        e.key === "/" &&
        token &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [token, rxModalOpen, savingRx, newRecModalOpen, savingNewRec, exportModalData]);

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

  const restrictedCount = useMemo(
    () => records.filter((r) => r.sensitivity_level === "RESTRICTED").length,
    [records]
  );

  useEffect(() => {
    setEditingRecord(false);
  }, [selectedRecordId]);

  function startEditRecord() {
    if (!selectedRecord) return;
    setDraftVitals(selectedRecord.vitals_summary);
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
        vitals_summary: draftVitals.trim(),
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

  async function handleCreateRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingNewRec(true);
    try {
      const created = await createRecordApi(gatewayUrl, token, {
        patient_id: newRecPatientId,
        icd10_code: newRecIcd10.trim().toUpperCase(),
        diagnosis: newRecDiagnosis.trim(),
        vitals_summary: newRecVitals.trim(),
        clinical_notes: newRecNotes.trim(),
      });
      setRecords((prev) => [created, ...prev]);
      setSelectedRecordId(created.id);
      setNewRecModalOpen(false);
      setNewRecIcd10("");
      setNewRecDiagnosis("");
      setNewRecNotes("");
      pushToast({
        tone: "success",
        title: `Đã tạo hồ sơ bệnh án #${created.id}`,
        description: `${created.patient_code} · ${created.patient_name}`,
      });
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

  async function handleCreatePrescription(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingRx(true);
    try {
      const created = await createPrescriptionApi(gatewayUrl, token, {
        patient_id: rxPatientId,
        medication_name: rxMed.trim(),
        dosage: rxDosage.trim(),
        instructions: rxInstructions.trim(),
      });
      setPrescriptions((prev) => [created, ...prev]);
      setRxModalOpen(false);
      setRxMed("");
      setRxDosage("");
      setRxInstructions("");
      pushToast({
        tone: "success",
        title: `Đã kê đơn thuốc #${created.id}`,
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
  const canAdminExport = user.role === "ADMIN";

  const nowHour = new Date().getHours();
  const hasShiftRule = user.role === "DOCTOR" || user.role === "NURSE";
  const inShift = !hasShiftRule || (nowHour >= user.shift_start_hour && nowHour < user.shift_end_hour);

  return (
    <div className="space-y-4">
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
          <div className="flex gap-1">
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
                ? "Kê đơn, cập nhật sinh hiệu & xem xét nghiệm"
                : canEditRecord
                ? "Cập nhật sinh hiệu & theo dõi diễn tiến"
                : "Tra cứu bệnh án & xét nghiệm cá nhân"}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canPrescribe && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedRecord) setNewRecPatientId(selectedRecord.patient_id);
                    setNewRecModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.98] transition-transform cursor-pointer"
                >
                  <Plus size={14} weight="bold" aria-hidden="true" />
                  Tạo bệnh án
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedRecord) setRxPatientId(selectedRecord.patient_id);
                    setRxModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer"
                >
                  <Pill size={14} weight="bold" aria-hidden="true" />
                  Kê đơn thuốc
                </button>
              </>
            )}
            {canAdminExport && (
              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleExportAdminRecords()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-50"
              >
                <DownloadSimple size={14} weight="bold" aria-hidden="true" />
                {exporting ? "Đang xuất…" : "Xuất toàn viện"}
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

      {dataError && (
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

      {/* SUBVIEW 1: HỒ SƠ BỆNH ÁN MASTER-DETAIL */}
      {subView === "records" ? (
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
              <div className="p-8 text-center text-xs text-[var(--text-muted)]">
                Không có hồ sơ bệnh án nào phù hợp bộ lọc.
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
                        {rec.sensitivity_level === "RESTRICTED" && (
                          <span className="shrink-0 font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded badge-danger">
                            RESTRICTED
                          </span>
                        )}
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
                      {canEditRecord && !editingRecord && (
                        <button
                          type="button"
                          onClick={startEditRecord}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.98] transition-transform cursor-pointer"
                        >
                          <PencilSimple size={13} weight="bold" aria-hidden="true" />
                          Cập nhật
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
                      <div className="space-y-1">
                        <label htmlFor="edit-vitals" className="block text-xs font-semibold text-[var(--text-primary)]">
                          Chỉ số sinh hiệu
                        </label>
                        <input
                          id="edit-vitals"
                          type="text"
                          value={draftVitals}
                          onChange={(e) => setDraftVitals(e.target.value)}
                          required
                          className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-mono"
                        />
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

                      {/* Thẻ sinh hiệu trực quan đã phân tách */}
                      <div className="space-y-2">
                        <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          <Heartbeat size={14} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                          Chỉ số sinh hiệu
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                          {selectedVitals.map((v, idx) => (
                            <div key={idx} className="surface-subtle rounded-lg px-3 py-2.5">
                              <div className="text-[11px] text-[var(--text-muted)]">{v.label}</div>
                              <div className="mt-0.5 flex items-baseline gap-1 font-mono">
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
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                          Diễn tiến &amp; ghi chú lâm sàng
                        </div>
                        <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                          {selectedRecord.clinical_notes}
                        </p>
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
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                          <Flask size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                          Kết quả xét nghiệm cận lâm sàng ({selectedPatientLabs.length})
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
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {filteredPatients.map((p) => (
                  <tr key={p.id} className="hover:bg-[var(--bg-hover)] transition-colors">
                    <td className="py-2.5 px-4 font-mono font-semibold text-[var(--text-primary)]">{p.patient_code}</td>
                    <td className="py-2.5 px-4 font-medium text-[var(--text-primary)]">{p.full_name}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[var(--text-secondary)]">{p.dob}</td>
                    <td className="py-2.5 px-4 text-[var(--text-secondary)]">{p.gender}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[var(--text-secondary)]">{p.phone}</td>
                    <td className="py-2.5 px-4 font-mono text-[var(--text-muted)]">{p.national_id_masked}</td>
                    <td className="py-2.5 px-4 text-[var(--text-secondary)]">{p.department_name || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL TẠO BỆNH ÁN MỚI */}
      <AnimatePresence>
        {newRecModalOpen && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !savingNewRec && setNewRecModalOpen(false)}
              className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.98, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 4 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="relative z-10 w-full max-w-md surface-card rounded-xl p-5 space-y-4 overscroll-contain"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText size={18} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">Tạo hồ sơ bệnh án mới</h3>
                </div>
                <button
                  type="button"
                  onClick={() => !savingNewRec && setNewRecModalOpen(false)}
                  aria-label="Đóng"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={16} weight="bold" aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleCreateRecord} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="rec-patient" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Bệnh nhân
                  </label>
                  <select
                    id="rec-patient"
                    value={newRecPatientId}
                    onChange={(e) => setNewRecPatientId(Number(e.target.value))}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  >
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.patient_code} — {p.full_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="rec-icd" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Mã ICD-10
                    </label>
                    <input
                      id="rec-icd"
                      type="text"
                      required
                      placeholder="VD: I10"
                      value={newRecIcd10}
                      onChange={(e) => setNewRecIcd10(e.target.value)}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    <label htmlFor="rec-diag" className="block text-xs font-semibold text-[var(--text-primary)]">
                      Chẩn đoán chính
                    </label>
                    <input
                      id="rec-diag"
                      type="text"
                      required
                      placeholder="VD: Tăng huyết áp vô căn…"
                      value={newRecDiagnosis}
                      onChange={(e) => setNewRecDiagnosis(e.target.value)}
                      className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="rec-vitals" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Chỉ số sinh hiệu
                  </label>
                  <input
                    id="rec-vitals"
                    type="text"
                    required
                    value={newRecVitals}
                    onChange={(e) => setNewRecVitals(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="rec-notes" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Ghi chú lâm sàng
                  </label>
                  <textarea
                    id="rec-notes"
                    rows={3}
                    required
                    placeholder="Triệu chứng, tiền sử, hướng điều trị…"
                    value={newRecNotes}
                    onChange={(e) => setNewRecNotes(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={savingNewRec}
                    onClick={() => setNewRecModalOpen(false)}
                    className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={savingNewRec}
                    className="rounded-lg bg-[var(--accent-brand)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer disabled:opacity-50"
                  >
                    {savingNewRec ? "Đang tạo…" : "Lưu hồ sơ mới"}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL KÊ ĐƠN THUỐC */}
      <AnimatePresence>
        {rxModalOpen && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !savingRx && setRxModalOpen(false)}
              className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.98, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 4 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="relative z-10 w-full max-w-md surface-card rounded-xl p-5 space-y-4 overscroll-contain"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Pill size={18} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">Kê đơn thuốc điện tử</h3>
                </div>
                <button
                  type="button"
                  onClick={() => !savingRx && setRxModalOpen(false)}
                  aria-label="Đóng"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={16} weight="bold" aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleCreatePrescription} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="rx-patient" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Bệnh nhân
                  </label>
                  <select
                    id="rx-patient"
                    value={rxPatientId}
                    onChange={(e) => setRxPatientId(Number(e.target.value))}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  >
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.patient_code} — {p.full_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="rx-med" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Tên thuốc &amp; hàm lượng
                  </label>
                  <input
                    id="rx-med"
                    type="text"
                    required
                    placeholder="VD: Amlodipine 5mg…"
                    value={rxMed}
                    onChange={(e) => setRxMed(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="rx-dosage" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Liều dùng
                  </label>
                  <input
                    id="rx-dosage"
                    type="text"
                    required
                    placeholder="VD: 1 viên/ngày…"
                    value={rxDosage}
                    onChange={(e) => setRxDosage(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="rx-inst" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Hướng dẫn sử dụng
                  </label>
                  <textarea
                    id="rx-inst"
                    rows={2}
                    required
                    placeholder="VD: Uống sau ăn sáng, tái khám sau 14 ngày…"
                    value={rxInstructions}
                    onChange={(e) => setRxInstructions(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={savingRx}
                    onClick={() => setRxModalOpen(false)}
                    className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={savingRx}
                    className="rounded-lg bg-[var(--accent-brand)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50"
                  >
                    {savingRx ? "Đang gửi…" : "Xác nhận kê đơn"}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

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
