import {
  ArrowClockwise,
  CheckCircle,
  ClipboardText,
  Flask,
  Heartbeat,
  Pill,
  ShieldCheck,
  Sparkle,
  Stethoscope,
  WarningOctagon,
} from "@phosphor-icons/react";
import type { CdssAssessmentResponse, ClinicalHazardItem } from "../../types";

interface Props {
  assessment: CdssAssessmentResponse | null;
  loading: boolean;
  runningAi: boolean;
  error: string | null;
  onRefresh: () => void;
  onRunDeepAi: () => void;
}

const CATEGORY_META: Record<string, { label: string; Icon: typeof Pill }> = {
  MEDICATION: { label: "An toàn thuốc & Dị ứng", Icon: Pill },
  HEMODYNAMIC: { label: "Huyết động & Sinh hiệu", Icon: Heartbeat },
  LAB: { label: "Cận lâm sàng", Icon: Flask },
  METABOLIC: { label: "Chuyển hóa", Icon: Heartbeat },
  DIFFERENTIAL: { label: "Biến chứng cần loại trừ", Icon: Stethoscope },
};

function severityBadge(sev: string): { label: string; cls: string; borderColor: string } {
  if (sev === "HIGH") {
    return { label: "Nguy cơ cao", cls: "badge-danger", borderColor: "var(--status-danger)" };
  }
  if (sev === "MEDIUM") {
    return { label: "Cần lưu ý", cls: "badge-warn", borderColor: "var(--status-warn)" };
  }
  return { label: "Theo dõi", cls: "badge-brand", borderColor: "var(--accent-brand)" };
}

function news2ToneClass(level: string): string {
  if (level === "HIGH") return "badge-danger";
  if (level === "MEDIUM") return "badge-warn";
  return "badge-safe";
}

export function ClinicalAssistantPanel({
  assessment,
  loading,
  runningAi,
  error,
  onRefresh,
  onRunDeepAi,
}: Props) {
  if (loading && !assessment) {
    return (
      <div className="p-6 sm:p-7 space-y-4 animate-pulse">
        <div className="h-20 rounded-xl bg-[var(--bg-subtle)]" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-3">
            <div className="h-24 rounded-xl bg-[var(--bg-subtle)]" />
            <div className="h-24 rounded-xl bg-[var(--bg-subtle)]" />
          </div>
          <div className="lg:col-span-4 space-y-3">
            <div className="h-44 rounded-xl bg-[var(--bg-subtle)]" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !assessment) {
    return (
      <div className="p-10 text-center space-y-3">
        <WarningOctagon size={32} weight="duotone" className="mx-auto text-[var(--status-warn)]" />
        <div className="text-sm font-bold text-[var(--text-primary)]">
          {error || "Chưa tải được dữ liệu Trợ lý Bệnh án (CDSS)"}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
        >
          <ArrowClockwise size={14} weight="bold" aria-hidden="true" />
          Phân tích lại
        </button>
      </div>
    );
  }

  const highCount = assessment.hazards.filter((h) => h.severity === "HIGH").length;
  const medCount = assessment.hazards.filter((h) => h.severity === "MEDIUM").length;
  const lowCount = assessment.hazards.filter((h) => h.severity === "LOW").length;
  const overall = severityBadge(assessment.overall_risk);

  return (
    <div>
      {/* 1. DẢI TỔNG QUAN NGUY CƠ & ĐIỂM CẢNH BÁO SỚM NEWS2 (UNIFIED RIBBON) */}
      <div className="border-b border-[var(--border-default)] rail-tint">
        <div className="px-5 sm:px-7 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-default)]">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--text-primary)] heading-tight">
              <Sparkle size={17} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
              Trợ lý Bệnh án &amp; Cảnh báo Nguy cơ Tiềm ẩn (CDSS)
            </span>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${overall.cls}`}>
              Tổng thể: {overall.label}
            </span>
            <span className="font-mono text-[10px] px-2 py-0.5 rounded-md badge-neutral">
              {assessment.engine}
            </span>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={runningAi}
              onClick={onRunDeepAi}
              title="Bổ sung đoạn nhận định tổng hợp bằng Gemini AI (tự fallback về Rule-Engine nếu chưa cấu hình API key)"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer disabled:opacity-55 whitespace-nowrap"
            >
              <Sparkle size={13} weight="fill" aria-hidden="true" />
              {runningAi ? "Đang tổng hợp AI…" : "Phân tích chuyên sâu (AI)"}
            </button>
            <button
              type="button"
              onClick={onRefresh}
              aria-label="Quét lại hồ sơ CDSS"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ArrowClockwise size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Hàng chỉ số NEWS2 + Bộ đếm nguy cơ */}
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-default)]">
          <div className="lg:col-span-5 px-5 sm:px-7 py-4 flex items-center justify-between gap-4 bg-[var(--bg-surface)]/75">
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                Thang điểm Cảnh báo Sớm NEWS2
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
                  {assessment.news2.total_score}
                </span>
                <span className="text-xs text-[var(--text-muted)]">điểm</span>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${news2ToneClass(assessment.news2.risk_level)}`}>
                  {assessment.news2.risk_label}
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 px-5 sm:px-7 py-3.5 flex flex-wrap items-center justify-between gap-2.5 bg-[var(--bg-surface)]/45">
            <div className="flex flex-wrap items-center gap-1.5">
              {assessment.news2.components.map((c) => (
                <span
                  key={c.name}
                  title={c.note}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-mono ${
                    c.points >= 2 ? "badge-danger" : c.points === 1 ? "badge-warn" : "badge-neutral"
                  }`}
                >
                  <span className="font-sans font-medium">{c.name}:</span>
                  <strong>{c.value}</strong>
                  <span className="opacity-80">({c.points}đ)</span>
                </span>
              ))}
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
              <span className="font-semibold" style={{ color: "var(--status-danger)" }}>
                {highCount} cao
              </span>
              <span className="text-[var(--text-muted)]">·</span>
              <span className="font-semibold" style={{ color: "var(--status-warn)" }}>
                {medCount} lưu ý
              </span>
              <span className="text-[var(--text-muted)]">·</span>
              <span className="text-[var(--text-muted)]">{lowCount} theo dõi</span>
            </div>
          </div>
        </div>
      </div>

      {/* 2. NỘI DUNG CHIA CỘT 8/4 LIỀN KHỐI (NGUY CƠ TIỀM ẨN | TÓM TẮT & CHECKLIST) */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* CỘT TRÁI 8/12: DANH SÁCH NGUY CƠ TIỀM ẨN CÓ BẰNG CHỨNG */}
        <div className="lg:col-span-8 p-5 sm:p-7 space-y-4 lg:border-r border-[var(--border-default)]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Các nguy cơ tiềm ẩn phát hiện từ hồ sơ ({assessment.hazards.length})
            </h3>
            <span className="text-[11px] font-mono text-[var(--text-muted)]">
              Quét lúc {new Date(assessment.generated_at).toLocaleTimeString("vi-VN")}
            </span>
          </div>

          {assessment.hazards.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <ShieldCheck size={30} weight="duotone" className="mx-auto text-[var(--status-safe)]" />
              <div className="text-sm font-semibold text-[var(--text-primary)]">
                Chưa phát hiện nguy cơ tiềm ẩn nổi bật
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                Các chỉ số sinh hiệu, xét nghiệm và đơn thuốc hiện tại đều nằm trong ngưỡng an toàn.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-default)] border-t border-b border-[var(--border-default)]">
              {assessment.hazards.map((h: ClinicalHazardItem) => {
                const sev = severityBadge(h.severity);
                const cat = CATEGORY_META[h.category] ?? { label: h.category, Icon: Stethoscope };
                const CatIcon = cat.Icon;
                return (
                  <article
                    key={h.id}
                    className="py-4 pl-4 border-l-[3px] space-y-2"
                    style={{ borderLeftColor: sev.borderColor }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${sev.cls}`}>
                          {sev.label}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
                          <CatIcon size={13} weight="duotone" aria-hidden="true" />
                          {cat.label}
                        </span>
                      </div>
                    </div>

                    <h4 className="text-sm font-bold text-[var(--text-primary)] leading-snug">{h.title}</h4>

                    <div className="space-y-1 text-xs leading-relaxed">
                      <p className="text-[var(--text-secondary)]">
                        <strong className="text-[var(--text-primary)]">Bằng chứng hồ sơ: </strong>
                        {h.evidence}
                      </p>
                      <p className="text-[var(--accent-brand-text)] font-medium">
                        <strong className="font-bold">Gợi ý cho Bác sĩ: </strong>
                        {h.recommendation}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* CỘT PHẢI 4/12: TÓM TẮT HỒ SƠ & CHECKLIST GỢI Ý */}
        <aside className="lg:col-span-4 rail-tint divide-y divide-[var(--border-default)]">
          {assessment.llm_narrative && (
            <div className="p-5 space-y-2 bg-[var(--accent-brand-soft)]/45">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--accent-brand-text)]">
                <Sparkle size={14} weight="fill" aria-hidden="true" />
                Nhận định tổng hợp (Gemini AI)
              </div>
              <p className="text-xs text-[var(--text-primary)] leading-relaxed whitespace-pre-line">
                {assessment.llm_narrative}
              </p>
            </div>
          )}

          <div className="p-5 space-y-3">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
              <ClipboardText size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
              Tóm tắt diễn tiến bệnh án
            </div>
            <ul className="space-y-2 text-xs text-[var(--text-secondary)] leading-relaxed">
              {assessment.summary_bullets.map((line, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[var(--accent-brand)] shrink-0" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="p-5 space-y-3">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
              <CheckCircle size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
              Checklist rà soát gợi ý
            </div>
            <ul className="space-y-2 text-xs text-[var(--text-secondary)] leading-relaxed">
              {assessment.suggested_checklist.map((item, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="font-mono text-[10px] font-bold text-[var(--accent-brand-text)] mt-0.5 shrink-0">
                    {i + 1}.
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="p-5 text-[11px] text-[var(--text-muted)] leading-relaxed">
            <strong className="text-[var(--text-secondary)]">Miễn trừ lâm sàng: </strong>
            {assessment.disclaimer}
          </div>
        </aside>
      </div>
    </div>
  );
}
