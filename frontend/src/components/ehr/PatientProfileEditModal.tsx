import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ShieldCheck, UserCircle, X } from "@phosphor-icons/react";
import type { PatientSelfUpdatePayload } from "../../lib/api";
import type { PatientItem } from "../../types";

interface Props {
  open: boolean;
  patient: PatientItem;
  saving: boolean;
  onClose: () => void;
  onSave: (payload: PatientSelfUpdatePayload) => Promise<void>;
}

const BLOOD_TYPES = ["Chưa xác định", "O+", "O-", "A+", "A-", "B+", "B-", "AB+", "AB-"];
const GENDERS = ["Nam", "Nữ", "Khác"];

export function PatientProfileEditModal({ open, patient, saving, onClose, onSave }: Props) {
  const [phone, setPhone] = useState(patient.phone || "");
  const [dob, setDob] = useState(patient.dob || "");
  const [gender, setGender] = useState(patient.gender || "Khác");
  const [bloodType, setBloodType] = useState(patient.blood_type || "Chưa xác định");
  const [insuranceCode, setInsuranceCode] = useState(patient.insurance_code || "");
  const [allergies, setAllergies] = useState(patient.allergies || "");

  useEffect(() => {
    if (!open) return;
    setPhone(patient.phone || "");
    setDob(patient.dob || "");
    setGender(patient.gender || "Khác");
    setBloodType(patient.blood_type || "Chưa xác định");
    setInsuranceCode(patient.insurance_code || "");
    setAllergies(patient.allergies || "");
  }, [open, patient]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const payload: PatientSelfUpdatePayload = {};
    if (phone.trim().length >= 6) payload.phone = phone.trim();
    if (dob.trim().length >= 8) payload.dob = dob.trim();
    if (gender.trim()) payload.gender = gender.trim();
    if (bloodType.trim()) payload.blood_type = bloodType.trim();
    if (insuranceCode.trim().length >= 2) payload.insurance_code = insuranceCode.trim();
    if (allergies.trim().length >= 2) payload.allergies = allergies.trim();
    await onSave(payload);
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
            className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px]"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 w-full max-w-lg paper-sheet rounded-2xl overflow-hidden"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <UserCircle size={20} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">
                    Cập nhật Hồ sơ Cá nhân &amp; Tiền sử Dị ứng
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {patient.full_name} · {patient.patient_code}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                aria-label="Đóng"
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <X size={15} weight="bold" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
              <div className="rounded-lg badge-safe px-3 py-2 text-[11px] flex items-start gap-2">
                <ShieldCheck size={15} weight="duotone" className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Thông tin hành chính và khai báo dị ứng thuốc của bạn sẽ hiển thị trực tiếp cho Bác sĩ điều trị để đảm
                  bảo an toàn kê đơn.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="pt-me-phone" className="block font-semibold text-[var(--text-primary)]">
                    Số điện thoại liên hệ
                  </label>
                  <input
                    id="pt-me-phone"
                    type="text"
                    required
                    minLength={6}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0901-112-001"
                    className="w-full rounded-lg aegis-input px-3 py-2 font-mono text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="pt-me-dob" className="block font-semibold text-[var(--text-primary)]">
                    Ngày sinh
                  </label>
                  <input
                    id="pt-me-dob"
                    type="date"
                    required
                    value={dob}
                    onChange={(e) => setDob(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 font-mono text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="pt-me-gender" className="block font-semibold text-[var(--text-primary)]">
                    Giới tính
                  </label>
                  <select
                    id="pt-me-gender"
                    value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  >
                    {GENDERS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="pt-me-blood" className="block font-semibold text-[var(--text-primary)]">
                    Nhóm máu
                  </label>
                  <select
                    id="pt-me-blood"
                    value={bloodType}
                    onChange={(e) => setBloodType(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 font-mono text-xs"
                  >
                    {BLOOD_TYPES.map((bt) => (
                      <option key={bt} value={bt}>
                        {bt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="pt-me-bhyt" className="block font-semibold text-[var(--text-primary)]">
                  Mã thẻ BHYT
                </label>
                <input
                  id="pt-me-bhyt"
                  type="text"
                  value={insuranceCode}
                  onChange={(e) => setInsuranceCode(e.target.value)}
                  placeholder="VD: DN479***1001"
                  className="w-full rounded-lg aegis-input px-3 py-2 font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="pt-me-allergy" className="font-semibold text-[var(--text-primary)]">
                    Tiền sử dị ứng thuốc / thực phẩm
                  </label>
                  <button
                    type="button"
                    onClick={() => setAllergies("Chưa ghi nhận dị ứng thuốc")}
                    className="text-[11px] font-semibold text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                  >
                    Không có dị ứng
                  </button>
                </div>
                <textarea
                  id="pt-me-allergy"
                  rows={2}
                  value={allergies}
                  onChange={(e) => setAllergies(e.target.value)}
                  placeholder="VD: Penicillin (nổi mề đay), hải sản, hoặc Chưa ghi nhận dị ứng thuốc…"
                  className="w-full rounded-lg aegis-input px-3 py-2 text-xs leading-relaxed"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--border-default)]">
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  className="rounded-lg border border-[var(--border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer disabled:opacity-50"
                >
                  <Check size={14} weight="bold" aria-hidden="true" />
                  {saving ? "Đang lưu…" : "Lưu hồ sơ cá nhân"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
