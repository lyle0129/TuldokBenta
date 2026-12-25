// components/shared/FilterTabs.jsx

/**
 * A row of filter pills, lifted out of the Inventory toolbar.
 *
 * The strip scrolls sideways rather than wrapping. That is deliberate and it is
 * the one place in the app where horizontal overflow is correct: the pills are
 * `whitespace-nowrap flex-shrink-0`, so on a phone the row runs off the edge and
 * is dragged, instead of reflowing into three ragged lines every time a filter
 * is added. `scrollbar-hide` is declared in index.css.
 */
const tabClass = (active) =>
  `px-3.5 min-h-10 rounded-full border text-xs sm:text-sm font-medium whitespace-nowrap flex-shrink-0 transition-colors ${
    active
      ? "bg-blue-600 border-blue-600 text-white dark:bg-blue-500 dark:border-blue-500"
      : "bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 hover:text-gray-900 dark:hover:bg-gray-700 dark:hover:text-gray-100"
  }`;

const FilterTabs = ({ options, value, onChange, ariaLabel }) => (
  <div
    role="tablist"
    aria-label={ariaLabel}
    className="flex gap-2 overflow-x-auto scrollbar-hide -mx-1 px-1"
  >
    {options.map((option) => (
      <button
        key={option.value}
        type="button"
        role="tab"
        aria-selected={value === option.value}
        onClick={() => onChange(option.value)}
        className={tabClass(value === option.value)}
      >
        {option.label}
      </button>
    ))}
  </div>
);

export default FilterTabs;
