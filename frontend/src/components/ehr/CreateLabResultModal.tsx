import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Flask, X } from "@phosphor-icons/react";
import type { PatientItem } from "../../types";

interface Props {
  open: boolean;
  patients: PatientItem[];
  defaultPatientId: number;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    patient_id: number;
    test_name: string;
    result_value: string;
    reference_range: string;
    interpretation: string;
  }) => Promise<void>;
}

const LAB_PRESETS = [
  {
    name: "Lipid máu toàn phần",
    ref: "LDL < 2.6 mmol/L · TG < 1.7 mmol/L",
    sample: "LDL 3.2 mmol/L · TG 1.9 mmol/L",
    interp: "Rối loạn lipid máu nhẹ, tư vấn chế độ ăn và cân nhắc statin.",
  },
  {
    name: "Đường huyết lúc đói & HbA1c",
    ref: "Glucose 3.9–5.5 mmol/L · HbA1c < 5.7%",
    sample: "Glucose 6.8 mmol/L · HbA1c 6.4%",
    interp: "Tiền đái tháo đường, cần kiểm soát dinh dưỡng và kiểm tra lại sau 3 tháng.",
  },
  {
    name: "Công thức máu toàn phần (CBC)",
    ref: "WBC 4.0–10.0 G/L · HGB 125–160 g/L",
    sample: "WBC 11.4 G/L · HGB 138 g/L",
    interp: "Bạch cầu tăng nhẹ gợi ý đáp ứng viêm cấp.",
  },
  {
    name: "CRP định lượng",
    ref: "< 5.0 mg/L",
    sample: "16.5 mg/L",
    interp: "Chỉ số viêm tăng, theo dõi lâm sàng và đáp ứng kháng sinh.",
  },
  {
    name: "Chức năng gan (AST / ALT)",
    ref: "AST < 40 U/L · ALT < 41 U/L",
    sample: "AST 32 U/L · ALT 35 U/L",
    interp: "Men gan trong giới hạn bình thường.",
  },
  {
    name: "Chức năng thận (Creatinin / eGFR)",
    ref: "Creatinin 62–106 µmol/L · eGFR > 90",
    sample: "Creatinin 84 µmol/L · eGFR 96 mL/phút",
    interp: "Chức năng lọc cầu thận ổn định.",
  },
];

export function CreateLabResultModal({
  open,
  patients,
  defaultPatientId,
  saving,
  onClose,
  onSubmit,
}: Props) {
  const [patientId, setPatientId] = useState<number>(defaultPatientId);
  const [testName, setTestName] = useState("");
  const [resultValue, setResultValue] = useState("");
  const [referenceRange, setReferenceRange] = useState("");
  const [interpretation, setInterpretation] = useState("");

  useEffect(() => {
    if (!open) return;
    setPatientId(defaultPatientId || patients[0]?.id || 1);
    setTestName("");
    setResultValue("");
    setReferenceRange("");
    setInterpretation("");
  }, [open, defaultPatientId, patients]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !saving) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, saving, onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!testName.trim() || !resultValue.trim()) return;
    await onSubmit({
      patient_id: patientId,
      test_name: testName.trim(),
      result_value: resultValue.trim(),
      reference_range: referenceRange.trim() || "Theo ngưỡng phòng xét nghiệm",
      interpretation: interpretation.trim() || "Theo dõi theo chỉ định bác sĩ.",
    });
  }

  return (
    <AnimatePresence>
      {open && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4">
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
            className="relative z-10 w-full max-w-xl surface-card rounded-2xl overflow-hidden flex flex-col max-h-[90dvh]"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl badge-brand flex items-center justify-center">
                  <Flask size={18} weight="duotone" aria-hidden="true" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">
                    Nhập phiếu kết quả xét nghiệm cận lâm sàng
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Lưu trực tiếp vào hồ sơ bệnh nhân qua AI Security Gateway
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !saving && onClose()}
                aria-label="Đóng"
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X size={16} weight="bold" aria-hidden="true" />
              </button>
            </div>

            <form id="create-lab-form" onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-3.5">
              <div className="space-y-1">
                <label htmlFor="lab-patient" className="block text-xs font-semibold text-[var(--text-primary)]">
                  Bệnh nhân
                </label>
                <select
                  id="lab-patient"
                  value={patientId}
                  onChange={(e) => setPatientId(Number(e.target.value))}
                  className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-medium"
                >
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.patient_code} — {p.full_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">Chọn nhanh bộ xét nghiệm chuẩn:</div>
                <div className="flex flex-wrap gap-1.5">
                  {LAB_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => {
                        setTestName(p.name);
                        setReferenceRange(p.ref);
                        if (!resultValue) setResultValue(p.sample);
                        if (!interpretation) setInterpretation(p.interp);
                      }}
                      className={`rounded-md px-2 py-1 text-[11px] border cursor-pointer transition-colors ${
                        testName === p.name
                          ? "badge-brand font-semibold"
                          : "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-brand)]"
                      }`}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="lab-name" className="block text-xs font-semibold text-[var(--text-primary)]">
                  Tên xét nghiệm *
                </label>
                <input
                  id="lab-name"
                  type="text"
                  required
                  placeholder="VD: Lipid máu toàn phần…"
                  value={testName}
                  onChange={(e) => setTestName(e.target.value)}
                  className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="lab-val" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Giá trị kết quả *
                  </label>
                  <input
                    id="lab-val"
                    type="text"
                    required
                    placeholder="VD: LDL 3.2 mmol/L"
                    value={resultValue}
                    onChange={(e) => setResultValue(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="lab-ref" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Khoảng tham chiếu *
                  </label>
                  <input
                    id="lab-ref"
                    type="text"
                    required
                    placeholder="VD: < 2.6 mmol/L"
                    value={referenceRange}
                    onChange={(e) => setReferenceRange(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="lab-interp" className="block text-xs font-semibold text-[var(--text-primary)]">
                  Nhận định cận lâm sàng *
                </label>
                <textarea
                  id="lab-interp"
                  rows={2}
                  required
                  placeholder="Đánh giá mức độ bất thường & khuyến nghị theo dõi…"
                  value={interpretation}
                  onChange={(e) => setInterpretation(e.target.value)}
                  className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                />
              </div>
            </form>

            <div className="px-5 py-3 border-t border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                form="create-lab-form"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer disabled:opacity-50"
              >
                <Check size={14} weight="bold" aria-hidden="true" />
                {saving ? "Đang lưu…" : "Lưu phiếu xét nghiệm"}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
