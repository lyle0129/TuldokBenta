// components/ui/Button.jsx
// Cohesive, mobile-first button primitive enforcing comfortable tap targets.

const VARIANTS = {
  primary:
    "bg-blue-600 text-white border border-transparent hover:bg-blue-700 active:scale-[0.98] dark:bg-blue-500 dark:hover:bg-blue-600 shadow-xs",
  secondary:
    "bg-white text-gray-800 border border-gray-300 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-100 dark:border-gray-700 dark:hover:bg-gray-700",
  soft:
    "bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30 dark:hover:bg-blue-500/25",
  ghost:
    "bg-transparent text-gray-700 border border-transparent hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800",
  danger:
    "bg-red-600 text-white border border-transparent hover:bg-red-700 active:scale-[0.98] dark:bg-red-600 dark:hover:bg-red-700 shadow-xs",
  "danger-outline":
    "bg-white text-red-700 border border-red-200 hover:bg-red-50 dark:bg-gray-800 dark:text-red-400 dark:border-red-500/30 dark:hover:bg-red-500/15",
};

const SIZES = {
  sm: "min-h-9 px-3 py-1.5 text-xs rounded-lg gap-1.5",
  md: "min-h-11 px-4 py-2 text-sm rounded-lg gap-2",
  lg: "min-h-12 px-5 py-2.5 text-sm sm:text-base rounded-xl gap-2",
};

const Button = ({
  variant = "secondary",
  size = "md",
  fullWidth = false,
  className = "",
  type = "button",
  children,
  ...rest
}) => (
  <button
    type={type}
    className={`inline-flex items-center justify-center font-semibold leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 focus-visible:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 ${
      VARIANTS[variant] ?? VARIANTS.secondary
    } ${SIZES[size] ?? SIZES.md} ${fullWidth ? "w-full" : ""} ${className}`}
    {...rest}
  >
    {children}
  </button>
);

export default Button;
