// components/ui/SurfaceCard.jsx
// Clean Linen & Slate hairline card container used across toolbars and lists.

const PADDING = {
  none: "",
  sm: "p-3 sm:p-4",
  md: "p-4 sm:p-5",
};

const SurfaceCard = ({
  padding = "md",
  interactive = false,
  className = "",
  children,
  ...rest
}) => (
  <div
    className={`bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors ${
      interactive
        ? "hover:border-gray-300 dark:hover:border-gray-600 cursor-pointer"
        : ""
    } ${PADDING[padding] ?? PADDING.md} ${className}`}
    {...rest}
  >
    {children}
  </div>
);

export default SurfaceCard;
