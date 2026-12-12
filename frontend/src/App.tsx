import { useState } from "react";
import {
  FirstAidKit,
  GlobeHemisphereEast,
  ShieldCheck,
  SignOut,
} from "@phosphor-icons/react";
import { EhrWorkspace } from "./components/EhrWorkspace";
import { SocWorkspace } from "./components/SocWorkspace";
import { getDefaultGatewayUrl, saveGatewayUrl } from "./lib/api";
import type { UserSummary } from "./types";

export default function App() {
  const [activeTab, setActiveTab] = useState<"ehr" | "soc">("soc");
  const [gatewayUrl, setGatewayUrl] = useState<string>(() => getDefaultGatewayUrl());
  const [editingGateway, setEditingGateway] = useState(false);
  const [draftGateway, setDraftGateway] = useState(gatewayUrl);

  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserSummary | null>(null);

  function handleSaveGateway(e: React.FormEvent) {
    e.preventDefault();
    if (!draftGateway.trim()) return;
    const saved = saveGatewayUrl(draftGateway);
    setGatewayUrl(saved);
    setEditingGateway(false);
  }

  return (
    <div className="min-h-dvh flex flex-col bg-slate-50 text-slate-900">
      {/* Thanh điều hướng cố định 1 dòng gọn gàng */}
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-teal-700 text-white flex items-center justify-center">
              <ShieldCheck size={20} weight="fill" />
            </div>
            <div className="leading-tight">
              <div className="font-bold text-slate-900 text-base tracking-tight">AegisHealth</div>
              <div className="text-[11px] text-slate-500 hidden sm:block">
                Hồ sơ Y tế & AI Phòng thủ Phân quyền API
              </div>
            </div>
          </div>

          {/* Chuyển đổi không gian EHR / SOC */}
          <nav className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200">
            <button
              type="button"
              onClick={() => setActiveTab("ehr")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                activeTab === "ehr"
                  ? "bg-white text-teal-800 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <FirstAidKit size={15} weight="duotone" />
              Cổng Hồ sơ Y tế
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("soc")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                activeTab === "soc"
                  ? "bg-white text-teal-800 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <ShieldCheck size={15} weight="duotone" />
              Trung tâm SOC AI
            </button>
          </nav>

          {/* Địa chỉ AI Gateway (đổi linh hoạt cho demo 3 máy LAN) & đăng xuất */}
          <div className="flex items-center gap-2.5">
            {editingGateway ? (
              <form onSubmit={handleSaveGateway} className="flex items-center gap-1.5">
                <input
                  type="url"
                  value={draftGateway}
                  onChange={(e) => setDraftGateway(e.target.value)}
                  placeholder="http://192.168.1.20:8000"
                  className="w-52 rounded-md border border-teal-500 px-2.5 py-1 text-xs font-mono text-slate-900 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-md bg-teal-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                >
                  Lưu
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setDraftGateway(gatewayUrl);
                  setEditingGateway(true);
                }}
                title="Bấm để đổi địa chỉ IP AI Gateway khi chạy 3 máy qua mạng LAN"
                className="hidden md:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-mono text-slate-700 hover:border-teal-500 hover:text-teal-800 cursor-pointer"
              >
                <GlobeHemisphereEast size={15} className="text-teal-700" />
                {gatewayUrl}
              </button>
            )}

            {user && (
              <button
                type="button"
                onClick={() => {
                  setToken(null);
                  setUser(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <SignOut size={14} />
                <span className="hidden sm:inline">Đăng xuất</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1400px] w-full mx-auto px-4 sm:px-6 py-6">
        {activeTab === "ehr" ? (
          <EhrWorkspace
            gatewayUrl={gatewayUrl}
            token={token}
            user={user}
            onAuthSuccess={(tk, u) => {
              setToken(tk);
              setUser(u);
            }}
          />
        ) : (
          <SocWorkspace gatewayUrl={gatewayUrl} />
        )}
      </main>
    </div>
  );
}
