import { GlobeHemisphereEast, Moon, ShieldCheck, Sun } from "@phosphor-icons/react";
import type { UserSummary } from "../../types";
import { NeumorphicAuthCard } from "./NeumorphicAuthCard";

interface Props {
  gatewayUrl: string;
  theme: "light" | "dark";
  initialMode: "signin" | "signup";
  onModeChange: (mode: "signin" | "signup") => void;
  onToggleTheme: () => void;
  onOpenGatewayModal: () => void;
  onAuthSuccess: (token: string, user: UserSummary) => void;
}

export function AuthPage({
  gatewayUrl,
  theme,
  initialMode,
  onModeChange,
  onToggleTheme,
  onOpenGatewayModal,
  onAuthSuccess,
}: Props) {
  return (
    <div
      className="min-h-[100dvh] w-full flex flex-col justify-between relative overflow-x-hidden transition-colors duration-200"
      style={{ background: "var(--neu-bg)" }}
    >
      {/* Thanh tiện ích tối giản ở góc trên (không lộ bất kỳ menu nội bộ nào) */}
      <header className="w-full max-w-[1160px] mx-auto px-4 sm:px-6 pt-4 sm:pt-5 flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <ShieldCheck size={16} weight="duotone" className="text-[var(--accent-brand)] shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline font-medium text-[var(--text-secondary)]">
            Cổng xác thực tập trung
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenGatewayModal}
            title={`Cấu hình địa chỉ AI Gateway (${gatewayUrl})`}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-surface)]/80 backdrop-blur-xs px-3 py-1.5 text-[11px] font-mono text-[var(--text-secondary)] hover:border-[var(--accent-brand)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <GlobeHemisphereEast
              size={14}
              weight="duotone"
              className="text-[var(--accent-brand)] shrink-0"
              aria-hidden="true"
            />
            <span className="max-w-[160px] truncate">{gatewayUrl.replace(/^https?:\/\//, "")}</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === "light" ? "Bật chế độ tối SOC" : "Chuyển về chế độ sáng Clinical"}
            title={theme === "light" ? "Chế độ tối SOC" : "Chế độ sáng Clinical"}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-surface)]/80 backdrop-blur-xs px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent-brand)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            {theme === "light" ? (
              <Moon size={14} weight="duotone" aria-hidden="true" />
            ) : (
              <Sun size={14} weight="duotone" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{theme === "light" ? "Tối" : "Sáng"}</span>
          </button>
        </div>
      </header>

      {/* Khối thẻ Neumorphic căn giữa trọn màn hình */}
      <main id="main-content" className="flex-1 flex items-center justify-center px-4 sm:px-6 py-6 sm:py-8">
        <NeumorphicAuthCard
          gatewayUrl={gatewayUrl}
          initialMode={initialMode}
          onModeChange={onModeChange}
          onAuthSuccess={onAuthSuccess}
        />
      </main>

      {/* Chân trang tối giản */}
      <footer className="w-full px-4 pb-4 text-center text-[11px] text-[var(--text-muted)]">
        AegisHealth · Hồ sơ Y tế Điện tử (EHR) &amp; AI Security Gateway chống BOLA / BFLA / BOPLA
      </footer>
    </div>
  );
}
