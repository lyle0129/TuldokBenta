// components/ui/Select.jsx
// Reusable Clean Linen & Slate dropdown primitive with custom chevron, crisp
// dark-mode native option styling, and consistent mobile touch targets.
import { ChevronDown } from "lucide-react";

const SIZES = {
  xs: "min-h-9 pl-2.5 pr-8 py-1 text-xs",
  sm: "min-h-10 pl-3 pr-9 py-1.5 text-xs sm:text-sm",
  md: "min-h-11 pl-3 pr-9 py-2 text-sm",
};

const TONES = {
  default:
    "border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 hover:border-gray-400 dark:hover:border-gray-600 focus:border-blue-500 focus:ring-blue-500/25",
  subtle:
    "border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-gray-100 hover:border-gray-300 dark:hover:border-gray-600 focus:border-blue-500 focus:ring-blue-500/25",
  warning:
    "border-amber-400 dark:border-amber-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 hover:border-amber-500 focus:border-amber-500 focus:ring-amber-500/25",
  purple:
    "border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 hover:border-gray-400 dark:hover:border-gray-600 focus:border-purple-500 focus:ring-purple-500/25",
  green:
    "border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 hover:border-gray-400 dark:hover:border-gray-600 focus:border-emerald-500 focus:ring-emerald-500/25",
};

const Select = ({
  size = "md",
  tone = "default",
  fullWidth = true,
  leadingIcon = null,
  wrapperClassName = "",
  className = "",
  disabled = false,
  children,
  ...rest
}) => {
  const sizeClass = SIZES[size] ?? SIZES.md;
  const toneClass = TONES[tone] ?? TONES.default;

  return (
    <span
      className={`relative ${fullWidth ? "block w-full" : "inline-block"} ${wrapperClassName}`}
    >
      {leadingIcon && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5 text-gray-500 dark:text-gray-400 ${
            disabled ? "opacity-50" : ""
          }`}
        >
          {leadingIcon}
        </span>
      )}
      <select
        disabled={disabled}
        className={`w-full appearance-none rounded-lg border shadow-[0_1px_2px_rgba(0,0,0,0.03)] font-medium truncate outline-none focus:ring-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizeClass} ${
          leadingIcon ? "pl-8" : ""
        } ${toneClass} ${className}`}
        {...rest}
      >
        {children}
      </select>
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2.5 text-gray-500 dark:text-gray-400 ${
          disabled ? "opacity-50" : ""
        }`}
      >
        <ChevronDown size={size === "xs" ? 14 : 16} aria-hidden="true" />
      </span>
    </span>
  );
};

export default Select;
