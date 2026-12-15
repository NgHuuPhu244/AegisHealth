import { useMemo, useState } from "react";
import { ChartBar, Clock } from "@phosphor-icons/react";
import type { SecurityEvent } from "../../types";

export type TimeRangeKey = "15m" | "1h" | "24h" | "all";

const RANGE_OPTIONS: Array<{ key: TimeRangeKey; label: string; ms: number | null; buckets: number }> = [
  { key: "15m", label: "15 phút", ms: 15 * 60 * 1000, buckets: 15 },
  { key: "1h", label: "1 giờ", ms: 60 * 60 * 1000, buckets: 20 },
  { key: "24h", label: "24 giờ", ms: 24 * 60 * 60 * 1000, buckets: 24 },
  { key: "all", label: "Tất cả", ms: null, buckets: 20 },
];

const BLOCKED_DECISIONS = new Set([
  "BLOCK",
  "BLOCK_AND_REVOKE",
  "REVOKED_TOKEN",
  "IP_BLOCKED",
  "RATE_LIMITED",
]);

export function filterEventsByTimeRange(events: SecurityEvent[], range: TimeRangeKey): SecurityEvent[] {
  const opt = RANGE_OPTIONS.find((r) => r.key === range);
  if (!opt || opt.ms === null) return events;
  const cutoff = Date.now() - opt.ms;
  return events.filter((e) => {
    const ts = Date.parse(e.timestamp);
    return Number.isFinite(ts) && ts >= cutoff;
  });
}

interface BucketPoint {
  startMs: number;
  endMs: number;
  label: string;
  normal: number;
  alert: number;
  blocked: number;
  total: number;
}

interface Props {
  allEvents: SecurityEvent[];
  timeRange: TimeRangeKey;
  onTimeRangeChange: (next: TimeRangeKey) => void;
  onSelectAttackClass?: (cls: string) => void;
}

export function ThreatTimelineChart({
  allEvents,
  timeRange,
  onTimeRangeChange,
  onSelectAttackClass,
}: Props) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const { buckets, maxTotal, attackBreakdown, totalAlertsInWindow } = useMemo(() => {
    const opt = RANGE_OPTIONS.find((r) => r.key === timeRange) ?? RANGE_OPTIONS[3];
    const now = Date.now();
    const scoped = filterEventsByTimeRange(allEvents, timeRange);

    let startMs: number;
    let endMs = now;
    if (opt.ms !== null) {
      startMs = now - opt.ms;
    } else if (scoped.length > 0) {
      const timestamps = scoped.map((e) => Date.parse(e.timestamp)).filter(Number.isFinite);
      const minTs = Math.min(...timestamps);
      const maxTs = Math.max(...timestamps);
      startMs = minTs === maxTs ? minTs - 60_000 : minTs;
      endMs = maxTs + 1000;
    } else {
      startMs = now - 15 * 60 * 1000;
    }

    const span = Math.max(1000, endMs - startMs);
    const step = span / opt.buckets;

    const list: BucketPoint[] = Array.from({ length: opt.buckets }, (_, idx) => {
      const bStart = startMs + idx * step;
      const bEnd = bStart + step;
      const d = new Date(bStart);
      const label =
        timeRange === "24h" || (timeRange === "all" && span > 6 * 3600_000)
          ? d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })
          : d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      return { startMs: bStart, endMs: bEnd, label, normal: 0, alert: 0, blocked: 0, total: 0 };
    });

    const classCounts = new Map<string, number>();
    let alertSum = 0;

    for (const ev of scoped) {
      const ts = Date.parse(ev.timestamp);
      if (!Number.isFinite(ts)) continue;
      let idx = Math.floor((ts - startMs) / step);
      if (idx < 0) idx = 0;
      if (idx >= list.length) idx = list.length - 1;
      const bucket = list[idx];
      if (BLOCKED_DECISIONS.has(ev.decision)) {
        bucket.blocked += 1;
      } else if (ev.predicted_class !== "NORMAL" || ev.decision === "ALERT") {
        bucket.alert += 1;
      } else {
        bucket.normal += 1;
      }
      bucket.total += 1;

      if (ev.predicted_class !== "NORMAL") {
        alertSum += 1;
        classCounts.set(ev.predicted_class, (classCounts.get(ev.predicted_class) ?? 0) + 1);
      }
    }

    const peak = Math.max(4, ...list.map((b) => b.total));
    const breakdown = Array.from(classCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    return {
      buckets: list,
      maxTotal: peak,
      attackBreakdown: breakdown,
      totalAlertsInWindow: alertSum,
    };
  }, [allEvents, timeRange]);

  const hovered = hoveredIdx !== null ? buckets[hoveredIdx] : null;
  const chartW = 640;
  const chartH = 128;
  const padY = 8;
  const usableH = chartH - padY * 2;
  const slotW = chartW / buckets.length;
  const barW = Math.max(8, Math.min(22, slotW * 0.62));

  return (
    <div className="paper-sheet rounded-2xl overflow-hidden grid grid-cols-1 xl:grid-cols-12">
      {/* Biểu đồ xu hướng thời gian thực (8 cols) */}
      <div className="xl:col-span-8 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock size={16} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
            <div>
              <h2 className="text-xs font-bold uppercase tracking-[0.06em] text-[var(--text-primary)]">
                Nhịp lưu lượng &amp; Sự cố API theo thời gian
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Chú thích màu */}
            <div className="hidden sm:flex items-center gap-3 text-[11px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-[var(--accent-brand)] opacity-65" />
                Bình thường
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-[var(--status-warn)]" />
                Cảnh báo
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-[var(--status-danger)]" />
                Đã chặn
              </span>
            </div>

            {/* Bộ chọn khung thời gian */}
            <div
              role="group"
              aria-label="Khung thời gian biểu đồ"
              className="inline-flex rounded-lg bg-[var(--bg-subtle)] p-0.5 border border-[var(--border-default)]"
            >
              {RANGE_OPTIONS.map((r) => {
                const active = timeRange === r.key;
                return (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => onTimeRangeChange(r.key)}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      active
                        ? "bg-[var(--bg-surface)] text-[var(--accent-brand-text)] border border-[var(--border-default)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {r.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* SVG Stacked Bars */}
        <div className="relative">
          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="w-full h-[132px] overflow-visible"
            role="img"
            aria-label="Biểu đồ lưu lượng và tấn công theo thời gian"
          >
            {/* 3 đường lưới ngang mờ */}
            {[0.25, 0.5, 0.75, 1].map((ratio) => {
              const y = padY + usableH * (1 - ratio);
              return (
                <line
                  key={ratio}
                  x1={0}
                  x2={chartW}
                  y1={y}
                  y2={y}
                  stroke="var(--border-default)"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
              );
            })}

            {buckets.map((b, idx) => {
              const cx = idx * slotW + slotW / 2;
              const x = cx - barW / 2;
              const hNormal = (b.normal / maxTotal) * usableH;
              const hAlert = (b.alert / maxTotal) * usableH;
              const hBlocked = (b.blocked / maxTotal) * usableH;

              const yNormal = padY + usableH - hNormal;
              const yAlert = yNormal - hAlert;
              const yBlocked = yAlert - hBlocked;
              const isHover = hoveredIdx === idx;

              return (
                <g
                  key={idx}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="cursor-pointer"
                >
                  <rect
                    x={idx * slotW}
                    y={0}
                    width={slotW}
                    height={chartH}
                    fill={isHover ? "var(--bg-subtle)" : "transparent"}
                    opacity={isHover ? 0.55 : 0}
                    rx={4}
                  />
                  {b.normal > 0 && (
                    <rect
                      x={x}
                      y={yNormal}
                      width={barW}
                      height={Math.max(2, hNormal)}
                      fill="var(--accent-brand)"
                      opacity={0.62}
                      rx={2}
                    />
                  )}
                  {b.alert > 0 && (
                    <rect
                      x={x}
                      y={yAlert}
                      width={barW}
                      height={Math.max(2, hAlert)}
                      fill="var(--status-warn)"
                      rx={2}
                    />
                  )}
                  {b.blocked > 0 && (
                    <rect
                      x={x}
                      y={yBlocked}
                      width={barW}
                      height={Math.max(2, hBlocked)}
                      fill="var(--status-danger)"
                      rx={2}
                    />
                  )}
                </g>
              );
            })}
          </svg>

          {/* Thanh thông số dưới biểu đồ + Tooltip trực tiếp */}
          <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
            <span>{buckets[0]?.label}</span>
            <span className="text-[var(--text-secondary)]">
              {hovered ? (
                <>
                  <strong className="text-[var(--text-primary)]">{hovered.label}</strong> · Bình thường:{" "}
                  {hovered.normal} · Cảnh báo:{" "}
                  <span style={{ color: "var(--status-warn)" }}>{hovered.alert}</span> · Chặn:{" "}
                  <span style={{ color: "var(--status-danger)" }}>{hovered.blocked}</span>
                </>
              ) : (
                "Rê chuột vào từng cột để xem chi tiết mốc thời gian"
              )}
            </span>
            <span>{buckets[buckets.length - 1]?.label}</span>
          </div>
        </div>
      </div>

      {/* Phân bố lớp tấn công trong khung thời gian (4 cols rail-tint) */}
      <div className="xl:col-span-4 rail-tint border-t xl:border-t-0 xl:border-l border-[var(--border-default)] p-5 flex flex-col justify-between space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ChartBar size={16} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
            <h2 className="text-xs font-bold uppercase tracking-[0.06em] text-[var(--text-primary)]">
              Phân bố tấn công ({RANGE_OPTIONS.find((r) => r.key === timeRange)?.label})
            </h2>
          </div>
          <span className="text-[11px] font-mono font-bold tabular-nums text-[var(--text-secondary)]">
            {totalAlertsInWindow} vụ
          </span>
        </div>

        {attackBreakdown.length === 0 ? (
          <div className="flex-1 flex items-center justify-center py-8 text-xs text-[var(--text-muted)] text-center">
            Không ghi nhận sự cố tấn công nào trong khung thời gian này.
          </div>
        ) : (
          <div className="space-y-2.5">
            {attackBreakdown.map(([cls, count]) => {
              const pct = totalAlertsInWindow > 0 ? (count / totalAlertsInWindow) * 100 : 0;
              const barColor =
                cls === "ANOMALY_ZERO_DAY" || cls === "INSIDER_ABUSE"
                  ? "var(--status-anomaly)"
                  : cls === "BRUTE_FORCE_LOGIN"
                  ? "var(--status-warn)"
                  : "var(--status-danger)";
              return (
                <button
                  key={cls}
                  type="button"
                  onClick={() => onSelectAttackClass?.(cls)}
                  title={`Bấm để lọc riêng các sự kiện ${cls}`}
                  className="w-full text-left group space-y-1 cursor-pointer"
                >
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-brand-text)] truncate">
                      {cls}
                    </span>
                    <span className="text-[var(--text-secondary)] tabular-nums shrink-0">
                      {count} ({pct.toFixed(0)}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-transform duration-300"
                      style={{
                        width: `${Math.max(4, pct)}%`,
                        backgroundColor: barColor,
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
