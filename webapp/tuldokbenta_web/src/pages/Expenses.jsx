// pages/Expenses.jsx
import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useExpenseCategories, useExpenses } from "../hooks/useExpenses";
import { useFeedback } from "../context/FeedbackContext";
import SearchInput from "../components/shared/SearchInput";
import Pagination from "../components/shared/Pagination";
import ExpenseFormModal from "../components/expenses/ExpenseFormModal";
import DeleteExpenseModal from "../components/expenses/DeleteExpenseModal";
import CsvImportModal from "../components/expenses/CsvImportModal";
import ExpenseCategoriesPanel, {
  StarterTemplateBanner,
} from "../components/expenses/ExpenseCategoriesPanel";
import { formatCurrency, formatDayLabel } from "../utils/format";
import {
  alertClass,
  inputClass,
  rowActionAccents,
  rowActionClass,
  rowActionsClass,
  rowCardClass,
} from "../components/shared/fieldStyles";

const toLocalIsoDate = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const rangeForPreset = (preset, now = new Date()) => {
  const year = now.getFullYear();
  const month = now.getMonth();
  switch (preset) {
    case "today": {
      const today = toLocalIsoDate(now);
      return { from: today, to: today };
    }
    case "last_month": {
      const start = new Date(year, month - 1, 1);
      const end = new Date(year, month, 0);
      return { from: toLocalIsoDate(start), to: toLocalIsoDate(end) };
    }
    case "this_year": {
      const start = new Date(year, 0, 1);
      const end = new Date(year, 11, 31);
      return { from: toLocalIsoDate(start), to: toLocalIsoDate(end) };
    }
    case "this_month":
    default: {
      const start = new Date(year, month, 1);
      const end = new Date(year, month + 1, 0);
      return { from: toLocalIsoDate(start), to: toLocalIsoDate(end) };
    }
  }
};

const DATE_PRESETS = [
  { id: "today", label: "Today" },
  { id: "this_month", label: "This Month" },
  { id: "last_month", label: "Last Month" },
  { id: "this_year", label: "This Year" },
  { id: "custom", label: "Custom" },
];

const SOURCE_BADGES = {
  manual: {
    label: "Manual",
    cls: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-600",
  },
  csv_import: {
    label: "CSV Import",
    cls: "bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200 border-blue-200 dark:border-blue-700",
  },
  payroll: {
    label: "Payroll",
    cls: "bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200 border-purple-200 dark:border-purple-700",
  },
};

const EXPENSES_PER_PAGE = 20;

const Expenses = () => {
  const [activeTab, setActiveTab] = useState("ledger");
  const [focusAddSignal, setFocusAddSignal] = useState(0);

  const [preset, setPreset] = useState("this_month");
  const initialRange = useMemo(() => rangeForPreset("this_month"), []);
  const [fromDate, setFromDate] = useState(initialRange.from);
  const [toDate, setToDate] = useState(initialRange.to);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);

  const [isAddingExpense, setIsAddingExpense] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [deletingExpense, setDeletingExpense] = useState(null);
  const [isImportingCsv, setIsImportingCsv] = useState(false);
  const { showSuccess, showError } = useFeedback();

  const {
    categories,
    activeCategories,
    isLoading: categoriesLoading,
    error: categoriesError,
    mutationError: categoryMutationError,
    isMutating: isCategoryMutating,
    createCategory,
    seedCategories,
    updateCategory,
    reorderCategories,
    deleteCategory,
  } = useExpenseCategories();

  const {
    expenses,
    total,
    summary,
    isLoading: expensesLoading,
    isFetching: expensesFetching,
    error: expensesError,
    mutationError: expenseMutationError,
    isMutating: isExpenseMutating,
    createExpense,
    updateExpense,
    deleteExpense,
    checkImportHashes,
    importExpenses,
  } = useExpenses({
    from: fromDate,
    to: toDate,
    category_id: categoryFilter,
    source: sourceFilter,
    q: searchQuery,
    page,
    pageSize: EXPENSES_PER_PAGE,
    paginated: true,
  });

  const totalPages = Math.max(1, Math.ceil(total / EXPENSES_PER_PAGE));

  useEffect(() => {
    if (!expensesLoading && page > totalPages) {
      setPage(totalPages);
    }
  }, [expensesLoading, page, totalPages]);

  const categoryNameById = useMemo(
    () => new Map(categories.map((cat) => [Number(cat.id), cat.name])),
    [categories]
  );

  const handleSelectPreset = (nextPreset) => {
    setPreset(nextPreset);
    setPage(1);
    if (nextPreset !== "custom") {
      const next = rangeForPreset(nextPreset);
      setFromDate(next.from);
      setToDate(next.to);
    }
  };

  const handleStartCustomCategory = () => {
    setActiveTab("categories");
    setFocusAddSignal((prev) => prev + 1);
  };

  const handleExpenseSubmit = async (payload) => {
    if (editingExpense) {
      if (await updateExpense(editingExpense.id, payload)) {
        setEditingExpense(null);
        showSuccess("Expense updated.", "Expense Updated");
      }
    } else if (await createExpense(payload)) {
      setIsAddingExpense(false);
      showSuccess("Expense recorded.", "Expense Added");
    }
  };

  const handleDeleteExpenseConfirm = async (reason) => {
    if (!deletingExpense) return;
    if (await deleteExpense(deletingExpense.id, reason)) {
      setDeletingExpense(null);
      showSuccess("Expense moved to Recently Deleted.", "Expense Deleted");
    }
  };

  const handleSeedCategories = async (template) => {
    const ok = await seedCategories(template);
    if (ok) {
      showSuccess("Starter expense categories added.", "Categories Added");
    } else {
      showError("Could not add starter categories.", "Action Failed");
    }
    return ok;
  };

  const isExpenseModalOpen = isAddingExpense || editingExpense !== null;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100">
            Expenses
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            Track shop expenses, adjustments, and customizable expense categories.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setIsImportingCsv(true)}
            className="flex items-center justify-center gap-2 px-4 min-h-11 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100 font-semibold transition flex-shrink-0"
          >
            <Upload size={18} aria-hidden="true" />
            Import CSV
          </button>
          <button
            type="button"
            onClick={() => setIsAddingExpense(true)}
            className="flex items-center justify-center gap-2 px-5 min-h-11 rounded-md bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-semibold transition flex-shrink-0"
          >
            <Plus size={18} aria-hidden="true" />
            Add Expense
          </button>
        </div>
      </div>

      {/* Sub-navigation tabs: Ledger vs Categories */}
      <div
        role="tablist"
        aria-label="Expenses sections"
        className="flex flex-wrap gap-2 mb-6"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "ledger"}
          onClick={() => setActiveTab("ledger")}
          className={`px-4 py-2 min-h-10 rounded-full text-sm font-medium border transition-colors ${
            activeTab === "ledger"
              ? "bg-blue-600 text-white border-blue-600"
              : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700"
          }`}
        >
          Expenses Ledger
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "categories"}
          onClick={() => setActiveTab("categories")}
          className={`px-4 py-2 min-h-10 rounded-full text-sm font-medium border transition-colors ${
            activeTab === "categories"
              ? "bg-blue-600 text-white border-blue-600"
              : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700"
          }`}
        >
          Categories ({activeCategories.length})
        </button>
      </div>

      {activeTab === "categories" ? (
        <ExpenseCategoriesPanel
          categories={categories}
          activeCategoriesCount={activeCategories.length}
          isLoading={categoriesLoading}
          error={categoriesError}
          mutationError={categoryMutationError}
          isMutating={isCategoryMutating}
          focusAddSignal={focusAddSignal}
          onCreateCategory={createCategory}
          onSeedCategories={handleSeedCategories}
          onUpdateCategory={updateCategory}
          onReorderCategories={reorderCategories}
          onDeleteCategory={deleteCategory}
        />
      ) : (
        <>
          {!categoriesLoading && activeCategories.length === 0 && (
            <>
              {categoryMutationError && (
                <div role="alert" className={`${alertClass} mb-4`}>
                  {categoryMutationError}
                </div>
              )}
              <StarterTemplateBanner
                onSeed={handleSeedCategories}
                onStartCustom={handleStartCustomCategory}
                isMutating={isCategoryMutating}
              />
            </>
          )}

          {/* Filters Toolbar */}
          <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 mb-6 space-y-4">
            <div className="flex flex-wrap gap-2">
              {DATE_PRESETS.map((item) => {
                const active = preset === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSelectPreset(item.id)}
                    className={`px-3.5 py-2 min-h-10 rounded-full text-sm font-medium border transition-colors ${
                      active
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label
                  htmlFor="expenses-from"
                  className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1"
                >
                  From
                </label>
                <input
                  id="expenses-from"
                  type="date"
                  aria-label="From date"
                  value={fromDate}
                  onChange={(e) => {
                    setPreset("custom");
                    setFromDate(e.target.value);
                    setPage(1);
                  }}
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="expenses-to"
                  className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1"
                >
                  To
                </label>
                <input
                  id="expenses-to"
                  type="date"
                  aria-label="To date"
                  value={toDate}
                  onChange={(e) => {
                    setPreset("custom");
                    setToDate(e.target.value);
                    setPage(1);
                  }}
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="expenses-category-filter"
                  className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1"
                >
                  Category
                </label>
                <select
                  id="expenses-category-filter"
                  aria-label="Filter by category"
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value);
                    setPage(1);
                  }}
                  className={inputClass}
                >
                  <option value="">All categories</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={String(cat.id)}>
                      {cat.name}
                      {cat.is_active ? "" : " (Inactive)"}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="expenses-source-filter"
                  className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1"
                >
                  Source
                </label>
                <select
                  id="expenses-source-filter"
                  aria-label="Filter by source"
                  value={sourceFilter}
                  onChange={(e) => {
                    setSourceFilter(e.target.value);
                    setPage(1);
                  }}
                  className={inputClass}
                >
                  <option value="all">All sources</option>
                  <option value="manual">Manual</option>
                  <option value="csv_import">CSV Import</option>
                  <option value="payroll">Payroll</option>
                </select>
              </div>
            </div>

            <SearchInput
              value={searchQuery}
              onChange={(val) => {
                setSearchQuery(val);
                setPage(1);
              }}
              placeholder="Search notes or category…"
              ariaLabel="Search expenses"
            />
          </div>

          {/* Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
            <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Total Expenses
              </p>
              <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 mt-1">
                {formatCurrency(summary.total)}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {summary.count} {summary.count === 1 ? "entry" : "entries"} in
                filter
              </p>
            </div>

            <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Regular Expenses
              </p>
              <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 mt-1">
                {formatCurrency(summary.regularTotal)}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {summary.regularCount}{" "}
                {summary.regularCount === 1 ? "entry" : "entries"}
              </p>
            </div>

            <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Adjustments / Reversals
              </p>
              <p className="text-2xl font-bold text-amber-700 dark:text-amber-300 mt-1">
                {formatCurrency(summary.adjustmentTotal)}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {summary.adjustmentCount}{" "}
                {summary.adjustmentCount === 1 ? "adjustment" : "adjustments"}
              </p>
            </div>
          </div>

          {/* Expenses Ledger List */}
          <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6">
            {expenseMutationError &&
              !isExpenseModalOpen &&
              !deletingExpense &&
              !isImportingCsv && (
                <div role="alert" className={`${alertClass} mb-4`}>
                  {expenseMutationError}
                </div>
              )}

            {expensesFetching && !expensesLoading && (
              <p className="text-xs text-gray-500 dark:text-gray-400 text-right mb-3">
                Updating…
              </p>
            )}

            {expensesLoading ? (
              <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
                Loading expenses…
              </p>
            ) : expensesError ? (
              <p
                role="alert"
                className="py-10 text-center text-red-700 dark:text-red-300"
              >
                {expensesError}
              </p>
            ) : expenses.length === 0 ? (
              <p className="py-10 text-center text-gray-500 dark:text-gray-400 italic">
                No expenses match the current filters.
              </p>
            ) : (
              <div className="space-y-4">
                {expenses.map((exp) => {
                  const sourceBadge = SOURCE_BADGES[exp.source] ?? {
                    label: exp.source || "Manual",
                    cls: SOURCE_BADGES.manual.cls,
                  };
                  const dateIso = String(exp.expense_date || "").slice(0, 10);
                  const categoryLabel =
                    exp.category_name ||
                    categoryNameById.get(Number(exp.category_id)) ||
                    "Uncategorized";
                  const numericAmount = Number(exp.amount) || 0;

                  return (
                    <div key={exp.id} className={rowCardClass}>
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${sourceBadge.cls}`}
                          >
                            {sourceBadge.label}
                          </span>
                          {exp.is_adjustment && (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 border border-amber-200 dark:border-amber-700">
                              Adjustment
                            </span>
                          )}
                          <span className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">
                            {formatDayLabel(dateIso)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h3 className="font-semibold text-lg text-gray-900 dark:text-gray-100">
                            {categoryLabel}
                          </h3>
                          <span
                            className={`text-lg font-bold tabular-nums ${
                              numericAmount < 0
                                ? "text-amber-700 dark:text-amber-300"
                                : "text-gray-900 dark:text-gray-100"
                            }`}
                          >
                            {formatCurrency(numericAmount)}
                          </span>
                        </div>

                        {exp.notes && (
                          <p className="text-sm text-gray-700 dark:text-gray-300 mt-1.5 whitespace-pre-line break-words">
                            {exp.notes}
                          </p>
                        )}
                      </div>

                      <div className={rowActionsClass}>
                        <button
                          type="button"
                          onClick={() => setEditingExpense(exp)}
                          className={rowActionClass(rowActionAccents.yellow)}
                        >
                          <Pencil
                            size={16}
                            className="flex-shrink-0"
                            aria-hidden="true"
                          />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingExpense(exp)}
                          className={rowActionClass(rowActionAccents.red)}
                        >
                          <Trash2
                            size={16}
                            className="flex-shrink-0"
                            aria-hidden="true"
                          />
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!expensesLoading && !expensesError && expenses.length > 0 && (
              <Pagination
                currentPage={page}
                totalPages={totalPages}
                onPageChange={setPage}
                totalItems={total}
                pageSize={EXPENSES_PER_PAGE}
              />
            )}
          </div>
        </>
      )}

      <ExpenseFormModal
        open={isExpenseModalOpen}
        expense={editingExpense}
        categories={categories}
        onClose={() => {
          setIsAddingExpense(false);
          setEditingExpense(null);
        }}
        onSubmit={handleExpenseSubmit}
        isSubmitting={isExpenseMutating}
        errorMessage={expenseMutationError}
      />

      <DeleteExpenseModal
        open={deletingExpense !== null}
        title="Delete Expense"
        itemLabel={
          deletingExpense
            ? `${
                deletingExpense.category_name ||
                categoryNameById.get(Number(deletingExpense.category_id)) ||
                "Expense"
              } · ${formatCurrency(deletingExpense.amount)}`
            : ""
        }
        description={
          deletingExpense
            ? `Recorded for ${formatDayLabel(
                String(deletingExpense.expense_date || "").slice(0, 10)
              )}.`
            : ""
        }
        isSubmitting={isExpenseMutating}
        errorMessage={expenseMutationError}
        onConfirm={handleDeleteExpenseConfirm}
        onClose={() => setDeletingExpense(null)}
      />

      <CsvImportModal
        open={isImportingCsv}
        existingCategories={categories}
        onCheckHashes={checkImportHashes}
        onImport={importExpenses}
        onClose={() => setIsImportingCsv(false)}
      />
    </div>
  );
};

export default Expenses;
