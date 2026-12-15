import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, MagnifyingGlass, Pill, ShieldWarning, UserCircle, WarningOctagon, X } from "@phosphor-icons/react";
import {
  MEDICATION_CATALOG,
  calculateAgeFromDob,
  checkMedicationSafety,
  normalizeVietnamese,
  type MedicationCatalogItem,
} from "../../lib/clinicalData";
import type { PatientItem, PrescriptionItem } from "../../types";

interface Props {
  open: boolean;
  patients: PatientItem[];
  existingPrescriptions?: PrescriptionItem[];
  defaultPatientId: number;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    patient_id: number;
    medication_name: string;
    dosage: string;
    instructions: string;
  }) => Promise<void>;
}

const ROUTES = ["Uống", "Xịt / Hít", "Tiêm TM", "Tiêm bắp", "Bôi ngoài"];
const FREQUENCIES = [
  "Sáng (1 lần/ngày)",
  "Tối (1 lần/ngày)",
  "Sáng – Tối (2 lần/ngày)",
  "Sáng – Trưa – Tối (3 lần/ngày)",
  "Khi đau / sốt (cách 6h)",
];
const TIMINGS = ["Sau ăn", "Trước ăn 30 phút", "Trong bữa ăn", "Trước khi ngủ", "Bất kỳ lúc nào"];
const DAY_PRESETS = [3, 5, 7, 14, 30];

export function CreatePrescriptionModal({
  open,
  patients,
  existingPrescriptions = [],
  defaultPatientId,
  saving,
  onClose,
  onSubmit,
}: Props) {
  const [patientId, setPatientId] = useState<number>(defaultPatientId);
  const [drugSearch, setDrugSearch] = useState("");
  const [drugDropdownOpen, setDrugDropdownOpen] = useState(false);

  const [medName, setMedName] = useState("");
  const [route, setRoute] = useState("Uống");
  const [dosePerTake, setDosePerTake] = useState("1 viên/lần");
  const [frequency, setFrequency] = useState("Sáng (1 lần/ngày)");
  const [timing, setTiming] = useState("Sau ăn");
  const [days, setDays] = useState<number>(14);
  const [customNote, setCustomNote] = useState("");
  const [overrideAllergyAck, setOverrideAllergyAck] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPatientId(defaultPatientId || patients[0]?.id || 1);
    setDrugSearch("");
    setDrugDropdownOpen(false);
    setMedName("");
    setRoute("Uống");
    setDosePerTake("1 viên/lần");
    setFrequency("Sáng (1 lần/ngày)");
    setTiming("Sau ăn");
    setDays(14);
    setCustomNote("");
    setOverrideAllergyAck(false);
  }, [open, defaultPatientId, patients]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !saving) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, saving, onClose]);

  const selectedPatient = useMemo(
    () => patients.find((p) => p.id === patientId) ?? patients[0] ?? null,
    [patients, patientId]
  );
  const age = calculateAgeFromDob(selectedPatient?.dob);

  const patientMedNames = useMemo(
    () =>
      existingPrescriptions
        .filter((rx) => rx.patient_id === selectedPatient?.id)
        .map((rx) => rx.medication_name),
    [existingPrescriptions, selectedPatient?.id]
  );

  const safetyWarnings = useMemo(
    () => checkMedicationSafety(medName, selectedPatient?.allergies, patientMedNames),
    [medName, selectedPatient?.allergies, patientMedNames]
  );
  const hasAllergyDanger = safetyWarnings.some((w) => w.kind === "allergy");

  useEffect(() => {
    setOverrideAllergyAck(false);
  }, [medName, patientId]);

  const filteredDrugs = useMemo(() => {
    const q = normalizeVietnamese(drugSearch.trim());
    if (!q) return MEDICATION_CATALOG.slice(0, 7);
    return MEDICATION_CATALOG.filter(
      (d) => normalizeVietnamese(d.name).includes(q) || normalizeVietnamese(d.category).includes(q)
    ).slice(0, 7);
  }, [drugSearch]);

  function applyDrug(item: MedicationCatalogItem) {
    setMedName(item.name);
    setRoute(item.route);
    setDosePerTake(item.defaultDose);
    setFrequency(item.defaultFrequency);
    setTiming(item.defaultTiming);
    setDays(item.defaultDays);
    setDrugSearch(item.name);
    setDrugDropdownOpen(false);
  }

  const composedDosage = `${dosePerTake.trim()} · ${frequency}`;
  const composedInstructions = [
    `Đường dùng: ${route}`,
    `${timing}`,
    `Dùng trong ${days} ngày`,
    customNote.trim() ? `Lưu ý: ${customNote.trim()}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPatient || !medName.trim()) return;
    await onSubmit({
      patient_id: selectedPatient.id,
      medication_name: medName.trim(),
      dosage: composedDosage,
      instructions: composedInstructions,
    });
  }

  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="rx-modal-title"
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
            className="relative z-10 w-full max-w-2xl max-h-[92dvh] surface-card rounded-2xl flex flex-col overflow-hidden"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            {/* Header */}
            <div className="shrink-0 px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl badge-brand flex items-center justify-center shrink-0">
                  <Pill size={18} weight="duotone" aria-hidden="true" />
                </div>
                <div>
                  <h3 id="rx-modal-title" className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                    Kê đơn thuốc điện tử (e-Prescription)
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Chọn từ danh mục thuốc chuẩn và thiết lập liều dùng cấu trúc
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !saving && onClose()}
                aria-label="Đóng"
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
              >
                <X size={17} weight="bold" aria-hidden="true" />
              </button>
            </div>

            {/* Body */}
            <form id="create-rx-emr-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Chọn bệnh nhân + Banner */}
              <div className="surface-subtle rounded-xl p-3.5 space-y-2.5">
                <label htmlFor="rx-patient-sel" className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                  <UserCircle size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                  Bệnh nhân nhận đơn
                </label>
                <select
                  id="rx-patient-sel"
                  value={patientId}
                  onChange={(e) => setPatientId(Number(e.target.value))}
                  className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-medium"
                >
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.patient_code} — {p.full_name} ({p.gender} · {p.department_name || "Đa khoa"})
                    </option>
                  ))}
                </select>
                {selectedPatient && (
                  <div className="text-[11px] text-[var(--text-secondary)] flex flex-wrap gap-x-4 gap-y-0.5">
                    <span>
                      Mã BN: <strong className="font-mono text-[var(--text-primary)]">{selectedPatient.patient_code}</strong>
                    </span>
                    <span>
                      {selectedPatient.gender}
                      {age !== null ? ` · ${age} tuổi` : ""}
                    </span>
                    <span className="font-mono">{selectedPatient.phone}</span>
                  </div>
                )}
              </div>

              {/* Tra cứu danh mục thuốc */}
              <div className="space-y-2">
                <label htmlFor="rx-drug-search" className="block text-xs font-bold text-[var(--text-primary)]">
                  Tên thuốc &amp; hàm lượng *
                </label>
                <div className="relative">
                  <MagnifyingGlass
                    size={14}
                    weight="bold"
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="rx-drug-search"
                    type="text"
                    required
                    value={medName}
                    onFocus={() => setDrugDropdownOpen(true)}
                    onBlur={() => window.setTimeout(() => setDrugDropdownOpen(false), 160)}
                    onChange={(e) => {
                      setMedName(e.target.value);
                      setDrugSearch(e.target.value);
                      setDrugDropdownOpen(true);
                    }}
                    placeholder="Gõ tên thuốc để chọn nhanh (VD: Amlodipine, Bisoprolol, Paracetamol, Omeprazole…)"
                    className="w-full rounded-lg aegis-input pl-9 pr-3 py-2 text-xs"
                  />

                  {drugDropdownOpen && filteredDrugs.length > 0 && (
                    <div
                      className="absolute left-0 right-0 top-full mt-1 z-30 rounded-xl surface-card max-h-48 overflow-y-auto py-1"
                      style={{ boxShadow: "var(--shadow-modal)" }}
                    >
                      {filteredDrugs.map((drug) => (
                        <button
                          key={drug.name}
                          type="button"
                          onMouseDown={(ev) => {
                            ev.preventDefault();
                            applyDrug(drug);
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="text-xs font-semibold text-[var(--text-primary)]">{drug.name}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded badge-neutral shrink-0">
                            {drug.category}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Gợi ý nhanh 4 thuốc hay dùng */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] text-[var(--text-muted)]">Chọn nhanh:</span>
                  {MEDICATION_CATALOG.slice(0, 5).map((d) => (
                    <button
                      key={d.name}
                      type="button"
                      onClick={() => applyDrug(d)}
                      className={`text-[11px] rounded-md px-2 py-0.5 border cursor-pointer transition-colors ${
                        medName === d.name
                          ? "badge-brand font-semibold"
                          : "border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-brand)]"
                      }`}
                    >
                      {d.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Thiết lập liều dùng có cấu trúc */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="rx-route" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    Đường dùng
                  </label>
                  <select
                    id="rx-route"
                    value={route}
                    onChange={(e) => setRoute(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  >
                    {ROUTES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="rx-dose" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    Liều mỗi lần *
                  </label>
                  <input
                    id="rx-dose"
                    type="text"
                    required
                    value={dosePerTake}
                    onChange={(e) => setDosePerTake(e.target.value)}
                    placeholder="VD: 1 viên/lần"
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="rx-freq" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    Tần suất trong ngày
                  </label>
                  <select
                    id="rx-freq"
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  >
                    {FREQUENCIES.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="rx-timing" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    Thời điểm sử dụng
                  </label>
                  <select
                    id="rx-timing"
                    value={timing}
                    onChange={(e) => setTiming(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  >
                    {TIMINGS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Số ngày dùng */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">Số ngày dùng:</span>
                {DAY_PRESETS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDays(d)}
                    className={`rounded-md px-2.5 py-1 text-xs font-mono border cursor-pointer transition-colors ${
                      days === d
                        ? "badge-brand font-semibold"
                        : "border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-brand)]"
                    }`}
                  >
                    {d} ngày
                  </button>
                ))}
              </div>

              {/* Dặn dò thêm */}
              <div className="space-y-1">
                <label htmlFor="rx-note" className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                  Lưu ý đặc biệt cho bệnh nhân (tùy chọn)
                </label>
                <input
                  id="rx-note"
                  type="text"
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                  placeholder="VD: Không tự ý ngưng thuốc, theo dõi huyết áp hằng sáng…"
                  className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                />
              </div>

              {/* Cảnh báo an toàn kê đơn CDSS tức thì (Dị ứng chéo / Trùng hoạt chất) */}
              {safetyWarnings.length > 0 && (
                <div className="space-y-2">
                  {safetyWarnings.map((w, idx) => (
                    <div
                      key={idx}
                      role="alert"
                      className={`rounded-xl px-3.5 py-2.5 text-xs space-y-1 ${
                        w.severity === "danger" ? "badge-danger" : "badge-warn"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-bold">
                        {w.severity === "danger" ? (
                          <WarningOctagon size={15} weight="fill" className="shrink-0" aria-hidden="true" />
                        ) : (
                          <ShieldWarning size={15} weight="fill" className="shrink-0" aria-hidden="true" />
                        )}
                        <span>CDSS: {w.title}</span>
                      </div>
                      <p className="text-[11px] leading-relaxed">{w.detail}</p>
                    </div>
                  ))}

                  {hasAllergyDanger && (
                    <label className="flex items-start gap-2 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-soft)]/50 px-3 py-2 text-[11px] text-[var(--status-danger-text)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={overrideAllergyAck}
                        onChange={(e) => setOverrideAllergyAck(e.target.checked)}
                        className="mt-0.5 accent-red-600"
                      />
                      <span className="font-medium">
                        Tôi là Bác sĩ điều trị đã cân nhắc nguy cơ dị ứng chéo và chịu trách nhiệm chỉ định thuốc này.
                      </span>
                    </label>
                  )}
                </div>
              )}

              {/* Xem trước đơn thuốc */}
              <div className="rounded-xl border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)]/50 p-3.5 space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-brand-text)]">
                  Xem trước chỉ định sẽ lưu vào hồ sơ
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <strong className="text-[var(--text-primary)]">{medName.trim() || "(Chưa chọn thuốc)"}</strong>
                  <span className="font-mono text-[11px] badge-brand px-2 py-0.5 rounded">{composedDosage}</span>
                </div>
                <div className="text-xs text-[var(--text-secondary)]">{composedInstructions}</div>
              </div>
            </form>

            {/* Footer */}
            <div className="shrink-0 px-5 py-3.5 border-t border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                form="create-rx-emr-form"
                disabled={saving || !medName.trim() || (hasAllergyDanger && !overrideAllergyAck)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50"
              >
                <Check size={14} weight="bold" aria-hidden="true" />
                {saving ? "Đang ký đơn…" : "Ký & lưu đơn thuốc"}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
