import { memo, useEffect, useMemo, useRef, useState } from "react";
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
  ShieldCheck,
  ShieldSlash,
  ShieldWarning,
  WarningOctagon,
  X,
} from "@phosphor-icons/react";
import { downloadEventsCsvApi } from "../../lib/api";
import { FEATURE_META_LIST, OWASP_CLASS_MAP } from "../../lib/socLabels";
import type { EventFilterParams, SecurityEvent, SocAuthHeaders, SocStats } from "../../types";
import { useToast } from "../ui/ToastProvider";
import {
  ThreatTimelineChart,
  filterEventsByTimeRange,
  type TimeRangeKey,
} from "./ThreatTimelineChart";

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

const BLOCKED_SET = new Set(["BLOCK", "BLOCK_AND_REVOKE", "REVOKED_TOKEN", "IP_BLOCKED", "RATE_LIMITED"]);

type QuickScope = "alerts" | "blocked" | "high_risk" | "all";
type InspectorTab = "summary" | "xai";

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

  const riskColor =
    ev.risk_score >= 75
      ? "var(--status-danger)"
      : ev.risk_score >= 50
      ? "var(--status-warn)"
      : "var(--status-safe)";

  return (
    <tr
      onClick={() => onSelect(ev)}
      className={`cursor-pointer transition-colors ${flashClass} ${
        selected ? "bg-[var(--bg-selected)]" : "hover:bg-[var(--bg-hover)]"
      }`}
    >
      <td className="py-2.5 pl-3 pr-2 font-mono text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
        <div>{ev.client_ip}</div>
        <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
          {new Date(ev.timestamp).toLocaleTimeString("vi-VN")}
        </div>
      </td>
      <td className="py-2.5 px-2 max-w-[124px]">
        <div className="font-medium text-[var(--text-primary)] truncate" title={ev.user_email || "Ẩn danh"}>
          {ev.user_email || "Ẩn danh"}
        </div>
        <div className="text-[10px] font-mono text-[var(--text-muted)]">{ev.user_role}</div>
      </td>
      <td className="py-2.5 px-2 font-mono text-[11px] text-[var(--text-primary)] max-w-[168px]">
        <div className="truncate" title={`${ev.method} ${ev.path}`}>
          <span className="font-semibold">{ev.method}</span> {ev.path}
        </div>
        <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
          HTTP {ev.status_code} · {ev.latency_ms} ms
        </div>
      </td>
      <td className="py-2.5 px-2 whitespace-nowrap">
        <span
          className={`inline-flex items-center px-1.5 py-0.5 rounded-md font-mono text-[10px] font-semibold ${classBadgeClass(
            ev.predicted_class
          )}`}
        >
          {ev.predicted_class}
        </span>
      </td>
      <td className="py-2.5 px-2 whitespace-nowrap">
        <div className="flex items-center gap-1.5">
          <span className="font-mono font-bold tabular-nums w-8 text-right" style={{ color: riskColor }}>
            {ev.risk_score.toFixed(1)}
          </span>
          <span className="hidden 2xl:inline-block h-1.5 w-8 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
            <span
              className="block h-full rounded-full"
              style={{ width: `${Math.min(100, Math.max(4, ev.risk_score))}%`, backgroundColor: riskColor }}
            />
          </span>
        </div>
      </td>
      <td className="py-2.5 pl-2 pr-3 whitespace-nowrap">
        <span
          className={`inline-flex items-center px-1.5 py-0.5 rounded-md font-mono text-[10px] font-semibold ${decisionBadgeClass(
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
  socAuth: SocAuthHeaders;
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
  socAuth,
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

  // Mặc định lọc sạch NORMAL để chuyên viên SOC thấy ngay sự cố thật
  const [timeRange, setTimeRange] = useState<TimeRangeKey>("all");
  const [quickScope, setQuickScope] = useState<QuickScope>("alerts");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("summary");
  const [showAdvancedFilter, setShowAdvancedFilter] = useState(false);

  const [draftSearch, setDraftSearch] = useState(filters.search || "");
  const [draftClass, setDraftClass] = useState(filters.predicted_class || "");
  const [draftDecision, setDraftDecision] = useState(filters.decision || "");
  const [draftMinRisk, setDraftMinRisk] = useState<string>(filters.min_risk ? String(filters.min_risk) : "");

  // Human-in-the-Loop feedback state
  const [showCustomFb, setShowCustomFb] = useState(false);
  const [fbLabel, setFbLabel] = useState<string>("NORMAL");
  const [fbNote, setFbNote] = useState<string>("");
  const [savingFb, setSavingFb] = useState(false);
  const [copiedHash, setCopiedHash] = useState(false);
  const [showNormalContainOverride, setShowNormalContainOverride] = useState(false);

  useEffect(() => {
    if (!selectedEvent) return;
    const defaultLbl =
      selectedEvent.analyst_label ||
      (FEEDBACK_LABELS.includes(selectedEvent.predicted_class) ? selectedEvent.predicted_class : "NORMAL");
    setFbLabel(defaultLbl);
    setFbNote(selectedEvent.analyst_note || "");
    setCopiedHash(false);
    setShowCustomFb(false);
    setShowNormalContainOverride(false);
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

  // Tính danh sách sự kiện theo khung giờ & Quick-Scope
  const timeScopedEvents = useMemo(
    () => filterEventsByTimeRange(events, timeRange),
    [events, timeRange]
  );

  const scopeCounts = useMemo(() => {
    let alerts = 0;
    let blocked = 0;
    let highRisk = 0;
    let latencySum = 0;
    for (const ev of timeScopedEvents) {
      latencySum += ev.latency_ms;
      if (ev.predicted_class !== "NORMAL") alerts += 1;
      if (BLOCKED_SET.has(ev.decision)) blocked += 1;
      if (ev.risk_score >= 75) highRisk += 1;
    }
    const avgLatency = timeScopedEvents.length > 0 ? latencySum / timeScopedEvents.length : 0;
    return {
      all: timeScopedEvents.length,
      alerts,
      blocked,
      highRisk,
      avgLatency: Math.round(avgLatency * 100) / 100,
    };
  }, [timeScopedEvents]);

  const visibleEvents = useMemo(() => {
    if (quickScope === "alerts") return timeScopedEvents.filter((e) => e.predicted_class !== "NORMAL");
    if (quickScope === "blocked") return timeScopedEvents.filter((e) => BLOCKED_SET.has(e.decision));
    if (quickScope === "high_risk") return timeScopedEvents.filter((e) => e.risk_score >= 75);
    return timeScopedEvents;
  }, [timeScopedEvents, quickScope]);

  // Nếu chọn khung giờ/scope khác mà sự kiện đang chọn không còn nằm trong bảng, tự trỏ về dòng đầu
  useEffect(() => {
    if (visibleEvents.length === 0) return;
    if (!selectedEvent || !visibleEvents.some((e) => e.id === selectedEvent.id)) {
      onSelectEvent(visibleEvents[0]);
    }
  }, [visibleEvents, selectedEvent, onSelectEvent]);

  const hasServerFilter = Boolean(filters.search || filters.predicted_class || filters.decision || filters.min_risk);

  function applyFilterForm(e: React.FormEvent) {
    e.preventDefault();
    onApplyFilters({
      limit: 300,
      search: draftSearch.trim() || undefined,
      predicted_class: draftClass || undefined,
      decision: draftDecision || undefined,
      min_risk: draftMinRisk ? Number(draftMinRisk) : undefined,
    });
    if (draftClass === "NORMAL") {
      setQuickScope("all");
    }
  }

  function resetFilters() {
    setDraftSearch("");
    setDraftClass("");
    setDraftDecision("");
    setDraftMinRisk("");
    onApplyFilters({ limit: 300 });
  }

  function handleSelectClassFromChart(cls: string) {
    setDraftClass(cls);
    setShowAdvancedFilter(true);
    setQuickScope("alerts");
    onApplyFilters({ ...filters, limit: 300, predicted_class: cls });
  }

  async function quickLabel(label: string, note: string) {
    if (!selectedEvent) return;
    setSavingFb(true);
    try {
      await onSubmitFeedback(selectedEvent.id, label, note);
    } finally {
      setSavingFb(false);
    }
  }

  async function handleSaveCustomFeedback(e: React.FormEvent) {
    e.preventDefault();
    await quickLabel(fbLabel, fbNote.trim());
    setShowCustomFb(false);
  }

  function handleCopyHash(hash: string) {
    navigator.clipboard.writeText(hash).then(() => {
      setCopiedHash(true);
      pushToast({ tone: "info", title: "Đã sao chép mã băm SHA-256" });
      window.setTimeout(() => setCopiedHash(false), 1800);
    });
  }

  const useAllTimeTotals = timeRange === "all" && !hasServerFilter && stats !== null;
  const kpiTotal = useAllTimeTotals ? stats!.total_requests : scopeCounts.all;
  const kpiAlerts = useAllTimeTotals ? stats!.total_alerts : scopeCounts.alerts;
  const kpiBlocked = useAllTimeTotals ? stats!.total_blocked : scopeCounts.blocked;
  const kpiAvgLatency = useAllTimeTotals ? stats!.avg_latency_ms : scopeCounts.avgLatency;
  const blockRatePct = kpiAlerts > 0 ? Math.min(100, Math.round((kpiBlocked / kpiAlerts) * 100)) : 100;

  const isSelectedAttack = selectedEvent ? selectedEvent.predicted_class !== "NORMAL" : false;
  const owaspInfo = selectedEvent
    ? OWASP_CLASS_MAP[selectedEvent.predicted_class] ?? {
        code: "API-SEC",
        shortName: selectedEvent.predicted_class,
        description: "Sự kiện được ghi nhận bởi AI Security Gateway.",
      }
    : null;

  const rfProbs = selectedEvent?.ml_details?.rf_probabilities
    ? Object.entries(selectedEvent.ml_details.rf_probabilities).sort((a, b) => b[1] - a[1])
    : [];
  const ifScore = selectedEvent?.ml_details?.iforest_anomaly_score;

  const staticFeatures = FEATURE_META_LIST.filter((f) => f.group === "static");
  const windowFeatures = FEATURE_META_LIST.filter((f) => f.group === "window");

  return (
    <div className="space-y-4">
      {/* TẦNG 1: Biểu đồ Xu hướng Thời gian thực + Phân bố lớp tấn công */}
      <ThreatTimelineChart
        allEvents={events}
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
        onSelectAttackClass={handleSelectClassFromChart}
      />

      {/* TẦNG 2: Unified Telemetry Ribbon (1 dải kiến trúc liền mạch, hairline dọc thay 4 hộp rời) */}
      <div className="paper-sheet rounded-2xl overflow-hidden grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-default)]">
        <div className="px-5 py-4 space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-brand)]" aria-hidden="true" />
              Lưu lượng API
            </span>
            <span className="font-mono text-[var(--text-muted)]">{timeRange === "all" ? "Tất cả" : timeRange}</span>
          </div>
          <div className="text-2xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums">{kpiTotal}</div>
          <div className="text-[11px] text-[var(--text-secondary)] font-mono tabular-nums">
            Độ trễ TB: {kpiAvgLatency} ms
          </div>
        </div>

        <div className="px-5 py-4 space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-warn)]" aria-hidden="true" />
              Sự cố &amp; Cảnh báo AI
            </span>
            <span className="font-mono tabular-nums text-[var(--text-muted)]">
              {kpiTotal > 0 ? `${Math.round((kpiAlerts / kpiTotal) * 100)}%` : "0%"}
            </span>
          </div>
          <div className="text-2xl font-bold tracking-tight tabular-nums" style={{ color: "var(--status-warn)" }}>
            {kpiAlerts}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">BOLA · BFLA · BOPLA · Insider · Zero-Day</div>
        </div>

        <div className="px-5 py-4 space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-danger)]" aria-hidden="true" />
              Đã chặn tại biên
            </span>
            <span className="font-mono tabular-nums text-[var(--text-muted)]">Chặn {blockRatePct}%</span>
          </div>
          <div className="text-2xl font-bold tracking-tight tabular-nums" style={{ color: "var(--status-danger)" }}>
            {kpiBlocked}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">Ngăn chặn trước khi chạm EHR Core</div>
        </div>

        <div className="px-5 py-4 space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-anomaly)]" aria-hidden="true" />
              Cô lập chủ động
            </span>
            <span className="font-mono tabular-nums text-[var(--text-muted)]">
              SOC: {stats?.analyst_feedback_count ?? 0} nhãn
            </span>
          </div>
          <div className="text-2xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums">
            {stats?.revoked_tokens ?? 0}
            <span className="text-xs font-normal text-[var(--text-muted)]"> JWT · </span>
            {stats?.blocked_ips ?? 0}
            <span className="text-xs font-normal text-[var(--text-muted)]"> IP</span>
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">Thu hồi phiên &amp; chặn IP nguồn</div>
        </div>
      </div>

      {/* TẦNG 3: Architectural Master-Detail Paper Sheet (8 cols Bảng + 4 cols Rail-Tint Inspector) */}
      <div className="paper-sheet rounded-2xl overflow-hidden grid grid-cols-1 xl:grid-cols-12">
        {/* CỘT TRÁI: Bảng Sự kiện với Quick-Scope 1-bấm chống nhiễu */}
        <div className="xl:col-span-8 flex flex-col min-w-0">
          {/* Header bảng: Quick-Scope 1-bấm + Search + Pause + CSV */}
          <div className="px-4 py-3 border-b border-[var(--border-default)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="Phạm vi hiển thị nhanh"
                className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-0.5 border border-[var(--border-default)]"
              >
                {(
                  [
                    { id: "alerts", label: "Sự cố & Cảnh báo", count: scopeCounts.alerts },
                    { id: "blocked", label: "Đã chặn", count: scopeCounts.blocked },
                    { id: "high_risk", label: "Risk ≥ 75", count: scopeCounts.highRisk },
                    { id: "all", label: "Tất cả", count: scopeCounts.all },
                  ] as const
                ).map((tab) => {
                  const active = quickScope === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setQuickScope(tab.id)}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                        active
                          ? "bg-[var(--accent-brand)] text-white"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`font-mono text-[10px] px-1.5 rounded tabular-nums ${
                          active ? "bg-white/20 text-white" : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowAdvancedFilter((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    showAdvancedFilter || hasServerFilter
                      ? "badge-brand"
                      : "border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Funnel size={13} weight="bold" aria-hidden="true" />
                  Lọc sâu
                </button>

                <button
                  type="button"
                  onClick={onToggleStreamPause}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    streamPaused
                      ? "badge-warn"
                      : "border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {streamPaused ? (
                    <>
                      <Play size={12} weight="fill" aria-hidden="true" />
                      Tiếp tục {pausedBufferedCount > 0 ? `(+${pausedBufferedCount})` : ""}
                    </>
                  ) : (
                    <>
                      <Pause size={12} weight="fill" aria-hidden="true" />
                      Tạm dừng
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void downloadEventsCsvApi(gatewayUrl, socAuth).catch((err: unknown) => {
                      pushToast({
                        tone: "error",
                        title: "Không xuất được CSV",
                        description: err instanceof Error ? err.message : "Kiểm tra lại quyền quản trị SOC.",
                      });
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
                >
                  <FileCsv size={13} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                  CSV
                </button>
              </div>
            </div>

            {/* Thanh lọc nâng cao thu gọn (mở khi bấm "Lọc sâu" hoặc đang có filter) */}
            <AnimatePresence initial={false}>
              {(showAdvancedFilter || hasServerFilter) && (
                <motion.form
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.16 }}
                  onSubmit={applyFilterForm}
                  className="overflow-hidden"
                >
                  <div className="pt-1 flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[180px]">
                      <MagnifyingGlass
                        size={13}
                        weight="bold"
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        ref={searchRef}
                        type="search"
                        value={draftSearch}
                        onChange={(e) => setDraftSearch(e.target.value)}
                        placeholder="Tìm IP, email, đường dẫn… (phím /)"
                        className="w-full rounded-lg aegis-input pl-8 pr-3 py-1.5 text-xs"
                      />
                    </div>

                    <select
                      aria-label="Lọc lớp tấn công"
                      value={draftClass}
                      onChange={(e) => setDraftClass(e.target.value)}
                      className="rounded-lg aegis-input px-2 py-1.5 text-xs"
                    >
                      <option value="">Tất cả lớp AI</option>
                      {ATTACK_CLASSES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Lọc quyết định"
                      value={draftDecision}
                      onChange={(e) => setDraftDecision(e.target.value)}
                      className="rounded-lg aegis-input px-2 py-1.5 text-xs"
                    >
                      <option value="">Tất cả quyết định</option>
                      {DECISIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Lọc điểm rủi ro tối thiểu"
                      value={draftMinRisk}
                      onChange={(e) => setDraftMinRisk(e.target.value)}
                      className="rounded-lg aegis-input px-2 py-1.5 text-xs"
                    >
                      <option value="">Mọi Risk</option>
                      <option value="50">≥ 50</option>
                      <option value="75">≥ 75</option>
                      <option value="90">≥ 90</option>
                    </select>

                    <button
                      type="submit"
                      className="rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer"
                    >
                      Áp dụng
                    </button>

                    {hasServerFilter && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] cursor-pointer"
                      >
                        <X size={12} weight="bold" aria-hidden="true" />
                        Đặt lại
                      </button>
                    )}
                  </div>
                </motion.form>
              )}
            </AnimatePresence>
          </div>

          <div className="overflow-x-auto max-h-[560px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-[var(--text-secondary)]">
                <tr>
                  <th className="py-2 pl-3 pr-2 font-semibold">IP &amp; Giờ</th>
                  <th className="py-2 px-2 font-semibold">Tài khoản</th>
                  <th className="py-2 px-2 font-semibold">API Endpoint</th>
                  <th className="py-2 px-2 font-semibold">Phân loại AI</th>
                  <th className="py-2 px-2 font-semibold">Rủi ro</th>
                  <th className="py-2 pl-2 pr-3 font-semibold">Quyết định</th>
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
                ) : visibleEvents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-xs text-[var(--text-muted)] space-y-2">
                      <div>Không có sự kiện nào trong mục này.</div>
                      {quickScope !== "all" && scopeCounts.all > 0 && (
                        <button
                          type="button"
                          onClick={() => setQuickScope("all")}
                          className="inline-flex items-center gap-1 rounded-md badge-brand px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                        >
                          Xem toàn bộ {scopeCounts.all} lưu lượng (kể cả NORMAL)
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  visibleEvents.map((ev) => (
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

        {/* CỘT PHẢI: Event Inspector Rail-Tint (Hairline phân tách, không lồng card) */}
        <div className="xl:col-span-4 rail-tint border-t xl:border-t-0 xl:border-l border-[var(--border-default)] flex flex-col min-w-0">
          <div className="px-4 pt-3.5 border-b border-[var(--border-default)] space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <WarningOctagon size={15} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                <h2 className="text-xs font-bold uppercase tracking-[0.06em] text-[var(--text-primary)]">
                  Chi tiết Sự kiện
                </h2>
              </div>
              {selectedEvent && (
                <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
                  Event #{selectedEvent.id}
                </span>
              )}
            </div>

            <div className="flex items-center gap-5">
              {(
                [
                  { id: "summary", label: "Tóm tắt & Xử lý" },
                  { id: "xai", label: "AI & 18 đặc trưng" },
                ] as const
              ).map((tab) => {
                const active = inspectorTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setInspectorTab(tab.id)}
                    className={`relative pb-2.5 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      active
                        ? "text-[var(--accent-brand-text)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {tab.label}
                    {active && (
                      <motion.span
                        layoutId="soc-inspector-underline"
                        transition={{ type: "spring", stiffness: 500, damping: 38 }}
                        className="absolute left-0 right-0 bottom-0 h-0.5 rounded-full bg-[var(--accent-brand)]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-4 flex-1 overflow-y-auto max-h-[580px]">
            <AnimatePresence mode="wait">
              {selectedEvent ? (
                <motion.div
                  key={`${selectedEvent.id}-${inspectorTab}`}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-4 text-xs"
                >
                  {inspectorTab === "summary" ? (
                    <>
                      {/* 1. Định danh sự cố + mã OWASP (không lồng hộp) */}
                      <div className="pb-4 border-b border-[var(--border-default)] space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded-md ${classBadgeClass(
                              selectedEvent.predicted_class
                            )}`}
                          >
                            {owaspInfo?.code}
                          </span>
                          <span className="font-mono font-bold tabular-nums text-base text-[var(--text-primary)]">
                            Risk {selectedEvent.risk_score.toFixed(1)}
                            <span className="text-[11px] font-normal text-[var(--text-muted)]">/100</span>
                          </span>
                        </div>
                        <div className="text-sm font-bold text-[var(--text-primary)] leading-snug">
                          {owaspInfo?.shortName}
                        </div>
                        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] pt-1">
                          <dt className="text-[var(--text-muted)]">Tài khoản</dt>
                          <dd className="font-mono text-right text-[var(--text-primary)] truncate">
                            {selectedEvent.user_email || "Ẩn danh"} ({selectedEvent.user_role})
                          </dd>
                          <dt className="text-[var(--text-muted)]">IP nguồn</dt>
                          <dd className="font-mono text-right text-[var(--text-primary)]">
                            {selectedEvent.client_ip}
                          </dd>
                          <dt className="text-[var(--text-muted)]">API mục tiêu</dt>
                          <dd className="font-mono text-right text-[var(--text-primary)] truncate">
                            {selectedEvent.method} {selectedEvent.path}
                          </dd>
                          <dt className="text-[var(--text-muted)]">Phản hồi &amp; Trễ</dt>
                          <dd className="font-mono text-right tabular-nums text-[var(--text-primary)]">
                            HTTP {selectedEvent.status_code} · {selectedEvent.latency_ms} ms
                          </dd>
                        </dl>
                        {selectedEvent.event_hash && (
                          <div className="pt-2 border-t border-dashed border-[var(--border-default)] flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[var(--text-muted)] truncate">
                              <Fingerprint size={13} className="text-[var(--accent-brand)] shrink-0" aria-hidden="true" />
                              SHA-256: {selectedEvent.event_hash.slice(0, 18)}…
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyHash(selectedEvent.event_hash!)}
                              aria-label="Sao chép mã băm"
                              className="rounded px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                            >
                              {copiedHash ? <Check size={12} weight="bold" /> : <Copy size={12} />}
                            </button>
                          </div>
                        )}
                      </div>

                      {/* 2. Lý do AI giải thích (Editorial border-left callout) */}
                      <div className="space-y-2">
                        <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                          Phân tích từ AI Gateway
                        </div>
                        <ul className="space-y-2">
                          {selectedEvent.reasons.map((r, idx) => (
                            <li
                              key={idx}
                              className="border-l-2 border-[var(--accent-brand)] pl-3 py-0.5 text-[var(--text-secondary)] leading-relaxed"
                            >
                              {r}
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* 3. Phản ứng cô lập an toàn (chống tự khóa nhầm ở sự kiện NORMAL) */}
                      {isSelectedAttack || showNormalContainOverride ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                          {selectedEvent.jti && (
                            <button
                              type="button"
                              onClick={() => onRequestRevokeJwt(selectedEvent)}
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--status-danger)] px-3 py-2 text-xs font-semibold text-white hover:opacity-90 active:scale-[0.98] transition-transform cursor-pointer whitespace-nowrap"
                            >
                              <Prohibit size={14} weight="bold" aria-hidden="true" />
                              Thu hồi JWT
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRequestBlockIp(selectedEvent)}
                            className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-soft)] px-3 py-2 text-xs font-semibold text-[var(--status-danger-text)] hover:opacity-90 active:scale-[0.98] transition-transform cursor-pointer whitespace-nowrap ${
                              selectedEvent.jti ? "" : "sm:col-span-2"
                            }`}
                          >
                            <ShieldSlash size={14} weight="bold" aria-hidden="true" />
                            Cô lập IP {selectedEvent.client_ip}
                          </button>
                        </div>
                      ) : (
                        <div className="rounded-lg badge-safe px-3 py-2 text-[11px] flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5">
                            <ShieldCheck size={14} weight="bold" aria-hidden="true" />
                            Lưu lượng hợp lệ · ẩn nút cô lập để tránh khóa nhầm IP nội bộ.
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowNormalContainOverride(true)}
                            className="shrink-0 underline font-semibold cursor-pointer"
                          >
                            Hiện
                          </button>
                        </div>
                      )}

                      {/* 4. Đánh giá nhanh Human-in-the-Loop 1-bấm */}
                      <div className="border-t border-[var(--border-default)] pt-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[var(--text-primary)]">
                            Xác minh SOC (Human-in-the-Loop)
                          </span>
                          {selectedEvent.analyst_label && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded badge-safe">
                              <CheckCircle size={11} weight="bold" aria-hidden="true" />
                              {selectedEvent.analyst_label}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          {isSelectedAttack && FEEDBACK_LABELS.includes(selectedEvent.predicted_class) && (
                            <button
                              type="button"
                              disabled={savingFb}
                              onClick={() =>
                                void quickLabel(selectedEvent.predicted_class, "Xác nhận True Positive từ SOC")
                              }
                              className="inline-flex items-center justify-center gap-1 rounded-lg badge-danger px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <ShieldWarning size={13} weight="bold" aria-hidden="true" />
                              Đúng tấn công
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={savingFb}
                            onClick={() => void quickLabel("NORMAL", "Đánh dấu hợp lệ / False Positive từ SOC")}
                            className={`inline-flex items-center justify-center gap-1 rounded-lg badge-safe px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                              isSelectedAttack && FEEDBACK_LABELS.includes(selectedEvent.predicted_class)
                                ? ""
                                : "col-span-2"
                            }`}
                          >
                            <CheckCircle size={13} weight="bold" aria-hidden="true" />
                            {isSelectedAttack ? "Báo động giả (NORMAL)" : "Xác nhận NORMAL"}
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setShowCustomFb((v) => !v)}
                          className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          {showCustomFb ? "Ẩn chọn nhãn chi tiết" : "Chọn lớp nhãn khác & thêm ghi chú…"}
                        </button>

                        {showCustomFb && (
                          <form onSubmit={handleSaveCustomFeedback} className="space-y-2 pt-1">
                            <select
                              aria-label="Chọn lớp nhãn SOC"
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
                              placeholder="Ghi chú xác minh…"
                              className="w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs"
                            />
                            <button
                              type="submit"
                              disabled={savingFb}
                              className="w-full rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer disabled:opacity-50"
                            >
                              {savingFb ? "Đang lưu…" : "Lưu nhãn & ghi chú"}
                            </button>
                          </form>
                        )}
                      </div>
                    </>
                  ) : (
                    /* TAB 2: GIẢI THÍCH AI & 18 ĐẶC TRƯNG TIẾNG VIỆT */
                    <>
                      {(rfProbs.length > 0 || typeof ifScore === "number") && (
                        <div className="space-y-2.5">
                          <div className="font-semibold text-[var(--text-primary)]">
                            Xác suất dự đoán ML Ensemble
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
                                        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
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
                                  transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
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

                      {Object.keys(selectedEvent.features || {}).length > 0 ? (
                        <div className="space-y-4 border-t border-[var(--border-default)] pt-3.5">
                          <div className="space-y-1.5">
                            <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                              Nhóm A · Ngữ cảnh phân quyền tĩnh (10 đặc trưng)
                            </div>
                            <div className="divide-y divide-[var(--border-default)] border-t border-b border-[var(--border-default)]">
                              {staticFeatures.map((meta) => {
                                const rawVal = Number(selectedEvent.features[meta.key] ?? 0);
                                const risky = meta.isRisky?.(rawVal) ?? false;
                                return (
                                  <div
                                    key={meta.key}
                                    title={meta.key}
                                    className={`flex items-center justify-between gap-2 px-2 py-1.5 text-[11px] ${
                                      risky ? "bg-[var(--status-warn-soft)] text-[var(--status-warn-text)]" : ""
                                    }`}
                                  >
                                    <span className={risky ? "font-medium leading-tight" : "text-[var(--text-secondary)] leading-tight"}>
                                      {meta.label}
                                    </span>
                                    <span className="font-mono font-semibold tabular-nums shrink-0 text-[var(--text-primary)]">
                                      {meta.format(rawVal)}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                              Nhóm B · Hành vi cửa sổ trượt 60s (8 đặc trưng)
                            </div>
                            <div className="divide-y divide-[var(--border-default)] border-t border-b border-[var(--border-default)]">
                              {windowFeatures.map((meta) => {
                                const rawVal = Number(selectedEvent.features[meta.key] ?? 0);
                                const risky = meta.isRisky?.(rawVal) ?? false;
                                return (
                                  <div
                                    key={meta.key}
                                    title={meta.key}
                                    className={`flex items-center justify-between gap-2 px-2 py-1.5 text-[11px] ${
                                      risky ? "bg-[var(--status-danger-soft)] text-[var(--status-danger-text)]" : ""
                                    }`}
                                  >
                                    <span className={risky ? "font-medium leading-tight" : "text-[var(--text-secondary)] leading-tight"}>
                                      {meta.label}
                                    </span>
                                    <span className="font-mono font-semibold tabular-nums shrink-0 text-[var(--text-primary)]">
                                      {meta.format(rawVal)}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="text-[11px] text-[var(--text-muted)] py-4 text-center">
                          Sự kiện này bị chặn ở lớp biên (JWT / IP / Brute-Force / Payload) trước khi qua bộ trích xuất 18 đặc trưng.
                        </div>
                      )}
                    </>
                  )}
                </motion.div>
              ) : (
                <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                  Chọn một sự kiện ở bảng bên trái để xem tóm tắt và phân tích AI.
                </div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}
