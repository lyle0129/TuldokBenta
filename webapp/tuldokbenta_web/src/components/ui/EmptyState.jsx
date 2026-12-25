// components/ui/EmptyState.jsx
// Clean, calm empty state replacing raw italic paragraphs.

const EmptyState = ({ icon: Icon, title, description, action, className = "" }) => (
  <div
    className={`py-10 px-4 text-center flex flex-col items-center gap-2 ${className}`}
  >
    {Icon && (
      <div className="w-10 h-10 rounded-full bg-gray-100 dark:bg-gray-700/70 border border-gray-200 dark:border-gray-600 flex items-center justify-center text-gray-400 dark:text-gray-400 mb-1">
        <Icon size={18} aria-hidden="true" />
      </div>
    )}
    {title && (
      <p className="text-sm font-medium text-gray-700 dark:text-gray-200">
        {title}
      </p>
    )}
    {description && (
      <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 max-w-sm">
        {description}
      </p>
    )}
    {action && <div className="mt-2">{action}</div>}
  </div>
);

export default EmptyState;
