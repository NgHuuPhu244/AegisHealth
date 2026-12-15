import { useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import { WarningOctagon, X } from "@phosphor-icons/react";

interface Props {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Xác nhận",
  cancelLabel = "Hủy",
  danger = true,
  busy = false,
  onConfirm,
  onCancel,
}: Props) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onCancel]);

  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={() => !busy && onCancel()}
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
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                    danger ? "badge-danger" : "badge-brand"
                  }`}
                >
                  <WarningOctagon size={18} weight="duotone" aria-hidden="true" />
                </span>
                <div>
                  <h3 id="confirm-dialog-title" className="text-sm font-semibold text-[var(--text-primary)]">
                    {title}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">{description}</p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                aria-label="Đóng hộp thoại"
                className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
              >
                <X size={16} weight="bold" aria-hidden="true" />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50"
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onConfirm}
                className={`rounded-lg px-3.5 py-2 text-xs font-semibold text-white active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50 ${
                  danger
                    ? "bg-[var(--status-danger)] hover:opacity-90"
                    : "bg-[var(--accent-brand)] hover:bg-[var(--accent-brand-hover)]"
                }`}
              >
                {busy ? "Đang xử lý…" : confirmLabel}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
