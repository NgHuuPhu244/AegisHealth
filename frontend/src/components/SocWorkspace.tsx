import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowClockwise,
  ChartBar,
  CheckCircle,
  ClipboardText,
  Fingerprint,
  Key,
  Lock,
  Pulse,
  ShieldCheck,
  Users,
  WarningOctagon,
  X,
} from "@phosphor-icons/react";
import {
  blockIpApi,
  fetchActiveSessions,
  fetchBlockedIps,
  fetchGatewayEvents,
  fetchGatewayHealth,
  fetchGatewayPolicy,
  fetchGatewayStats,
  fetchRevokedTokens,
  loadSocAdminKey,
  restoreTokenApi,
  revokeTokenApi,
  saveSocAdminKey,
  submitEventFeedbackApi,
  toWebSocketUrl,
  unblockIpApi,
  updateGatewayPolicy,
  verifyAuditChainApi,
} from "../lib/api";
import type {
  ActiveSessionsResponse,
  AuditVerifyResult,
  BlockedIpItem,
  EventFilterParams,
  GatewayHealth,
  GatewayPolicy,
  RevokedTokenItem,
  SecurityEvent,
  SocAuthHeaders,
  SocStats,
} from "../types";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { useToast } from "./ui/ToastProvider";
import { ActiveSessionsTab } from "./soc/ActiveSessionsTab";
import { LiveFeedTab } from "./soc/LiveFeedTab";

const MlAnalyticsTab = lazy(() => import("./soc/MlAnalyticsTab"));
const ReportsAuditTab = lazy(() => import("./soc/ReportsAuditTab"));

export type SocSubTab = "live" | "sessions" | "analytics" | "reports";

interface Props {
  gatewayUrl: string;
  activeTab: SocSubTab;
  onTabChange: (tab: SocSubTab) => void;
  adminBearerToken?: string | null;
}

type PendingConfirm =
  | { kind: "revoke_jwt"; ev: SecurityEvent }
  | { kind: "block_ip"; ev: SecurityEvent }
  | { kind: "unblock_ip"; ip: string }
  | { kind: "restore_token"; jti: string };

export function SocWorkspace({ gatewayUrl, activeTab, onTabChange, adminBearerToken }: Props) {
  const { pushToast } = useToast();

  const [health, setHealth] = useState<GatewayHealth | null>(null);
  const [policy, setPolicy] = useState<GatewayPolicy | null>(null);
  const [stats, setStats] = useState<SocStats | null>(null);
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<SecurityEvent | null>(null);
  const [filters, setFilters] = useState<EventFilterParams>({ limit: 100 });
  const [loadingEvents, setLoadingEvents] = useState(true);

  const [revokedTokens, setRevokedTokens] = useState<RevokedTokenItem[]>([]);
  const [blockedIps, setBlockedIps] = useState<BlockedIpItem[]>([]);
  const [activeSessions, setActiveSessions] = useState<ActiveSessionsResponse | null>(null);
  const [auditStatus, setAuditStatus] = useState<AuditVerifyResult | null>(null);
  const [verifyingAudit, setVerifyingAudit] = useState(false);

  const [wsConnected, setWsConnected] = useState(false);
  const [streamPaused, setStreamPaused] = useState(false);
  const [pausedBuffer, setPausedBuffer] = useState<SecurityEvent[]>([]);
  const [freshEventIds, setFreshEventIds] = useState<Set<number>>(() => new Set());
  const [loadError, setLoadError] = useState<string | null>(null);

  // SOC Admin Key popover (khi bật SOC_AUTH_REQUIRED=true)
  const [socAdminKey, setSocAdminKey] = useState<string>(() => loadSocAdminKey());
  const [adminKeyPopover, setAdminKeyPopover] = useState(false);
  const [draftAdminKey, setDraftAdminKey] = useState(socAdminKey);

  // Hộp xác nhận thao tác nhạy cảm
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const statsThrottleRef = useRef<number | null>(null);
  const streamPausedRef = useRef(streamPaused);
  const filtersRef = useRef(filters);

  useEffect(() => {
    streamPausedRef.current = streamPaused;
  }, [streamPaused]);

  useEffect(() => {
    filtersRef.current = filters;
  }, [filters]);

  const socAuth: SocAuthHeaders = useMemo(
    () => ({
      adminKey: socAdminKey || undefined,
      bearerToken: adminBearerToken || undefined,
    }),
    [socAdminKey, adminBearerToken]
  );

  const scheduleStatsRefresh = useCallback(() => {
    if (statsThrottleRef.current !== null) return;
    statsThrottleRef.current = window.setTimeout(() => {
      statsThrottleRef.current = null;
      fetchGatewayStats(gatewayUrl).then(setStats).catch(() => {});
      fetchActiveSessions(gatewayUrl).then(setActiveSessions).catch(() => {});
    }, 800);
  }, [gatewayUrl]);

  const runAuditVerify = useCallback(async () => {
    setVerifyingAudit(true);
    try {
      const res = await verifyAuditChainApi(gatewayUrl);
      setAuditStatus(res);
    } catch {
      setAuditStatus(null);
    } finally {
      setVerifyingAudit(false);
    }
  }, [gatewayUrl]);

  const loadSnapshot = useCallback(
    async (customFilters?: EventFilterParams) => {
      const activeFilters = customFilters ?? filtersRef.current;
      setLoadingEvents(true);
      try {
        setLoadError(null);
        const [h, p, s, evs, rvk, ips, sess, audit] = await Promise.all([
          fetchGatewayHealth(gatewayUrl),
          fetchGatewayPolicy(gatewayUrl),
          fetchGatewayStats(gatewayUrl),
          fetchGatewayEvents(gatewayUrl, activeFilters),
          fetchRevokedTokens(gatewayUrl),
          fetchBlockedIps(gatewayUrl),
          fetchActiveSessions(gatewayUrl),
          verifyAuditChainApi(gatewayUrl),
        ]);
        setHealth(h);
        setPolicy(p);
        setStats(s);
        setEvents(evs);
        setRevokedTokens(rvk);
        setBlockedIps(ips);
        setActiveSessions(sess);
        setAuditStatus(audit);
        setSelectedEvent((prev) =>
          prev && evs.some((item) => item.id === prev.id)
            ? evs.find((item) => item.id === prev.id) ?? evs[0] ?? null
            : evs[0] ?? null
        );
      } catch (err: unknown) {
        setLoadError(err instanceof Error ? err.message : "Không thể kết nối tới AI Security Gateway.");
      } finally {
        setLoadingEvents(false);
      }
    },
    [gatewayUrl]
  );

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  // WebSocket Telemetry thời gian thực (tối ưu không refetch bão HTTP)
  useEffect(() => {
    let closedByUser = false;
    let reconnectTimer: number | null = null;

    function connectWs() {
      const ws = new WebSocket(toWebSocketUrl(gatewayUrl));
      wsRef.current = ws;

      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByUser) {
          reconnectTimer = window.setTimeout(connectWs, 3000);
        }
      };
      ws.onerror = () => ws.close();
      ws.onmessage = (msg) => {
        try {
          const payload = JSON.parse(msg.data) as { type?: string; event?: SecurityEvent };
          if (payload.type !== "security_event" || !payload.event) return;
          const ev = payload.event;

          // Cập nhật KPI tức thì (optimistic) + hẹn đồng bộ thật sau 800ms
          setStats((prev) => {
            if (!prev) return prev;
            const isAlert = ev.predicted_class !== "NORMAL";
            const isBlocked = ["BLOCK", "BLOCK_AND_REVOKE", "REVOKED_TOKEN", "IP_BLOCKED", "RATE_LIMITED"].includes(
              ev.decision
            );
            return {
              ...prev,
              total_requests: prev.total_requests + 1,
              total_alerts: prev.total_alerts + (isAlert ? 1 : 0),
              total_blocked: prev.total_blocked + (isBlocked ? 1 : 0),
            };
          });
          scheduleStatsRefresh();

          if (ev.decision === "BLOCK_AND_REVOKE") {
            fetchRevokedTokens(gatewayUrl).then(setRevokedTokens).catch(() => {});
          }

          // Nếu người dùng đang lọc cứng thì giữ kết quả lọc; nếu đang tạm dừng thì đưa vào bộ đệm
          const f = filtersRef.current;
          const hasFilter = Boolean(f.predicted_class || f.decision || f.search || f.min_risk);
          if (hasFilter) return;

          if (streamPausedRef.current) {
            setPausedBuffer((buf) => [ev, ...buf].slice(0, 80));
            return;
          }

          setEvents((prev) => [ev, ...prev.filter((item) => item.id !== ev.id)].slice(0, 120));
          setSelectedEvent((prev) => prev ?? ev);
          setFreshEventIds((prev) => {
            const next = new Set(prev);
            next.add(ev.id);
            return next;
          });
          window.setTimeout(() => {
            setFreshEventIds((prev) => {
              if (!prev.has(ev.id)) return prev;
              const next = new Set(prev);
              next.delete(ev.id);
              return next;
            });
          }, 1300);
        } catch {
          // Bỏ qua frame không hợp lệ
        }
      };
    }

    connectWs();
    return () => {
      closedByUser = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (statsThrottleRef.current !== null) {
        window.clearTimeout(statsThrottleRef.current);
        statsThrottleRef.current = null;
      }
      wsRef.current?.close();
    };
  }, [gatewayUrl, scheduleStatsRefresh]);

  // Tự cập nhật Active Sessions mỗi 4s khi đang đứng ở tab `sessions`
  useEffect(() => {
    if (activeTab !== "sessions") return;
    fetchActiveSessions(gatewayUrl).then(setActiveSessions).catch(() => {});
    const timer = window.setInterval(() => {
      fetchActiveSessions(gatewayUrl).then(setActiveSessions).catch(() => {});
    }, 4000);
    return () => window.clearInterval(timer);
  }, [activeTab, gatewayUrl]);

  function handleToggleStreamPause() {
    if (streamPaused) {
      if (pausedBuffer.length > 0) {
        setEvents((prev) => {
          const seen = new Set(pausedBuffer.map((e) => e.id));
          return [...pausedBuffer, ...prev.filter((e) => !seen.has(e.id))].slice(0, 120);
        });
        setPausedBuffer([]);
      }
      setStreamPaused(false);
    } else {
      setStreamPaused(true);
    }
  }

  async function handleApplyFilters(next: EventFilterParams) {
    setFilters(next);
    setLoadingEvents(true);
    try {
      const evs = await fetchGatewayEvents(gatewayUrl, next);
      setEvents(evs);
      setSelectedEvent(evs[0] ?? null);
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Lọc sự kiện thất bại",
        description: err instanceof Error ? err.message : "Lỗi truy vấn Gateway.",
      });
    } finally {
      setLoadingEvents(false);
    }
  }

  async function handleSwitchMode(mode: "MONITOR" | "ENFORCE") {
    if (policy?.mode === mode || switchingMode) return;
    setSwitchingMode(true);
    try {
      const updated = await updateGatewayPolicy(gatewayUrl, { mode }, socAuth);
      setPolicy(updated);
      fetchGatewayHealth(gatewayUrl).then(setHealth).catch(() => {});
      pushToast({
        tone: mode === "ENFORCE" ? "success" : "warning",
        title: mode === "ENFORCE" ? "Đã bật chế độ ACTIVE DEFENSE (ENFORCE)" : "Đã chuyển sang chế độ MONITOR",
        description:
          mode === "ENFORCE"
            ? "AI Gateway đang chặn inline & tự động thu hồi JWT nguy hiểm."
            : "AI Gateway chỉ ghi nhận cảnh báo mà chưa chặn request.",
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Không đổi được chế độ phòng thủ",
        description: err instanceof Error ? err.message : "Cần X-SOC-Admin-Key hoặc ADMIN JWT.",
      });
    } finally {
      setSwitchingMode(false);
    }
  }

  async function handleSubmitFeedback(eventId: number, label: string, note: string) {
    try {
      const updated = await submitEventFeedbackApi(
        gatewayUrl,
        eventId,
        { analyst_label: label, analyst_note: note || undefined },
        socAuth
      );
      setEvents((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      setSelectedEvent((prev) => (prev?.id === updated.id ? updated : prev));
      fetchGatewayStats(gatewayUrl).then(setStats).catch(() => {});
      pushToast({
        tone: "success",
        title: `Đã gắn nhãn ${label} cho Event #${eventId}`,
        description: "Sẵn sàng đưa vào vòng huấn luyện lại mô hình (--include-soc-db).",
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Lưu nhãn xác thực thất bại",
        description: err instanceof Error ? err.message : "Cần quyền quản trị SOC.",
      });
    }
  }

  async function handleManualBlockIp(ip: string, reason: string) {
    try {
      await blockIpApi(gatewayUrl, { client_ip: ip, reason }, socAuth);
      const list = await fetchBlockedIps(gatewayUrl);
      setBlockedIps(list);
      fetchGatewayStats(gatewayUrl).then(setStats).catch(() => {});
      pushToast({
        tone: "warning",
        title: `Đã cô lập IP ${ip}`,
        description: "Mọi request từ IP này sẽ bị chặn 403 IP_BLOCKED.",
      });
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Cô lập IP thất bại",
        description: err instanceof Error ? err.message : "Cần quyền quản trị SOC.",
      });
    }
  }

  async function executePendingConfirm() {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      if (pendingConfirm.kind === "revoke_jwt" && pendingConfirm.ev.jti) {
        const ev = pendingConfirm.ev;
        await revokeTokenApi(
          gatewayUrl,
          {
            jti: ev.jti!,
            user_email: ev.user_email,
            user_role: ev.user_role,
            reason: `SOC thu hồi từ Event #${ev.id} (${ev.predicted_class}, risk=${ev.risk_score})`,
          },
          socAuth
        );
        setRevokedTokens(await fetchRevokedTokens(gatewayUrl));
        fetchGatewayStats(gatewayUrl).then(setStats).catch(() => {});
        pushToast({ tone: "warning", title: "Đã thu hồi phiên JWT thành công" });
      } else if (pendingConfirm.kind === "block_ip") {
        const ev = pendingConfirm.ev;
        await blockIpApi(
          gatewayUrl,
          {
            client_ip: ev.client_ip,
            reason: `SOC cô lập từ Event #${ev.id} (${ev.predicted_class})`,
          },
          socAuth
        );
        setBlockedIps(await fetchBlockedIps(gatewayUrl));
        fetchGatewayStats(gatewayUrl).then(setStats).catch(() => {});
        pushToast({ tone: "warning", title: `Đã cô lập địa chỉ IP ${ev.client_ip}` });
      } else if (pendingConfirm.kind === "unblock_ip") {
        await unblockIpApi(gatewayUrl, pendingConfirm.ip, socAuth);
        setBlockedIps(await fetchBlockedIps(gatewayUrl));
        fetchGatewayStats(gatewayUrl).then(setStats).catch(() => {});
        pushToast({ tone: "success", title: `Đã gỡ cô lập IP ${pendingConfirm.ip}` });
      } else if (pendingConfirm.kind === "restore_token") {
        await restoreTokenApi(gatewayUrl, pendingConfirm.jti, socAuth);
        setRevokedTokens(await fetchRevokedTokens(gatewayUrl));
        fetchGatewayStats(gatewayUrl).then(setStats).catch(() => {});
        pushToast({ tone: "success", title: "Đã khôi phục phiên JWT" });
      }
      setPendingConfirm(null);
    } catch (err: unknown) {
      pushToast({
        tone: "error",
        title: "Thao tác bị từ chối",
        description: err instanceof Error ? err.message : "Kiểm tra lại quyền SOC Admin.",
      });
    } finally {
      setConfirmBusy(false);
    }
  }

  function handleSaveAdminKey(e: React.FormEvent) {
    e.preventDefault();
    const saved = saveSocAdminKey(draftAdminKey);
    setSocAdminKey(saved);
    setAdminKeyPopover(false);
    pushToast({
      tone: "info",
      title: saved ? "Đã lưu X-SOC-Admin-Key cho phiên trình duyệt" : "Đã xóa X-SOC-Admin-Key",
    });
  }

  const confirmMeta = pendingConfirm
    ? pendingConfirm.kind === "revoke_jwt"
      ? {
          title: "Xác nhận thu hồi phiên JWT?",
          description: `Thu hồi ngay token của ${pendingConfirm.ev.user_email || "người dùng này"}. Mọi request tiếp theo dùng JWT này sẽ bị chặn HTTP 401.`,
          confirmLabel: "Thu hồi ngay",
          danger: true,
        }
      : pendingConfirm.kind === "block_ip"
      ? {
          title: `Cô lập địa chỉ IP ${pendingConfirm.ev.client_ip}?`,
          description: "Toàn bộ lưu lượng từ địa chỉ IP này sẽ bị chặn HTTP 403 IP_BLOCKED ngay tại biên Gateway.",
          confirmLabel: "Cô lập IP",
          danger: true,
        }
      : pendingConfirm.kind === "unblock_ip"
      ? {
          title: `Gỡ cô lập IP ${pendingConfirm.ip}?`,
          description: "Địa chỉ IP này sẽ được phép gửi request trở lại qua AI Security Gateway.",
          confirmLabel: "Gỡ cô lập",
          danger: false,
        }
      : {
          title: "Khôi phục phiên JWT?",
          description: "Token này sẽ bị xóa khỏi danh sách thu hồi và có thể sử dụng lại cho đến khi hết hạn.",
          confirmLabel: "Khôi phục",
          danger: false,
        }
    : null;

  return (
    <div className="space-y-5">
      {loadError && (
        <div role="alert" className="rounded-xl badge-danger px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3">
          <span>
            Không thể kết nối tới AI Security Gateway tại <code className="font-mono font-semibold">{gatewayUrl}</code> ({loadError}).
          </span>
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="rounded-lg bg-[var(--status-danger)] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Thanh trạng thái Điều hành (Top Operations Strip) */}
      <div className="surface-card rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          <div className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: wsConnected ? "var(--status-safe)" : "var(--status-warn)" }}
            />
            WS: <span className="font-mono font-semibold">{wsConnected ? "LIVE" : "RECONNECTING"}</span>
          </div>

          <div className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{
                backgroundColor: health?.ehr_reachable ? "var(--status-safe)" : "var(--status-danger)",
              }}
            />
            EHR:{" "}
            <span className="font-mono font-semibold">
              {health?.ehr_reachable ? "CONNECTED" : "OFFLINE"}
            </span>
          </div>

          <div className="text-[var(--text-secondary)]">
            DB:{" "}
            <code className="font-mono font-semibold uppercase text-[var(--accent-brand-text)]">
              {health?.database_backend || "?"}
            </code>
          </div>

          <div className="text-[var(--text-secondary)] hidden sm:block">
            Engine: <code className="font-mono text-[var(--text-primary)]">{health?.model_engine || "…"}</code>
          </div>

          {/* Con dấu Toàn vẹn Chuỗi băm SHA-256 */}
          {auditStatus && (
            <button
              type="button"
              onClick={() => onTabChange("reports")}
              title="Bấm để xem chi tiết kiểm chứng chuỗi băm SHA-256"
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-mono font-semibold cursor-pointer ${
                auditStatus.valid ? "badge-safe" : "badge-danger"
              }`}
            >
              {auditStatus.valid ? (
                <Fingerprint size={13} weight="bold" aria-hidden="true" />
              ) : (
                <WarningOctagon size={13} weight="bold" aria-hidden="true" />
              )}
              {auditStatus.valid ? "SHA-256 VERIFIED" : "TAMPER DETECTED"}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Công tắc Chế độ phòng thủ MONITOR ↔ ENFORCE */}
          <div
            role="group"
            aria-label="Chế độ phòng thủ AI Gateway"
            className="inline-flex rounded-lg bg-[var(--bg-subtle)] p-1 border border-[var(--border-default)]"
          >
            {(["MONITOR", "ENFORCE"] as const).map((m) => {
              const active = policy?.mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  disabled={switchingMode}
                  onClick={() => void handleSwitchMode(m)}
                  className={`relative inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                    active ? "text-white" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="defense-mode-pill"
                      transition={{ type: "spring", stiffness: 460, damping: 35 }}
                      className="absolute inset-0 rounded-md"
                      style={{
                        backgroundColor: m === "ENFORCE" ? "var(--accent-brand)" : "var(--status-warn)",
                      }}
                    />
                  )}
                  {m === "MONITOR" ? (
                    <Pulse size={13} weight="bold" className="relative z-10" aria-hidden="true" />
                  ) : (
                    <ShieldCheck size={13} weight="bold" className="relative z-10" aria-hidden="true" />
                  )}
                  <span className="relative z-10">{m === "ENFORCE" ? "ENFORCE" : "MONITOR"}</span>
                </button>
              );
            })}
          </div>

          {/* Nút cấu hình X-SOC-Admin-Key cho Control Plane */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setDraftAdminKey(socAdminKey);
                setAdminKeyPopover((v) => !v);
              }}
              aria-label="Cấu hình khóa quản trị SOC"
              title="Nhập X-SOC-Admin-Key khi bật SOC_AUTH_REQUIRED=true"
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                socAdminKey || adminBearerToken
                  ? "badge-brand"
                  : health?.soc_auth_required
                  ? "badge-warn"
                  : "border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {socAdminKey || adminBearerToken ? (
                <Lock size={14} weight="fill" aria-hidden="true" />
              ) : (
                <Key size={14} weight="duotone" aria-hidden="true" />
              )}
              <span className="hidden md:inline">
                {socAdminKey ? "Admin Key" : adminBearerToken ? "Admin JWT" : "SOC Auth"}
              </span>
            </button>

            <AnimatePresence>
              {adminKeyPopover && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.98 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute right-0 mt-2 w-72 surface-card rounded-xl p-3.5 z-40 space-y-2.5"
                  style={{ boxShadow: "var(--shadow-modal)" }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      Khóa Quản trị SOC Control Plane
                    </span>
                    <button
                      type="button"
                      onClick={() => setAdminKeyPopover(false)}
                      aria-label="Đóng"
                      className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X size={13} weight="bold" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    {health?.soc_auth_required
                      ? "Gateway đang bật SOC_AUTH_REQUIRED=true. Nhập X-SOC-Admin-Key hoặc đăng nhập tài khoản ADMIN ở Cổng EHR."
                      : "Tùy chọn đính kèm X-SOC-Admin-Key (lưu tạm theo phiên trình duyệt)."}
                  </p>
                  <form onSubmit={handleSaveAdminKey} className="space-y-2">
                    <input
                      type="password"
                      value={draftAdminKey}
                      onChange={(e) => setDraftAdminKey(e.target.value)}
                      placeholder="Nhập X-SOC-Admin-Key…"
                      className="w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs font-mono"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="submit"
                        className="rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer"
                      >
                        Lưu phiên
                      </button>
                    </div>
                  </form>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <button
            type="button"
            onClick={() => void loadSnapshot()}
            aria-label="Làm mới dữ liệu SOC"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.98] transition-transform cursor-pointer"
          >
            <ArrowClockwise size={14} aria-hidden="true" />
            <span className="hidden sm:inline">Làm mới</span>
          </button>
        </div>
      </div>

      {/* 4 Sub-tabs SOC chuyên nghiệp với shared-element layoutId */}
      <nav
        aria-label="Phân khu Trung tâm SOC"
        className="flex items-center gap-1.5 overflow-x-auto pb-1"
      >
        {(
          [
            { id: "live", label: "Giám sát Thời gian thực", Icon: Pulse, badge: events.length },
            {
              id: "sessions",
              label: "Phiên sống 60s & Cô lập",
              Icon: Users,
              badge: (activeSessions?.active_actor_count ?? 0) + blockedIps.length,
            },
            { id: "analytics", label: "Phân tích ML & Hiệu năng", Icon: ChartBar },
            {
              id: "reports",
              label: "Báo cáo OWASP & Audit SHA-256",
              Icon: ClipboardText,
              alert: auditStatus ? !auditStatus.valid : false,
            },
          ] as Array<{
            id: SocSubTab;
            label: string;
            Icon: typeof Pulse;
            badge?: number;
            alert?: boolean;
          }>
        ).map(({ id, label, Icon, badge, alert }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onTabChange(id)}
              className={`relative inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                active
                  ? "text-[var(--accent-brand-text)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {active && (
                <motion.span
                  layoutId="soc-subtab-pill"
                  transition={{ type: "spring", stiffness: 440, damping: 34 }}
                  className="absolute inset-0 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)]"
                  style={{ boxShadow: "var(--shadow-card)" }}
                />
              )}
              <Icon size={15} weight="duotone" className="relative z-10" aria-hidden="true" />
              <span className="relative z-10">{label}</span>
              {typeof badge === "number" && (
                <span className="relative z-10 text-[10px] font-mono px-1.5 py-0.5 rounded-md badge-neutral tabular-nums">
                  {badge}
                </span>
              )}
              {alert && (
                <span className="relative z-10 h-2 w-2 rounded-full bg-[var(--status-danger)]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Nội dung Sub-tab với AnimatePresence + Lazy Suspense */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        >
          {activeTab === "live" && (
            <LiveFeedTab
              gatewayUrl={gatewayUrl}
              stats={stats}
              events={events}
              selectedEvent={selectedEvent}
              freshEventIds={freshEventIds}
              filters={filters}
              loadingEvents={loadingEvents}
              streamPaused={streamPaused}
              pausedBufferedCount={pausedBuffer.length}
              onSelectEvent={setSelectedEvent}
              onApplyFilters={(next) => void handleApplyFilters(next)}
              onToggleStreamPause={handleToggleStreamPause}
              onRequestRevokeJwt={(ev) => setPendingConfirm({ kind: "revoke_jwt", ev })}
              onRequestBlockIp={(ev) => setPendingConfirm({ kind: "block_ip", ev })}
              onSubmitFeedback={handleSubmitFeedback}
            />
          )}

          {activeTab === "sessions" && (
            <ActiveSessionsTab
              activeSessions={activeSessions}
              blockedIps={blockedIps}
              revokedTokens={revokedTokens}
              onRefresh={() => {
                fetchActiveSessions(gatewayUrl).then(setActiveSessions).catch(() => {});
                fetchBlockedIps(gatewayUrl).then(setBlockedIps).catch(() => {});
                fetchRevokedTokens(gatewayUrl).then(setRevokedTokens).catch(() => {});
              }}
              onManualBlockIp={handleManualBlockIp}
              onRequestUnblockIp={(ip) => setPendingConfirm({ kind: "unblock_ip", ip })}
              onRequestRestoreToken={(jti) => setPendingConfirm({ kind: "restore_token", jti })}
            />
          )}

          {activeTab === "analytics" && (
            <Suspense
              fallback={
                <div className="surface-card rounded-xl p-8 space-y-3 animate-pulse">
                  <div className="h-4 w-1/3 rounded bg-[var(--bg-subtle)]" />
                  <div className="h-40 rounded bg-[var(--bg-subtle)]" />
                </div>
              }
            >
              <MlAnalyticsTab
                gatewayUrl={gatewayUrl}
                socAuth={socAuth}
                onModelReloaded={() => {
                  fetchGatewayHealth(gatewayUrl).then(setHealth).catch(() => {});
                }}
              />
            </Suspense>
          )}

          {activeTab === "reports" && (
            <Suspense
              fallback={
                <div className="surface-card rounded-xl p-8 space-y-3 animate-pulse">
                  <div className="h-4 w-1/3 rounded bg-[var(--bg-subtle)]" />
                  <div className="h-40 rounded bg-[var(--bg-subtle)]" />
                </div>
              }
            >
              <ReportsAuditTab
                gatewayUrl={gatewayUrl}
                auditStatus={auditStatus}
                verifyingAudit={verifyingAudit}
                onVerifyAudit={() => void runAuditVerify()}
              />
            </Suspense>
          )}
        </motion.div>
      </AnimatePresence>

      {/* Hộp xác nhận thao tác nguy hiểm */}
      <ConfirmDialog
        open={pendingConfirm !== null}
        title={confirmMeta?.title || ""}
        description={confirmMeta?.description || ""}
        confirmLabel={confirmMeta?.confirmLabel}
        danger={confirmMeta?.danger}
        busy={confirmBusy}
        onConfirm={() => void executePendingConfirm()}
        onCancel={() => !confirmBusy && setPendingConfirm(null)}
      />

      {/* Hiển thị nhỏ gọn nếu chưa có sức khỏe kiểm chứng */}
      {health && !health.ehr_reachable && (
        <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
          <CheckCircle size={12} aria-hidden="true" />
          EHR Core cấu hình tại <code className="font-mono">{health.ehr_core_url}</code>
        </div>
      )}
    </div>
  );
}
