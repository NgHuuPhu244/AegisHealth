import { useMemo, useState } from "react";
import {
  ChartLineUp,
  CheckCircle,
  Drop,
  Heartbeat,
  Pulse,
  Scales,
  Thermometer,
  WarningCircle,
  Wind,
} from "@phosphor-icons/react";
import {
  computeBmi,
  evaluateBpStatus,
  evaluateHrStatus,
  evaluateSpo2Status,
  evaluateTempStatus,
  parseVitalsToForm,
  type VitalAlertBadge,
} from "../../lib/clinicalData";

export interface VitalHistoryPoint {
  id: string;
  label: string;
  subLabel: string;
  vitalsRaw: string;
}

interface Props {
  vitalsSummary: string;
  historyPoints: VitalHistoryPoint[];
}

function clampPct(n: number): number {
  return Math.max(6, Math.min(96, Math.round(n)));
}

function toneColor(tone: VitalAlertBadge["tone"] | undefined): string {
  if (tone === "danger") return "var(--status-danger)";
  if (tone === "warn") return "var(--status-warn)";
  return "var(--status-safe)";
}

function badgeClass(tone: VitalAlertBadge["tone"] | undefined): string {
  if (tone === "danger") return "badge-danger";
  if (tone === "warn") return "badge-warn";
  return "badge-safe";
}

export function VitalsTelemetryPanel({ vitalsSummary, historyPoints }: Props) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const parsed = useMemo(() => parseVitalsToForm(vitalsSummary), [vitalsSummary]);

  const bpBadge = evaluateBpStatus(parsed.systolic, parsed.diastolic);
  const hrBadge = evaluateHrStatus(parsed.heartRate);
  const spo2Badge = evaluateSpo2Status(parsed.spo2);
  const tempBadge = evaluateTempStatus(parsed.temp);
  const bmiObj = computeBmi(parsed.weightKg, parsed.heightCm);

  const rrNum = Number(parsed.respRate);
  const rrBadge: VitalAlertBadge | null =
    Number.isFinite(rrNum) && rrNum > 0
      ? rrNum > 24 || rrNum < 12
        ? { tone: "warn", label: rrNum > 24 ? "Thở nhanh" : "Thở chậm" }
        : { tone: "normal", label: "Đều" }
      : null;

  const rawBmiMatch = vitalsSummary.match(/BMI[:\s]+([\d.]+)/i);
  const bmiValueStr = bmiObj ? String(bmiObj.value) : rawBmiMatch ? rawBmiMatch[1] : "";
  const bmiNum = Number(bmiValueStr);
  const bmiBadge: VitalAlertBadge | null =
    bmiObj?.badge ??
    (Number.isFinite(bmiNum) && bmiNum > 0
      ? bmiNum >= 25
        ? { tone: "danger", label: "Béo phì" }
        : bmiNum >= 23
        ? { tone: "warn", label: "Thừa cân" }
        : bmiNum < 18.5
        ? { tone: "warn", label: "Thiếu cân" }
        : { tone: "normal", label: "Bình thường" }
      : null);

  const secondaryVitals = [
    {
      key: "hr",
      label: "Nhịp tim",
      value: parsed.heartRate || "—",
      unit: "l/p",
      ref: "60–100",
      badge: hrBadge,
      Icon: Pulse,
    },
    {
      key: "spo2",
      label: "SpO₂",
      value: parsed.spo2 ? `${parsed.spo2}%` : "—",
      unit: "",
      ref: "≥ 95%",
      badge: spo2Badge,
      Icon: Drop,
    },
    {
      key: "temp",
      label: "Thân nhiệt",
      value: parsed.temp || "—",
      unit: "°C",
      ref: "36.2–37.4",
      badge: tempBadge,
      Icon: Thermometer,
    },
    {
      key: "rr",
      label: "Nhịp thở",
      value: parsed.respRate || "—",
      unit: "l/p",
      ref: "12–20",
      badge: rrBadge,
      Icon: Wind,
    },
    {
      key: "bmi",
      label: "BMI",
      value: bmiValueStr || "—",
      unit: "kg/m²",
      ref: parsed.weightKg && parsed.heightCm ? `${parsed.weightKg}kg · ${parsed.heightCm}cm` : "18.5–22.9",
      customSub: parsed.weightKg && parsed.heightCm ? `${parsed.weightKg} kg · ${parsed.heightCm} cm` : undefined,
      badge: bmiBadge,
      Icon: Scales,
    },
  ];

  const allBadges = [bpBadge, hrBadge, spo2Badge, tempBadge, rrBadge, bmiBadge].filter(
    (b): b is VitalAlertBadge => b !== null
  );
  const abnormalCount = allBadges.filter((b) => b.tone !== "normal").length;
  const measuredCount = [
    parsed.systolic && parsed.diastolic,
    parsed.heartRate,
    parsed.spo2,
    parsed.temp,
    parsed.respRate,
    bmiValueStr,
  ].filter(Boolean).length;

  // Chuỗi điểm đo cho biểu đồ SVG xu hướng
  const chartSeries = useMemo(() => {
    const pts = historyPoints
      .map((hp) => {
        const f = parseVitalsToForm(hp.vitalsRaw);
        const sys = Number(f.systolic);
        const dia = Number(f.diastolic);
        const hr = Number(f.heartRate);
        if (!Number.isFinite(sys) || sys <= 0) return null;
        return {
          id: hp.id,
          label: hp.label,
          subLabel: hp.subLabel,
          sys,
          dia: Number.isFinite(dia) && dia > 0 ? dia : null,
          hr: Number.isFinite(hr) && hr > 0 ? hr : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    return pts.slice(-8);
  }, [historyPoints]);

  const currentSys = Number(parsed.systolic);
  const currentDia = Number(parsed.diastolic);
  const hasCurrentBp = Number.isFinite(currentSys) && currentSys > 0 && Number.isFinite(currentDia) && currentDia > 0;
  const bpScaleMarkerPct = hasCurrentBp ? clampPct(((currentSys - 90) / 80) * 100) : 35;

  const svgW = 640;
  const svgH = 144;
  const padL = 34;
  const padR = 22;
  const padT = 22;
  const padB = 26;
  const minVal = 45;
  const maxVal = 175;
  const xFor = (idx: number, total: number) =>
    total <= 1 ? padL + (svgW - padL - padR) / 2 : padL + (idx / (total - 1)) * (svgW - padL - padR);
  const yFor = (val: number) => {
    const clamped = Math.max(minVal, Math.min(maxVal, val));
    return padT + ((maxVal - clamped) / (maxVal - minVal)) * (svgH - padT - padB);
  };

  const sysAreaPath = useMemo(() => {
    if (chartSeries.length < 2) return "";
    const topLine = chartSeries
      .map((pt, i) => `${i === 0 ? "M" : "L"}${xFor(i, chartSeries.length)},${yFor(pt.sys)}`)
      .join(" ");
    const lastX = xFor(chartSeries.length - 1, chartSeries.length);
    const firstX = xFor(0, chartSeries.length);
    const baseY = svgH - padB;
    return `${topLine} L${lastX},${baseY} L${firstX},${baseY} Z`;
  }, [chartSeries]);

  return (
    <section className="space-y-5">
      {/* Đầu mục gọn không lặp eyebrow thừa */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Heartbeat size={18} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
          <h3 className="text-sm font-bold text-[var(--text-primary)] heading-tight">
            Dấu hiệu sinh tồn &amp; Theo dõi huyết động
          </h3>
        </div>
        <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
          {measuredCount}/6 chỉ số đã ghi nhận
        </span>
      </div>

      {/* BỐ CỤC BẤT ĐỐI XỨNG LIỀN KHỐI (KHÔNG HỘP LỒNG HỘP): Trái 5/12 Huyết áp tiêu điểm | Phải 7/12 Ma trận hairline 5 chỉ số */}
      <div className="rounded-xl border border-[var(--border-default)] overflow-hidden bg-[var(--bg-surface)]">
        <div className="grid grid-cols-1 xl:grid-cols-12">
          {/* CỘT TIÊU ĐIỂM: HUYẾT ÁP + THANG ESC/WHO */}
          <div className="xl:col-span-5 p-4 sm:p-5 flex flex-col justify-between gap-4 border-b xl:border-b-0 xl:border-r border-[var(--border-default)] bg-[var(--bg-rail-tint)]/75">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                <Heartbeat
                  size={15}
                  weight="fill"
                  style={{ color: hasCurrentBp ? toneColor(bpBadge?.tone) : "var(--text-muted)" }}
                  aria-hidden="true"
                />
                Huyết áp động mạch
              </span>
              {bpBadge && (
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${badgeClass(bpBadge.tone)}`}>
                  {bpBadge.label}
                </span>
              )}
            </div>

            <div className="flex items-baseline gap-2 font-mono">
              <span className="text-3xl sm:text-4xl font-bold text-[var(--text-primary)] tabular-nums tracking-tight leading-none">
                {hasCurrentBp ? `${parsed.systolic}/${parsed.diastolic}` : "—"}
              </span>
              {hasCurrentBp && <span className="text-xs font-medium text-[var(--text-muted)]">mmHg</span>}
            </div>

            {/* Thang phân loại ESC/WHO trực tiếp ngay dưới số đo Huyết áp */}
            <div className="space-y-1.5">
              <div className="relative pt-1">
                <div className="grid grid-cols-4 h-1.5 rounded-full overflow-hidden gap-0.5">
                  <div style={{ backgroundColor: "var(--status-safe)" }} className="opacity-70" />
                  <div style={{ backgroundColor: "var(--accent-brand)" }} className="opacity-70" />
                  <div style={{ backgroundColor: "var(--status-warn)" }} className="opacity-85" />
                  <div style={{ backgroundColor: "var(--status-danger)" }} className="opacity-85" />
                </div>
                {hasCurrentBp && (
                  <div
                    className="absolute top-0 -translate-x-1/2 h-3.5 w-3.5 rounded-full border-2 border-[var(--bg-surface)] shadow-xs transition-all duration-300"
                    style={{
                      left: `${bpScaleMarkerPct}%`,
                      backgroundColor: toneColor(bpBadge?.tone),
                    }}
                  />
                )}
              </div>
              <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] font-mono">
                <span>&lt;120 Tối ưu</span>
                <span>130 Tiền HA</span>
                <span>≥140 Tăng HA</span>
              </div>
            </div>
          </div>

          {/* MA TRẬN HAIRLINE 5 CHỈ SỐ + Ô TỔNG HỢP TRẠNG THÁI (0 HỘP LỒNG HỘP) */}
          <div className="xl:col-span-7 grid grid-cols-2 sm:grid-cols-3 divide-x divide-y divide-[var(--border-default)]">
            {secondaryVitals.map((v) => {
              const hasVal = v.value !== "—";
              const IconComp = v.Icon;
              const accent = toneColor(v.badge?.tone);
              return (
                <div key={v.key} className="p-3.5 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-medium text-[var(--text-muted)] inline-flex items-center gap-1 truncate">
                      <IconComp
                        size={13}
                        weight="duotone"
                        style={{ color: hasVal ? accent : "var(--text-muted)" }}
                        aria-hidden="true"
                      />
                      {v.label}
                    </span>
                    {v.badge && v.badge.tone !== "normal" && (
                      <span className={`shrink-0 text-[9px] font-semibold px-1.5 py-0.5 rounded ${badgeClass(v.badge.tone)}`}>
                        {v.badge.label}
                      </span>
                    )}
                  </div>
                  <div>
                    <div className="flex items-baseline gap-1 font-mono">
                      <span className="text-lg font-bold text-[var(--text-primary)] tabular-nums leading-tight">
                        {v.value}
                      </span>
                      {hasVal && v.unit && <span className="text-[11px] text-[var(--text-muted)]">{v.unit}</span>}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] mt-0.5 truncate">
                      {"customSub" in v && v.customSub
                        ? v.customSub
                        : v.badge?.tone === "normal"
                        ? `${v.badge.label === "Bình thường" ? "Ổn định" : v.badge.label} · ${v.ref}`
                        : `Chuẩn ${v.ref}`}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Ô thứ 6: Tóm tắt trạng thái sinh tồn */}
            <div className="p-3.5 flex flex-col justify-between gap-2 bg-[var(--bg-rail-tint)]/50">
              <span className="text-[11px] font-medium text-[var(--text-muted)]">Đánh giá nhanh</span>
              <div className="space-y-1">
                <div
                  className="inline-flex items-center gap-1.5 text-xs font-bold"
                  style={{ color: abnormalCount > 0 ? "var(--status-warn)" : "var(--status-safe)" }}
                >
                  {abnormalCount > 0 ? (
                    <WarningCircle size={15} weight="fill" aria-hidden="true" />
                  ) : (
                    <CheckCircle size={15} weight="fill" aria-hidden="true" />
                  )}
                  {abnormalCount > 0 ? `${abnormalCount} chỉ số cần lưu ý` : "Sinh tồn ổn định"}
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {abnormalCount > 0 ? "Theo dõi sát huyết áp / BMI" : "Các thông số trong giới hạn"}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* DẢI BIỂU ĐỒ XU HƯỚNG SVG LIỀN KHỐI PHÍA DƯỚI (NẾU CÓ >= 2 LẦN ĐO) */}
        {chartSeries.length >= 2 && (
          <div className="border-t border-[var(--border-default)] px-4 sm:px-5 py-3.5 bg-[var(--bg-surface)] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                <ChartLineUp size={14} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                Diễn tiến Huyết áp &amp; Nhịp tim ({chartSeries.length} mốc đo)
              </div>
              <div className="flex items-center gap-3 text-[10px] text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[var(--accent-brand)]" /> Tâm thu
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3 bg-slate-400" /> Tâm trương
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--status-warn)" }} /> Nhịp tim
                </span>
              </div>
            </div>

            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="w-full h-[138px] min-w-[360px] select-none"
                role="img"
                aria-label="Biểu đồ diễn tiến huyết áp và nhịp tim theo các đợt khám"
              >
                <defs>
                  <linearGradient id="sys-area-grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent-brand)" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="var(--accent-brand)" stopOpacity="0.01" />
                  </linearGradient>
                </defs>

                {[60, 100, 140].map((v) => (
                  <g key={v}>
                    <line
                      x1={padL}
                      x2={svgW - padR}
                      y1={yFor(v)}
                      y2={yFor(v)}
                      stroke="var(--border-default)"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={padL - 7}
                      y={yFor(v) + 3}
                      textAnchor="end"
                      fontSize="9.5"
                      fill="var(--text-muted)"
                      fontFamily="var(--font-mono)"
                    >
                      {v}
                    </text>
                  </g>
                ))}

                {sysAreaPath && <path d={sysAreaPath} fill="url(#sys-area-grad)" />}

                <polyline
                  fill="none"
                  stroke="var(--accent-brand)"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={chartSeries.map((pt, i) => `${xFor(i, chartSeries.length)},${yFor(pt.sys)}`).join(" ")}
                />

                {chartSeries.every((pt) => pt.dia !== null) && (
                  <polyline
                    fill="none"
                    stroke="#94a3b8"
                    strokeWidth="1.6"
                    strokeDasharray="4 3"
                    strokeLinecap="round"
                    points={chartSeries.map((pt, i) => `${xFor(i, chartSeries.length)},${yFor(pt.dia!)}`).join(" ")}
                  />
                )}

                {chartSeries.every((pt) => pt.hr !== null) && (
                  <polyline
                    fill="none"
                    stroke="var(--status-warn)"
                    strokeWidth="1.5"
                    strokeOpacity="0.85"
                    points={chartSeries.map((pt, i) => `${xFor(i, chartSeries.length)},${yFor(pt.hr!)}`).join(" ")}
                  />
                )}

                {chartSeries.map((pt, i) => {
                  const cx = xFor(i, chartSeries.length);
                  const cySys = yFor(pt.sys);
                  const active = hoveredIdx === i;
                  return (
                    <g
                      key={pt.id}
                      onMouseEnter={() => setHoveredIdx(i)}
                      onMouseLeave={() => setHoveredIdx(null)}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={cx}
                        cy={cySys}
                        r={active ? 5.5 : 3.8}
                        fill={pt.sys >= 140 ? "var(--status-danger)" : "var(--accent-brand)"}
                        stroke="var(--bg-surface)"
                        strokeWidth="2"
                      />
                      <text
                        x={cx}
                        y={cySys - 9}
                        textAnchor="middle"
                        fontSize="9.5"
                        fontWeight="700"
                        fill={pt.sys >= 140 ? "var(--status-danger)" : "var(--text-primary)"}
                        fontFamily="var(--font-mono)"
                      >
                        {pt.sys}/{pt.dia ?? "–"}
                      </text>
                      {pt.hr !== null && <circle cx={cx} cy={yFor(pt.hr)} r={2.8} fill="var(--status-warn)" />}
                      <text
                        x={cx}
                        y={svgH - 7}
                        textAnchor="middle"
                        fontSize="9.5"
                        fill={active ? "var(--text-primary)" : "var(--text-muted)"}
                        fontWeight={active ? "600" : "400"}
                      >
                        {pt.label}
                      </text>
                    </g>
                  );
                })}
              </svg>

              {hoveredIdx !== null && chartSeries[hoveredIdx] && (
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1.5 border-t border-[var(--border-default)]">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {chartSeries[hoveredIdx].label} · {chartSeries[hoveredIdx].subLabel}
                  </span>
                  <span className="font-mono text-[var(--text-secondary)]">
                    HA {chartSeries[hoveredIdx].sys}/{chartSeries[hoveredIdx].dia ?? "–"} mmHg
                    {chartSeries[hoveredIdx].hr !== null ? ` · Mạch ${chartSeries[hoveredIdx].hr} l/p` : ""}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
