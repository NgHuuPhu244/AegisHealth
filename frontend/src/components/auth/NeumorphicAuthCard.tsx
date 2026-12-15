import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  CaretDown,
  Clock,
  Key,
  ShieldCheck,
  ShieldWarning,
  SignIn,
  Stethoscope,
  UserCircle,
} from "@phosphor-icons/react";
import { ApiRequestError, loginApi, registerPatientApi } from "../../lib/api";
import type { UserSummary } from "../../types";
import { BrandWordmark } from "../ui/BrandWordmark";
import { useToast } from "../ui/ToastProvider";

interface Props {
  gatewayUrl: string;
  initialMode?: "signin" | "signup";
  onModeChange?: (mode: "signin" | "signup") => void;
  onAuthSuccess: (token: string, user: UserSummary) => void;
}

const REFERENCE_ACCOUNTS = [
  { email: "bs.minh@aegishealth.vn", label: "BS. Trần Quang Minh", role: "DOCTOR", dept: "Khoa Tim mạch" },
  { email: "bs.hung@aegishealth.vn", label: "BS. Lê Văn Hùng", role: "DOCTOR", dept: "Khoa Nhi" },
  { email: "dd.hoa@aegishealth.vn", label: "ĐD. Võ Thị Hoa", role: "NURSE", dept: "Khoa Tim mạch" },
  { email: "bn.an@aegishealth.vn", label: "Nguyễn Văn An", role: "PATIENT", dept: "Bệnh nhân #1" },
  { email: "admin@aegishealth.vn", label: "Quản trị Hệ thống", role: "ADMIN", dept: "Quản trị & SOC" },
];

export function NeumorphicAuthCard({
  gatewayUrl,
  initialMode = "signin",
  onModeChange,
  onAuthSuccess,
}: Props) {
  const { pushToast } = useToast();

  // "signin" = Đăng nhập bên trái, tấm trượt bên phải | "signup" = Tấm trượt bên trái, Đăng ký Bệnh nhân bên phải
  const [mode, setMode] = useState<"signin" | "signup">(initialMode);
  const [stretching, setStretching] = useState(false);
  const stretchTimerRef = useRef<number | null>(null);

  // Form Đăng nhập
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [loginBusy, setLoginBusy] = useState(false);
  const [showAccounts, setShowAccounts] = useState(false);

  // Form Đăng ký Bệnh nhân
  const [regName, setRegName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regError, setRegError] = useState<string | null>(null);
  const [regBusy, setRegBusy] = useState(false);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutSeconds((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  useEffect(() => {
    return () => {
      if (stretchTimerRef.current !== null) window.clearTimeout(stretchTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  function switchMode(next: "signin" | "signup") {
    if (next === mode) return;
    setStretching(true);
    setMode(next);
    onModeChange?.(next);
    if (stretchTimerRef.current !== null) window.clearTimeout(stretchTimerRef.current);
    stretchTimerRef.current = window.setTimeout(() => setStretching(false), 1080);
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (lockoutSeconds > 0) return;
    setLoginBusy(true);
    setLoginError(null);
    try {
      const data = await loginApi(gatewayUrl, loginEmail.trim(), loginPassword);
      onAuthSuccess(data.access_token, data.user);
      pushToast({
        tone: "success",
        title: `Xin chào ${data.user.full_name}`,
        description: `Phiên ${data.user.role} đã xác thực qua AI Security Gateway.`,
      });
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.status === 429) {
        const waitSec = err.retryAfterSeconds ?? 60;
        setLockoutSeconds(waitSec);
        setLoginError(err.message);
      } else {
        setLoginError(err instanceof Error ? err.message : "Đăng nhập thất bại.");
      }
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setRegBusy(true);
    setRegError(null);
    try {
      const data = await registerPatientApi(gatewayUrl, {
        full_name: regName.trim(),
        email: regEmail.trim(),
        password: regPassword,
        phone: regPhone.trim() || undefined,
      });
      onAuthSuccess(data.access_token, data.user);
      pushToast({
        tone: "success",
        title: `Đăng ký thành công — ${data.user.full_name}`,
        description: "Hồ sơ bệnh nhân đã được khởi tạo và cấp JWT phiên làm việc.",
      });
    } catch (err: unknown) {
      setRegError(err instanceof Error ? err.message : "Đăng ký tài khoản thất bại.");
    } finally {
      setRegBusy(false);
    }
  }

  const isSignUp = mode === "signup";

  return (
    <div className="w-full max-w-[960px] mx-auto">
      {/* Thanh chuyển đổi gọn riêng cho màn hình nhỏ < 768px */}
      <div className="md:hidden mb-4 flex justify-center">
        <div className="inline-flex rounded-full p-1 neu-shell">
          <button
            type="button"
            onClick={() => switchMode("signin")}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
              !isSignUp ? "bg-[var(--accent-brand)] text-white" : "text-[var(--text-secondary)]"
            }`}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            onClick={() => switchMode("signup")}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
              isSignUp ? "bg-[var(--accent-brand)] text-white" : "text-[var(--text-secondary)]"
            }`}
          >
            Đăng ký Bệnh nhân
          </button>
        </div>
      </div>

      {/* Khung thẻ Neumorphic 2 mặt trượt ngang */}
      <div className="neu-shell relative w-full rounded-[22px] overflow-hidden md:min-h-[590px]">
        {/* ================= MẶT 1: FORM ĐĂNG NHẬP (BÊN TRÁI 60% TRÊN DESKTOP) ================= */}
        <div
          className={`w-full md:w-[60%] md:absolute md:inset-y-0 md:left-0 flex flex-col justify-center p-7 sm:p-10 transition-all duration-[950ms] ease-[cubic-bezier(0.65,0,0.35,1)] ${
            isSignUp
              ? "hidden md:flex md:translate-x-[28%] md:opacity-0 md:pointer-events-none md:z-10"
              : "flex md:translate-x-0 md:opacity-100 md:pointer-events-auto md:z-20"
          }`}
        >
          <div className="w-full max-w-[380px] mx-auto space-y-5">
            <div className="text-center space-y-2">
              <div className="flex justify-center">
                <BrandWordmark size="md" inverted={false} />
              </div>
              <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
                Đăng nhập AegisHealth
              </h1>

              {/* 3 huy hiệu vai trò nhận diện (thay cho nút social mạng xã hội ở video mẫu) */}
              <div className="flex items-center justify-center gap-3 pt-1">
                <span
                  title="Bác sĩ & Điều dưỡng (EHR)"
                  className="neu-icon-pill h-9 w-9 rounded-full inline-flex items-center justify-center"
                >
                  <Stethoscope size={17} weight="duotone" aria-hidden="true" />
                </span>
                <span
                  title="Bệnh nhân (Hồ sơ cá nhân)"
                  className="neu-icon-pill h-9 w-9 rounded-full inline-flex items-center justify-center"
                >
                  <UserCircle size={17} weight="duotone" aria-hidden="true" />
                </span>
                <span
                  title="Quản trị & Trung tâm SOC AI"
                  className="neu-icon-pill h-9 w-9 rounded-full inline-flex items-center justify-center"
                >
                  <ShieldCheck size={17} weight="duotone" aria-hidden="true" />
                </span>
              </div>
              <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--text-muted)] pt-0.5">
                Xác thực JWT qua{" "}
                <code className="normal-case tracking-normal font-mono text-[var(--text-secondary)]">
                  {gatewayUrl.replace(/^https?:\/\//, "")}
                </code>
              </p>
            </div>

            <form onSubmit={handleLogin} className="space-y-3.5">
              <div>
                <label htmlFor="neu-login-email" className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1 ml-1">
                  Email công vụ / bệnh nhân
                </label>
                <input
                  id="neu-login-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  spellCheck={false}
                  required
                  placeholder="bs.minh@aegishealth.vn…"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  className="neu-input w-full rounded-xl px-4 py-2.5 text-sm outline-none"
                />
              </div>

              <div>
                <label htmlFor="neu-login-pass" className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1 ml-1">
                  Mật khẩu
                </label>
                <input
                  id="neu-login-pass"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  placeholder="Nhập mật khẩu…"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="neu-input w-full rounded-xl px-4 py-2.5 text-sm outline-none"
                />
              </div>

              {lockoutSeconds > 0 && (
                <div role="alert" className="rounded-xl badge-warn px-3.5 py-2.5 text-xs flex items-start gap-2">
                  <Clock size={15} weight="bold" className="shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="tabular-nums">
                    <span className="font-semibold">Tạm khóa Brute-Force (429):</span> thử lại sau{" "}
                    <span className="font-mono font-bold">{lockoutSeconds}s</span>.
                  </div>
                </div>
              )}

              {loginError && lockoutSeconds === 0 && (
                <div role="alert" className="rounded-xl badge-danger px-3.5 py-2 text-xs flex items-start gap-2">
                  <ShieldWarning size={15} weight="bold" className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{loginError}</span>
                </div>
              )}

              <div className="pt-2 flex justify-center">
                <button
                  type="submit"
                  disabled={loginBusy || lockoutSeconds > 0}
                  className="neu-pill-btn inline-flex items-center justify-center gap-2 rounded-full px-10 py-2.5 text-xs font-bold uppercase tracking-[0.12em] cursor-pointer disabled:opacity-55"
                >
                  <SignIn size={15} weight="bold" aria-hidden="true" />
                  {loginBusy
                    ? "Đang xác thực…"
                    : lockoutSeconds > 0
                    ? `Chờ (${lockoutSeconds}s)`
                    : "Đăng nhập"}
                </button>
              </div>
            </form>

            {/* Gợi ý tài khoản bệnh viện thu gọn mặc định đóng */}
            <div className="border-t border-[var(--border-default)] pt-3">
              <button
                type="button"
                onClick={() => setShowAccounts((v) => !v)}
                aria-expanded={showAccounts}
                className="w-full flex items-center justify-between text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Key size={13} weight="duotone" aria-hidden="true" />
                  Gợi ý tài khoản bệnh viện nội bộ
                </span>
                <CaretDown
                  size={13}
                  weight="bold"
                  className={`transition-transform duration-150 ${showAccounts ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </button>

              <AnimatePresence initial={false}>
                {showAccounts && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.18 }}
                    className="overflow-hidden"
                  >
                    <div className="pt-2.5 space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                      {REFERENCE_ACCOUNTS.map((acc) => (
                        <button
                          key={acc.email}
                          type="button"
                          onClick={() => {
                            setLoginEmail(acc.email);
                            setLoginPassword("Aegis@123");
                          }}
                          className="w-full flex items-center justify-between gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)]/80 px-2.5 py-1.5 text-left hover:border-[var(--accent-brand)] transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold text-[var(--text-primary)] truncate">
                              {acc.label}
                            </div>
                            <div className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                              {acc.email}
                            </div>
                          </div>
                          <span className="shrink-0 text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded badge-neutral">
                            {acc.role}
                          </span>
                        </button>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* ================= MẶT 2: FORM ĐĂNG KÝ BỆNH NHÂN (BÊN PHẢI 60% TRÊN DESKTOP) ================= */}
        <div
          className={`w-full md:w-[60%] md:absolute md:inset-y-0 md:right-0 flex flex-col justify-center p-7 sm:p-10 transition-all duration-[950ms] ease-[cubic-bezier(0.65,0,0.35,1)] ${
            isSignUp
              ? "flex md:translate-x-0 md:opacity-100 md:pointer-events-auto md:z-20"
              : "hidden md:flex md:-translate-x-[28%] md:opacity-0 md:pointer-events-none md:z-10"
          }`}
        >
          <div className="w-full max-w-[380px] mx-auto space-y-4">
            <div className="text-center space-y-1.5">
              <div className="flex justify-center">
                <BrandWordmark size="md" inverted={false} />
              </div>
              <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
                Tạo tài khoản Bệnh nhân
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Cấp tự động mã hồ sơ bệnh nhân (`PATIENT`) — bảo vệ bởi AI Security Gateway
              </p>
            </div>

            <form onSubmit={handleRegister} className="space-y-3">
              <div>
                <label htmlFor="neu-reg-name" className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1 ml-1">
                  Họ và tên đầy đủ
                </label>
                <input
                  id="neu-reg-name"
                  name="full_name"
                  type="text"
                  required
                  minLength={2}
                  placeholder="Nguyễn Minh Khang…"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  className="neu-input w-full rounded-xl px-4 py-2.5 text-sm outline-none"
                />
              </div>

              <div>
                <label htmlFor="neu-reg-email" className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1 ml-1">
                  Email bệnh nhân
                </label>
                <input
                  id="neu-reg-email"
                  name="reg_email"
                  type="email"
                  spellCheck={false}
                  required
                  placeholder="khang.nguyen@aegishealth.vn…"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  className="neu-input w-full rounded-xl px-4 py-2.5 text-sm outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="neu-reg-phone" className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1 ml-1">
                    Số điện thoại
                  </label>
                  <input
                    id="neu-reg-phone"
                    name="phone"
                    type="tel"
                    placeholder="0912-345-678…"
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value)}
                    className="neu-input w-full rounded-xl px-3.5 py-2.5 text-sm outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="neu-reg-pass" className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1 ml-1">
                    Mật khẩu (≥ 6 ký tự)
                  </label>
                  <input
                    id="neu-reg-pass"
                    name="reg_password"
                    type="password"
                    required
                    minLength={6}
                    placeholder="Tối thiểu 6 ký tự…"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    className="neu-input w-full rounded-xl px-3.5 py-2.5 text-sm outline-none"
                  />
                </div>
              </div>

              {regError && (
                <div role="alert" className="rounded-xl badge-danger px-3.5 py-2 text-xs flex items-start gap-2">
                  <ShieldWarning size={15} weight="bold" className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{regError}</span>
                </div>
              )}

              <div className="pt-2 flex justify-center">
                <button
                  type="submit"
                  disabled={regBusy}
                  className="neu-pill-btn inline-flex items-center justify-center gap-2 rounded-full px-10 py-2.5 text-xs font-bold uppercase tracking-[0.12em] cursor-pointer disabled:opacity-55"
                >
                  {regBusy ? "Đang tạo hồ sơ…" : "Đăng ký"}
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* ================= TẤM NGĂN TRƯỢT NGANG NEUMORPHIC + 2 VÒNG CUNG NỔI (CHỈ DESKTOP md+) ================= */}
        <div
          className={`neu-switch-panel hidden md:flex flex-col items-center justify-center text-center px-8 absolute inset-y-0 z-30 w-[40%] overflow-hidden ${
            stretching ? "neu-is-gx" : ""
          }`}
          style={{ left: isSignUp ? "0%" : "60%" }}
        >
          {/* 2 vòng tròn chạm nổi Neumorphic trượt song hành giống hiệu ứng video */}
          <div
            className="neu-circle w-[380px] h-[380px] -bottom-[210px] -left-[190px]"
            style={{ transform: isSignUp ? "translateX(85px)" : "translateX(0px)" }}
          />
          <div
            className="neu-circle w-[240px] h-[240px] -top-[125px] -right-[115px]"
            style={{ transform: isSignUp ? "translateX(-75px)" : "translateX(0px)" }}
          />

          <div className="relative z-10 max-w-[260px] space-y-5">
            <AnimatePresence mode="wait">
              {!isSignUp ? (
                <motion.div
                  key="switch-to-signup"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-4"
                >
                  <div className="inline-flex justify-center rounded-xl halftone-brand-panel px-4 py-2 border border-slate-700/70">
                    <BrandWordmark size="sm" inverted className="relative z-10" />
                  </div>
                  <h3 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
                    Chào bạn mới!
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    Chưa có hồ sơ điện tử? Đăng ký nhanh tài khoản bệnh nhân để tra cứu bệnh án và kết quả xét nghiệm an toàn.
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => switchMode("signup")}
                      className="neu-pill-btn rounded-full px-9 py-2.5 text-xs font-bold uppercase tracking-[0.14em] cursor-pointer"
                    >
                      Đăng ký
                    </button>
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="switch-to-signin"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-4"
                >
                  <div className="inline-flex justify-center rounded-xl halftone-brand-panel px-4 py-2 border border-slate-700/70">
                    <BrandWordmark size="sm" inverted className="relative z-10" />
                  </div>
                  <h3 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
                    Chào mừng trở lại!
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    Đã có tài khoản Bác sĩ, Điều dưỡng hoặc Bệnh nhân? Quay lại đăng nhập bằng JWT để tiếp tục phiên làm việc.
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => switchMode("signin")}
                      className="neu-pill-btn rounded-full px-9 py-2.5 text-xs font-bold uppercase tracking-[0.14em] cursor-pointer"
                    >
                      Đăng nhập
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}
