import { useState } from "react";
import {
  ArrowClockwise,
  LockSimpleOpen,
  Plus,
  Pulse,
  ShieldSlash,
  Trash,
} from "@phosphor-icons/react";
import type {
  ActiveSessionsResponse,
  BlockedIpItem,
  RevokedTokenItem,
} from "../../types";

interface Props {
  activeSessions: ActiveSessionsResponse | null;
  blockedIps: BlockedIpItem[];
  revokedTokens: RevokedTokenItem[];
  onRefresh: () => void;
  onManualBlockIp: (ip: string, reason: string) => Promise<void>;
  onRequestUnblockIp: (ip: string) => void;
  onRequestRestoreToken: (jti: string) => void;
}

export function ActiveSessionsTab({
  activeSessions,
  blockedIps,
  revokedTokens,
  onRefresh,
  onManualBlockIp,
  onRequestUnblockIp,
  onRequestRestoreToken,
}: Props) {
  const [newIp, setNewIp] = useState("");
  const [newReason, setNewReason] = useState("");
  const [submittingIp, setSubmittingIp] = useState(false);

  async function handleAddBlockIp(e: React.FormEvent) {
    e.preventDefault();
    if (!newIp.trim()) return;
    setSubmittingIp(true);
    try {
      await onManualBlockIp(
        newIp.trim(),
        newReason.trim() || "Cô lập thủ công từ Trung tâm SOC AI"
      );
      setNewIp("");
      setNewReason("");
    } finally {
      setSubmittingIp(false);
    }
  }

  const actors = activeSessions?.actors ?? [];

  return (
    <div className="space-y-5">
      {/* Giám sát cửa sổ trượt 60s đang hoạt động */}
      <div className="surface-card rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Pulse size={16} weight="bold" className="text-[var(--accent-brand)]" aria-hidden="true" />
            <h2 className="text-xs font-semibold text-[var(--text-primary)]">
              Actor đang hoạt động trong cửa sổ trượt {activeSessions?.window_seconds ?? 60}s ({actors.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <ArrowClockwise size={13} aria-hidden="true" />
            Cập nhật ngay
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-[var(--text-secondary)]">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Actor</th>
                <th className="py-2.5 px-3 font-semibold">IP nguồn</th>
                <th className="py-2.5 px-3 font-semibold">Request gần nhất</th>
                <th className="py-2.5 px-3 font-semibold text-right">Req/60s</th>
                <th className="py-2.5 px-3 font-semibold text-right">ID duy nhất</th>
                <th className="py-2.5 px-3 font-semibold text-right">Tuần tự</th>
                <th className="py-2.5 px-3 font-semibold text-right">Sai chủ</th>
                <th className="py-2.5 px-3 font-semibold text-right">Nhịp TB (ms)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {actors.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-xs text-[var(--text-muted)]">
                    Không có actor nào gửi request qua AI Gateway trong 60 giây gần nhất.
                  </td>
                </tr>
              ) : (
                actors.map((a) => (
                  <tr key={a.actor_key} className="hover:bg-[var(--bg-hover)] transition-colors">
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-[var(--text-primary)]">
                        {a.user_email || a.actor_key}
                      </div>
                      <div className="text-[10px] font-mono text-[var(--text-muted)]">
                        {a.user_role} · {a.seconds_since_last_seen}s trước
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[var(--text-secondary)]">{a.client_ip || "—"}</td>
                    <td className="py-2.5 px-3 font-mono text-[var(--text-primary)] max-w-[220px] truncate">
                      {a.last_path || "—"}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-right tabular-nums">{a.req_count_60s}</td>
                    <td className="py-2.5 px-3 font-mono text-right tabular-nums">{a.unique_resource_ids_60s}</td>
                    <td className="py-2.5 px-3 font-mono text-right tabular-nums">
                      {(a.sequential_id_ratio_60s * 100).toFixed(0)}%
                    </td>
                    <td
                      className="py-2.5 px-3 font-mono font-semibold text-right tabular-nums"
                      style={{
                        color:
                          a.owner_mismatch_ratio_60s > 0 ? "var(--status-danger)" : "var(--text-secondary)",
                      }}
                    >
                      {(a.owner_mismatch_ratio_60s * 100).toFixed(0)}%
                    </td>
                    <td className="py-2.5 px-3 font-mono text-right tabular-nums text-[var(--text-secondary)]">
                      {a.avg_inter_request_ms_60s}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Cô lập IP & Thu hồi JWT song song */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* Danh sách IP bị cô lập */}
        <div className="surface-card rounded-xl p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--border-default)] pb-2.5">
            <div className="flex items-center gap-2">
              <ShieldSlash size={17} weight="duotone" style={{ color: "var(--status-danger)" }} aria-hidden="true" />
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Địa chỉ IP đang bị cô lập ({blockedIps.length})
              </h3>
            </div>
          </div>

          <form onSubmit={handleAddBlockIp} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={newIp}
              onChange={(e) => setNewIp(e.target.value)}
              spellCheck={false}
              required
              placeholder="IP cần chặn (vd 192.168.1.99)…"
              className="sm:col-span-5 rounded-lg aegis-input px-2.5 py-1.5 text-xs font-mono"
            />
            <input
              type="text"
              value={newReason}
              onChange={(e) => setNewReason(e.target.value)}
              placeholder="Lý do cô lập…"
              className="sm:col-span-5 rounded-lg aegis-input px-2.5 py-1.5 text-xs"
            />
            <button
              type="submit"
              disabled={submittingIp}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-[var(--status-danger)] px-2.5 py-1.5 text-xs font-semibold text-white hover:opacity-90 active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50"
            >
              <Plus size={13} weight="bold" aria-hidden="true" />
              Chặn
            </button>
          </form>

          {blockedIps.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--text-muted)]">
              Chưa có địa chỉ IP nào bị cô lập.
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {blockedIps.map((item) => (
                <div
                  key={item.client_ip}
                  className="rounded-lg badge-danger p-3 text-xs flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-mono font-bold">{item.client_ip}</div>
                    <div className="opacity-90 break-words">{item.reason}</div>
                    <div className="text-[10px] font-mono opacity-75">
                      Bởi {item.blocked_by}
                      {item.blocked_at ? ` · ${new Date(item.blocked_at).toLocaleString("vi-VN")}` : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRequestUnblockIp(item.client_ip)}
                    className="shrink-0 inline-flex items-center gap-1 rounded-md bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text-primary)] border border-[var(--border-default)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <Trash size={12} weight="bold" aria-hidden="true" />
                    Gỡ chặn
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Danh sách JWT bị thu hồi */}
        <div className="surface-card rounded-xl p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--border-default)] pb-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">
              Phiên JWT đang bị thu hồi ({revokedTokens.length})
            </h3>
          </div>

          {revokedTokens.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              Chưa có phiên JWT nào bị thu hồi.
            </div>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {revokedTokens.map((item) => (
                <div
                  key={item.jti}
                  className="rounded-lg surface-subtle p-3 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)] truncate">
                      {item.user_email || item.jti.slice(0, 16)}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded badge-danger">
                      {item.revoked_by}
                    </span>
                  </div>
                  <div className="text-[var(--text-secondary)]">{item.reason}</div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="font-mono text-[10px] text-[var(--text-muted)] truncate">
                      jti: {item.jti.slice(0, 20)}…
                    </span>
                    <button
                      type="button"
                      onClick={() => onRequestRestoreToken(item.jti)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-brand-text)] hover:underline cursor-pointer"
                    >
                      <LockSimpleOpen size={13} weight="bold" aria-hidden="true" />
                      Khôi phục phiên
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
