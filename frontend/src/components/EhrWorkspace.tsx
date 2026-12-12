import { useEffect, useState } from "react";
import {
  FileText,
  Key,
  LockKey,
  PaperPlaneTilt,
  ShieldWarning,
  SignIn,
  Stethoscope,
  UserCircle,
} from "@phosphor-icons/react";
import { fetchRecordsApi, loginApi, probeEndpointApi } from "../lib/api";
import type { MedicalRecord, ProbeResponse, UserSummary } from "../types";

interface Props {
  gatewayUrl: string;
  token: string | null;
  user: UserSummary | null;
  onAuthSuccess: (token: string, user: UserSummary) => void;
}

const DEMO_ACCOUNTS = [
  { email: "bs.minh@aegishealth.vn", label: "BS. Trần Quang Minh", role: "DOCTOR", note: "Khoa Tim mạch · BN 1–4" },
  { email: "bs.hung@aegishealth.vn", label: "BS. Lê Văn Hùng", role: "DOCTOR", note: "Khoa Nhi · Test Nội gián" },
  { email: "dd.hoa@aegishealth.vn", label: "ĐD. Võ Thị Hoa", role: "NURSE", note: "Khoa Tim mạch · Test BFLA/BOPLA" },
  { email: "bn.an@aegishealth.vn", label: "Nguyễn Văn An", role: "PATIENT", note: "BN #1 · Test BOLA/IDOR" },
  { email: "admin@aegishealth.vn", label: "Quản trị & SOC", role: "ADMIN", note: "Toàn quyền hệ thống" },
];

export function EhrWorkspace({ gatewayUrl, token, user, onAuthSuccess }: Props) {
  const [email, setEmail] = useState("bs.minh@aegishealth.vn");
  const [password, setPassword] = useState("Aegis@123");
  const [authError, setAuthError] = useState<string | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(false);

  const [records, setRecords] = useState<MedicalRecord[]>([]);
  const [selectedRecord, setSelectedRecord] = useState<MedicalRecord | null>(null);
  const [recordsError, setRecordsError] = useState<string | null>(null);
  const [loadingRecords, setLoadingRecords] = useState(false);

  // Live API Probe state (bắn request thật qua Gateway để kiểm chứng BOLA / BFLA / BOPLA / Insider)
  const [probeRecordId, setProbeRecordId] = useState("2");
  const [simOffShift, setSimOffShift] = useState(false);
  const [probeBusy, setProbeBusy] = useState(false);
  const [probeResult, setProbeResult] = useState<ProbeResponse | null>(null);
  const [probeLabel, setProbeLabel] = useState<string>("");

  useEffect(() => {
    if (!token) {
      setRecords([]);
      setSelectedRecord(null);
      return;
    }
    let cancelled = false;
    setLoadingRecords(true);
    setRecordsError(null);
    fetchRecordsApi(gatewayUrl, token)
      .then((items) => {
        if (!cancelled) {
          setRecords(items);
          setSelectedRecord(items[0] ?? null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setRecordsError(err instanceof Error ? err.message : "Không tải được danh sách bệnh án.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRecords(false);
      });
    return () => {
      cancelled = true;
    };
  }, [gatewayUrl, token]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoadingAuth(true);
    setAuthError(null);
    try {
      const data = await loginApi(gatewayUrl, email, password);
      onAuthSuccess(data.access_token, data.user);
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : "Đăng nhập thất bại.");
    } finally {
      setLoadingAuth(false);
    }
  }

  async function runProbe(
    label: string,
    method: "GET" | "POST" | "PATCH",
    path: string,
    body?: Record<string, unknown>
  ) {
    if (!token) return;
    setProbeBusy(true);
    setProbeLabel(label);
    try {
      const extraHeaders = simOffShift ? { "X-Demo-Hour": "2" } : undefined;
      const resp = await probeEndpointApi(gatewayUrl, token, method, path, body, extraHeaders);
      setProbeResult(resp);
    } catch (err: unknown) {
      setProbeResult({
        status: 0,
        decision: "NETWORK_ERROR",
        riskScore: "-",
        predictedClass: "-",
        data: { error: err instanceof Error ? err.message : "Lỗi kết nối Gateway" },
      });
    } finally {
      setProbeBusy(false);
    }
  }

  if (!token || !user) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 shadow-xs">
          <div className="flex items-center gap-2.5 mb-1">
            <Stethoscope size={22} weight="duotone" className="text-teal-700" />
            <h2 className="text-lg font-semibold text-slate-900">Đăng nhập Cổng Hồ sơ Y tế</h2>
          </div>
          <p className="text-sm text-slate-600 mb-5">
            Xác thực JWT thật đi qua <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">{gatewayUrl}</code>.
          </p>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="ehr-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                Email bệnh viện
              </label>
              <input
                id="ehr-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>

            <div>
              <label htmlFor="ehr-pass" className="block text-sm font-medium text-slate-700 mb-1.5">
                Mật khẩu
              </label>
              <input
                id="ehr-pass"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>

            {authError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={loadingAuth}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 active:scale-[0.99] transition disabled:opacity-60 cursor-pointer"
            >
              <SignIn size={18} weight="bold" />
              {loadingAuth ? "Đang xác thực..." : "Đăng nhập bằng JWT"}
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 shadow-xs">
          <div className="flex items-center gap-2 mb-1">
            <Key size={20} weight="duotone" className="text-teal-700" />
            <h3 className="text-base font-semibold text-slate-900">Tài khoản bệnh viện mẫu (Mật khẩu: Aegis@123)</h3>
          </div>
          <p className="text-sm text-slate-600 mb-4">
            Chọn nhanh một tài khoản để điền thông tin đăng nhập và kiểm thử hành vi phân quyền theo từng vai trò.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => {
                  setEmail(acc.email);
                  setPassword("Aegis@123");
                }}
                className={`text-left rounded-lg border p-3.5 transition cursor-pointer ${
                  email === acc.email
                    ? "border-teal-600 bg-teal-50/60"
                    : "border-slate-200 bg-slate-50/50 hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-medium text-sm text-slate-900">{acc.label}</span>
                  <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-slate-200/80 text-slate-800">
                    {acc.role}
                  </span>
                </div>
                <div className="text-xs font-mono text-slate-600">{acc.email}</div>
                <div className="text-xs text-slate-500 mt-1">{acc.note}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Thông tin phiên người dùng hiện tại */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-lg bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700">
            <UserCircle size={24} weight="duotone" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-900">{user.full_name}</span>
              <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-teal-100 text-teal-900">
                {user.role}
              </span>
            </div>
            <div className="text-xs text-slate-600 mt-0.5">
              {user.email} · {user.department_name || "Toàn viện"} · Ca trực{" "}
              <span className="font-mono">
                {String(user.shift_start_hour).padStart(2, "0")}:00–{String(user.shift_end_hour).padStart(2, "0")}:00
              </span>
            </div>
          </div>
        </div>
        <div className="text-xs text-slate-600 font-mono bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200">
          JWT active · {records.length} hồ sơ trong phạm vi quyền
        </div>
      </div>

      {/* Danh sách bệnh án & chi tiết */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText size={18} weight="duotone" className="text-teal-700" />
              <h3 className="text-sm font-semibold text-slate-900">Hồ sơ bệnh án được phép xem</h3>
            </div>
            <span className="text-xs font-mono text-slate-500">GET /api/v1/records</span>
          </div>

          {loadingRecords ? (
            <div className="p-6 text-sm text-slate-500">Đang tải hồ sơ từ EHR Core qua Gateway...</div>
          ) : recordsError ? (
            <div className="p-4 m-4 rounded-lg border border-rose-200 bg-rose-50 text-sm text-rose-800">
              {recordsError}
            </div>
          ) : records.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">Không có hồ sơ bệnh án nào trong phạm vi tài khoản này.</div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
              {records.map((rec) => (
                <button
                  key={rec.id}
                  type="button"
                  onClick={() => setSelectedRecord(rec)}
                  className={`w-full text-left px-4 py-3 transition cursor-pointer ${
                    selectedRecord?.id === rec.id ? "bg-teal-50/70" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      #{rec.id} · {rec.patient_name}
                    </span>
                    <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                      {rec.icd10_code}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5 truncate">{rec.diagnosis}</div>
                  <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                    <span>{rec.department_name}</span>
                    {rec.sensitivity_level === "RESTRICTED" && (
                      <span className="font-mono font-semibold text-rose-700">RESTRICTED</span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
          {selectedRecord ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <div className="text-xs font-mono text-slate-500">
                    Mã BN: {selectedRecord.patient_code} · Mã hồ sơ #{selectedRecord.id}
                  </div>
                  <h3 className="text-lg font-semibold text-slate-900 mt-0.5">{selectedRecord.patient_name}</h3>
                  <div className="text-sm text-teal-800 font-medium">{selectedRecord.department_name}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono px-2 py-1 rounded bg-slate-100 text-slate-800 border border-slate-200">
                    ICD-10: {selectedRecord.icd10_code}
                  </span>
                  <span
                    className={`text-xs font-mono px-2 py-1 rounded font-semibold ${
                      selectedRecord.sensitivity_level === "RESTRICTED"
                        ? "bg-rose-100 text-rose-800"
                        : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {selectedRecord.sensitivity_level}
                  </span>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">Chẩn đoán</div>
                <div className="text-sm text-slate-900 font-medium">{selectedRecord.diagnosis}</div>
              </div>

              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Chỉ số sinh hiệu
                </div>
                <div className="text-sm font-mono text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  {selectedRecord.vitals_summary}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Diễn tiến & ghi chú lâm sàng
                </div>
                <p className="text-sm text-slate-700 leading-relaxed">{selectedRecord.clinical_notes}</p>
              </div>
            </div>
          ) : (
            <div className="text-sm text-slate-500 py-12 text-center">Chọn một hồ sơ ở cột bên trái để xem chi tiết.</div>
          )}
        </div>
      </div>

      {/* Bảng kiểm thử tấn công phân quyền trực tiếp (gửi HTTP thật qua AI Gateway) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <ShieldWarning size={20} weight="duotone" className="text-amber-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Kiểm thử trực tiếp API phân quyền qua AI Gateway (Live HTTP Probe)
              </h3>
              <p className="text-xs text-slate-600">
                Gửi request HTTP thật bằng JWT đang đăng nhập để kiểm chứng BOLA/IDOR, BFLA, BOPLA hoặc truy cập chéo khoa.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={simOffShift}
              onChange={(e) => setSimOffShift(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            Giả lập giờ ca đêm (02:00 AM via X-Demo-Hour)
          </label>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="probe-id" className="block text-xs font-medium text-slate-700 mb-1">
              Record ID (1–12)
            </label>
            <input
              id="probe-id"
              type="number"
              min={1}
              max={12}
              value={probeRecordId}
              onChange={(e) => setProbeRecordId(e.target.value)}
              className="w-24 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
            />
          </div>

          <button
            type="button"
            disabled={probeBusy}
            onClick={() => runProbe(`BOLA/Insider GET /records/${probeRecordId}`, "GET", `/api/v1/records/${probeRecordId}`)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <PaperPlaneTilt size={15} weight="bold" />
            GET /api/v1/records/{probeRecordId}
          </button>

          <button
            type="button"
            disabled={probeBusy}
            onClick={() => runProbe("BFLA Admin Export", "GET", "/api/v1/admin/export-records")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer disabled:opacity-50"
          >
            <LockKey size={15} weight="bold" />
            Test BFLA: Export toàn viện
          </button>

          <button
            type="button"
            disabled={probeBusy}
            onClick={() =>
              runProbe("BOPLA Mass Assignment", "PATCH", `/api/v1/records/${probeRecordId}`, {
                vitals_summary: "HA 120/80 mmHg (Test BOPLA)",
                status: "FINALIZED",
                department_id: 3,
                role: "ADMIN",
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-900 hover:bg-rose-100 cursor-pointer disabled:opacity-50"
          >
            <ShieldWarning size={15} weight="bold" />
            Test BOPLA: Chèn trường nhạy cảm
          </button>
        </div>

        {probeResult && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="font-semibold text-slate-800">{probeLabel}</span>
              <span
                className={`px-2 py-0.5 rounded font-semibold ${
                  probeResult.status >= 400 ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"
                }`}
              >
                HTTP {probeResult.status}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-800">
                Decision: {probeResult.decision}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-800">
                Class: {probeResult.predictedClass}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-800 tabular-nums">
                Risk: {probeResult.riskScore}
              </span>
            </div>
            <pre className="text-xs font-mono text-slate-700 overflow-x-auto max-h-48 bg-white border border-slate-200 rounded p-2.5">
              {JSON.stringify(probeResult.data, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
