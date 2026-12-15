import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, SlidersHorizontal, X } from "@phosphor-icons/react";
import type { GatewayPolicy } from "../../types";

interface Props {
  open: boolean;
  policy: GatewayPolicy | null;
  saving: boolean;
  onClose: () => void;
  onSave: (patch: Partial<GatewayPolicy>) => Promise<void>;
}

export function PolicyDrawer({ open, policy, saving, onClose, onSave }: Props) {
  const [mode, setMode] = useState<"MONITOR" | "ENFORCE">("MONITOR");
  const [alertT, setAlertT] = useState(50);
  const [blockT, setBlockT] = useState(75);
  const [revokeT, setRevokeT] = useState(90);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !policy) return;
    setMode(policy.mode);
    setAlertT(policy.alert_threshold);
    setBlockT(policy.block_threshold);
    setRevokeT(policy.auto_revoke_threshold);
    setValidationError(null);
  }, [open, policy]);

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
    if (!(alertT < blockT && blockT < revokeT)) {
      setValidationError("Yêu cầu thứ tự hợp lệ: Ngưỡng Cảnh báo < Ngưỡng Chặn < Ngưỡng Thu hồi JWT.");
      return;
    }
    setValidationError(null);
    await onSave({
      mode,
      alert_threshold: alertT,
      block_threshold: blockT,
      auto_revoke_threshold: revokeT,
    });
    onClose();
  }

  return (
    <AnimatePresence>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Cấu hình chính sách phòng thủ AI Gateway" className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={() => !saving && onClose()}
            className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]"
          />
          <motion.div
            initial={{ opacity: 0, x: 28 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 w-full max-w-md h-full surface-card border-y-0 border-r-0 p-5 flex flex-col justify-between overflow-y-auto overscroll-contain"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b border-[var(--border-default)] pb-3.5">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal size={18} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                  <div>
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                      Ngưỡng &amp; Chính sách Phòng thủ AI
                    </h2>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Áp dụng trực tiếp lên AI Security Gateway (`PATCH /gateway/policy`)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  aria-label="Đóng"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={16} weight="bold" aria-hidden="true" />
                </button>
              </div>

              {/* Thanh trực quan 4 vùng rủi ro 0 -> 100 */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Phân vùng hành động theo điểm rủi ro (0 – 100)
                </div>
                <div className="h-3 w-full rounded-full overflow-hidden flex border border-[var(--border-default)]">
                  <div style={{ width: `${alertT}%`, backgroundColor: "var(--status-safe)" }} title="ALLOW" />
                  <div
                    style={{ width: `${Math.max(0, blockT - alertT)}%`, backgroundColor: "var(--status-warn)" }}
                    title="ALERT"
                  />
                  <div
                    style={{ width: `${Math.max(0, revokeT - blockT)}%`, backgroundColor: "var(--status-anomaly)" }}
                    title="BLOCK"
                  />
                  <div
                    style={{ width: `${Math.max(0, 100 - revokeT)}%`, backgroundColor: "var(--status-danger)" }}
                    title="BLOCK_AND_REVOKE"
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)] tabular-nums">
                  <span>0 (ALLOW)</span>
                  <span>{alertT} (ALERT)</span>
                  <span>{blockT} (BLOCK)</span>
                  <span>{revokeT} (REVOKE)</span>
                  <span>100</span>
                </div>
              </div>

              <form id="policy-form" onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">
                    Chế độ vận hành Gateway
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(["MONITOR", "ENFORCE"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMode(m)}
                        className={`rounded-lg border px-3 py-2.5 text-left text-xs cursor-pointer transition-colors ${
                          mode === m
                            ? "badge-brand font-semibold"
                            : "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                        }`}
                      >
                        <div className="font-mono font-bold">{m}</div>
                        <div className="text-[10px] opacity-80 mt-0.5">
                          {m === "MONITOR" ? "Chỉ ghi log & cảnh báo" : "Chặn inline & thu hồi JWT"}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="sl-alert" className="font-semibold text-[var(--text-primary)]">
                      Ngưỡng Cảnh báo (ALERT)
                    </label>
                    <span className="font-mono font-bold tabular-nums" style={{ color: "var(--status-warn)" }}>
                      ≥ {alertT}
                    </span>
                  </div>
                  <input
                    id="sl-alert"
                    type="range"
                    min={15}
                    max={80}
                    step={1}
                    value={alertT}
                    onChange={(e) => setAlertT(Number(e.target.value))}
                    className="w-full accent-[var(--accent-brand)] cursor-pointer"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="sl-block" className="font-semibold text-[var(--text-primary)]">
                      Ngưỡng Chặn tại biên (BLOCK)
                    </label>
                    <span className="font-mono font-bold tabular-nums" style={{ color: "var(--status-anomaly)" }}>
                      ≥ {blockT}
                    </span>
                  </div>
                  <input
                    id="sl-block"
                    type="range"
                    min={30}
                    max={95}
                    step={1}
                    value={blockT}
                    onChange={(e) => setBlockT(Number(e.target.value))}
                    className="w-full accent-[var(--accent-brand)] cursor-pointer"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="sl-revoke" className="font-semibold text-[var(--text-primary)]">
                      Ngưỡng Tự động Thu hồi JWT (BLOCK_AND_REVOKE)
                    </label>
                    <span className="font-mono font-bold tabular-nums" style={{ color: "var(--status-danger)" }}>
                      ≥ {revokeT}
                    </span>
                  </div>
                  <input
                    id="sl-revoke"
                    type="range"
                    min={50}
                    max={100}
                    step={1}
                    value={revokeT}
                    onChange={(e) => setRevokeT(Number(e.target.value))}
                    className="w-full accent-[var(--accent-brand)] cursor-pointer"
                  />
                </div>

                {validationError && (
                  <div role="alert" className="rounded-lg badge-danger px-3 py-2 text-xs">
                    {validationError}
                  </div>
                )}
              </form>
            </div>

            <div className="flex items-center justify-between gap-2 pt-4 border-t border-[var(--border-default)]">
              <button
                type="button"
                onClick={() => {
                  setAlertT(50);
                  setBlockT(75);
                  setRevokeT(90);
                }}
                className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Khôi phục 50 / 75 / 90
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  form="policy-form"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50"
                >
                  <Check size={14} weight="bold" aria-hidden="true" />
                  {saving ? "Đang áp dụng…" : "Lưu chính sách"}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
