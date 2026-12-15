import { useEffect, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  ArrowClockwise,
  FirstAidKit,
  GlobeHemisphereEast,
  Moon,
  ShieldCheck,
  SignOut,
  Sun,
  X,
} from "@phosphor-icons/react";
import { EhrWorkspace } from "./components/EhrWorkspace";
import { SocWorkspace, type SocSubTab } from "./components/SocWorkspace";
import { ToastProvider, useToast } from "./components/ui/ToastProvider";
import {
  getDefaultGatewayUrl,
  resetGatewayUrl,
  saveGatewayUrl,
} from "./lib/api";
import type { UserSummary } from "./types";

type ActiveView = "ehr" | "soc";
type ThemeMode = "light" | "dark";

const THEME_STORAGE_KEY = "aegishealth_theme";
const VALID_SOC_TABS: SocSubTab[] = ["live", "sessions", "analytics", "reports"];

function readUrlState(): { view: ActiveView; socTab: SocSubTab } {
  const params = new URLSearchParams(window.location.search);
  const view: ActiveView = params.get("view") === "ehr" ? "ehr" : "soc";
  const rawTab = params.get("tab") as SocSubTab | null;
  const socTab: SocSubTab = rawTab && VALID_SOC_TABS.includes(rawTab) ? rawTab : "live";
  return { view, socTab };
}

function writeUrlState(view: ActiveView, socTab: SocSubTab) {
  const url = new URL(window.location.href);
  url.searchParams.set("view", view);
  if (view === "soc") {
    url.searchParams.set("tab", socTab);
  } else {
    url.searchParams.delete("tab");
  }
  window.history.replaceState({}, "", url.toString());
}

function AppShell() {
  const { pushToast } = useToast();
  const initial = readUrlState();

  const [activeView, setActiveView] = useState<ActiveView>(initial.view);
  const [socTab, setSocTab] = useState<SocSubTab>(initial.socTab);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === "dark" ? "dark" : "light";
  });

  const [gatewayUrl, setGatewayUrl] = useState<string>(() => getDefaultGatewayUrl());
  const [editingGateway, setEditingGateway] = useState(false);
  const [draftGateway, setDraftGateway] = useState(gatewayUrl);

  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserSummary | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  useEffect(() => {
    writeUrlState(activeView, socTab);
  }, [activeView, socTab]);

  useEffect(() => {
    function onPopState() {
      const next = readUrlState();
      setActiveView(next.view);
      setSocTab(next.socTab);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (!editingGateway) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setEditingGateway(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingGateway]);

  function handleSaveGateway(e: React.FormEvent) {
    e.preventDefault();
    if (!draftGateway.trim()) return;
    const saved = saveGatewayUrl(draftGateway);
    setGatewayUrl(saved);
    setEditingGateway(false);
    pushToast({
      tone: "info",
      title: "Đã cập nhật địa chỉ AI Gateway",
      description: saved,
    });
  }

  function handleResetGateway() {
    const restored = resetGatewayUrl();
    setGatewayUrl(restored);
    setDraftGateway(restored);
    setEditingGateway(false);
    pushToast({
      tone: "info",
      title: "Đã khôi phục địa chỉ Gateway mặc định",
      description: restored,
    });
  }

  function handleLogout() {
    setToken(null);
    setUser(null);
    pushToast({
      tone: "info",
      title: "Đã đăng xuất phiên EHR",
    });
  }

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 rounded-lg bg-[var(--accent-brand)] px-3 py-2 text-xs font-semibold text-white"
      >
        Bỏ qua điều hướng tới nội dung chính
      </a>

      {/* Thanh điều hướng cố định 1 dòng, chiều cao đúng 64px */}
      <header className="sticky top-0 z-30 h-16 bg-[var(--bg-surface)]/95 backdrop-blur-xs border-b border-[var(--border-default)] transition-colors">
        <div className="max-w-[1440px] h-full mx-auto px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* Nhận diện thương hiệu */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 shrink-0 rounded-lg bg-[var(--accent-brand)] text-white flex items-center justify-center">
              <ShieldCheck size={20} weight="fill" aria-hidden="true" />
            </div>
            <div className="leading-tight min-w-0">
              <div className="font-bold text-sm sm:text-base tracking-tight text-[var(--text-primary)] truncate">
                AegisHealth
              </div>
              <div className="text-[11px] text-[var(--text-muted)] hidden md:block truncate">
                Hồ sơ Y tế &amp; AI Phòng thủ Phân quyền API
              </div>
            </div>
          </div>

          {/* Chuyển đổi không gian EHR ↔ SOC bằng Shared-Element layoutId */}
          <nav
            aria-label="Phân hệ chính"
            className="inline-flex items-center rounded-lg bg-[var(--bg-subtle)] p-1 border border-[var(--border-default)]"
          >
            {(
              [
                { id: "ehr", label: "Cổng Hồ sơ Y tế", Icon: FirstAidKit },
                { id: "soc", label: "Trung tâm SOC AI", Icon: ShieldCheck },
              ] as const
            ).map(({ id, label, Icon }) => {
              const isActive = activeView === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveView(id)}
                  className={`relative inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    isActive
                      ? "text-[var(--accent-brand-text)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="top-nav-pill"
                      transition={{ type: "spring", stiffness: 440, damping: 34 }}
                      className="absolute inset-0 rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)]"
                      style={{ boxShadow: "var(--shadow-card)" }}
                    />
                  )}
                  <Icon size={15} weight="duotone" className="relative z-10" aria-hidden="true" />
                  <span className="relative z-10">{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Thanh công cụ phải: LAN Gateway, Light/Dark, User */}
          <div className="flex items-center gap-2">
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setDraftGateway(gatewayUrl);
                  setEditingGateway((v) => !v);
                }}
                title="Đổi địa chỉ AI Gateway khi chạy 3 máy mạng LAN"
                aria-label="Cấu hình địa chỉ AI Gateway"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-secondary)] hover:border-[var(--accent-brand)] hover:text-[var(--text-primary)] active:scale-[0.98] transition-transform cursor-pointer"
              >
                <GlobeHemisphereEast
                  size={15}
                  weight="duotone"
                  className="text-[var(--accent-brand)] shrink-0"
                  aria-hidden="true"
                />
                <span className="hidden lg:inline max-w-[200px] truncate">{gatewayUrl}</span>
              </button>

              <AnimatePresence>
                {editingGateway && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] surface-card rounded-xl p-3.5 z-40 space-y-2.5"
                    style={{ boxShadow: "var(--shadow-modal)" }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        Địa chỉ AI Security Gateway
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditingGateway(false)}
                        aria-label="Đóng"
                        className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <X size={14} weight="bold" aria-hidden="true" />
                      </button>
                    </div>
                    <form onSubmit={handleSaveGateway} className="space-y-2">
                      <input
                        type="url"
                        value={draftGateway}
                        onChange={(e) => setDraftGateway(e.target.value)}
                        spellCheck={false}
                        placeholder="http://192.168.1.55:8000"
                        className="w-full rounded-lg aegis-input px-2.5 py-1.5 text-xs font-mono"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={handleResetGateway}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <ArrowClockwise size={13} aria-hidden="true" />
                          Mặc định
                        </button>
                        <button
                          type="submit"
                          className="rounded-lg bg-[var(--accent-brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] active:scale-[0.98] transition-transform cursor-pointer"
                        >
                          Áp dụng
                        </button>
                      </div>
                    </form>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Chuyển đổi Light Clinical ↔ SOC Night-Watch Dark */}
            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
              aria-label={theme === "light" ? "Bật chế độ tối SOC Night-Watch" : "Chuyển về chế độ sáng Clinical"}
              title={theme === "light" ? "Chế độ tối (SOC Night-Watch)" : "Chế độ sáng (Light Clinical)"}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-brand)] active:scale-[0.96] transition-transform cursor-pointer"
            >
              {theme === "light" ? (
                <Moon size={16} weight="duotone" aria-hidden="true" />
              ) : (
                <Sun size={16} weight="duotone" aria-hidden="true" />
              )}
            </button>

            {user && (
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Đăng xuất phiên EHR"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.98] transition-transform cursor-pointer"
              >
                <SignOut size={14} weight="bold" aria-hidden="true" />
                <span className="hidden sm:inline">Đăng xuất</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Nội dung chính với chuyển cảnh crossfade mượt */}
      <main id="main-content" className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeView}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            {activeView === "ehr" ? (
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
              <SocWorkspace
                gatewayUrl={gatewayUrl}
                activeTab={socTab}
                onTabChange={setSocTab}
                adminBearerToken={user?.role === "ADMIN" ? token : null}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        <AppShell />
      </ToastProvider>
    </MotionConfig>
  );
}
