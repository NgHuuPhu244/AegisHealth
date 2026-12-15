import { motion } from "motion/react";

interface BrandWordmarkProps {
  size?: "sm" | "md" | "lg";
  compact?: boolean;
  tone?: "auto" | "inverted";
  className?: string;
}

/** Cặp ngôi sao 4 cánh (large + small offset top-right) đúng tỷ lệ phong cách wordmark tối giản. */
function TwinSparkles({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      {/* Ngôi sao lớn 4 cánh */}
      <path
        d="M12.5 5.5C13.3 12.2 16.3 15.2 23 16C16.3 16.8 13.3 19.8 12.5 26.5C11.7 19.8 8.7 16.8 2 16C8.7 15.2 11.7 12.2 12.5 5.5Z"
        fill="currentColor"
      />
      {/* Ngôi sao nhỏ 4 cánh góc trên phải */}
      <path
        d="M25.2 2C25.55 4.7 26.8 5.95 29.5 6.3C26.8 6.65 25.55 7.9 25.2 10.6C24.85 7.9 23.6 6.65 20.9 6.3C23.6 5.95 24.85 4.7 25.2 2Z"
        fill="currentColor"
        opacity="0.92"
      />
    </svg>
  );
}

export function BrandWordmark({
  size = "sm",
  compact = false,
  tone = "auto",
  className = "",
}: BrandWordmarkProps) {
  const isInverted = tone === "inverted";
  const textColor = isInverted ? "text-white" : "text-[var(--text-primary)]";
  const sparkleColor = isInverted ? "text-teal-300" : "text-[var(--accent-brand)]";

  if (compact) {
    return (
      <span
        aria-label="aegishealth"
        className={`inline-flex items-start select-none leading-none font-bold tracking-[-0.045em] ${textColor} ${className}`}
      >
        <span className="text-[19px]">a</span>
        <span className={`-mt-1 -ml-0.5 ${sparkleColor}`}>
          <TwinSparkles size={13} />
        </span>
      </span>
    );
  }

  const scale =
    size === "lg"
      ? { text: "text-[30px] sm:text-[34px]", sparkle: 23, offset: "-mt-2.5 -ml-0.5" }
      : size === "md"
      ? { text: "text-[22px]", sparkle: 17, offset: "-mt-1.5 -ml-0.5" }
      : { text: "text-[18px]", sparkle: 15, offset: "-mt-1.5 -ml-0.5" };

  return (
    <span
      aria-label="aegishealth"
      className={`inline-flex items-start select-none leading-none ${className}`}
    >
      <span
        className={`font-bold lowercase tracking-[-0.042em] ${scale.text} ${textColor}`}
        style={{ fontFeatureSettings: '"ss01" 1, "cv01" 1' }}
      >
        aegishealth
      </span>
      <motion.span
        initial={{ opacity: 0.85, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
        className={`${scale.offset} ${sparkleColor}`}
      >
        <TwinSparkles size={scale.sparkle} />
      </motion.span>
    </span>
  );
}
