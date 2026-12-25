// components/ui/PageHeader.jsx
// Unified mobile-first page header: tight typography with clean action alignment.

const PageHeader = ({ title, subtitle, meta, actions, className = "" }) => (
  <header
    className={`flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2.5 sm:gap-4 mb-4 sm:mb-5 ${className}`}
  >
    <div className="min-w-0">
      <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-100 leading-tight">
        {title}
      </h1>
      {subtitle && (
        <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-1">
          {subtitle}
        </p>
      )}
    </div>

    {(meta || actions) && (
      <div className="flex flex-wrap items-center gap-2 sm:justify-end shrink-0">
        {meta}
        {actions}
      </div>
    )}
  </header>
);

export default PageHeader;
