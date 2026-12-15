import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowClockwise,
  ChartBar,
  CheckCircle,
  Eye,
  X,
} from "@phosphor-icons/react";
import {
  fetchAblationStudy,
  fetchBenchmark,
  fetchFeedbackSummary,
  fetchGatewayAnalytics,
  fetchMlMetrics,
  getMlChartUrl,
  reloadMlModelApi,
} from "../../lib/api";
import type {
  AblationStudyResponse,
  BenchmarkResponse,
  FeedbackSummary,
  MlMetricsResponse,
  SocAnalytics,
  SocAuthHeaders,
} from "../../types";
import { useToast } from "../ui/ToastProvider";

const CHART_TITLES: Record<string, string> = {
  "confusion_matrix.png": "Ma trận nhầm lẫn 5 lớp (Group Split)",
  "roc_curves.png": "Đường cong ROC đa lớp (One-vs-Rest)",
  "feature_importance.png": "Top đặc trưng hành vi quan trọng nhất",
  "model_comparison.png": "So sánh Random Forest vs HGB vs Logistic",
  "ablation_study.png": "Ablation Study (Static vs Window vs Hybrid)",
  "latency_benchmark.png": "Benchmark độ trễ P50 / P95 / P99",
};

interface Props {
  gatewayUrl: string;
  socAuth: SocAuthHeaders;
  onModelReloaded?: () => void;
}

export default function MlAnalyticsTab({ gatewayUrl, socAuth, onModelReloaded }: Props) {
  const { pushToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState<SocAnalytics | null>(null);
  const [metrics, setMetrics] = useState<MlMetricsResponse | null>(null);
  const [ablation, setAblation] = useState<AblationStudyResponse | null>(null);
  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null);
  const [feedback, setFeedback] = useState<FeedbackSummary | null>(null);
  const [reloadingModel, setReloadingModel] = useState(false);
  const [zoomChart, setZoomChart] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [an, met, abl, bench, fb] = await Promise.all([
        fetchGatewayAnalytics(gatewayUrl, 500, socAuth),
        fetchMlMetrics(gatewayUrl, socAuth),
        fetchAblationStudy(gatewayUrl, socAuth),
        fetchBenchmark(gatewayUrl, socAuth),
        fetchFeedbackSummary(gatewayUrl, socAuth),
      ]);
      setAnalytics(an);
      setMetrics(met);
      setAblation(abl);
      setBenchmark(bench);
      setFeedback(fb);
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Không tải được dữ liệu phân tích ML",
        description: err instanceof Error ? err.message : "Lỗi kết nối Gateway.",
      });
    } finally {
      setLoading(false);
    }
  }, [gatewayUrl, socAuth, pushToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!zoomChart) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setZoomChart(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomChart]);

  async function handleReloadModel() {
    setReloadingModel(true);
    try {
      const res = await reloadMlModelApi(gatewayUrl, socAuth);
      pushToast({
        tone: res.reloaded ? "success" : "warning",
        title: res.reloaded ? "Đã hot-reload mô hình ML vào RAM" : "Không tìm thấy gói model .joblib",
        description: `Engine hiện tại: ${res.model_engine}`,
      });
      onModelReloaded?.();
      void loadAll();
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Không thể nạp lại mô hình ML",
        description: err instanceof Error ? err.message : "Cần quyền quản trị SOC.",
      });
    } finally {
      setReloadingModel(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="surface-card rounded-xl p-4 h-24 animate-pulse" />
          ))}
        </div>
        <div className="surface-card rounded-xl p-6 h-56 animate-pulse" />
      </div>
    );
  }

  const rfCv = metrics?.cross_validation_5fold?.models?.["Random Forest"];
  const allowSuite = benchmark?.gateway_normal_allow;
  const pureMlSuite = benchmark?.pure_ml_inference;
  const charts = metrics?.available_charts ?? [];

  return (
    <div className="space-y-5">
      {/* Thanh tiêu đề + Reload Model */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ChartBar size={18} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Hiệu năng Mô hình ML Ensemble, Ablation Study &amp; Phân tích SOC
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <ArrowClockwise size={13} aria-hidden="true" />
            Làm mới
          </button>
          <button
            type="button"
            disabled={reloadingModel}
            onClick={() => void handleReloadModel()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50"
          >
            <CheckCircle size={14} weight="bold" aria-hidden="true" />
            {reloadingModel ? "Đang nạp lại…" : "Hot-Reload Model ML"}
          </button>
        </div>
      </div>

      {/* 4 Thẻ chỉ số thực nghiệm cốt lõi */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="surface-card rounded-xl p-4">
          <div className="text-xs text-[var(--text-muted)]">Random Forest (5-Fold CV)</div>
          <div className="text-xl font-bold font-mono text-[var(--text-primary)] mt-1 tabular-nums">
            {rfCv
              ? `${(rfCv.macro_f1_mean * 100).toFixed(2)}%`
              : metrics?.primary_model
              ? `${(metrics.primary_model.macro_f1 * 100).toFixed(2)}%`
              : "—"}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1 font-mono tabular-nums">
            {rfCv ? `± ${(rfCv.macro_f1_std * 100).toFixed(2)}% Macro-F1` : "GroupShuffleSplit"}
          </div>
        </div>

        <div className="surface-card rounded-xl p-4">
          <div className="text-xs text-[var(--text-muted)]">Zero-Day Unseen (IForest)</div>
          <div className="text-xl font-bold font-mono text-[var(--text-primary)] mt-1 tabular-nums">
            {metrics?.zero_day_evaluation ? metrics.zero_day_evaluation.roc_auc.toFixed(4) : "—"}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1 font-mono tabular-nums">
            {metrics?.zero_day_evaluation
              ? `ROC-AUC · DR ${(metrics.zero_day_evaluation.detection_rate * 100).toFixed(2)}%`
              : "Chưa có dữ liệu"}
          </div>
        </div>

        <div className="surface-card rounded-xl p-4">
          <div className="text-xs text-[var(--text-muted)]">Ablation Gain (Insider F1)</div>
          <div
            className="text-xl font-bold font-mono mt-1 tabular-nums"
            style={{ color: "var(--status-safe)" }}
          >
            {typeof ablation?.insider_f1_gain_over_static === "number"
              ? `+${(ablation.insider_f1_gain_over_static * 100).toFixed(2)}%`
              : "—"}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1">
            Full 18 features vs chỉ ngữ cảnh tĩnh
          </div>
        </div>

        <div className="surface-card rounded-xl p-4">
          <div className="text-xs text-[var(--text-muted)]">Độ trễ AI Gateway (P50)</div>
          <div className="text-xl font-bold font-mono text-[var(--text-primary)] mt-1 tabular-nums">
            {allowSuite ? `${allowSuite.p50_ms} ms` : "—"}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1 font-mono tabular-nums">
            {pureMlSuite ? `Pure ML: ${pureMlSuite.p50_ms} ms` : "Chưa chạy benchmark"}
          </div>
        </div>
      </div>

      {/* Top IP tấn công & Top Endpoint + Human-in-the-Loop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 surface-card rounded-xl p-4 space-y-3">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            Top địa chỉ IP phát sinh cảnh báo ({analytics?.analyzed_events ?? 0} sự kiện gần nhất)
          </h3>
          {analytics && analytics.top_attacking_ips.length > 0 ? (
            <div className="space-y-1.5">
              {analytics.top_attacking_ips.slice(0, 6).map((item) => (
                <div
                  key={item.client_ip}
                  className="flex items-center justify-between rounded-lg surface-subtle px-3 py-2 text-xs font-mono"
                >
                  <span className="text-[var(--text-primary)]">{item.client_ip}</span>
                  <span className="font-bold tabular-nums" style={{ color: "var(--status-danger)" }}>
                    {item.alert_count} cảnh báo
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-[var(--text-muted)] py-4">Chưa có cảnh báo nào được ghi nhận.</div>
          )}

          {feedback && (
            <div className="border-t border-[var(--border-default)] pt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="surface-subtle rounded-lg p-2">
                <div className="text-[10px] text-[var(--text-muted)]">Đã gán nhãn</div>
                <div className="font-mono font-bold text-sm tabular-nums">{feedback.total_labeled}</div>
              </div>
              <div className="surface-subtle rounded-lg p-2">
                <div className="text-[10px] text-[var(--text-muted)]">True Positive</div>
                <div className="font-mono font-bold text-sm tabular-nums" style={{ color: "var(--status-danger)" }}>
                  {feedback.confirmed_attacks}
                </div>
              </div>
              <div className="surface-subtle rounded-lg p-2">
                <div className="text-[10px] text-[var(--text-muted)]">False Positive</div>
                <div className="font-mono font-bold text-sm tabular-nums" style={{ color: "var(--status-safe)" }}>
                  {feedback.marked_false_positives}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 surface-card rounded-xl p-4 space-y-3">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            Top Endpoint bị nhắm tấn công &amp; Kết quả Ablation Study (5-Fold GroupKFold)
          </h3>

          {analytics && analytics.top_targeted_endpoints.length > 0 && (
            <div className="space-y-1.5">
              {analytics.top_targeted_endpoints.slice(0, 4).map((item) => (
                <div
                  key={item.endpoint}
                  className="flex items-center justify-between gap-2 rounded-lg surface-subtle px-3 py-1.5 text-xs font-mono"
                >
                  <span className="truncate text-[var(--text-primary)]">{item.endpoint}</span>
                  <span className="shrink-0 font-bold tabular-nums" style={{ color: "var(--status-warn)" }}>
                    {item.alert_count}
                  </span>
                </div>
              ))}
            </div>
          )}

          {ablation?.available && ablation.variants && (
            <div className="overflow-x-auto pt-2 border-t border-[var(--border-default)]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)]">
                  <tr>
                    <th className="py-1.5 pr-3">Bộ đặc trưng</th>
                    <th className="py-1.5 px-2 text-right">Macro-F1</th>
                    <th className="py-1.5 px-2 text-right">Insider F1</th>
                    <th className="py-1.5 pl-2 text-right">Normal Recall</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)] font-mono tabular-nums">
                  {ablation.variants.map((v) => {
                    const insiderF1 = v.per_class_f1?.INSIDER_ABUSE ?? 0;
                    const cleanLabel = v.short_label.replace(/\n/g, " ");
                    return (
                      <tr key={v.variant}>
                        <td className="py-2 pr-3 font-sans font-medium text-[var(--text-primary)]">{cleanLabel}</td>
                        <td className="py-2 px-2 text-right">{(v.macro_f1_mean * 100).toFixed(2)}%</td>
                        <td className="py-2 px-2 text-right font-bold">{(insiderF1 * 100).toFixed(2)}%</td>
                        <td className="py-2 pl-2 text-right">{(v.normal_recall_mean * 100).toFixed(2)}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Bộ sưu tập Biểu đồ Thực nghiệm PNG từ AI Gateway */}
      {charts.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            Biểu đồ thực nghiệm sinh tự động từ pipeline ML (`ml/reports/`)
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {charts.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setZoomChart(name)}
                className="group text-left surface-card rounded-xl overflow-hidden hover:border-[var(--accent-brand)] transition-colors cursor-pointer"
              >
                <div className="px-3.5 py-2.5 border-b border-[var(--border-default)] flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {CHART_TITLES[name] || name}
                  </span>
                  <Eye size={14} className="text-[var(--text-muted)] group-hover:text-[var(--accent-brand)] shrink-0" aria-hidden="true" />
                </div>
                <div className="bg-white p-2 aspect-[16/10] flex items-center justify-center">
                  <img
                    src={getMlChartUrl(gatewayUrl, name, socAuth)}
                    alt={CHART_TITLES[name] || name}
                    width={640}
                    height={400}
                    loading="lazy"
                    className="w-full h-full object-contain"
                  />
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Lightbox phóng to biểu đồ */}
      <AnimatePresence>
        {zoomChart && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setZoomChart(null)}
              className="absolute inset-0 bg-slate-950/75 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="relative z-10 w-full max-w-4xl surface-card rounded-xl overflow-hidden"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between">
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  {CHART_TITLES[zoomChart] || zoomChart}
                </span>
                <button
                  type="button"
                  onClick={() => setZoomChart(null)}
                  aria-label="Đóng xem ảnh"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={16} weight="bold" aria-hidden="true" />
                </button>
              </div>
              <div className="bg-white p-4">
                <img
                  src={getMlChartUrl(gatewayUrl, zoomChart, socAuth)}
                  alt={CHART_TITLES[zoomChart] || zoomChart}
                  className="w-full max-h-[75dvh] object-contain mx-auto"
                />
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
