// components/shared/fieldStyles.js
// Clean Linen & Slate form-control and row recipes shared across the app.

export const labelClass =
  "block text-xs sm:text-sm font-medium text-gray-600 dark:text-gray-300 mb-1.5";

export const inputClass =
  "w-full min-h-11 px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900/60 text-sm text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/25 outline-none transition-colors";

/** The app-wide error banner, calm hairline tint. */
export const alertClass =
  "rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300";

/** Amber sibling of alertClass, for "this is legal but check it" notices. */
export const noticeClass =
  "rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-2.5 text-sm text-amber-800 dark:text-amber-300";

export const cancelButtonClass =
  "px-4 py-2.5 min-h-11 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 text-sm font-medium transition-colors";

/** Filled primary action. Pass the accent's own colour classes. */
export const submitButtonClass = (colors) =>
  `px-4 py-2.5 min-h-11 rounded-lg text-white text-sm font-semibold shadow-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${colors}`;

// ---------------------------------------------------------------------------
// List rows — Clean Linen & Slate hairline cards with calm secondary actions.
// Keeps `border` class on rowCardClass for compatibility with existing tests.
// ---------------------------------------------------------------------------

/** The card one row is rendered in. */
export const rowCardClass =
  "border border-gray-200 dark:border-gray-700 rounded-xl shadow-[0_1px_2px_rgba(0,0,0,0.03)] p-3.5 sm:p-4 flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3 sm:gap-4 bg-white dark:bg-gray-800 hover:border-gray-300 dark:hover:border-gray-600 transition-colors";

/**
 * The block those actions sit in: two per row on a phone, a column from `sm:` up.
 */
export const rowActionsClass =
  "grid grid-cols-2 sm:flex sm:flex-col gap-1.5 text-sm sm:flex-shrink-0";

/** One action button. Pass an entry from `rowActionAccents`. */
export const rowActionClass = (accent) =>
  `flex-1 sm:flex-none min-w-0 flex items-center justify-center gap-1.5 text-center px-3.5 py-2 min-h-10 sm:min-h-11 rounded-lg border text-xs sm:text-sm font-medium leading-tight transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${accent}`;

/**
 * Calmed Clean Linen & Slate action palette — eliminates rainbow pastel soup
 * while keeping clear visual distinction between primary, neutral, and destructive.
 */
export const rowActionAccents = {
  blue: "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30 dark:hover:bg-blue-500/25",
  green:
    "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 dark:hover:bg-emerald-500/25",
  yellow:
    "bg-white text-gray-700 border-gray-300 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-200 dark:border-gray-700 dark:hover:bg-gray-700",
  purple:
    "bg-white text-gray-700 border-gray-300 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-200 dark:border-gray-700 dark:hover:bg-gray-700",
  gray: "bg-gray-100 text-gray-700 border-gray-200 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700 dark:hover:bg-gray-700",
  red: "bg-white text-red-700 border-red-200 hover:bg-red-50 dark:bg-gray-800 dark:text-red-400 dark:border-red-500/30 dark:hover:bg-red-500/15",
};
