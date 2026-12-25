// components/ui/Badge.jsx
// Calm semantic pill primitive with optional status dot and tabular numbers.

const TONES = {
  neutral:
    "bg-gray-100 text-gray-700 border-gray-200 dark:bg-gray-700/70 dark:text-gray-200 dark:border-gray-600",
  accent:
    "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30",
  success:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30",
  warn:
    "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30",
  danger:
    "bg-red-50 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30",
};

const DOTS = {
  neutral: "bg-gray-400 dark:bg-gray-400",
  accent: "bg-blue-600 dark:bg-blue-400",
  success: "bg-emerald-600 dark:bg-emerald-400",
  warn: "bg-amber-500 dark:bg-amber-400",
  danger: "bg-red-600 dark:bg-red-400",
};

const Badge = ({ tone = "neutral", dot = false, className = "", children }) => (
  <span
    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-xs font-medium tabular-nums whitespace-nowrap ${
      TONES[tone] ?? TONES.neutral
    } ${className}`}
  >
    {dot && (
      <span
        className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOTS[tone] ?? DOTS.neutral}`}
        aria-hidden="true"
      />
    )}
    {children}
  </span>
);

export default Badge;
