import { useState } from "react";
import {
  ArrowClockwise,
  Check,
  CheckCircle,
  ClipboardText,
  Copy,
  DownloadSimple,
  Fingerprint,
  WarningOctagon,
} from "@phosphor-icons/react";
import { generateIncidentReportApi } from "../../lib/api";
import type { AuditVerifyResult, IncidentReportResponse, SocAuthHeaders } from "../../types";
import { useToast } from "../ui/ToastProvider";

interface Props {
  gatewayUrl: string;
  socAuth: SocAuthHeaders;
  auditStatus: AuditVerifyResult | null;
  verifyingAudit: boolean;
  onVerifyAudit: () => void;
}

export default function ReportsAuditTab({
  gatewayUrl,
  socAuth,
  auditStatus,
  verifyingAudit,
  onVerifyAudit,
}: Props) {
  const { pushToast } = useToast();
  const [filterIp, setFilterIp] = useState("");
  const [filterEmail, setFilterEmail] = useState("");
  const [generating, setGenerating] = useState(false);
  const [report, setReport] = useState<IncidentReportResponse | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);

  async function handleGenerateReport(e: React.FormEvent) {
    e.preventDefault();
    setGenerating(true);
    try {
      const res = await generateIncidentReportApi(
        gatewayUrl,
        {
          client_ip: filterIp.trim() || undefined,
          user_email: filterEmail.trim() || undefined,
          limit: 500,
          use_llm: false,
        },
        socAuth
      );
      setReport(res);
      pushToast({
        tone: "success",
        title: `Đã tổng hợp báo cáo OWASP (${res.severity})`,
        description: `Phân tích ${res.summary.total_events} sự kiện · ${res.owasp_findings.length} nhóm phát hiện.`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Không tạo được báo cáo sự cố",
        description: err instanceof Error ? err.message : "Lỗi kết nối Gateway.",
      });
    } finally {
      setGenerating(false);
    }
  }

  function handleCopyMarkdown() {
    if (!report) return;
    navigator.clipboard.writeText(report.markdown_report).then(() => {
      setCopiedMd(true);
      pushToast({ tone: "info", title: "Đã sao chép báo cáo Markdown" });
      window.setTimeout(() => setCopiedMd(false), 1800);
    });
  }

  function handleDownloadMarkdown() {
    if (!report) return;
    const blob = new Blob([report.markdown_report], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aegishealth_owasp_incident_${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      {/* 1. Kiểm chứng chuỗi băm toàn vẹn SHA-256 */}
      <div className="surface-card rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-default)] pb-3">
          <div className="flex items-center gap-2.5">
            <Fingerprint size={20} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Kiểm chứng Toàn vẹn Nhật ký Kiểm toán (SHA-256 Hash Chain)
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Mỗi bản ghi `security_events` được băm liên kết mật mã với sự kiện liền trước để phát hiện sửa/xóa dấu vết trực tiếp trong DB.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={verifyingAudit}
            onClick={onVerifyAudit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50"
          >
            <ArrowClockwise size={14} weight="bold" className={verifyingAudit ? "animate-spin" : ""} aria-hidden="true" />
            {verifyingAudit ? "Đang kiểm tra…" : "Kiểm tra chuỗi băm ngay"}
          </button>
        </div>

        {auditStatus ? (
          <div className="space-y-3">
            <div
              className={`rounded-lg px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2 ${
                auditStatus.valid ? "badge-safe" : "badge-danger"
              }`}
            >
              <div className="inline-flex items-center gap-2 font-semibold">
                {auditStatus.valid ? (
                  <CheckCircle size={16} weight="bold" aria-hidden="true" />
                ) : (
                  <WarningOctagon size={16} weight="bold" aria-hidden="true" />
                )}
                {auditStatus.valid
                  ? "TOÀN VẸN CHUỖI BĂM HỢP LỆ — KHÔNG PHÁT HIỆN CAN THIỆP DỮ LIỆU"
                  : `CẢNH BÁO CAN THIỆP DỮ LIỆU! Phát hiện ${auditStatus.broken_event_ids.length} dòng bị sửa/đứt chuỗi`}
              </div>
              <span className="font-mono tabular-nums">
                Đã kiểm: {auditStatus.checked_events} · Dòng cũ trước hash: {auditStatus.unhashed_legacy_events}
              </span>
            </div>

            {auditStatus.broken_event_ids.length > 0 && (
              <div className="rounded-lg badge-danger p-3 text-xs font-mono">
                Danh sách Event ID bị can thiệp / đứt chuỗi: {auditStatus.broken_event_ids.join(", ")}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="surface-subtle rounded-lg p-3 space-y-1">
                <div className="text-[11px] text-[var(--text-muted)]">Genesis Hash</div>
                <div className="font-mono text-[11px] text-[var(--text-primary)] break-all">
                  {auditStatus.genesis_hash}
                </div>
              </div>
              <div className="surface-subtle rounded-lg p-3 space-y-1">
                <div className="text-[11px] text-[var(--text-muted)]">Latest Event Hash (SHA-256)</div>
                <div className="font-mono text-[11px] text-[var(--text-primary)] break-all">
                  {auditStatus.latest_hash || "Chưa có sự kiện nào có mã băm"}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="text-xs text-[var(--text-muted)]">Đang tải trạng thái kiểm chứng chuỗi băm…</div>
        )}
      </div>

      {/* 2. Trình tổng hợp Báo cáo Sự cố Chuẩn OWASP API Top 10 */}
      <div className="surface-card rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2.5 border-b border-[var(--border-default)] pb-3">
          <ClipboardText size={20} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Tổng hợp Báo cáo Sự cố An ninh API chuẩn OWASP Top 10 (2023)
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Trích xuất từ nhật ký sự kiện thật trong DB, tự ánh xạ mã OWASP (`API1`, `API2`, `API3`, `API5`, `HIPAA-ABAC`) và đề xuất khắc phục.
            </p>
          </div>
        </div>

        <form onSubmit={handleGenerateReport} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <input
            type="text"
            value={filterIp}
            onChange={(e) => setFilterIp(e.target.value)}
            spellCheck={false}
            placeholder="Lọc theo IP nguồn (bỏ trống = toàn hệ thống)…"
            className="sm:col-span-4 rounded-lg aegis-input px-3 py-2 text-xs font-mono"
          />
          <input
            type="email"
            value={filterEmail}
            onChange={(e) => setFilterEmail(e.target.value)}
            spellCheck={false}
            placeholder="Lọc theo Email người dùng (tùy chọn)…"
            className="sm:col-span-5 rounded-lg aegis-input px-3 py-2 text-xs font-mono"
          />
          <button
            type="submit"
            disabled={generating}
            className="sm:col-span-3 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50"
          >
            {generating ? "Đang tổng hợp…" : "Tạo báo cáo OWASP"}
          </button>
        </form>

        {report && (
          <div className="space-y-4 pt-2 border-t border-[var(--border-default)]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={`font-mono font-bold px-2.5 py-1 rounded-md ${
                    report.severity === "CRITICAL"
                      ? "badge-danger"
                      : report.severity === "HIGH"
                      ? "badge-anomaly"
                      : report.severity === "MEDIUM"
                      ? "badge-warn"
                      : "badge-safe"
                  }`}
                >
                  Mức độ: {report.severity}
                </span>
                <span className="font-mono text-[var(--text-secondary)] tabular-nums">
                  Phân tích {report.summary.total_events} sự kiện · {report.summary.total_alerts} cảnh báo ·{" "}
                  {report.summary.total_blocked} bị chặn
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyMarkdown}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  {copiedMd ? <Check size={13} weight="bold" /> : <Copy size={13} />}
                  Sao chép MD
                </button>
                <button
                  type="button"
                  onClick={handleDownloadMarkdown}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer"
                >
                  <DownloadSimple size={14} weight="bold" aria-hidden="true" />
                  Tải .md
                </button>
              </div>
            </div>

            {report.owasp_findings.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-[var(--border-default)]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                    <tr>
                      <th className="py-2 px-3">Mã OWASP</th>
                      <th className="py-2 px-3">Lớp tấn công</th>
                      <th className="py-2 px-3 text-right">Số lần</th>
                      <th className="py-2 px-3">Khuyến nghị khắc phục</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {report.owasp_findings.map((f) => (
                      <tr key={f.attack_class}>
                        <td className="py-2.5 px-3 font-mono font-bold whitespace-nowrap">{f.owasp_id}</td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">{f.attack_class}</td>
                        <td className="py-2.5 px-3 font-mono font-bold text-right tabular-nums">{f.count}</td>
                        <td className="py-2.5 px-3 text-[var(--text-secondary)] leading-relaxed">{f.remediation}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <pre className="surface-subtle rounded-lg p-3.5 text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto max-h-72 leading-relaxed whitespace-pre-wrap">
              {report.markdown_report}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
