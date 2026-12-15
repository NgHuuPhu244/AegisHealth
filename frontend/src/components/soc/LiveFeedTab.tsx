import { memo, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  CheckCircle,
  Copy,
  FileCsv,
  Fingerprint,
  Funnel,
  MagnifyingGlass,
  Pause,
  Play,
  Prohibit,
  ShieldSlash,
  ShieldWarning,
  WarningOctagon,
  X,
} from "@phosphor-icons/react";
import { getEventsCsvExportUrl } from "../../lib/api";
import type { EventFilterParams, SecurityEvent, SocStats } from "../../types";
import { useToast } from "../ui/ToastProvider";

const ATTACK_CLASSES = [
  "NORMAL",
  "BOLA_IDOR",
  "BFLA",
  "BOPLA_MASS_ASSIGNMENT",
  "INSIDER_ABUSE",
  "ANOMALY_ZERO_DAY",
  "JWT_TAMPERING",
  "BRUTE_FORCE_LOGIN",
  "OVERSIZED_PAYLOAD",
  "BLOCKED_IP",
  "REVOKED_SESSION",
];

const FEEDBACK_LABELS = [
  "NORMAL",
  "BOLA_IDOR",
  "BFLA",
  "BOPLA_MASS_ASSIGNMENT",
  "INSIDER_ABUSE",
];

const DECISIONS = [
  "ALLOW",
  "ALERT",
  "BLOCK",
  "BLOCK_AND_REVOKE",
  "RATE_LIMITED",
  "IP_BLOCKED",
  "REVOKED_TOKEN",
];

export function decisionBadgeClass(decision: string): string {
  if (decision === "ALLOW") return "badge-safe";
  if (decision === "ALERT" || decision === "RATE_LIMITED") return "badge-warn";
  return "badge-danger";
}

export function classBadgeClass(cls: string): string {
  if (cls === "NORMAL") return "badge-neutral";
  if (cls === "ANOMALY_ZERO_DAY" || cls === "INSIDER_ABUSE") return "badge-anomaly";
  return "badge-danger";
}

interface RowProps {
  ev: SecurityEvent;
  selected: boolean;
  isFresh: boolean;
  onSelect: (ev: SecurityEvent) => void;
}

const EventRow = memo(function EventRow({ ev, selected, isFresh, onSelect }: RowProps) {
  const flashClass = !isFresh
    ? ""
    : ev.decision === "ALLOW"
    ? "row-flash-safe"
    : ev.decision === "ALERT" || ev.decision === "RATE_LIMITED"
    ? "row-flash-warn"
    : "row-flash-danger";

  return (
    <tr
      onClick={() => onSelect(ev)}
      className={`cursor-pointer transition-colors ${flashClass} ${
        selected ? "bg-[var(--bg-selected)]" : "hover:bg-[var(--bg-hover)]"
      }`}
    >
      <td className="py-2.5 px-3 font-mono text-[var(--text-secondary)] whitespace-nowrap">
        <div>{ev.client_ip}</div>
        <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
          {new Date(ev.timestamp).toLocaleTimeString("vi-VN")}
        </div>
      </td>
      <td className="py-2.5 px-3 max-w-[155px]">
        <div className="font-medium text-[var(--text-primary)] truncate">
          {ev.user_email || "Ẩn danh"}
        </div>
        <div className="text-[10px] font-mono text-[var(--text-muted)]">{ev.user_role}</div>
      </td>
      <td className="py-2.5 px-3 font-mono text-[var(--text-primary)] max-w-[230px]">
        <div className="truncate" title={`${ev.method} ${ev.path}`}>
          <span className="font-semibold">{ev.method}</span> {ev.path}
        </div>
        <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
          HTTP {ev.status_code} · {ev.latency_ms} ms
        </div>
      </td>
      <td className="py-2.5 px-3 whitespace-nowrap">
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold ${classBadgeClass(
            ev.predicted_class
          )}`}
        >
          {ev.predicted_class}
        </span>
      </td>
      <td className="py-2.5 px-3 font-mono font-bold tabular-nums whitespace-nowrap">
        <span
          style={{
            color:
              ev.risk_score >= 75
                ? "var(--status-danger)"
                : ev.risk_score >= 50
                ? "var(--status-warn)"
                : "var(--status-safe)",
          }}
        >
          {ev.risk_score.toFixed(1)}
        </span>
      </td>
      <td className="py-2.5 px-3 whitespace-nowrap">
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold ${decisionBadgeClass(
            ev.decision
          )}`}
        >
          {ev.decision}
        </span>
      </td>
    </tr>
  );
});

interface Props {
  gatewayUrl: string;
  stats: SocStats | null;
  events: SecurityEvent[];
  selectedEvent: SecurityEvent | null;
  freshEventIds: Set<number>;
  filters: EventFilterParams;
  loadingEvents: boolean;
  streamPaused: boolean;
  pausedBufferedCount: number;
  onSelectEvent: (ev: SecurityEvent) => void;
  onApplyFilters: (next: EventFilterParams) => void;
  onToggleStreamPause: () => void;
  onRequestRevokeJwt: (ev: SecurityEvent) => void;
  onRequestBlockIp: (ev: SecurityEvent) => void;
  onSubmitFeedback: (eventId: number, label: string, note: string) => Promise<void>;
}

export function LiveFeedTab({
  gatewayUrl,
  stats,
  events,
  selectedEvent,
  freshEventIds,
  filters,
  loadingEvents,
  streamPaused,
  pausedBufferedCount,
  onSelectEvent,
  onApplyFilters,
  onToggleStreamPause,
  onRequestRevokeJwt,
  onRequestBlockIp,
  onSubmitFeedback,
}: Props) {
  const { pushToast } = useToast();
  const searchRef = useRef<HTMLInputElement | null>(null);

  const [draftSearch, setDraftSearch] = useState(filters.search || "");
  const [draftClass, setDraftClass] = useState(filters.predicted_class || "");
  const [draftDecision, setDraftDecision] = useState(filters.decision || "");
  const [draftMinRisk, setDraftMinRisk] = useState<string>(filters.min_risk ? String(filters.min_risk) : "");

  // Human-in-the-Loop feedback state
  const [fbLabel, setFbLabel] = useState<string>("NORMAL");
  const [fbNote, setFbNote] = useState<string>("");
  const [savingFb, setSavingFb] = useState(false);
  const [copiedHash, setCopiedHash] = useState(false);

  useEffect(() => {
    if (!selectedEvent) return;
    const defaultLbl =
      selectedEvent.analyst_label ||
      (FEEDBACK_LABELS.includes(selectedEvent.predicted_class) ? selectedEvent.predicted_class : "NORMAL");
    setFbLabel(defaultLbl);
    setFbNote(selectedEvent.analyst_note || "");
    setCopiedHash(false);
  }, [selectedEvent?.id, selectedEvent?.analyst_label, selectedEvent?.analyst_note, selectedEvent?.predicted_class]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA" &&
        document.activeElement?.tagName !== "SELECT"
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function applyFilterForm(e: React.FormEvent) {
    e.preventDefault();
    onApplyFilters({
      limit: 100,
      search: draftSearch.trim() || undefined,
      predicted_class: draftClass || undefined,
      decision: draftDecision || undefined,
      min_risk: draftMinRisk ? Number(draftMinRisk) : undefined,
    });
  }

  function resetFilters() {
    setDraftSearch("");
    setDraftClass("");
    setDraftDecision("");
    setDraftMinRisk("");
    onApplyFilters({ limit: 100 });
  }

  async function handleSaveFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEvent) return;
    setSavingFb(true);
    try {
      await onSubmitFeedback(selectedEvent.id, fbLabel, fbNote.trim());
    } finally {
      setSavingFb(false);
    }
  }

  function handleCopyHash(hash: string) {
    navigator.clipboard.writeText(hash).then(() => {
      setCopiedHash(true);
      pushToast({ tone: "info", title: "Đã sao chép mã băm SHA-256" });
      window.setTimeout(() => setCopiedHash(false), 1800);
    });
  }

  const hasActiveFilter = Boolean(filters.search || filters.predicted_class || filters.decision || filters.min_risk);
  const rfProbs = selectedEvent?.ml_details?.rf_probabilities
    ? Object.entries(selectedEvent.ml_details.rf_probabilities).sort((a, b) => b[1] - a[1])
    : [];
  const ifScore = selectedEvent?.ml_details?.iforest_anomaly_score;

  return (
    <div className="space-y-5">
      {/* 4 KPI vận hành chuẩn tabular-nums */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="surface-card rounded-xl p-4">
          <div className="text-xs font-medium text-[var(--text-muted)]">Tổng lưu lượng API</div>
          <div className="text-2xl font-bold text-[var(--text-primary)] mt-1 tabular-nums">
            {stats?.total_requests ?? 0}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1 font-mono tabular-nums">
            Độ trễ TB: {stats?.avg_latency_ms ?? 0} ms
          </div>
        </div>

        <div className="surface-card rounded-xl p-4">
          <div className="text-xs font-medium text-[var(--text-muted)]">Cảnh báo bất thường AI</div>
          <div
            className="text-2xl font-bold mt-1 tabular-nums"
            style={{ color: "var(--status-warn)" }}
          >
            {stats?.total_alerts ?? 0}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1">
            BOLA · BFLA · BOPLA · Insider · Zero-Day
          </div>
        </div>

        <div className="surface-card rounded-xl p-4">
          <div className="text-xs font-medium text-[var(--text-muted)]">Request bị chặn inline</div>
          <div
            className="text-2xl font-bold mt-1 tabular-nums"
            style={{ color: "var(--status-danger)" }}
          >
            {stats?.total_blocked ?? 0}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1">
            Chặn tại Gateway trước khi tới EHR
          </div>
        </div>

        <div className="surface-card rounded-xl p-4">
          <div className="text-xs font-medium text-[var(--text-muted)]">Cô lập chủ động (JWT / IP)</div>
          <div className="text-2xl font-bold text-[var(--text-primary)] mt-1 tabular-nums">
            {stats?.revoked_tokens ?? 0}
            <span className="text-sm font-normal text-[var(--text-muted)]"> JWT · </span>
            {stats?.blocked_ips ?? 0}
            <span className="text-sm font-normal text-[var(--text-muted)]"> IP</span>
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1 tabular-nums">
            Đã gán nhãn SOC: {stats?.analyst_feedback_count ?? 0} mẫu
          </div>
        </div>
      </div>

      {/* Thanh bộ lọc chuẩn SOC + Pause/Resume + Xuất CSV */}
      <form
        onSubmit={applyFilterForm}
        className="surface-card rounded-xl p-3.5 flex flex-wrap items-center gap-2.5"
      >
        <div className="relative flex-1 min-w-[200px]">
          <MagnifyingGlass
            size={14}
            weight="bold"
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={searchRef}
            type="search"
            value={draftSearch}
            onChange={(e) => setDraftSearch(e.target.value)}
            placeholder="Tìm IP, email hoặc endpoint… (phím /)"
            className="w-full rounded-lg aegis-input pl-8 pr-3 py-1.5 text-xs"
          />
        </div>

        <select
          aria-label="Lọc theo lớp tấn công"
          value={draftClass}
          onChange={(e) => setDraftClass(e.target.value)}
          className="rounded-lg aegis-input px-2.5 py-1.5 text-xs"
        >
          <option value="">Tất cả lớp AI</option>
          {ATTACK_CLASSES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          aria-label="Lọc theo quyết định"
          value={draftDecision}
          onChange={(e) => setDraftDecision(e.target.value)}
          className="rounded-lg aegis-input px-2.5 py-1.5 text-xs"
        >
          <option value="">Tất cả quyết định</option>
          {DECISIONS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        <select
          aria-label="Ngưỡng rủi ro tối thiểu"
          value={draftMinRisk}
          onChange={(e) => setDraftMinRisk(e.target.value)}
          className="rounded-lg aegis-input px-2.5 py-1.5 text-xs"
        >
          <option value="">Mọi mức Risk</option>
          <option value="50">Risk ≥ 50</option>
          <option value="75">Risk ≥ 75</option>
          <option value="90">Risk ≥ 90</option>
        </select>

        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer"
        >
          <Funnel size={13} weight="bold" aria-hidden="true" />
          Lọc
        </button>

        {hasActiveFilter && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X size={13} weight="bold" aria-hidden="true" />
            Xóa lọc
          </button>
        )}

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={onToggleStreamPause}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer active:scale-[0.98] transition-transform ${
              streamPaused ? "badge-warn" : "border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            }`}
          >
            {streamPaused ? (
              <>
                <Play size={13} weight="fill" aria-hidden="true" />
                Tiếp tục {pausedBufferedCount > 0 ? `(+${pausedBufferedCount})` : ""}
              </>
            ) : (
              <>
                <Pause size={13} weight="fill" aria-hidden="true" />
                Tạm dừng dòng
              </>
            )}
          </button>

          <a
            href={getEventsCsvExportUrl(gatewayUrl)}
            download="aegishealth_security_events.csv"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <FileCsv size={14} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
            Xuất CSV
          </a>
        </div>
      </form>

      {/* Master-Detail: Live Feed Table (8 cols) + AI Event Inspector (4 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Bảng sự kiện WebSocket */}
        <div className="xl:col-span-8 surface-card rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-[var(--text-primary)]">
              Dòng lưu lượng API &amp; phát hiện AI thời gian thực ({events.length})
            </h2>
            <span className="text-[11px] text-[var(--text-muted)]">
              Hứng trực tiếp mọi request từ Web, Burp Suite, Postman &amp; curl
            </span>
          </div>

          <div className="overflow-x-auto max-h-[620px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-[var(--text-secondary)]">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">IP &amp; Giờ</th>
                  <th className="py-2.5 px-3 font-semibold">Người dùng</th>
                  <th className="py-2.5 px-3 font-semibold">Endpoint</th>
                  <th className="py-2.5 px-3 font-semibold">Phân loại AI</th>
                  <th className="py-2.5 px-3 font-semibold">Risk</th>
                  <th className="py-2.5 px-3 font-semibold">Quyết định</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {loadingEvents ? (
                  [1, 2, 3, 4, 5].map((i) => (
                    <tr key={i}>
                      <td colSpan={6} className="p-3">
                        <div className="h-5 rounded bg-[var(--bg-subtle)] animate-pulse" />
                      </td>
                    </tr>
                  ))
                ) : events.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-14 text-center text-xs text-[var(--text-muted)]">
                      Chưa có sự kiện nào khớp bộ lọc hiện tại.
                    </td>
                  </tr>
                ) : (
                  events.map((ev) => (
                    <EventRow
                      key={ev.id}
                      ev={ev}
                      selected={selectedEvent?.id === ev.id}
                      isFresh={freshEventIds.has(ev.id)}
                      onSelect={onSelectEvent}
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* AI Event Inspector */}
        <div className="xl:col-span-4 surface-card rounded-xl p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--border-default)] pb-3">
            <div className="flex items-center gap-2">
              <WarningOctagon size={18} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
              <h2 className="text-xs font-semibold text-[var(--text-primary)]">
                Giải thích AI (XAI) &amp; Phản ứng SOC
              </h2>
            </div>
            {selectedEvent && (
              <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
                Event #{selectedEvent.id}
              </span>
            )}
          </div>

          <AnimatePresence mode="wait">
            {selectedEvent ? (
              <motion.div
                key={selectedEvent.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
                className="space-y-4 text-xs"
              >
                {/* Chỉ số nhanh + Event Hash */}
                <div className="grid grid-cols-2 gap-2.5 surface-subtle rounded-lg p-3">
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Điểm rủi ro tổng</div>
                    <div className="text-lg font-bold font-mono text-[var(--text-primary)] tabular-nums mt-0.5">
                      {selectedEvent.risk_score.toFixed(1)}
                      <span className="text-xs font-normal text-[var(--text-muted)]"> / 100</span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Độ trễ xử lý</div>
                    <div className="text-lg font-bold font-mono text-[var(--text-primary)] tabular-nums mt-0.5">
                      {selectedEvent.latency_ms}
                      <span className="text-xs font-normal text-[var(--text-muted)]"> ms</span>
                    </div>
                  </div>
                  {selectedEvent.event_hash && (
                    <div className="col-span-2 pt-2 border-t border-[var(--border-default)] flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[var(--text-secondary)] truncate">
                        <Fingerprint size={14} weight="duotone" className="text-[var(--accent-brand)] shrink-0" aria-hidden="true" />
                        SHA-256: {selectedEvent.event_hash.slice(0, 18)}…
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyHash(selectedEvent.event_hash!)}
                        aria-label="Sao chép mã băm sự kiện"
                        className="shrink-0 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                      >
                        {copiedHash ? <Check size={12} weight="bold" /> : <Copy size={12} />}
                      </button>
                    </div>
                  )}
                </div>

                {/* Thanh xác suất Random Forest 5 lớp & Gauge Isolation Forest */}
                {(rfProbs.length > 0 || typeof ifScore === "number") && (
                  <div className="space-y-2.5">
                    <div className="font-semibold text-[var(--text-primary)]">
                      Phân bố xác suất ML Ensemble
                    </div>
                    {rfProbs.length > 0 && (
                      <div className="space-y-1.5">
                        {rfProbs.map(([clsName, prob]) => {
                          const pct = Math.max(0, Math.min(100, prob * 100));
                          const barColor =
                            clsName === "NORMAL"
                              ? "var(--status-safe)"
                              : clsName === "INSIDER_ABUSE"
                              ? "var(--status-anomaly)"
                              : "var(--status-danger)";
                          return (
                            <div key={clsName} className="space-y-0.5">
                              <div className="flex items-center justify-between text-[11px] font-mono">
                                <span className="text-[var(--text-secondary)]">{clsName}</span>
                                <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                                  {pct.toFixed(1)}%
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                                <motion.div
                                  initial={{ scaleX: 0 }}
                                  animate={{ scaleX: pct / 100 }}
                                  transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                                  style={{ transformOrigin: "left", backgroundColor: barColor }}
                                  className="h-full w-full rounded-full"
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {typeof ifScore === "number" && (
                      <div className="surface-subtle rounded-lg p-2.5 space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-medium text-[var(--text-secondary)]">
                            Isolation Forest (Zero-Day Anomaly)
                          </span>
                          <span className="font-mono font-bold tabular-nums text-[var(--text-primary)]">
                            {ifScore.toFixed(1)} / 100
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[var(--bg-surface)] overflow-hidden">
                          <motion.div
                            initial={{ scaleX: 0 }}
                            animate={{ scaleX: Math.min(1, Math.max(0, ifScore / 100)) }}
                            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                            style={{
                              transformOrigin: "left",
                              backgroundColor:
                                ifScore >= 78
                                  ? "var(--status-anomaly)"
                                  : ifScore >= 50
                                  ? "var(--status-warn)"
                                  : "var(--status-safe)",
                            }}
                            className="h-full w-full rounded-full"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Lý do AI giải thích */}
                <div className="space-y-1.5">
                  <div className="font-semibold text-[var(--text-primary)]">Lý do AI phân tích:</div>
                  <ul className="space-y-1.5">
                    {selectedEvent.reasons.map((r, idx) => (
                      <li
                        key={idx}
                        className="rounded-lg surface-subtle px-2.5 py-2 text-[var(--text-secondary)] leading-relaxed"
                      >
                        {r}
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Hành động phản ứng nhanh SOC */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {selectedEvent.jti && (
                    <button
                      type="button"
                      onClick={() => onRequestRevokeJwt(selectedEvent)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--status-danger)] px-3 py-2 text-xs font-semibold text-white hover:opacity-90 active:scale-[0.98] transition-transform cursor-pointer"
                    >
                      <Prohibit size={14} weight="bold" aria-hidden="true" />
                      Thu hồi JWT
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRequestBlockIp(selectedEvent)}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-soft)] px-3 py-2 text-xs font-semibold text-[var(--status-danger-text)] hover:opacity-90 active:scale-[0.98] transition-transform cursor-pointer ${
                      selectedEvent.jti ? "" : "sm:col-span-2"
                    }`}
                  >
                    <ShieldSlash size={14} weight="bold" aria-hidden="true" />
                    Cô lập IP {selectedEvent.client_ip}
                  </button>
                </div>

                {/* Human-in-the-Loop Feedback */}
                <form
                  onSubmit={handleSaveFeedback}
                  className="border-t border-[var(--border-default)] pt-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Gán nhãn SOC (Human-in-the-Loop)
                    </span>
                    {selectedEvent.analyst_label && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded badge-safe">
                        <CheckCircle size={11} weight="bold" aria-hidden="true" />
                        {selectedEvent.analyst_label}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    <select
                      aria-label="Nhãn xác thực chuyên viên SOC"
                      value={fbLabel}
                      onChange={(e) => setFbLabel(e.target.value)}
                      className="w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs font-mono"
                    >
                      {FEEDBACK_LABELS.map((lbl) => (
                        <option key={lbl} value={lbl}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={fbNote}
                      onChange={(e) => setFbNote(e.target.value)}
                      placeholder="Ghi chú xác minh (tùy chọn)…"
                      className="w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={savingFb}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50"
                    >
                      <ShieldWarning size={14} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                      {savingFb ? "Đang lưu nhãn…" : "Lưu nhãn phục vụ Retrain ML"}
                    </button>
                  </div>
                </form>

                {/* 18 đặc trưng hành vi */}
                {Object.keys(selectedEvent.features || {}).length > 0 && (
                  <div className="border-t border-[var(--border-default)] pt-3.5 space-y-2">
                    <div className="font-semibold text-[var(--text-primary)]">
                      Vector 18 đặc trưng hành vi (60s)
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 max-h-52 overflow-y-auto pr-1">
                      {Object.entries(selectedEvent.features).map(([k, v]) => {
                        const flagged =
                          (k.includes("mismatch") ||
                            k.includes("unassigned") ||
                            k.includes("cross_dept") ||
                            k.includes("off_shift") ||
                            k.includes("suspicious")) &&
                          Number(v) > 0;
                        return (
                          <div
                            key={k}
                            className={`flex items-center justify-between gap-1.5 rounded-md px-2 py-1 font-mono text-[10px] ${
                              flagged ? "badge-warn" : "surface-subtle"
                            }`}
                          >
                            <span className="truncate opacity-85" title={k}>
                              {k}
                            </span>
                            <span className="font-semibold tabular-nums shrink-0">{String(v)}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </motion.div>
            ) : (
              <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                Chọn một sự kiện ở bảng bên trái để phân tích xác suất ML, 18 đặc trưng và phản ứng SOC.
              </div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
