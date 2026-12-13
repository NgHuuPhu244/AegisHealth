import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowClockwise,
  CheckCircle,
  LockSimpleOpen,
  Prohibit,
  Pulse,
  ShieldCheck,
  ShieldSlash,
  Trash,
  WarningOctagon,
} from "@phosphor-icons/react";
import {
  clearGatewayEvents,
  fetchGatewayEvents,
  fetchGatewayHealth,
  fetchGatewayPolicy,
  fetchGatewayStats,
  fetchLabConfig,
  fetchRevokedTokens,
  restoreTokenApi,
  revokeTokenApi,
  toWebSocketUrl,
  updateGatewayPolicy,
  updateLabConfig,
} from "../lib/api";
import type {
  GatewayHealth,
  GatewayPolicy,
  LabSecurityConfig,
  RevokedTokenItem,
  SecurityEvent,
  SocStats,
} from "../types";

interface Props {
  gatewayUrl: string;
}

function decisionBadge(decision: string) {
  if (decision === "ALLOW") return "bg-emerald-100 text-emerald-800";
  if (decision === "ALERT") return "bg-amber-100 text-amber-900";
  return "bg-rose-100 text-rose-800";
}

function classBadge(cls: string) {
  if (cls === "NORMAL") return "bg-slate-100 text-slate-700";
  return "bg-rose-50 text-rose-800 border border-rose-200";
}

export function SocWorkspace({ gatewayUrl }: Props) {
  const [health, setHealth] = useState<GatewayHealth | null>(null);
  const [policy, setPolicy] = useState<GatewayPolicy | null>(null);
  const [labConfig, setLabConfig] = useState<LabSecurityConfig | null>(null);
  const [stats, setStats] = useState<SocStats | null>(null);
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [revoked, setRevoked] = useState<RevokedTokenItem[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<SecurityEvent | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const loadSnapshot = useCallback(async () => {
    try {
      setLoadError(null);
      const [h, p, s, evs, rvk] = await Promise.all([
        fetchGatewayHealth(gatewayUrl),
        fetchGatewayPolicy(gatewayUrl),
        fetchGatewayStats(gatewayUrl),
        fetchGatewayEvents(gatewayUrl, 80),
        fetchRevokedTokens(gatewayUrl),
      ]);
      setHealth(h);
      setPolicy(p);
      setStats(s);
      setEvents(evs);
      setRevoked(rvk);
      setSelectedEvent((prev) => prev ?? evs[0] ?? null);
      if (h.ehr_reachable) {
        fetchLabConfig(gatewayUrl)
          .then(setLabConfig)
          .catch(() => setLabConfig(null));
      } else {
        setLabConfig(null);
      }
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : "Không thể kết nối tới AI Security Gateway.");
    }
  }, [gatewayUrl]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  useEffect(() => {
    let closedByUser = false;
    let reconnectTimer: number | null = null;

    function connectWs() {
      const wsUrl = toWebSocketUrl(gatewayUrl);
      const ws = new WebSocket(wsUrl);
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
          if (payload.type === "security_event" && payload.event) {
            const ev = payload.event;
            setEvents((prev) => [ev, ...prev].slice(0, 120));
            setSelectedEvent((prev) => prev ?? ev);
            fetchGatewayStats(gatewayUrl).then(setStats).catch(() => {});
            if (ev.decision === "BLOCK_AND_REVOKE") {
              fetchRevokedTokens(gatewayUrl).then(setRevoked).catch(() => {});
            }
          }
        } catch {
          // Bỏ qua thông điệp không đúng định dạng JSON
        }
      };
    }

    connectWs();
    return () => {
      closedByUser = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [gatewayUrl]);

  async function toggleSecurityMode(mode: "MONITOR" | "ENFORCE") {
    const updated = await updateGatewayPolicy(gatewayUrl, { mode });
    setPolicy(updated);
    fetchGatewayHealth(gatewayUrl).then(setHealth).catch(() => {});
  }

  async function toggleLabFlag(key: keyof LabSecurityConfig) {
    if (!labConfig) return;
    const updated = await updateLabConfig(gatewayUrl, { [key]: !labConfig[key] });
    setLabConfig(updated);
  }

  async function handleClearLogs() {
    await clearGatewayEvents(gatewayUrl);
    setEvents([]);
    setSelectedEvent(null);
    fetchGatewayStats(gatewayUrl).then(setStats).catch(() => {});
  }

  async function handleManualRevoke(ev: SecurityEvent) {
    if (!ev.jti) return;
    await revokeTokenApi(gatewayUrl, {
      jti: ev.jti,
      user_email: ev.user_email,
      user_role: ev.user_role,
      reason: `SOC thu hồi từ sự kiện #${ev.id} (${ev.predicted_class}, risk=${ev.risk_score})`,
    });
    const list = await fetchRevokedTokens(gatewayUrl);
    setRevoked(list);
    fetchGatewayStats(gatewayUrl).then(setStats).catch(() => {});
  }

  async function handleRestoreToken(jti: string) {
    await restoreTokenApi(gatewayUrl, jti);
    const list = await fetchRevokedTokens(gatewayUrl);
    setRevoked(list);
    fetchGatewayStats(gatewayUrl).then(setStats).catch(() => {});
  }

  return (
    <div className="space-y-6">
      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-center justify-between gap-3">
          <span>
            Không thể kết nối tới AI Security Gateway tại <code className="font-mono">{gatewayUrl}</code> ({loadError}).
          </span>
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 cursor-pointer"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Trạng thái cụm đa máy (Gateway ↔ EHR Core) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="inline-flex items-center gap-1.5 font-medium text-slate-800">
            <span className={`h-2.5 w-2.5 rounded-full ${wsConnected ? "bg-emerald-500" : "bg-amber-500"}`} />
            WebSocket SOC: <span className="font-mono">{wsConnected ? "LIVE" : "RECONNECTING"}</span>
          </div>
          <div className="inline-flex items-center gap-1.5 font-medium text-slate-800">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                health?.ehr_reachable ? "bg-emerald-500" : "bg-rose-500"
              }`}
            />
            EHR Core (<code className="font-mono">{health?.ehr_core_url || "..."}</code>):{" "}
            <span className="font-mono">{health?.ehr_reachable ? "CONNECTED" : "OFFLINE"}</span>
          </div>
          <div className="text-slate-600">
            Engine: <code className="font-mono text-slate-800">{health?.model_engine || "..."}</code>
          </div>
          <div className="text-slate-600">
            DB:{" "}
            <code className="font-mono font-semibold text-teal-800 uppercase">
              EHR:{health?.ehr_info?.database_backend || "?"} / SOC:{health?.database_backend || "?"}
            </code>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <ArrowClockwise size={14} />
            Làm mới
          </button>
          <button
            type="button"
            onClick={() => void handleClearLogs()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 cursor-pointer"
          >
            <Trash size={14} />
            Xóa log demo
          </button>
        </div>
      </div>

      {/* 4 KPI vận hành */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Tổng lưu lượng API</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{stats?.total_requests ?? 0}</div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            Độ trễ TB: {stats?.avg_latency_ms ?? 0} ms
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Cảnh báo bất thường AI</div>
          <div className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">{stats?.total_alerts ?? 0}</div>
          <div className="text-xs text-slate-500 mt-1">BOLA / BFLA / BOPLA / Nội gián</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Request bị chặn inline</div>
          <div className="text-2xl font-bold text-rose-700 mt-1 tabular-nums">{stats?.total_blocked ?? 0}</div>
          <div className="text-xs text-slate-500 mt-1">Chặn tại Gateway trước EHR</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Phiên JWT bị thu hồi</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{stats?.revoked_tokens ?? 0}</div>
          <div className="text-xs text-slate-500 mt-1">Tự động (AI) & thủ công (SOC)</div>
        </div>
      </div>

      {/* Điều khiển chế độ bảo vệ & Lab Config */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-slate-900">Chế độ phòng thủ AI Gateway</div>
            <div className="text-xs text-slate-600 mt-0.5">
              Ngưỡng: Cảnh báo ≥ {policy?.alert_threshold ?? 50} · Chặn ≥ {policy?.block_threshold ?? 75} · Thu hồi JWT ≥{" "}
              {policy?.auto_revoke_threshold ?? 90}
            </div>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 p-1 bg-slate-50">
            <button
              type="button"
              onClick={() => void toggleSecurityMode("MONITOR")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                policy?.mode === "MONITOR"
                  ? "bg-amber-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Pulse size={15} weight="bold" />
              MONITOR
            </button>
            <button
              type="button"
              onClick={() => void toggleSecurityMode("ENFORCE")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                policy?.mode === "ENFORCE"
                  ? "bg-teal-700 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <ShieldCheck size={15} weight="bold" />
              ACTIVE DEFENSE
            </button>
          </div>
        </div>

        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-sm font-semibold text-slate-900 mb-2">
            Công tắc lỗ hổng thực nghiệm trên EHR Core (để đối chứng trước/sau AI)
          </div>
          {labConfig ? (
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["vuln_bola_records", "Lỗi BOLA (bỏ check chủ sở hữu)"],
                  ["vuln_bfla_endpoints", "Lỗi BFLA (bỏ check quyền hàm)"],
                  ["vuln_bopla_mass_assignment", "Lỗi BOPLA (Mass Assignment)"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => void toggleLabFlag(key)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition ${
                    labConfig[key]
                      ? "border-rose-300 bg-rose-50 text-rose-800"
                      : "border-emerald-300 bg-emerald-50 text-emerald-800"
                  }`}
                >
                  {labConfig[key] ? <ShieldSlash size={14} weight="bold" /> : <CheckCircle size={14} weight="bold" />}
                  {label}: {labConfig[key] ? "BẬT LỖI" : "ĐÃ VÁ"}
                </button>
              ))}
            </div>
          ) : (
            <div className="text-xs text-slate-500">EHR Core chưa kết nối nên không đọc được Lab Config.</div>
          )}
        </div>
      </div>

      {/* Live Feed + Event Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Dòng sự kiện API & Cảnh báo AI thời gian thực ({events.length})
            </h3>
            <span className="text-xs text-slate-500">Hứng mọi traffic từ Web, curl, Postman, Burp & Máy 3 LAN</span>
          </div>

          <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">IP nguồn</th>
                  <th className="py-2.5 px-3 font-semibold">Người dùng</th>
                  <th className="py-2.5 px-3 font-semibold">Endpoint</th>
                  <th className="py-2.5 px-3 font-semibold">Phân loại AI</th>
                  <th className="py-2.5 px-3 font-semibold">Risk</th>
                  <th className="py-2.5 px-3 font-semibold">Quyết định</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {events.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      Chưa có sự kiện nào. Hãy đăng nhập ở tab Cổng Hồ sơ Y tế hoặc chạy{" "}
                      <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">attack-lab/run_scenarios.py</code>.
                    </td>
                  </tr>
                ) : (
                  events.map((ev) => (
                    <tr
                      key={ev.id}
                      onClick={() => setSelectedEvent(ev)}
                      className={`cursor-pointer transition ${
                        selectedEvent?.id === ev.id ? "bg-teal-50/70" : "hover:bg-slate-50"
                      }`}
                    >
                      <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">{ev.client_ip}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900 truncate max-w-[140px]">
                          {ev.user_email || "Chưa đăng nhập"}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">{ev.user_role}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-800">
                        <span className="font-semibold">{ev.method}</span> {ev.path}
                        <span className="ml-1.5 text-[11px] text-slate-500">({ev.status_code})</span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`inline-block px-2 py-0.5 rounded font-mono text-[11px] font-semibold ${classBadge(ev.predicted_class)}`}>
                          {ev.predicted_class}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold tabular-nums">
                        <span
                          className={
                            ev.risk_score >= 75
                              ? "text-rose-700"
                              : ev.risk_score >= 50
                              ? "text-amber-700"
                              : "text-emerald-700"
                          }
                        >
                          {ev.risk_score.toFixed(1)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`inline-block px-2 py-0.5 rounded font-mono text-[11px] font-semibold ${decisionBadge(ev.decision)}`}>
                          {ev.decision}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Chi tiết giải thích AI + 18 đặc trưng */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-2">
                <WarningOctagon size={18} weight="duotone" className="text-teal-700" />
                <h3 className="text-sm font-semibold text-slate-900">Giải thích AI & 18 đặc trưng</h3>
              </div>
              {selectedEvent && (
                <span className="text-xs font-mono text-slate-500">Event #{selectedEvent.id}</span>
              )}
            </div>

            {selectedEvent ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2 bg-slate-50 rounded-lg p-2.5 border border-slate-200">
                  <div>
                    <div className="text-slate-500">Điểm rủi ro</div>
                    <div className="text-base font-bold font-mono text-slate-900 tabular-nums">
                      {selectedEvent.risk_score.toFixed(1)} / 100
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Độ trễ Gateway</div>
                    <div className="text-base font-bold font-mono text-slate-900 tabular-nums">
                      {selectedEvent.latency_ms} ms
                    </div>
                  </div>
                </div>

                <div>
                  <div className="font-semibold text-slate-700 mb-1.5">Lý do AI gắn cờ:</div>
                  <ul className="space-y-1.5">
                    {selectedEvent.reasons.map((r, idx) => (
                      <li
                        key={idx}
                        className="rounded-md bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-slate-800"
                      >
                        {r}
                      </li>
                    ))}
                  </ul>
                </div>

                {selectedEvent.jti && (
                  <button
                    type="button"
                    onClick={() => void handleManualRevoke(selectedEvent)}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-700 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-800 cursor-pointer"
                  >
                    <Prohibit size={15} weight="bold" />
                    Thu hồi phiên JWT này ngay
                  </button>
                )}

                <div>
                  <div className="font-semibold text-slate-700 mb-1.5">Vector 18 đặc trưng hành vi (60s):</div>
                  <div className="grid grid-cols-2 gap-1.5 max-h-56 overflow-y-auto pr-1">
                    {Object.entries(selectedEvent.features).map(([k, v]) => (
                      <div
                        key={k}
                        className="flex items-center justify-between gap-2 rounded border border-slate-100 bg-slate-50/70 px-2 py-1 font-mono text-[11px]"
                      >
                        <span className="text-slate-600 truncate" title={k}>
                          {k}
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">{String(v)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-8 text-center">
                Bấm vào một dòng sự kiện bên trái để xem lý do AI và 18 đặc trưng.
              </div>
            )}
          </div>

          {/* Danh sách JWT bị thu hồi */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            <h3 className="text-sm font-semibold text-slate-900">Phiên JWT đang bị thu hồi ({revoked.length})</h3>
            {revoked.length === 0 ? (
              <div className="text-xs text-slate-500">Chưa có phiên nào bị thu hồi.</div>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {revoked.map((item) => (
                  <div
                    key={item.jti}
                    className="rounded-lg border border-rose-200 bg-rose-50/50 p-2.5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{item.user_email || item.jti.slice(0, 12)}</span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-800">
                        {item.revoked_by}
                      </span>
                    </div>
                    <div className="text-slate-600">{item.reason}</div>
                    <button
                      type="button"
                      onClick={() => void handleRestoreToken(item.jti)}
                      className="inline-flex items-center gap-1 text-teal-800 font-semibold hover:underline cursor-pointer pt-0.5"
                    >
                      <LockSimpleOpen size={13} weight="bold" />
                      Khôi phục phiên
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
