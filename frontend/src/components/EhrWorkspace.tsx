import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  CheckCircle,
  Clock,
  DownloadSimple,
  Drop,
  Flask,
  Heartbeat,
  LockSimple,
  MagnifyingGlass,
  Pill,
  Plus,
  Stethoscope,
  User,
  WarningOctagon,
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
  updateAppointmentStatusApi,
} from "../lib/api";
import { calculateAgeFromDob } from "../lib/clinicalData";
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
import { PatientChartPage } from "./ehr/PatientChartPage";
import { PatientHealthPortal } from "./ehr/PatientHealthPortal";
import { useToast } from "./ui/ToastProvider";

export type EhrSubView = "records" | "patients" | "prescriptions" | "labs" | "appointments" | "admin";

type RecordScopeFilter = "ALL" | "ACTIVE" | "FINALIZED" | "RESTRICTED";
type RosterGroupMode = "patients" | "visits";

interface Props {
  gatewayUrl: string;
  token: string;
  user: UserSummary;
  subView: EhrSubView;
  selectedPatientId: number | null;
  onSelectPatient: (patientId: number | null) => void;
  onSubViewChange: (next: EhrSubView) => void;
  onSessionRevoked?: (reason: string) => void;
}

function hasRealAllergy(text: string | undefined): boolean {
  if (!text) return false;
  const low = text.trim().toLowerCase();
  if (!low) return false;
  return !low.startsWith("chưa ghi nhận") && !low.startsWith("không có") && !low.startsWith("không ghi nhận");
}

export function EhrWorkspace({
  gatewayUrl,
  token,
  user,
  subView,
  selectedPatientId,
  onSelectPatient,
  onSubViewChange,
  onSessionRevoked,
}: Props) {
  const { pushToast } = useToast();

  const [records, setRecords] = useState<MedicalRecord[]>([]);
  const [patients, setPatients] = useState<PatientItem[]>([]);
  const [labResults, setLabResults] = useState<LabResultItem[]>([]);
  const [prescriptions, setPrescriptions] = useState<PrescriptionItem[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState<RecordScopeFilter>("ALL");
  const [deptFilter, setDeptFilter] = useState<string>("ALL");
  const [groupMode, setGroupMode] = useState<RosterGroupMode>("patients");

  const [focusedRecordId, setFocusedRecordId] = useState<number | null>(null);
  const [chartRefreshKey, setChartRefreshKey] = useState(0);

  const [newRecModalOpen, setNewRecModalOpen] = useState(false);
  const [newRecPatientId, setNewRecPatientId] = useState<number>(1);
  const [recordPrefill, setRecordPrefill] = useState<RecordPrefillData | null>(null);
  const [savingNewRec, setSavingNewRec] = useState(false);

  const [rxModalOpen, setRxModalOpen] = useState(false);
  const [rxPatientId, setRxPatientId] = useState<number>(1);
  const [savingRx, setSavingRx] = useState(false);

  const [labModalOpen, setLabModalOpen] = useState(false);
  const [labPatientId, setLabPatientId] = useState<number>(1);
  const [savingLab, setSavingLab] = useState(false);

  const [exportModalData, setExportModalData] = useState<ExportRecordsResponse | null>(null);
  const [exporting, setExporting] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const isPatientRole = user.role === "PATIENT";
  const patientSelfId = user.patient_id ?? patients[0]?.id ?? null;
  const activeChartPatientId =
    !isPatientRole && (subView === "records" || subView === "patients") ? selectedPatientId : null;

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
        !activeChartPatientId &&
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
  }, [
    token,
    subView,
    activeChartPatientId,
    rxModalOpen,
    savingRx,
    labModalOpen,
    savingLab,
    newRecModalOpen,
    savingNewRec,
    exportModalData,
  ]);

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
      setLabResults([]);
      setPrescriptions([]);
      return;
    }
    void loadClinicalData();
  }, [token, loadClinicalData]);

  const departmentOptions = useMemo(() => {
    const names = new Set<string>();
    for (const p of patients) if (p.department_name) names.add(p.department_name);
    for (const r of records) if (r.department_name) names.add(r.department_name);
    return Array.from(names).sort();
  }, [patients, records]);

  const patientMap = useMemo(() => {
    const map = new Map<number, PatientItem>();
    for (const p of patients) map.set(p.id, p);
    return map;
  }, [patients]);

  const patientMetrics = useMemo(() => {
    const recCount = new Map<number, number>();
    const latestRec = new Map<number, MedicalRecord>();
    const rxCount = new Map<number, number>();
    const labCount = new Map<number, number>();
    const hasRestricted = new Set<number>();

    const sortedRecs = [...records].sort((a, b) => b.id - a.id);
    for (const r of sortedRecs) {
      recCount.set(r.patient_id, (recCount.get(r.patient_id) ?? 0) + 1);
      if (!latestRec.has(r.patient_id)) latestRec.set(r.patient_id, r);
      if (r.sensitivity_level === "RESTRICTED") hasRestricted.add(r.patient_id);
    }
    for (const rx of prescriptions) {
      rxCount.set(rx.patient_id, (rxCount.get(rx.patient_id) ?? 0) + 1);
    }
    for (const lab of labResults) {
      labCount.set(lab.patient_id, (labCount.get(lab.patient_id) ?? 0) + 1);
    }
    return { recCount, latestRec, rxCount, labCount, hasRestricted };
  }, [records, prescriptions, labResults]);

  // Danh sách gộp theo từng Bệnh nhân (mỗi bệnh nhân 1 dòng duy nhất, không bị lặp!)
  const groupedPatientRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return patients
      .map((pt) => {
        const latest = patientMetrics.latestRec.get(pt.id) ?? null;
        return {
          patient: pt,
          latestRecord: latest,
          visitCount: patientMetrics.recCount.get(pt.id) ?? 0,
          rxCount: patientMetrics.rxCount.get(pt.id) ?? 0,
          labCount: patientMetrics.labCount.get(pt.id) ?? 0,
          isRestricted: patientMetrics.hasRestricted.has(pt.id),
        };
      })
      .filter((row) => {
        if (deptFilter !== "ALL" && (row.patient.department_name || "") !== deptFilter) return false;
        if (scopeFilter === "ACTIVE" && (!row.latestRecord || row.latestRecord.status === "FINALIZED")) return false;
        if (scopeFilter === "FINALIZED" && row.latestRecord?.status !== "FINALIZED") return false;
        if (scopeFilter === "RESTRICTED" && !row.isRestricted) return false;
        if (!q) return true;
        return (
          row.patient.full_name.toLowerCase().includes(q) ||
          row.patient.patient_code.toLowerCase().includes(q) ||
          (row.patient.department_name || "").toLowerCase().includes(q) ||
          (row.latestRecord?.icd10_code || "").toLowerCase().includes(q) ||
          (row.latestRecord?.diagnosis || "").toLowerCase().includes(q) ||
          (row.patient.chronic_conditions || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.latestRecord?.id ?? 0) - (a.latestRecord?.id ?? 0));
  }, [patients, patientMetrics, searchQuery, deptFilter, scopeFilter]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...records]
      .sort((a, b) => b.id - a.id)
      .filter((r) => {
        if (scopeFilter === "ACTIVE" && r.status === "FINALIZED") return false;
        if (scopeFilter === "FINALIZED" && r.status !== "FINALIZED") return false;
        if (scopeFilter === "RESTRICTED" && r.sensitivity_level !== "RESTRICTED") return false;
        if (deptFilter !== "ALL" && r.department_name !== deptFilter) return false;
        if (!q) return true;
        return (
          r.patient_name.toLowerCase().includes(q) ||
          r.patient_code.toLowerCase().includes(q) ||
          r.icd10_code.toLowerCase().includes(q) ||
          r.diagnosis.toLowerCase().includes(q) ||
          r.department_name.toLowerCase().includes(q)
        );
      });
  }, [records, searchQuery, scopeFilter, deptFilter]);

  const filteredPatients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return patients.filter((p) => {
      if (deptFilter !== "ALL" && (p.department_name || "") !== deptFilter) return false;
      if (scopeFilter === "RESTRICTED" && !patientMetrics.hasRestricted.has(p.id)) return false;
      if (!q) return true;
      return (
        p.full_name.toLowerCase().includes(q) ||
        p.patient_code.toLowerCase().includes(q) ||
        (p.department_name || "").toLowerCase().includes(q) ||
        p.phone.includes(q) ||
        (p.chronic_conditions || "").toLowerCase().includes(q)
      );
    });
  }, [patients, searchQuery, deptFilter, scopeFilter, patientMetrics]);

  function openPatientChart(patientId: number, recordId?: number | null) {
    setFocusedRecordId(recordId ?? null);
    onSelectPatient(patientId);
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
    const rec = records.find((r) => r.id === recordId);
    if (rec) {
      setFocusedRecordId(rec.id);
      onSubViewChange("records");
      onSelectPatient(rec.patient_id);
      return;
    }
    void loadClinicalData().then(() => {
      onSubViewChange("records");
    });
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
          // Bệnh án đã lưu thành công
        }
      }
      setRecords((prev) => [created, ...prev]);
      setNewRecModalOpen(false);
      setRecordPrefill(null);
      setFocusedRecordId(created.id);
      setChartRefreshKey((k) => k + 1);
      if (subView === "appointments") {
        onSubViewChange("records");
      }
      onSelectPatient(created.patient_id);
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
      setChartRefreshKey((k) => k + 1);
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
      setChartRefreshKey((k) => k + 1);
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

  const canPrescribe = user.role === "DOCTOR" || user.role === "ADMIN";
  const canCreateLab = user.role === "DOCTOR" || user.role === "NURSE" || user.role === "ADMIN";
  const canAdminExport = user.role === "ADMIN";

  const nowHour = new Date().getHours();
  const hasShiftRule = user.role === "DOCTOR" || user.role === "NURSE";
  const inShift = !hasShiftRule || (nowHour >= user.shift_start_hour && nowHour < user.shift_end_hour);

  const restrictedCount = useMemo(
    () => records.filter((r) => r.sensitivity_level === "RESTRICTED").length,
    [records]
  );

  return (
    <div className="space-y-5">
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
        <HospitalAdminView
          gatewayUrl={gatewayUrl}
          token={token}
          currentUser={user}
          patients={patients}
          onAbacChanged={() => void loadClinicalData()}
        />
      ) : isPatientRole && patientSelfId ? (
        <PatientHealthPortal
          gatewayUrl={gatewayUrl}
          token={token}
          user={user}
          patientId={patientSelfId}
          section={subView === "prescriptions" || subView === "labs" ? subView : "records"}
          initialRecordId={focusedRecordId}
          refreshKey={chartRefreshKey}
          onNavigateSection={(sec) => onSubViewChange(sec)}
          onGoToAppointments={() => onSubViewChange("appointments")}
          onProfileUpdated={(updated) =>
            setPatients((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
          }
          onSessionRevoked={onSessionRevoked}
        />
      ) : activeChartPatientId ? (
        <PatientChartPage
          gatewayUrl={gatewayUrl}
          token={token}
          user={user}
          patientId={activeChartPatientId}
          initialRecordId={focusedRecordId}
          refreshKey={chartRefreshKey}
          canGoBack={!isPatientRole}
          onBack={() => {
            setFocusedRecordId(null);
            onSelectPatient(null);
          }}
          onOpenCreateRecord={(pid) => {
            setRecordPrefill(null);
            setNewRecPatientId(pid);
            setNewRecModalOpen(true);
          }}
          onOpenCreateRx={(pid) => {
            setRxPatientId(pid);
            setRxModalOpen(true);
          }}
          onOpenCreateLab={(pid) => {
            setLabPatientId(pid);
            setLabModalOpen(true);
          }}
          onGoToAppointments={() => onSubViewChange("appointments")}
          onRecordMutated={(updated) =>
            setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
          }
          onSessionRevoked={onSessionRevoked}
        />
      ) : (
        /* ================= TẦNG 1: TỜ DANH SÁCH BỆNH NHÂN LIỀN KHỐI (1 PAPER SHEET DUY NHẤT) ================= */
        <section className="paper-sheet rounded-2xl overflow-hidden">
          {/* Đầu trang Editorial: Tiêu đề + Thống kê gộp dòng + Nút hành động chính */}
          <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-[var(--border-default)] flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] heading-tight">
                  {subView === "records" ? "Hồ sơ Bệnh án Lâm sàng" : "Danh bạ Bệnh nhân"}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                    inShift ? "badge-safe" : "badge-warn"
                  }`}
                >
                  {inShift ? <CheckCircle size={11} weight="bold" /> : <Clock size={11} weight="bold" />}
                  {hasShiftRule
                    ? inShift
                      ? `Ca trực ${user.shift_start_hour}h–${user.shift_end_hour}h`
                      : `Ngoài ca (${nowHour}h)`
                    : "ABAC 24/7"}
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)] tabular-nums">
                <strong className="text-[var(--text-primary)]">{patients.length}</strong> bệnh nhân trong phạm vi ·{" "}
                <strong className="text-[var(--text-primary)]">{records.length}</strong> đợt bệnh án
                {restrictedCount > 0 && (
                  <>
                    {" "}·{" "}
                    <span className="font-semibold" style={{ color: "var(--status-danger)" }}>
                      {restrictedCount} bảo mật cao
                    </span>
                  </>
                )}{" "}
                · Nhấn vào bệnh nhân để mở Trang Bệnh án toàn màn hình
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {user.role === "NURSE" && (
                <button
                  type="button"
                  onClick={() => onSubViewChange("appointments")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer whitespace-nowrap"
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
                      setNewRecModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer whitespace-nowrap"
                  >
                    <Plus size={14} weight="bold" aria-hidden="true" />
                    Tạo bệnh án
                  </button>
                  <button
                    type="button"
                    onClick={() => setRxModalOpen(true)}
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
                  onClick={() => setLabModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand-text)] cursor-pointer whitespace-nowrap"
                >
                  <Flask size={14} weight="duotone" aria-hidden="true" />
                  Xét nghiệm
                </button>
              )}
              {canAdminExport && (
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExportAdminRecords()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <DownloadSimple size={14} weight="bold" aria-hidden="true" />
                  {exporting ? "Đang xuất…" : "Xuất JSON"}
                </button>
              )}
            </div>
          </div>

          {/* Thanh lọc nội tuyến dính liền trên đầu bảng (0 hộp nổi rời) */}
          <div className="px-5 sm:px-6 py-3 rail-tint border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <MagnifyingGlass
                  size={14}
                  weight="bold"
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm tên, mã BN, ICD-10, chẩn đoán… (phím /)"
                  className="w-full rounded-lg aegis-input pl-8 pr-7 py-1.5 text-xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="Xóa từ khóa"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X size={13} weight="bold" aria-hidden="true" />
                  </button>
                )}
              </div>

              {departmentOptions.length > 1 && (
                <select
                  aria-label="Lọc theo chuyên khoa"
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="rounded-lg aegis-input px-2.5 py-1.5 text-xs font-medium"
                >
                  <option value="ALL">Tất cả chuyên khoa</option>
                  {departmentOptions.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              )}

              {subView === "records" && (
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: "ALL", label: "Tất cả" },
                      { id: "ACTIVE", label: "Đang điều trị" },
                      { id: "FINALIZED", label: "Đã chốt" },
                      ...(restrictedCount > 0 ? [{ id: "RESTRICTED" as const, label: `Bảo mật (${restrictedCount})` }] : []),
                    ] as Array<{ id: RecordScopeFilter; label: string }>
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setScopeFilter(f.id)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                        scopeFilter === f.id
                          ? "badge-brand"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {subView === "records" && (
              <div className="inline-flex rounded-lg bg-[var(--bg-surface)] p-0.5 border border-[var(--border-default)] text-[11px] font-semibold shrink-0">
                <button
                  type="button"
                  onClick={() => setGroupMode("patients")}
                  className={`rounded-md px-2.5 py-1 cursor-pointer transition-colors ${
                    groupMode === "patients"
                      ? "bg-[var(--accent-brand)] text-white"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Theo bệnh nhân ({groupedPatientRows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setGroupMode("visits")}
                  className={`rounded-md px-2.5 py-1 cursor-pointer transition-colors ${
                    groupMode === "visits"
                      ? "bg-[var(--accent-brand)] text-white"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Từng đợt khám ({filteredRecords.length})
                </button>
              </div>
            )}
          </div>

          {dataError && (
            <div role="alert" className="mx-5 my-3 rounded-xl badge-danger px-4 py-3 text-xs flex items-center justify-between gap-3">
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

          {/* NỘI DUNG DANH SÁCH */}
          {loadingData ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-14 rounded-xl bg-[var(--bg-subtle)] animate-pulse" />
              ))}
            </div>
          ) : subView === "records" && groupMode === "patients" ? (
            /* CHẾ ĐỘ MẶC ĐỊNH: GỘP THEO TỪNG BỆNH NHÂN (MỖI BỆNH NHÂN 1 DÒNG SẠCH, 0 LẶP!) */
            groupedPatientRows.length === 0 ? (
              <div className="p-12 text-center space-y-2">
                <div className="text-sm font-semibold text-[var(--text-primary)]">Không có bệnh nhân phù hợp</div>
                <p className="text-xs text-[var(--text-muted)]">Thử xóa từ khóa hoặc chuyển bộ lọc sang “Tất cả”.</p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-default)]">
                {groupedPatientRows.map(({ patient: pt, latestRecord: rec, visitCount, rxCount, labCount, isRestricted }) => {
                  const age = calculateAgeFromDob(pt.dob);
                  const allergy = hasRealAllergy(pt.allergies);
                  const vitals = rec ? parseVitalsSummary(rec.vitals_summary).slice(0, 3) : [];
                  return (
                    <div
                      key={pt.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => openPatientChart(pt.id, rec?.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openPatientChart(pt.id, rec?.id);
                        }
                      }}
                      className="group px-5 sm:px-6 py-4 hover:bg-[var(--bg-hover)] transition-colors cursor-pointer grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-center"
                    >
                      {/* Cột 1 (4/12): Danh tính + Nhóm máu + Cảnh báo Dị ứng */}
                      <div className="lg:col-span-4 flex items-center gap-3.5 min-w-0">
                        <div className="h-10 w-10 rounded-full patient-avatar flex items-center justify-center shrink-0">
                          <User size={19} weight="duotone" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-brand-text)] transition-colors truncate">
                              {pt.full_name}
                            </span>
                            <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded badge-neutral">
                              {pt.patient_code}
                            </span>
                            {pt.blood_type && pt.blood_type !== "Chưa xác định" && (
                              <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-bold px-1.5 py-0.5 rounded badge-neutral">
                                <Drop size={10} weight="fill" className="text-[var(--status-danger)] opacity-75" aria-hidden="true" />
                                {pt.blood_type}
                              </span>
                            )}
                            {allergy && (
                              <span
                                title={`Dị ứng: ${pt.allergies}`}
                                className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded badge-danger"
                              >
                                <WarningOctagon size={10} weight="fill" aria-hidden="true" />
                                Dị ứng
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] mt-0.5 flex flex-wrap items-center gap-x-2">
                            <span>
                              {pt.gender}
                              {age !== null ? ` · ${age}t` : ""}
                            </span>
                            <span className="text-[var(--accent-brand-text)] font-medium">
                              {pt.department_name || "Đa khoa"}
                            </span>
                            {pt.assigned_doctor_names && pt.assigned_doctor_names[0] && (
                              <span className="hidden xl:inline truncate">· {pt.assigned_doctor_names[0]}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Cột 2 (4/12): Chẩn đoán gần nhất + Số đợt khám / Đơn / XN */}
                      <div className="lg:col-span-4 min-w-0 space-y-1">
                        {rec ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded badge-brand">
                              {rec.icd10_code}
                            </span>
                            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                              {rec.diagnosis}
                            </span>
                          </div>
                        ) : (
                          <div className="text-xs text-[var(--text-muted)]">Chưa có bệnh án</div>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--text-muted)] font-mono">
                          <span>{visitCount} bệnh án</span>
                          <span>·</span>
                          <span>{rxCount} đơn</span>
                          <span>·</span>
                          <span>{labCount} XN</span>
                          {rec?.status === "FINALIZED" && (
                            <span className="inline-flex items-center gap-0.5 font-semibold px-1.5 py-0.2 rounded badge-safe">
                              <LockSimple size={9} weight="bold" aria-hidden="true" />
                              ĐÃ CHỐT
                            </span>
                          )}
                          {isRestricted && (
                            <span className="font-bold px-1.5 py-0.2 rounded badge-danger">RESTRICTED</span>
                          )}
                        </div>
                      </div>

                      {/* Cột 3 (2/12): Chỉ số sinh hiệu gần nhất */}
                      <div className="lg:col-span-2 flex flex-wrap gap-1.5">
                        {vitals.map((v, i) => (
                          <span
                            key={i}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-mono font-semibold ${
                              v.tone === "danger"
                                ? "badge-danger"
                                : v.tone === "warn"
                                ? "badge-warn"
                                : "badge-neutral"
                            }`}
                          >
                            {v.label === "Huyết áp" ? "HA" : v.label === "Nhịp tim" ? "HR" : v.label} {v.value}
                          </span>
                        ))}
                      </div>

                      {/* Cột 4 (2/12): Mở Trang Bệnh nhân */}
                      <div className="lg:col-span-2 flex items-center justify-end">
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] group-hover:bg-[var(--accent-brand)] group-hover:text-white group-hover:border-[var(--accent-brand)] transition-colors whitespace-nowrap">
                          Mở hồ sơ
                          <ArrowRight size={13} weight="bold" aria-hidden="true" />
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : subView === "records" ? (
            /* CHẾ ĐỘ XEM TỪNG ĐỢT KHÁM LẺ */
            <div className="divide-y divide-[var(--border-default)]">
              {filteredRecords.map((rec) => {
                const pt = patientMap.get(rec.patient_id);
                const vitals = parseVitalsSummary(rec.vitals_summary).slice(0, 3);
                return (
                  <div
                    key={rec.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openPatientChart(rec.patient_id, rec.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openPatientChart(rec.patient_id, rec.id);
                      }
                    }}
                    className="group px-5 sm:px-6 py-3.5 hover:bg-[var(--bg-hover)] transition-colors cursor-pointer grid grid-cols-1 lg:grid-cols-12 gap-3 items-center"
                  >
                    <div className="lg:col-span-4 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[var(--text-muted)]">#{rec.id}</span>
                        <span className="text-sm font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-brand-text)] truncate">
                          {rec.patient_name}
                        </span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded badge-neutral">
                          {rec.patient_code}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        {rec.department_name} · {new Date(rec.updated_at).toLocaleString("vi-VN")}
                      </div>
                    </div>
                    <div className="lg:col-span-4 min-w-0 flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded badge-brand">
                        {rec.icd10_code}
                      </span>
                      <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {rec.diagnosis}
                      </span>
                      {rec.status === "FINALIZED" && (
                        <span className="text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded badge-safe">
                          ĐÃ CHỐT
                        </span>
                      )}
                    </div>
                    <div className="lg:col-span-2 flex flex-wrap gap-1">
                      {vitals.map((v, i) => (
                        <span key={i} className="rounded px-1.5 py-0.5 text-[10px] font-mono badge-neutral">
                          {v.label === "Huyết áp" ? "HA" : v.label === "Nhịp tim" ? "HR" : v.label} {v.value}
                        </span>
                      ))}
                    </div>
                    <div className="lg:col-span-2 flex justify-end">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-brand-text)]">
                        {pt ? "Xem đợt khám" : "Chi tiết"}
                        <ArrowRight size={13} weight="bold" aria-hidden="true" />
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* DANH BẠ BỆNH NHÂN DẠNG BẢNG SẮC NÉT */
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="rail-tint border-b border-[var(--border-default)] text-[var(--text-secondary)]">
                  <tr>
                    <th className="py-3 px-5 font-semibold">Bệnh nhân</th>
                    <th className="py-3 px-3 font-semibold">Nhóm máu &amp; Dị ứng</th>
                    <th className="py-3 px-3 font-semibold">Liên hệ / BHYT</th>
                    <th className="py-3 px-3 font-semibold">Khoa &amp; Bác sĩ phụ trách</th>
                    <th className="py-3 px-3 font-semibold">Chẩn đoán gần nhất</th>
                    <th className="py-3 px-5 font-semibold text-right">Hồ sơ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {filteredPatients.map((p) => {
                    const age = calculateAgeFromDob(p.dob);
                    const allergy = hasRealAllergy(p.allergies);
                    const latest = patientMetrics.latestRec.get(p.id);
                    const recN = patientMetrics.recCount.get(p.id) ?? 0;
                    return (
                      <tr
                        key={p.id}
                        onClick={() => openPatientChart(p.id, latest?.id)}
                        className="group hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                      >
                        <td className="py-3.5 px-5">
                          <div className="flex items-center gap-3">
                            <div className="h-9 w-9 rounded-full patient-avatar flex items-center justify-center shrink-0">
                              <User size={18} weight="duotone" aria-hidden="true" />
                            </div>
                            <div>
                              <div className="font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-brand-text)]">
                                {p.full_name}
                              </div>
                              <div className="text-[11px] text-[var(--text-muted)] font-mono">
                                {p.patient_code} · {p.gender}
                                {age !== null ? ` · ${age}t` : ""} ({p.dob})
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {p.blood_type && (
                              <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-bold px-1.5 py-0.5 rounded badge-neutral">
                                <Drop size={10} weight="fill" className="text-[var(--status-danger)] opacity-75" aria-hidden="true" />
                                {p.blood_type}
                              </span>
                            )}
                            {allergy ? (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded badge-danger max-w-[180px] truncate">
                                {p.allergies}
                              </span>
                            ) : (
                              <span className="text-[11px] text-[var(--text-muted)]">Không dị ứng</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="font-mono text-[11px] text-[var(--text-primary)]">{p.phone}</div>
                          <div className="font-mono text-[10px] text-[var(--text-muted)]">
                            BHYT: {p.insurance_code || "—"}
                          </div>
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="font-semibold text-[var(--accent-brand-text)]">
                            {p.department_name || "—"}
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1">
                            {p.assigned_doctor_names && p.assigned_doctor_names.length > 0 ? (
                              <>
                                <Stethoscope size={11} aria-hidden="true" />
                                {p.assigned_doctor_names[0]}
                              </>
                            ) : (
                              <span className="text-[var(--text-muted)]">Chưa gán bác sĩ</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 max-w-[240px]">
                          {latest ? (
                            <div>
                              <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded badge-brand mr-1.5">
                                {latest.icd10_code}
                              </span>
                              <span className="text-[var(--text-primary)] font-medium">{latest.diagnosis}</span>
                            </div>
                          ) : (
                            <span className="text-[var(--text-muted)]">Chưa có bệnh án</span>
                          )}
                        </td>
                        <td className="py-3.5 px-5 text-right">
                          <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] group-hover:bg-[var(--accent-brand)] group-hover:text-white group-hover:border-[var(--accent-brand)] transition-colors whitespace-nowrap">
                            Mở ({recN})
                            <ArrowRight size={11} weight="bold" aria-hidden="true" />
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* ================= CÁC MODAL LÂM SÀNG ================= */}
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

      <CreatePrescriptionModal
        open={rxModalOpen}
        patients={patients}
        existingPrescriptions={prescriptions}
        defaultPatientId={rxPatientId}
        saving={savingRx}
        onClose={() => setRxModalOpen(false)}
        onSubmit={handleCreatePrescriptionSubmit}
      />

      <CreateLabResultModal
        open={labModalOpen}
        patients={patients}
        defaultPatientId={labPatientId}
        saving={savingLab}
        onClose={() => setLabModalOpen(false)}
        onSubmit={handleCreateLabResultSubmit}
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
