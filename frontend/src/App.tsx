import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  ArrowClockwise,
  CalendarBlank,
  ChartBar,
  ClipboardText,
  FileText,
  Flask,
  GlobeHemisphereEast,
  Heartbeat,
  Key,
  List,
  Moon,
  Pill,
  Pulse,
  SidebarSimple,
  SignOut,
  Sun,
  UserCircle,
  UserGear,
  Users,
  X,
} from "@phosphor-icons/react";
import { AuthPage } from "./components/auth/AuthPage";
import { EhrWorkspace, type EhrSubView } from "./components/EhrWorkspace";
import { SocWorkspace, type SocSubTab } from "./components/SocWorkspace";
import { BrandWordmark } from "./components/ui/BrandWordmark";
import { ToastProvider, useToast } from "./components/ui/ToastProvider";
import {
  ApiRequestError,
  changePasswordApi,
  clearAuthSession,
  fetchMeApi,
  getDefaultGatewayUrl,
  loadAuthSession,
  logoutApi,
  resetGatewayUrl,
  saveAuthSession,
  saveGatewayUrl,
} from "./lib/api";
import type { UserSummary } from "./types";

type ActiveView = "ehr" | "soc";
type AuthMode = "signin" | "signup";
type ThemeMode = "light" | "dark";

const THEME_STORAGE_KEY = "aegishealth_theme";
const SIDEBAR_STORAGE_KEY = "aegishealth_sidebar_collapsed";
const VALID_SOC_TABS: SocSubTab[] = ["live", "sessions", "analytics", "reports"];
const VALID_EHR_TABS: EhrSubView[] = ["records", "patients", "prescriptions", "labs", "appointments", "admin"];

interface ParsedRoute {
  authMode: AuthMode;
  view: ActiveView | null;
  socTab: SocSubTab;
  ehrTab: EhrSubView;
  patientId: number | null;
}

function readUrlState(): ParsedRoute {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const params = new URLSearchParams(window.location.search);
  const authMode: AuthMode =
    path === "/register" || params.get("mode") === "register" ? "signup" : "signin";

  let view: ActiveView | null = null;
  if (path === "/soc" || params.get("view") === "soc") {
    view = "soc";
  } else if (path === "/ehr" || params.get("view") === "ehr") {
    view = "ehr";
  }

  const rawTab = params.get("tab");
  const socTab: SocSubTab =
    rawTab && VALID_SOC_TABS.includes(rawTab as SocSubTab) ? (rawTab as SocSubTab) : "live";
  const ehrTab: EhrSubView =
    rawTab && VALID_EHR_TABS.includes(rawTab as EhrSubView) ? (rawTab as EhrSubView) : "records";

  const rawPatient = params.get("patient");
  const parsedPid = rawPatient && /^\d+$/.test(rawPatient) ? Number(rawPatient) : null;

  return { authMode, view, socTab, ehrTab, patientId: parsedPid };
}

function writeAuthUrl(authMode: AuthMode) {
  const targetPath = authMode === "signup" ? "/register" : "/login";
  if (window.location.pathname !== targetPath || window.location.search !== "") {
    window.history.replaceState({}, "", targetPath);
  }
}

function writeWorkspaceUrl(
  view: ActiveView,
  socTab: SocSubTab,
  ehrTab: EhrSubView,
  patientId: number | null,
  isPatientRole = false
) {
  const targetPath = view === "soc" ? "/soc" : "/ehr";
  const targetTab = view === "soc" ? socTab : ehrTab;
  const patientSuffix =
    !isPatientRole && view === "ehr" && (ehrTab === "records" || ehrTab === "patients") && patientId
      ? `&patient=${patientId}`
      : "";
  const targetUrl = `${targetPath}?tab=${targetTab}${patientSuffix}`;
  if (`${window.location.pathname}${window.location.search}` !== targetUrl) {
    window.history.replaceState({}, "", targetUrl);
  }
}

const SOC_NAV_ITEMS: Array<{ id: SocSubTab; label: string; Icon: typeof Pulse }> = [
  { id: "live", label: "Tổng quan & Sự cố", Icon: Pulse },
  { id: "sessions", label: "Phiên sống & Cô lập", Icon: Users },
  { id: "analytics", label: "Phân tích ML", Icon: ChartBar },
  { id: "reports", label: "Báo cáo & Audit", Icon: ClipboardText },
];

const EHR_NAV_ITEMS: Array<{
  id: EhrSubView;
  label: string;
  Icon: typeof FileText;
  adminOnly?: boolean;
}> = [
  { id: "appointments", label: "Lịch khám & Hàng đợi", Icon: CalendarBlank },
  { id: "records", label: "Hồ sơ Bệnh án", Icon: FileText },
  { id: "patients", label: "Danh bạ Bệnh nhân", Icon: Users },
  { id: "admin", label: "Quản trị Bệnh viện", Icon: UserGear, adminOnly: true },
];

const PATIENT_NAV_ITEMS: Array<{
  id: EhrSubView;
  label: string;
  Icon: typeof FileText;
}> = [
  { id: "records", label: "Hồ sơ Sức khỏe", Icon: Heartbeat },
  { id: "prescriptions", label: "Đơn thuốc điện tử", Icon: Pill },
  { id: "labs", label: "Kết quả Xét nghiệm", Icon: Flask },
  { id: "appointments", label: "Lịch khám của tôi", Icon: CalendarBlank },
];

function AppShell() {
  const { pushToast } = useToast();
  const initialRoute = readUrlState();
  const initialSession = loadAuthSession();

  const [token, setToken] = useState<string | null>(initialSession?.token ?? null);
  const [user, setUser] = useState<UserSummary | null>(initialSession?.user ?? null);
  const [authMode, setAuthMode] = useState<AuthMode>(initialRoute.authMode);

  const [activeView, setActiveView] = useState<ActiveView>(() => {
    if (initialSession?.user.role === "ADMIN") {
      return initialRoute.view ?? "soc";
    }
    return "ehr";
  });
  const [socTab, setSocTab] = useState<SocSubTab>(initialRoute.socTab);
  const [ehrTab, setEhrTab] = useState<EhrSubView>(initialRoute.ehrTab);
  const [selectedPatientId, setSelectedPatientId] = useState<number | null>(initialRoute.patientId);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === "dark" ? "dark" : "light";
  });

  const [gatewayUrl, setGatewayUrl] = useState<string>(() => getDefaultGatewayUrl());
  const [gatewayModalOpen, setGatewayModalOpen] = useState(false);
  const [draftGateway, setDraftGateway] = useState(gatewayUrl);

  // Modal đổi mật khẩu tài khoản hiện tại
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [currentPwd, setCurrentPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [savingPwd, setSavingPwd] = useState(false);

  const isAuthenticated = Boolean(token && user);
  const isAdmin = user?.role === "ADMIN";
  const isPatient = user?.role === "PATIENT";
  const effectiveView: ActiveView = isAdmin ? activeView : "ehr";
  const effectiveEhrTab: EhrSubView = isPatient
    ? ehrTab === "patients" || ehrTab === "admin"
      ? "records"
      : ehrTab
    : ehrTab === "prescriptions" || ehrTab === "labs" || (!isAdmin && ehrTab === "admin")
    ? "records"
    : ehrTab;
  const visibleEhrNavItems = isPatient
    ? PATIENT_NAV_ITEMS
    : EHR_NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, sidebarCollapsed ? "1" : "0");
  }, [sidebarCollapsed]);

  // Xác thực lại JWT lưu trong sessionStorage khi tải lại trang hoặc đổi Gateway
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchMeApi(gatewayUrl, token)
      .then((freshUser) => {
        if (cancelled) return;
        setUser(freshUser);
        saveAuthSession(token, freshUser);
        if (freshUser.role !== "ADMIN") {
          setActiveView("ehr");
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiRequestError && (err.status === 401 || err.status === 403)) {
          clearAuthSession();
          setToken(null);
          setUser(null);
          setAuthMode("signin");
          pushToast({
            tone: "warning",
            title: "Phiên đăng nhập không còn hiệu lực",
            description: err.message,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [gatewayUrl, token, pushToast]);

  // Đồng bộ URL sạch (/login, /register, /soc?tab=..., /ehr?tab=...) & tiêu đề tab trình duyệt
  useEffect(() => {
    if (!isAuthenticated) {
      writeAuthUrl(authMode);
      document.title =
        authMode === "signup"
          ? "Đăng ký Bệnh nhân · AegisHealth"
          : "Đăng nhập · AegisHealth";
      return;
    }

    writeWorkspaceUrl(effectiveView, socTab, effectiveEhrTab, selectedPatientId, isPatient);
    const title =
      effectiveView === "soc"
        ? SOC_NAV_ITEMS.find((i) => i.id === socTab)?.label ?? "Trung tâm SOC AI"
        : isPatient
        ? PATIENT_NAV_ITEMS.find((i) => i.id === effectiveEhrTab)?.label ?? "Sổ sức khỏe cá nhân"
        : selectedPatientId && (effectiveEhrTab === "records" || effectiveEhrTab === "patients")
        ? "Trang Hồ sơ Bệnh nhân"
        : EHR_NAV_ITEMS.find((i) => i.id === effectiveEhrTab)?.label ?? "Cổng Hồ sơ Y tế";
    document.title = `${title} · AegisHealth`;
  }, [isAuthenticated, authMode, effectiveView, socTab, effectiveEhrTab, selectedPatientId, isPatient]);

  useEffect(() => {
    function onPopState() {
      const next = readUrlState();
      setAuthMode(next.authMode);
      if (next.view) {
        setActiveView(next.view);
      }
      setSocTab(next.socTab);
      setEhrTab(next.ehrTab);
      setSelectedPatientId(next.patientId);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (!gatewayModalOpen && !mobileMenuOpen && !pwdModalOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setGatewayModalOpen(false);
        setMobileMenuOpen(false);
        if (!savingPwd) setPwdModalOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [gatewayModalOpen, mobileMenuOpen, pwdModalOpen, savingPwd]);

  function handleAuthSuccess(nextToken: string, nextUser: UserSummary) {
    saveAuthSession(nextToken, nextUser);
    setToken(nextToken);
    setUser(nextUser);
    setSelectedPatientId(nextUser.role === "PATIENT" ? nextUser.patient_id ?? null : null);
    setMobileMenuOpen(false);
    if (nextUser.role === "ADMIN") {
      setActiveView("soc");
      setSocTab("live");
    } else {
      setActiveView("ehr");
      setEhrTab("records");
    }
  }

  const handleSessionRevoked = useCallback(
    (reason: string) => {
      clearAuthSession();
      setToken(null);
      setUser(null);
      setAuthMode("signin");
      setMobileMenuOpen(false);
      pushToast({
        tone: "error",
        title: "Phiên làm việc đã bị thu hồi",
        description: reason,
      });
    },
    [pushToast]
  );

  async function handleLogout() {
    const activeToken = token;
    if (activeToken) {
      try {
        await logoutApi(gatewayUrl, activeToken);
      } catch {
        // Vẫn xóa phiên cục bộ nếu Gateway tạm không phản hồi
      }
    }
    clearAuthSession();
    setToken(null);
    setUser(null);
    setSelectedPatientId(null);
    setAuthMode("signin");
    setMobileMenuOpen(false);
    setPwdModalOpen(false);
    pushToast({
      tone: "info",
      title: "Đã đăng xuất khỏi AegisHealth",
      description: "JWT phiên làm việc cũ đã được thu hồi trên AI Security Gateway.",
    });
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (newPwd.length < 8) {
      setPwdError("Mật khẩu mới cần tối thiểu 8 ký tự.");
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdError("Xác nhận mật khẩu mới chưa khớp.");
      return;
    }
    setSavingPwd(true);
    setPwdError(null);
    try {
      const res = await changePasswordApi(gatewayUrl, token, {
        current_password: currentPwd,
        new_password: newPwd,
      });
      saveAuthSession(res.access_token, res.user);
      setToken(res.access_token);
      setUser(res.user);
      setPwdModalOpen(false);
      setCurrentPwd("");
      setNewPwd("");
      setConfirmPwd("");
      pushToast({
        tone: "success",
        title: "Đã đổi mật khẩu thành công",
        description: "JWT cũ đã bị thu hồi tự động và phiên mới đã được kích hoạt.",
      });
    } catch (err: unknown) {
      setPwdError(err instanceof Error ? err.message : "Đổi mật khẩu thất bại.");
    } finally {
      setSavingPwd(false);
    }
  }

  function navigateSoc(tab: SocSubTab) {
    if (!isAdmin) return;
    setActiveView("soc");
    setSocTab(tab);
    setMobileMenuOpen(false);
  }

  function navigateEhr(tab: EhrSubView) {
    if (tab === "admin" && !isAdmin) return;
    setActiveView("ehr");
    setEhrTab(tab);
    setSelectedPatientId(user?.role === "PATIENT" ? user.patient_id ?? null : null);
    setMobileMenuOpen(false);
  }

  function handleSaveGateway(e: React.FormEvent) {
    e.preventDefault();
    if (!draftGateway.trim()) return;
    const saved = saveGatewayUrl(draftGateway);
    setGatewayUrl(saved);
    setGatewayModalOpen(false);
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
    setGatewayModalOpen(false);
    pushToast({
      tone: "info",
      title: "Đã khôi phục địa chỉ Gateway mặc định",
      description: restored,
    });
  }

  const pageTitle =
    effectiveView === "soc"
      ? SOC_NAV_ITEMS.find((i) => i.id === socTab)?.label ?? "Trung tâm SOC AI"
      : isPatient
      ? PATIENT_NAV_ITEMS.find((i) => i.id === effectiveEhrTab)?.label ?? "Hồ sơ Sức khỏe"
      : selectedPatientId && (effectiveEhrTab === "records" || effectiveEhrTab === "patients")
      ? "Trang Hồ sơ Bệnh nhân"
      : EHR_NAV_ITEMS.find((i) => i.id === effectiveEhrTab)?.label ?? "Cổng Hồ sơ Y tế";
  const sectionLabel =
    effectiveView === "soc"
      ? "Trung tâm SOC AI"
      : isPatient
      ? "Sổ sức khỏe cá nhân"
      : "Cổng Hồ sơ Y tế";

  function renderSidebarContent(isMobileDrawer: boolean) {
    const compact = !isMobileDrawer && sidebarCollapsed;
    return (
      <div className="flex flex-col h-full">
        {/* Đầu Obsidian Rail: căn thẳng hàng 52px với topbar + chữ thương hiệu sáng & ánh halftone dịu */}
        <div
          className={`sidebar-brand-zone shrink-0 h-[52px] border-b border-[var(--rail-border)] flex items-center ${
            compact ? "justify-center px-2" : "justify-between px-4 gap-2"
          }`}
        >
          {compact ? (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              title="aegishealth✦ · Mở rộng thanh bên"
              aria-label="Mở rộng thanh bên"
              className="relative z-10 h-9 w-9 rounded-lg border border-transparent hover:border-[var(--rail-active-border)] hover:bg-[var(--rail-active-bg)] flex items-center justify-center cursor-pointer transition-colors"
            >
              <BrandWordmark compact tone="auto" />
            </button>
          ) : (
            <>
              <div className="relative z-10 min-w-0 flex items-center">
                <BrandWordmark size="sm" tone="auto" />
              </div>
              {isMobileDrawer ? (
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Đóng trình đơn"
                  className="relative z-10 rounded-md p-1.5 text-[var(--rail-muted)] hover:text-[var(--rail-text-strong)] hover:bg-[var(--rail-hover)] cursor-pointer transition-colors"
                >
                  <X size={15} weight="bold" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(true)}
                  title="Thu gọn thanh bên"
                  aria-label="Thu gọn thanh bên"
                  className="relative z-10 rounded-md p-1.5 text-[var(--rail-muted)] hover:text-[var(--rail-text-strong)] hover:bg-[var(--rail-hover)] cursor-pointer transition-colors"
                >
                  <SidebarSimple size={15} weight="duotone" aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </div>

        {/* Điều hướng phân quyền chuẩn thực tế: ADMIN thấy SOC + EHR, vai trò khác chỉ thấy EHR */}
        <nav aria-label="Điều hướng hệ thống" className="flex-1 overflow-y-auto px-2.5 py-4 space-y-6">
          {isAdmin && (
            <div className="space-y-1">
              {!compact && (
                <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--rail-muted)]">
                  Trung tâm SOC AI
                </div>
              )}
              {SOC_NAV_ITEMS.map(({ id, label, Icon }) => {
                const active = effectiveView === "soc" && socTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    title={compact ? label : undefined}
                    onClick={() => navigateSoc(id)}
                    className={`relative w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium cursor-pointer transition-colors ${
                      compact ? "justify-center" : ""
                    } ${
                      active
                        ? "text-[var(--rail-active-text)] font-semibold"
                        : "text-[var(--rail-text)] hover:text-[var(--rail-text-strong)] hover:bg-[var(--rail-hover)]"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId={isMobileDrawer ? "mobile-nav-active" : "sidebar-nav-active"}
                        transition={{ type: "spring", stiffness: 450, damping: 35 }}
                        style={{ boxShadow: "var(--rail-active-shadow)" }}
                        className="absolute inset-0 rounded-lg bg-[var(--rail-active-bg)] border border-[var(--rail-active-border)]"
                      />
                    )}
                    <Icon
                      size={17}
                      weight={active ? "fill" : "duotone"}
                      className="relative z-10 shrink-0"
                      aria-hidden="true"
                    />
                    {!compact && <span className="relative z-10 truncate">{label}</span>}
                  </button>
                );
              })}
            </div>
          )}

          {/* Nhóm Cổng Hồ sơ Y tế / Sổ sức khỏe Bệnh nhân */}
          <div className={`space-y-1 ${isAdmin ? "pt-3 border-t border-[var(--rail-border)]" : ""}`}>
            {!compact && (
              <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--rail-muted)]">
                {isPatient ? "Sổ sức khỏe cá nhân" : "Cổng Bệnh viện (EHR)"}
              </div>
            )}
            {visibleEhrNavItems.map(({ id, label, Icon }) => {
              const active = effectiveView === "ehr" && effectiveEhrTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={compact ? label : undefined}
                  onClick={() => navigateEhr(id)}
                  className={`relative w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium cursor-pointer transition-colors ${
                    compact ? "justify-center" : ""
                  } ${
                    active
                      ? "text-[var(--rail-active-text)] font-semibold"
                      : "text-[var(--rail-text)] hover:text-[var(--rail-text-strong)] hover:bg-[var(--rail-hover)]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId={isMobileDrawer ? "mobile-nav-active" : "sidebar-nav-active"}
                      transition={{ type: "spring", stiffness: 450, damping: 35 }}
                      style={{ boxShadow: "var(--rail-active-shadow)" }}
                      className="absolute inset-0 rounded-lg bg-[var(--rail-active-bg)] border border-[var(--rail-active-border)]"
                    />
                  )}
                  <Icon
                    size={17}
                    weight={active ? "fill" : "duotone"}
                    className="relative z-10 shrink-0"
                    aria-hidden="true"
                  />
                  {!compact && <span className="relative z-10 truncate">{label}</span>}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Chân thanh điều hướng: LAN Gateway & Theme */}
        <div className="p-2.5 border-t border-[var(--rail-border)] space-y-1.5">
          {compact && !isMobileDrawer && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              title="Mở rộng thanh bên"
              aria-label="Mở rộng thanh bên"
              className="w-full flex items-center justify-center rounded-lg p-2 text-[var(--rail-muted)] hover:text-[var(--rail-text-strong)] hover:bg-[var(--rail-hover)] cursor-pointer"
            >
              <SidebarSimple size={17} weight="duotone" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setDraftGateway(gatewayUrl);
              setGatewayModalOpen(true);
            }}
            title={`AI Gateway: ${gatewayUrl}`}
            className={`w-full flex items-center gap-2 rounded-lg border border-[var(--rail-border)] bg-[var(--rail-surface)] px-2.5 py-1.5 text-[11px] font-mono text-[var(--rail-text)] hover:border-[var(--accent-brand-border)] hover:text-[var(--rail-text-strong)] cursor-pointer transition-colors ${
              compact ? "justify-center" : ""
            }`}
          >
            <GlobeHemisphereEast
              size={15}
              weight="duotone"
              className="text-[var(--accent-brand)] shrink-0"
              aria-hidden="true"
            />
            {!compact && <span className="truncate">{gatewayUrl.replace(/^https?:\/\//, "")}</span>}
          </button>

          <button
            type="button"
            onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
            title={theme === "light" ? "Chuyển sang chế độ tối SOC" : "Chuyển sang chế độ sáng Clinical"}
            className={`w-full flex items-center gap-2 rounded-lg border border-[var(--rail-border)] bg-transparent px-2.5 py-1.5 text-xs font-medium text-[var(--rail-muted)] hover:text-[var(--rail-text-strong)] hover:bg-[var(--rail-hover)] cursor-pointer transition-colors ${
              compact ? "justify-center" : ""
            }`}
          >
            {theme === "light" ? (
              <Moon size={15} weight="duotone" className="shrink-0" aria-hidden="true" />
            ) : (
              <Sun size={15} weight="duotone" className="shrink-0 text-amber-300" aria-hidden="true" />
            )}
            {!compact && <span>{theme === "light" ? "Chế độ tối SOC" : "Chế độ sáng Clinical"}</span>}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <AnimatePresence mode="wait">
        {!isAuthenticated || !token || !user ? (
          /* ================= TRANG ĐĂNG NHẬP / ĐĂNG KÝ ĐỘC LẬP (/login, /register) ================= */
          <motion.div
            key="auth-page"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            <AuthPage
              gatewayUrl={gatewayUrl}
              theme={theme}
              initialMode={authMode}
              onModeChange={setAuthMode}
              onToggleTheme={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
              onOpenGatewayModal={() => {
                setDraftGateway(gatewayUrl);
                setGatewayModalOpen(true);
              }}
              onAuthSuccess={handleAuthSuccess}
            />
          </motion.div>
        ) : (
          /* ================= KHÔNG GIAN LÀM VIỆC SAU ĐĂNG NHẬP (/soc, /ehr) ================= */
          <motion.div
            key="workspace-shell"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="min-h-[100dvh] flex bg-[var(--bg-canvas)] text-[var(--text-primary)]"
          >
            <a
              href="#main-content"
              className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 rounded-lg bg-[var(--accent-brand)] px-3 py-2 text-xs font-semibold text-white"
            >
              Bỏ qua điều hướng tới nội dung chính
            </a>

            {/* Desktop Left Navigation Rail (Porcelain Sáng / Obsidian Tối đồng bộ) */}
            <aside
              className={`hidden lg:flex flex-col shrink-0 sticky top-0 h-[100dvh] nav-rail transition-[width] duration-200 ${
                sidebarCollapsed ? "w-[68px]" : "w-[232px]"
              }`}
            >
              {renderSidebarContent(false)}
            </aside>

            {/* Mobile Slide-Over Drawer */}
            <AnimatePresence>
              {mobileMenuOpen && (
                <div className="fixed inset-0 z-50 lg:hidden flex">
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    onClick={() => setMobileMenuOpen(false)}
                    className="absolute inset-0 bg-slate-950/60"
                  />
                  <motion.aside
                    initial={{ x: -244 }}
                    animate={{ x: 0 }}
                    exit={{ x: -244 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    className="relative z-10 w-[244px] h-full nav-rail"
                  >
                    {renderSidebarContent(true)}
                  </motion.aside>
                </div>
              )}
            </AnimatePresence>

            {/* Vùng làm việc chính bên phải */}
            <div className="flex-1 min-w-0 flex flex-col">
              {/* Topbar ngữ cảnh siêu mỏng 52px */}
              <header className="sticky top-0 z-30 h-[52px] bg-[var(--bg-surface)]/90 backdrop-blur-md border-b border-[var(--border-default)] px-4 sm:px-6 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(true)}
                    aria-label="Mở trình đơn điều hướng"
                    className="lg:hidden rounded-lg p-1.5 border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <List size={18} weight="bold" aria-hidden="true" />
                  </button>
                  <div className="flex items-center gap-2 text-xs min-w-0">
                    <span className="text-[var(--text-muted)] hidden sm:inline truncate">
                      {sectionLabel}
                    </span>
                    <span className="text-[var(--text-muted)] hidden sm:inline">/</span>
                    <h1 className="font-semibold text-sm text-[var(--text-primary)] truncate">
                      {pageTitle}
                    </h1>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="flex items-center gap-2">
                    <span className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] px-2.5 py-1 text-xs">
                      <UserCircle
                        size={15}
                        weight="duotone"
                        className="text-[var(--accent-brand)]"
                        aria-hidden="true"
                      />
                      <span className="font-medium text-[var(--text-primary)] max-w-[140px] truncate">
                        {user.full_name}
                      </span>
                      <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded badge-brand">
                        {user.role}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPwdError(null);
                        setCurrentPwd("");
                        setNewPwd("");
                        setConfirmPwd("");
                        setPwdModalOpen(true);
                      }}
                      title="Đổi mật khẩu"
                      aria-label="Đổi mật khẩu"
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <Key size={14} weight="duotone" aria-hidden="true" />
                      <span className="hidden xl:inline">Mật khẩu</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      aria-label="Đăng xuất"
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <SignOut size={14} weight="bold" aria-hidden="true" />
                      <span className="hidden md:inline">Đăng xuất</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
                    aria-label={
                      theme === "light"
                        ? "Bật chế độ tối SOC Night-Watch"
                        : "Chuyển về chế độ sáng Clinical"
                    }
                    className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    {theme === "light" ? (
                      <Moon size={16} weight="duotone" />
                    ) : (
                      <Sun size={16} weight="duotone" />
                    )}
                  </button>
                </div>
              </header>

              {/* Nội dung chính với chuyển cảnh crossfade mượt */}
              <main id="main-content" className="flex-1 w-full max-w-[1520px] mx-auto px-4 sm:px-6 py-5">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={effectiveView}
                    initial={{ opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {effectiveView === "soc" && isAdmin ? (
                      <SocWorkspace
                        gatewayUrl={gatewayUrl}
                        activeTab={socTab}
                        onTabChange={setSocTab}
                        adminBearerToken={token}
                      />
                    ) : (
                      <EhrWorkspace
                        gatewayUrl={gatewayUrl}
                        token={token}
                        user={user}
                        subView={effectiveEhrTab}
                        selectedPatientId={selectedPatientId}
                        onSelectPatient={setSelectedPatientId}
                        onSubViewChange={navigateEhr}
                        onSessionRevoked={handleSessionRevoked}
                      />
                    )}
                  </motion.div>
                </AnimatePresence>
              </main>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Đổi mật khẩu an toàn */}
      <AnimatePresence>
        {pwdModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !savingPwd && setPwdModalOpen(false)}
              className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.98, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 4 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="relative z-10 w-full max-w-sm surface-card rounded-xl p-5 space-y-3.5"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Key size={16} weight="duotone" className="text-[var(--accent-brand)]" aria-hidden="true" />
                  <span className="text-sm font-semibold text-[var(--text-primary)]">Đổi mật khẩu tài khoản</span>
                </div>
                <button
                  type="button"
                  onClick={() => !savingPwd && setPwdModalOpen(false)}
                  aria-label="Đóng"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={14} weight="bold" aria-hidden="true" />
                </button>
              </div>
              <form onSubmit={handleChangePassword} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="pwd-current" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Mật khẩu hiện tại
                  </label>
                  <input
                    id="pwd-current"
                    type="password"
                    required
                    value={currentPwd}
                    onChange={(e) => setCurrentPwd(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="pwd-new" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Mật khẩu mới (≥ 8 ký tự)
                  </label>
                  <input
                    id="pwd-new"
                    type="password"
                    required
                    minLength={8}
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="pwd-confirm" className="block text-xs font-semibold text-[var(--text-primary)]">
                    Nhập lại mật khẩu mới
                  </label>
                  <input
                    id="pwd-confirm"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPwd}
                    onChange={(e) => setConfirmPwd(e.target.value)}
                    className="w-full rounded-lg aegis-input px-3 py-2 text-xs"
                  />
                </div>
                {pwdError && <div className="rounded-lg badge-danger px-3 py-2 text-xs">{pwdError}</div>}
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={savingPwd}
                    onClick={() => setPwdModalOpen(false)}
                    className="rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={savingPwd}
                    className="rounded-lg bg-[var(--accent-brand)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer disabled:opacity-50"
                  >
                    {savingPwd ? "Đang cập nhật…" : "Cập nhật mật khẩu"}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal cấu hình địa chỉ LAN Gateway (dùng chung cho cả trang /login và sau đăng nhập) */}
      <AnimatePresence>
        {gatewayModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setGatewayModalOpen(false)}
              className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.98, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 4 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="relative z-10 w-full max-w-sm surface-card rounded-xl p-4 space-y-3"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Địa chỉ AI Security Gateway (LAN)
                </span>
                <button
                  type="button"
                  onClick={() => setGatewayModalOpen(false)}
                  aria-label="Đóng"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={14} weight="bold" aria-hidden="true" />
                </button>
              </div>
              <form onSubmit={handleSaveGateway} className="space-y-3">
                <input
                  type="url"
                  value={draftGateway}
                  onChange={(e) => setDraftGateway(e.target.value)}
                  spellCheck={false}
                  placeholder="http://192.168.1.55:8000"
                  className="w-full rounded-lg aegis-input px-3 py-2 text-xs font-mono"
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
                    className="rounded-lg bg-[var(--accent-brand)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-brand-hover)] cursor-pointer"
                  >
                    Áp dụng
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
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
